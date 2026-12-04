'use strict';
// Skills Engine V2, PR 2: Signal Analyzer (pure, deterministic; synthetic rows only; no AI, no network, no writes).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const A=require('../server/skills/signal-analyzer.cjs');
const SHA_A='a'.repeat(64),SHA_B='b'.repeat(64),SHA_NEW='e'.repeat(64);
const NOW=Date.parse('2026-12-01T12:00:00Z');
const ACTIVE=[{director_id:'studio-director',skill_name:'songwriting',skill_version:'1.1',content_sha256:SHA_A,active_since:'2026-10-01T00:00:00Z'},
 {director_id:'studio-director',skill_name:'suno-prompting',skill_version:'1.0',content_sha256:SHA_B,active_since:'2026-10-01T00:00:00Z'}];
const hex=(n,c)=>String(n).padStart(8,'0')+c.repeat(56);
let seq=0;
// One production run as public.paperworld_skill_run_facts_v1 returns it: eligible unless overridden.
function run({skills=['songwriting'],verdict=null,reasons=[],week=0,day=0,brief=undefined,req=undefined,model='model-a',served=undefined,
 surface='chat',version='1.1',sha=SHA_A,director='studio-director',source='skill',...over}={}){
 const n=++seq;
 return {run_id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),director_id:director,surface,engine:'on',
  started_at:new Date(Date.UTC(2026,10,2+week*7+day,12)).toISOString(),// Mondays from 2 Nov 2026
  effective_status:'succeeded',usage_status:'recorded',usage_reconciliation:'match',result_link_status:'linked',
  skills:skills.map(s=>({name:s,version:s==='songwriting'?version:'1.0',contentSha256:s==='songwriting'?sha:SHA_B,source})),
  fallbacks:[],latest_verdict:verdict,latest_reasons:reasons,run_purpose:'production',
  brief_fingerprint:brief===undefined?hex(n,'c'):brief,request_key_sha256:req===undefined?hex(n,'d'):req,
  requested_model:model,models:served===undefined?[model]:served,...over};
}
const many=(k,o)=>Array.from({length:k},(_,i)=>run(typeof o==='function'?o(i):o));
const an=(rows,o={})=>A.analyse({rows,active:ACTIVE,now:NOW,...o});
const only=(res,skill='songwriting')=>{const x=res.analyses.filter(a=>a.skill_name===skill);assert.equal(x.length,1,skill);return x[0]};
// 16 rated (10 useful) + k "needs work" over 2 weeks: thresholds met.
const base=i=>({verdict:i<10?'useful':null,week:i%2});
const bad=(k,reasons,o={})=>many(k,i=>({verdict:'needs_work',reasons,week:i%2,...o}));
const ready=(k,reasons,o={})=>[...many(16,i=>({...base(i),...o})),...bad(k,reasons,o)];
test('collection mode: no runs, or too few, is "insufficient evidence" with honest progress',()=>{
 assert.deepEqual(an([]).analyses,[]);
 const r=only(an(many(12,i=>({verdict:i<5?'useful':null,week:i%2}))));
 assert.equal(r.outcome,'insufficient_evidence');
 assert.deepEqual(r.progress.independentRequests,{have:12,need:20});
 assert.deepEqual(r.progress.rated,{have:5,need:10});
 assert.deepEqual(r.missing.sort(),['independentRequests','rated','ratedShare']);
});
test('agreed thresholds: requests 20, rated 10, >=50% rated, 2 weeks; pattern >=4 requests and >=30% of the rated',()=>{
 assert.equal(A.THRESHOLDS.minPatternRequests,4);assert.equal(A.THRESHOLDS.minPatternShare,0.30);
 assert.equal(A.THRESHOLDS.minIndependentRequests,20);assert.equal(A.THRESHOLDS.minRated,10);
 assert.equal(A.THRESHOLDS.minRatedShare,0.5);assert.equal(A.THRESHOLDS.minWeeks,2);
 const ok=i=>({verdict:i<10?'useful':null,week:i%2});
 assert.equal(only(an(many(20,ok))).outcome,'no_change_needed');
 assert.equal(only(an(many(21,ok))).missing.join(),'ratedShare');
 assert.equal(only(an(many(20,i=>({...ok(i),week:0})))).missing.join(),'weeks');
 // 3 attributed requests are not a pattern any more (was 3).
 const three=only(an([...many(10,i=>({verdict:'useful',week:i%2})),...many(7,i=>({week:i%2})),...bad(3,['weak_lyrics'])]));
 assert.equal(three.rated,13);assert.notEqual(three.outcome,'candidate');
 // 4 of 14 rated = 28.6% < 30%: not a pattern; 4 of 13 = 30.8%: a pattern.
 const under=only(an([...many(10,i=>({verdict:'useful',week:i%2})),...many(6,i=>({week:i%2})),...bad(4,['weak_lyrics'])]));
 assert.equal(under.rated,14);assert.notEqual(under.outcome,'candidate');
 const over=only(an([...many(9,i=>({verdict:'useful',week:i%2})),...many(7,i=>({week:i%2})),...bad(4,['weak_lyrics'])]));
 assert.equal(over.rated,13);assert.equal(over.outcome,'candidate');
});
test('50% rated is checked on the exact fraction, never on the rounded display value',()=>{
 // 99 of 200 = 49.5%: would round to 50% for display, still NOT enough.
 const rows=many(200,i=>({verdict:i<99?'useful':null,week:i%2}));
 const r=only(an(rows));
 assert.deepEqual(r.missing,['ratedShare']);assert.equal(r.outcome,'insufficient_evidence');
 assert.ok(r.progress.ratedShare.have<0.5,'display value is never rounded up');
 assert.equal(r.progress.ratedShare.rated,99);assert.equal(r.progress.ratedShare.of,200);
 assert.deepEqual(only(an(many(200,i=>({verdict:i<100?'useful':null,week:i%2})))).missing,[]);
});
test('only eligible learning data: failed/stale/running, engine off, fallbacks, legacy skills, unlinked results, usage problems are excluded by reason',()=>{
 const rows=[run({effective_status:'failed'}),run({effective_status:'stale'}),run({effective_status:'started'}),run({engine:'off'}),
  run({fallbacks:[{name:'songwriting',why:'missing'}]}),run({source:'legacy-fallback'}),run({source:'legacy-off'}),
  run({result_link_status:'not_persisted'}),run({result_link_status:null}),run({result_link_status:'message_deleted'}),
  run({usage_reconciliation:'mismatch'}),run({usage_status:'write_failed'}),run({usage_status:'pending'}),
  run({effective_status:'failed',usage_reconciliation:'mismatch'})];
 const res=an(rows);
 assert.deepEqual(res.analyses,[]);assert.equal(res.eligibleRuns,0);assert.equal(res.excludedRuns,rows.length);
 const e=res.excluded;
 assert.equal(e.failed,2);assert.equal(e.stale,1);assert.equal(e.running,1);assert.equal(e.engineOff,1);
 assert.equal(e.legacyFallback,1);assert.equal(e.legacySkill,2);assert.equal(e.resultNotLinked,3);
 assert.equal(e.usageMismatch,2,'a run with several problems is counted under each reason');assert.equal(e.usageIncomplete,2);
 // "Needs work" on excluded runs never builds a pattern.
 const noisy=only(an([...many(20,base),...bad(6,['weak_lyrics'],{result_link_status:'link_rejected'})]));
 assert.equal(noisy.needsWork,0);assert.equal(noisy.outcome,'no_change_needed');
});
test('runs without a request key are never assumed to be independent requests',()=>{
 const res=an([...many(19,base),run({req:null,verdict:'useful'}),run({req:'',verdict:'useful',week:1})]);
 assert.equal(res.excluded.noRequestKey,2);
 const r=only(res);assert.equal(r.independentRequests,19);assert.deepEqual(r.missing,['independentRequests']);
});
test('retries are not independent experience: one request counts once, rated by its latest rated run',()=>{
 const req='9'.repeat(64);
 const rows=[...many(19,i=>({verdict:i<10?'useful':null,week:i%2})),
  run({req,verdict:'needs_work',reasons:['weak_lyrics'],day:0}),run({req,verdict:'useful',day:1}),run({req,day:2})];
 const r=only(an(rows));
 assert.equal(r.runs,22);assert.equal(r.independentRequests,20);assert.equal(r.rated,11);assert.equal(r.needsWork,0);
});
test('the SERVED model decides: unknown, mixed or substituted models are not eligible; models are never mixed',()=>{
 const res=an([run({served:[]}),run({served:null}),run({served:['model-a','model-b']}),run({model:'model-a',served:['model-b']}),run({served:['bad model!']})]);
 assert.deepEqual(res.analyses,[]);
 assert.equal(res.excluded.unknownModel,3);assert.equal(res.excluded.mixedModels,1);assert.equal(res.excluded.modelMismatch,1);
 // The served model is the analysis key, even without a requested model.
 const r=an([run({model:null,served:['model-z']}),run({model:'model-a'})]);
 assert.deepEqual(r.analyses.map(a=>a.model).sort(),['model-a','model-z']);
});
test('incompatible runs are never mixed: version, content sha, model and surface are separate analyses',()=>{
 const res=an([run({version:'1.1'}),run({version:'1.2',sha:SHA_NEW}),run({sha:SHA_NEW}),run({model:'model-b'}),run({surface:'delegation'})]);
 assert.equal(res.analyses.length,5);assert.ok(res.analyses.every(a=>a.runs===1));
});
test('candidate only for a recurring reason this skill alone could explain, across distinct briefs',()=>{
 const r=only(an(ready(6,['weak_lyrics'])));
 assert.equal(r.outcome,'candidate');assert.deepEqual(r.candidateReasons,['weak_lyrics']);
 assert.equal(r.reasonCounts.weak_lyrics.attributed,6);assert.equal(r.reasonCounts.weak_lyrics.distinctBriefs,6);
 const same=only(an([...many(16,base),...bad(6,['weak_lyrics'],{brief:'7'.repeat(64)})]));
 assert.equal(same.outcome,'unknown_attribution');assert.deepEqual(same.why,['too_few_distinct_briefs']);
 const unk=only(an([...many(16,base),...bad(6,['weak_lyrics'],{brief:null})]));
 assert.equal(unk.outcome,'unknown_attribution');assert.deepEqual(unk.why,['briefs_unknown']);assert.equal(unk.distinctBriefs,null);
});
test('attribution is a hypothesis: a reason several skills of the run could explain is unknown, never attributed',()=>{
 const both=['songwriting','suno-prompting'];
 const res=an(ready(6,['ignored_brief'],{skills:both}));
 for(const s of both){const a=only(res,s);
  assert.equal(a.outcome,'unknown_attribution',s);assert.deepEqual(a.why,['shared_with_other_skills']);
  assert.equal(a.reasonCounts.ignored_brief.shared,6);assert.equal(a.reasonCounts.ignored_brief.attributed,0)}
});
test('wrong_style alone never makes a candidate: it may be an owner preference',()=>{
 const both=['songwriting','suno-prompting'];
 const style=an(ready(6,['wrong_style'],{skills:both}));
 const s=only(style,'suno-prompting');
 assert.equal(s.outcome,'unknown_attribution');assert.deepEqual(s.why,['possible_owner_preference']);
 assert.equal(s.reasonCounts.wrong_style.attributed,6,'still counted and shown');
 assert.deepEqual(only(style,'songwriting').why,['not_explained_by_skill']);
 // Together with an attributable, non-preference reason it is that reason which can be a candidate.
 const mixed=only(an(ready(6,['wrong_style','incomplete_package'],{skills:['suno-prompting']})),'suno-prompting');
 assert.equal(mixed.outcome,'candidate');assert.deepEqual(mixed.candidateReasons,['incomplete_package']);
 assert.deepEqual(A.PREFERENCE_SENSITIVE,['wrong_style']);
});
test('"other" or no reason never implies anything about the skill; no change needed is a valid result',()=>{
 for(const [reasons,why] of [[['other'],'other_only'],[[],'no_reason']]){
  const r=only(an(ready(6,reasons)));
  assert.equal(r.outcome,'unknown_attribution');assert.deepEqual(r.why,[why]);assert.deepEqual(r.candidateReasons,[]);
 }
 const fine=only(an([...many(18,i=>({verdict:i<12?'useful':null,week:i%2})),run({verdict:'needs_work',reasons:['other']}),
  run({verdict:'needs_work',reasons:['too_long'],week:1})]));
 assert.equal(fine.outcome,'no_change_needed');
});
test('candidates only for the ACTIVE version, active for at least 7 days',()=>{
 // An old version with a clear pattern: evidence kept, never a candidate.
 const old=only(an(ready(6,['weak_lyrics'],{version:'1.0',sha:'0'.repeat(64)})));
 assert.equal(old.active,false);assert.equal(old.outcome,'unknown_attribution');assert.deepEqual(old.why,['not_active_version']);
 // Active version unknown (no catalog given): no candidate.
 const unknown=only(A.analyse({rows:ready(6,['weak_lyrics']),now:NOW}));
 assert.equal(unknown.outcome,'unknown_attribution');assert.deepEqual(unknown.why,['active_version_unknown']);
 // Same sha but the version differs from the active one: not active.
 assert.equal(only(an(ready(6,['weak_lyrics'],{version:'1.2'}))).active,false);
 // Active for 6 days: too early; 7 days: a candidate.
 const at=d=>[{...ACTIVE[0],active_since:new Date(NOW-d*86400000).toISOString()}];
 const six=only(A.analyse({rows:ready(6,['weak_lyrics']),active:at(6),now:NOW}));
 assert.equal(six.outcome,'unknown_attribution');assert.deepEqual(six.why,['active_less_than_7_days']);assert.equal(six.activeDays,6);
 assert.equal(only(A.analyse({rows:ready(6,['weak_lyrics']),active:at(7),now:NOW})).outcome,'candidate');
 const noDate=only(A.analyse({rows:ready(6,['weak_lyrics']),active:[{...ACTIVE[0],active_since:null}],now:NOW}));
 assert.equal(noDate.outcome,'unknown_attribution');assert.deepEqual(noDate.why,['active_since_unknown'],'unknown date is not an old version');
 assert.equal(noDate.active,true);assert.equal(noDate.activeSinceKnown,false);
 assert.deepEqual(A.proposalGate({analysis:noDate,now:NOW}).blockers,['not_a_candidate','active_since_unknown']);
});
test('proposal gate: candidate on the active version, 7 days, 4-week cooldown after a rejection, one per week, none open',()=>{
 const cand=only(an(ready(6,['weak_lyrics'])));
 const P=(o)=>({director_id:'studio-director',skill_name:'songwriting',week:'2026-10-05',status:'superseded',from_content_sha256:SHA_A,...o});
 assert.deepEqual(A.proposalGate({analysis:cand,proposals:[],now:NOW}),{allowed:true,blockers:[]});
 const g=o=>A.proposalGate({analysis:cand,proposals:[P(o)],now:NOW}).blockers;
 assert.deepEqual(g({status:'rejected',cooldown_until:'2026-12-20'}),['cooldown_after_rejection']);
 assert.deepEqual(g({status:'rejected',cooldown_until:'2026-12-01'}),[],'cooldown ends on its date');
 assert.deepEqual(g({status:'rejected',cooldown_until:null}),['cooldown_after_rejection'],'unknown end: still cooling');
 assert.deepEqual(g({status:'rejected',cooldown_until:'2026-12-20',skill_name:'suno-prompting'}),[],'per skill');
 assert.deepEqual(g({week:'2026-11-30',status:'withdrawn'}),['already_proposed_this_week']);
 assert.deepEqual(g({status:'presented'}),['open_proposal']);
 assert.deepEqual(g({status:'approved'}),['open_proposal'],'approved for this version, not deployed yet');
 assert.deepEqual(g({status:'approved',from_content_sha256:'0'.repeat(64)}),[],'an older approved change is not open');
 const old=only(an(ready(6,['weak_lyrics'],{version:'1.0',sha:'0'.repeat(64)})));
 assert.deepEqual(A.proposalGate({analysis:old,now:NOW}).blockers,['not_a_candidate','not_active_version','active_less_than_7_days']);
 assert.equal(A.proposalGate({}).allowed,false);
});
test('privacy and scope: private Directors, evaluation runs and bad rows are excluded; output is aggregates only',()=>{
 const res=an([run({director:'wellbeing-director'}),run({director:'markets-director'}),run({run_purpose:'evaluation'}),run({sha:null}),{run_id:1},null]);
 assert.deepEqual(res.analyses,[]);
 assert.equal(res.excluded.privateDirector,2);assert.equal(res.excluded.evaluationRun,1);assert.equal(res.excluded.unknownVersion,1);assert.equal(res.excluded.badRow,2);
 assert.deepEqual(Object.keys(res.excluded),[...A.EXCLUSIONS]);
 const out=JSON.stringify(an(ready(6,['weak_lyrics'])));
 assert.doesNotMatch(out,/c{56}|d{56}|00000000-0000-4000/,'no fingerprints, request keys or run ids');
});
test('deterministic: the same rows in any order give the same result; weeks follow Amsterdam time',()=>{
 const rows=ready(6,['weak_lyrics']);
 assert.deepEqual(an([...rows].reverse()),an(rows));
 assert.equal(A.weekOf('2026-11-29T23:30:00Z'),'2026-11-30','Sunday 23:30 UTC is already Monday in Amsterdam');
 assert.equal(A.weekOf('2026-11-29T22:30:00Z'),'2026-11-23','22:30 UTC is still Sunday there');
 assert.equal(A.weekOf('nope'),null);
});
test('snapshot rows fit the v4 analysis table (shape only; nothing writes them yet)',()=>{
 const a=only(an(many(3,{verdict:'useful'})));
 const row=A.toSnapshotRow(a,{ownerId:'11111111-1111-4111-8111-111111111111',week:'2026-11-30'});
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v4.sql','utf8');
 const table=sql.slice(sql.indexOf('create table if not exists public.paperworld_skill_analysis_v1'),sql.indexOf('-- ---------- 3. proposals'));
 const cols=[...table.matchAll(/^\s([a-z0-9_]+) (?:uuid|text|integer|date|jsonb|timestamptz)\b/gm)].map(m=>m[1]).filter(c=>!['id','created_at'].includes(c));
 assert.deepEqual(Object.keys(row).sort(),cols.sort());
 assert.match(table,new RegExp("'"+row.outcome+"'"));assert.match(row.analyzer_version,/^[a-z0-9.-]{1,40}$/);
});
test('hypotheses only name real skills and real feedback reasons; "other" is never a hypothesis',()=>{
 const skills=fs.readdirSync(path.join(__dirname,'..','.github','skills'));
 const v3=fs.readFileSync('sql/paperworld_skill_ledger_v3.sql','utf8');
 for(const [skill,reasons] of Object.entries(A.REASON_HYPOTHESES)){
  assert.ok(skills.includes(skill),skill);
  for(const r of reasons){assert.ok(A.REASONS.includes(r)&&v3.includes("'"+r+"'"),r);assert.notEqual(r,'other')}
 }
});
test('the analyzer reads only columns the production facts view really has',()=>{
 const v4=fs.readFileSync('sql/paperworld_skill_ledger_v4.sql','utf8');
 const view=v4.slice(v4.indexOf('create or replace view public.paperworld_skill_run_facts_v1'),v4.indexOf("where r.run_purpose='production';"));
 for(const c of ['run_id','director_id','surface','engine','started_at','effective_status','usage_status','usage_reconciliation','skills','fallbacks',
  'result_link_status','latest_verdict','latest_reasons','run_purpose','brief_fingerprint','request_key_sha256','requested_model','models'])
  assert.match(view,new RegExp('\\b'+c+'\\b'),c);
 assert.doesNotMatch(view,/\bnote\b/,'notes are not in the input');
});
test('pure and inert: no network, no database writes, no model calls, not wired into the server yet',()=>{
 const src=fs.readFileSync('server/skills/signal-analyzer.cjs','utf8').split('\n').filter(l=>!/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
 assert.doesNotMatch(src,/require\(|fetch|https?:|process\.env|createSession|sendAndWait|copilot/i);
 const users=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory())walk(p);else if(/\.(c?js|mjs)$/.test(e.name)&&p!==path.join('server','skills','signal-analyzer.cjs')&&/signal-analyzer/.test(fs.readFileSync(p,'utf8')))users.push(p)}};
 walk('server');walk('js');walk('supabase/functions');
 // V2 PR 4: used only by the read-only Skill Evolution view (no writes, no proposals).
 // V2 PR 5: and by the offline Developer proposal engine (closed by default, not wired).
 // V2 PR 8: and the pure version monitor (thresholds only).
 // L17: the reviewed per-Director evolution registry (Crow's constants) and the pure Luna evidence adapter (thresholds).
 assert.deepEqual(users.sort(),[path.join('server','luna','luna-evidence.cjs'),path.join('server','skills','evolution-registry.cjs'),
  path.join('server','skills','monitoring','version-monitor.cjs'),path.join('server','skills','proposals','proposal-engine.cjs'),path.join('server','skills','skill-evolution-view.cjs')]);
});
