'use strict';
// Skills Engine V2, PR 2: Signal Analyzer (pure, deterministic; synthetic rows only; no AI, no writes).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const A=require('../server/skills/signal-analyzer.cjs');
const SHA_A='a'.repeat(64),SHA_B='b'.repeat(64);
const hex=(n,c='f')=>String(n).padStart(8,'0').replace(/[^0-9a-f]/g,'0')+c.repeat(56);
let seq=0;
// One production run with one or more skills -> its skill facts rows.
function run({skills=['songwriting'],verdict=null,reasons=[],week=0,day=0,brief=undefined,req=undefined,model='model-a',surface='chat',
 version='1.1',sha=SHA_A,director='studio-director'}={}){
 const n=++seq,id='00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const started=new Date(Date.UTC(2026,10,2+week*7+day,12)).toISOString();// Mondays from 2 Nov 2026
 return skills.map(s=>({run_id:id,director_id:director,surface,started_at:started,effective_status:'succeeded',skill_name:s,
  skill_version:s==='songwriting'?version:'1.0',content_sha256:s==='songwriting'?sha:SHA_B,skill_count:skills.length,
  associated_run_verdict:verdict,associated_run_reasons:reasons,brief_fingerprint:brief===undefined?hex(n,'c'):brief,
  request_key_sha256:req===undefined?hex(n,'d'):req,requested_model:model}));
}
const many=(k,o)=>Array.from({length:k},(_,i)=>run(typeof o==='function'?o(i):o)).flat();
const only=(res,skill='songwriting')=>{const x=res.analyses.filter(a=>a.skill_name===skill);assert.equal(x.length,1);return x[0]};
test('collection mode: no runs, or too few, is "insufficient evidence" with honest progress',()=>{
 const empty=A.analyse({rows:[]});
 assert.deepEqual(empty.analyses,[]);
 const r=only(A.analyse({rows:many(12,i=>({verdict:i<5?'useful':null,week:i%2}))}));
 assert.equal(r.outcome,'insufficient_evidence');
 assert.deepEqual(r.progress.independentRequests,{have:12,need:20});
 assert.deepEqual(r.progress.rated,{have:5,need:10});
 assert.deepEqual(r.progress.weeks,{have:2,need:2});
 assert.deepEqual(r.missing.sort(),['independentRequests','rated','ratedShare']);
});
test('thresholds: 20 independent requests, 10 rated, at least 50% rated, 2 weeks — all required',()=>{
 const ok=i=>({verdict:i<10?'useful':null,week:i%2});
 assert.equal(only(A.analyse({rows:many(20,ok)})).outcome,'no_change_needed');
 assert.equal(only(A.analyse({rows:many(21,ok)})).missing.join(),'ratedShare','10 of 21 rated is under 50%');
 assert.equal(only(A.analyse({rows:many(20,i=>({verdict:i<10?'useful':null,week:0}))})).missing.join(),'weeks');
 assert.equal(only(A.analyse({rows:many(20,i=>({verdict:i<9?'useful':null,week:i%2}))})).missing.sort().join(),'rated,ratedShare');
});
test('retries are not independent experience: one request counts once, rated by its latest rated run',()=>{
 const req='9'.repeat(64);
 const rows=[...many(19,i=>({verdict:i<10?'useful':null,week:i%2})),
  ...run({req,verdict:'needs_work',reasons:['weak_lyrics'],day:0}),...run({req,verdict:'useful',day:1}),...run({req,day:2})];
 const r=only(A.analyse({rows}));
 assert.equal(r.runs,22);assert.equal(r.independentRequests,20);assert.equal(r.rated,11);
 assert.equal(r.needsWork,0,'the later "useful" rating of the retry is the request\'s rating');
});
test('incompatible runs are never mixed: version, content sha, model and surface are separate analyses',()=>{
 const rows=[...run({version:'1.1'}),...run({version:'1.2',sha:'e'.repeat(64)}),...run({sha:'e'.repeat(64)}),
  ...run({model:'model-b'}),...run({surface:'delegation'})];
 const res=A.analyse({rows});
 assert.equal(res.analyses.length,5);
 assert.ok(res.analyses.every(a=>a.runs===1));
});
test('candidate only for a recurring reason this skill alone could explain, across distinct briefs',()=>{
 const base=i=>({verdict:i<12?'useful':null,week:i%2});
 const bad=(k,o={})=>many(k,i=>({verdict:'needs_work',reasons:['weak_lyrics'],week:i%2,...o}));
 const r=only(A.analyse({rows:[...many(16,base),...bad(4)]}));
 assert.equal(r.outcome,'candidate');assert.deepEqual(r.candidateReasons,['weak_lyrics']);
 assert.equal(r.reasonCounts.weak_lyrics.attributed,4);assert.equal(r.reasonCounts.weak_lyrics.distinctBriefs,4);
 // The same brief asked again and again is one brief, not a pattern.
 const same=only(A.analyse({rows:[...many(16,base),...bad(4,{brief:'7'.repeat(64)})]}));
 assert.equal(same.outcome,'unknown_attribution');assert.deepEqual(same.why,['too_few_distinct_briefs']);
 // Without fingerprints (no salt on the server) briefs are unknown, never assumed distinct.
 const unk=only(A.analyse({rows:[...many(16,base),...bad(4,{brief:null})]}));
 assert.equal(unk.outcome,'unknown_attribution');assert.deepEqual(unk.why,['briefs_unknown']);assert.equal(unk.distinctBriefs,null);
});
test('attribution is a hypothesis: a reason shared by several skills of the run is unknown, never attributed',()=>{
 const both=['songwriting','suno-prompting'];
 const rows=[...many(16,i=>({skills:both,verdict:i<12?'useful':null,week:i%2})),
  ...many(4,i=>({skills:both,verdict:'needs_work',reasons:['ignored_brief'],week:i%2}))];
 const res=A.analyse({rows});
 for(const s of both){const a=only(res,s);
  assert.equal(a.outcome,'unknown_attribution',s);assert.deepEqual(a.why,['shared_with_other_skills']);
  assert.equal(a.reasonCounts.ignored_brief.shared,4);assert.equal(a.reasonCounts.ignored_brief.attributed,0)}
 // wrong_style is only suno-prompting's hypothesis: it can be attributed to it, never to songwriting.
 const style=A.analyse({rows:[...many(16,i=>({skills:both,verdict:i<12?'useful':null,week:i%2})),
  ...many(4,i=>({skills:both,verdict:'needs_work',reasons:['wrong_style'],week:i%2}))]});
 assert.equal(only(style,'suno-prompting').outcome,'candidate');
 assert.equal(only(style,'songwriting').outcome,'unknown_attribution');
 assert.deepEqual(only(style,'songwriting').why,['not_explained_by_skill']);
});
test('"other" or no reason never implies anything about the skill',()=>{
 const base=i=>({verdict:i<12?'useful':null,week:i%2});
 for(const [reasons,why] of [[['other'],'other_only'],[[],'no_reason']]){
  const r=only(A.analyse({rows:[...many(16,base),...many(6,i=>({verdict:'needs_work',reasons,week:i%2}))]}));
  assert.equal(r.outcome,'unknown_attribution');assert.deepEqual(r.why,[why]);assert.deepEqual(r.candidateReasons,[]);
 }
 // A few scattered complaints with enough praise: no change needed (never a mandatory proposal).
 const fine=only(A.analyse({rows:[...many(18,base),...run({verdict:'needs_work',reasons:['other']}),...run({verdict:'needs_work',reasons:['too_long'],week:1})]}));
 assert.equal(fine.outcome,'no_change_needed');
});
test('privacy and scope: private Directors, evaluation runs and unknown versions/models are excluded, never guessed',()=>{
 const rows=[...run({director:'wellbeing-director'}),...run({director:'markets-director'}),
  ...run().map(r=>({...r,run_purpose:'evaluation'})),...run({sha:null}),...run({model:null}),{run_id:1},null];
 const res=A.analyse({rows});
 assert.deepEqual(res.analyses,[]);
 assert.deepEqual(res.excluded,{privateDirector:2,evaluationRun:1,unknownVersion:1,unknownModel:1,badRow:2});
 // Output holds aggregates only: no fingerprints, request keys, run ids or text.
 const out=JSON.stringify(A.analyse({rows:many(5,{verdict:'needs_work',reasons:['weak_lyrics']})}));
 assert.doesNotMatch(out,/c{56}|d{56}|00000000-0000-4000/);
});
test('deterministic: the same rows in any order give the same result; weeks follow Amsterdam time',()=>{
 const rows=[...many(16,i=>({verdict:i<12?'useful':null,week:i%2})),...many(4,i=>({verdict:'needs_work',reasons:['weak_lyrics'],week:i%2}))];
 assert.deepEqual(A.analyse({rows:[...rows].reverse()}),A.analyse({rows}));
 assert.equal(A.weekOf('2026-11-29T23:30:00Z'),'2026-11-30','Sunday 23:30 UTC is already Monday in Amsterdam');
 assert.equal(A.weekOf('2026-11-29T22:30:00Z'),'2026-11-23','22:30 UTC is still Sunday there');
 assert.equal(A.weekOf('nope'),null);
});
test('snapshot rows fit public.paperworld_skill_analysis_v1 (shape only; nothing writes them yet)',()=>{
 const a=only(A.analyse({rows:many(3,{verdict:'useful'})}));
 const row=A.toSnapshotRow(a,{ownerId:'11111111-1111-4111-8111-111111111111',week:'2026-11-30'});
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v4.sql','utf8');
 const table=sql.slice(sql.indexOf('create table if not exists public.paperworld_skill_analysis_v1'),sql.indexOf('-- ---------- 3. proposals'));
 const cols=[...table.matchAll(/^\s([a-z0-9_]+) (?:uuid|text|integer|date|jsonb|timestamptz)\b/gm)].map(m=>m[1]).filter(c=>!['id','created_at'].includes(c));
 assert.deepEqual(Object.keys(row).sort(),cols.sort());
 assert.match(table,new RegExp("'"+row.outcome+"'"));assert.match(row.analyzer_version,/^[a-z0-9.-]{1,40}$/);
 assert.deepEqual(Object.keys(row.reason_counts),[]);
});
test('hypotheses only name real skills and real feedback reasons; "other" is never a hypothesis',()=>{
 const skills=fs.readdirSync(path.join(__dirname,'..','.github','skills'));
 const v3=fs.readFileSync('sql/paperworld_skill_ledger_v3.sql','utf8');
 for(const [skill,reasons] of Object.entries(A.REASON_HYPOTHESES)){
  assert.ok(skills.includes(skill),skill);
  for(const r of reasons){assert.ok(A.REASONS.includes(r)&&v3.includes("'"+r+"'"),r);assert.notEqual(r,'other')}
 }
 assert.deepEqual([...A.REASONS].sort(),['ignored_brief','incomplete_package','other','too_long','weak_lyrics','wrong_style']);
});
test('pure and inert: no network, no database writes, no model calls, not wired into the server yet',()=>{
 const src=fs.readFileSync('server/skills/signal-analyzer.cjs','utf8').split('\n').filter(l=>!/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
 assert.doesNotMatch(src,/require\(|fetch|https?:|process\.env|createSession|sendAndWait|copilot/i);
 const users=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory())walk(p);else if(/\.(c?js|mjs)$/.test(e.name)&&p!==path.join('server','skills','signal-analyzer.cjs')&&/signal-analyzer/.test(fs.readFileSync(p,'utf8')))users.push(p)}};
 walk('server');walk('js');walk('supabase/functions');
 assert.deepEqual(users,[]);
});
