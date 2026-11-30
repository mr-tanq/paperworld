'use strict';
// Skills Engine V2, PR 5: Proposal Engine (Developer-authored; closed by default; synthetic only; no AI, no writes).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const E=require('../server/skills/proposals/proposal-engine.cjs');
const A=require('../server/skills/signal-analyzer.cjs');
const V=require('../server/skills/evals/version-eval.cjs');
const {REPLIES}=require('./golden/crow-eval-replies.cjs');
const NOW=Date.parse('2026-12-02T12:00:00Z');
const ACTIVE_SHA=V.checkCandidate({candidateRoot:'.github/skills',skill:'songwriting'}).old.contentSha256;
const GUIDE18='When asked to WRITE, CREATE, FINISH or REVISE song text, give the usable song rather than only concept notes.';
const tmp=[];test.after(()=>{for(const d of tmp)fs.rmSync(d,{recursive:true,force:true})});
function candidate(edit=t=>t.replace('version: "1.1"','version: "1.2"').replace(GUIDE18,GUIDE18+'\nKeep each verse to at most eight sung lines, with one clear image per line.')){
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'pw-prop-'));tmp.push(d);fs.cpSync('.github/skills',d,{recursive:true});
 const f=path.join(d,'songwriting','SKILL.md');fs.writeFileSync(f,edit(fs.readFileSync(f,'utf8')));return d;
}
// Synthetic production runs -> one real Signal Analyzer analysis (a candidate on the active version).
let seq=0;
function run({verdict=null,reasons=[],week=0}={}){
 const n=++seq;
 return {run_id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),director_id:'studio-director',surface:'chat',engine:'on',
  started_at:new Date(Date.UTC(2026,10,2+week*7,12)+n*1000).toISOString(),effective_status:'succeeded',usage_status:'recorded',
  usage_reconciliation:'match',result_link_status:'linked',skills:[{name:'songwriting',version:'1.1',contentSha256:ACTIVE_SHA,source:'skill'}],
  fallbacks:[],latest_verdict:verdict,latest_reasons:reasons,run_purpose:'production',brief_fingerprint:String(n).padStart(8,'0')+'c'.repeat(56),
  request_key_sha256:String(n).padStart(8,'0')+'d'.repeat(56),requested_model:'model-a',models:['model-a']};
}
function analysis({bad=6,reasons=['weak_lyrics'],since='2026-10-01T00:00:00Z'}={}){
 const rows=[...Array.from({length:16},(_,i)=>run({verdict:i<10?'useful':null,week:i%2})),...Array.from({length:bad},(_,i)=>run({verdict:'needs_work',reasons,week:i%2}))];
 const res=A.analyse({rows,now:NOW,active:[{director_id:'studio-director',skill_name:'songwriting',skill_version:'1.1',content_sha256:ACTIVE_SHA,active_since:since}]});
 const a=res.analyses[0];
 // The shape the Skill Evolution view returns (director/skill are request context there).
 const {director_id,skill_name,...view}=a;return {...view,dataComplete:true};
}
const base=(o={})=>({enabled:true,directorId:'studio-director',skill:'songwriting',now:NOW,analysis:analysis(),proposals:[],candidateRoot:candidate(),
 weakness:{reason:'weak_lyrics',hypothesis:'Οι στίχοι γίνονται μακροσκελείς και γενικόλογοι· ένα σαφές όριο στους στίχους ανά κουπλέ θα τους σφίξει.'},
 expected:{targetAtMost:2,text:'Λιγότερες αξιολογήσεις «Αδύναμοι στίχοι» στην επόμενη συλλογή, χωρίς περισσότερα «Μη πλήρες πακέτο».'},
 risks:[{risk:'Πιο σύντομα κουπλέ μπορεί να κόψουν την αφήγηση.',mitigation:'Το όριο αφορά γραμμές, όχι ιδέες· η A/B θα το δείξει.'}],...o});
test('closed by default: nothing runs without the switch AND an explicit enabled:true',()=>{
 assert.deepEqual(E.buildProposal({...base(),enabled:undefined}),{ok:false,problems:['proposals_disabled']});
 assert.deepEqual(E.buildProposal({}),{ok:false,problems:['proposals_disabled']});
 assert.equal(E.isEnabled({}),false);assert.equal(E.isEnabled({PAPERWORLD_SKILL_PROPOSALS:'true'}),false);assert.equal(E.isEnabled({PAPERWORLD_SKILL_PROPOSALS:'on'}),true);
 const env={...process.env};delete env.PAPERWORLD_SKILL_PROPOSALS;
 const r=spawnSync(process.execPath,['scripts/skill-proposal.cjs','x.json'],{env,encoding:'utf8'});
 assert.equal(r.status,2);assert.match(r.stderr,/proposals_disabled/);
});
test('a complete Developer-authored proposal: weakness + evidence, active version + hash, diff, evaluation, expectation, risks, rollback',()=>{
 const r=E.buildProposal(base());
 assert.deepEqual(r.problems,[]);assert.equal(r.ok,true);
 const p=r.proposal;
 assert.equal(p.author,'developer');assert.equal(p.status,'draft');assert.equal(p.week,'2026-11-30');
 assert.deepEqual(p.weakness.reason,'weak_lyrics');assert.equal(p.weakness.category,'skill_weakness');
 assert.deepEqual({c:p.evidence.attributed,of:p.evidence.rated,req:p.evidence.independentRequests,w:p.evidence.distinctWeeks,b:p.evidence.distinctBriefs},{c:6,of:16,req:22,w:2,b:6});
 assert.deepEqual(p.active,{version:'1.1',contentSha256:ACTIVE_SHA,activeDays:62});
 assert.equal(p.candidate.version,'1.2');assert.notEqual(p.candidate.contentSha256,ACTIVE_SHA);assert.equal(p.candidate.segment,'guide-18');
 assert.match(p.candidate.diff,/^--- songwriting v1\.1 \(guide-18\)\n\+\+\+ songwriting v1\.2 \(guide-18\)\n/);
 assert.match(p.candidate.diff,/\n\+Keep each verse to at most eight sung lines/);assert.equal(p.candidate.lines,1);
 assert.equal(p.evaluation.candidateChecks,'passed');assert.equal(p.evaluation.status,'static_checks_only');assert.equal(p.evaluation.next,'owner_blind_ab');
 assert.deepEqual({k:p.expected.kind,b:p.expected.baseline,t:p.expected.targetAtMost},{k:'hypothesis',b:{count:6,of:16},t:2});
 assert.equal(p.risks.length,E.STANDARD_RISKS.length+1,'standard risks always included');
 assert.deepEqual(p.rollback.historyEvent,{event:'rolled_back',version:'1.1',content_sha256:ACTIVE_SHA,previous_version:'1.2',previous_content_sha256:p.candidate.contentSha256});
 // The document: aggregate numbers only — no fingerprints, request keys, run ids or notes.
 assert.match(r.document,/«Αδύναμοι στίχοι» σε 6 από 16 αξιολογημένα αιτήματα/);assert.match(r.document,/```diff/);
 assert.doesNotMatch(r.document+JSON.stringify(r.row),/c{56}|d{56}|00000000-0000-4000|brief_fingerprint|request_key|σημείωσ/i);
});
test('the row fits the v4 proposals table: skill layer, skill weakness, draft, aggregate evidence',()=>{
 const {row}=E.buildProposal(base());
 const v4=fs.readFileSync('sql/paperworld_skill_ledger_v4.sql','utf8');
 const table=v4.slice(v4.indexOf('create table if not exists public.paperworld_skill_proposals_v1'),v4.indexOf('-- ---------- 4. evaluations'));
 const cols=[...table.matchAll(/^\s([a-z0-9_]+) (?:uuid|text|integer|date|jsonb|timestamptz)\b/gm)].map(m=>m[1])
  .filter(c=>!['id','owner_id','created_at','owner_category','owner_decided_at','cooldown_until','pr_number'].includes(c));
 assert.deepEqual(Object.keys(row).sort(),cols.sort());
 assert.equal(row.target_layer,'skill');assert.equal(row.category,'skill_weakness');assert.equal(row.status,'draft');
 assert.match(row.diff_sha256,/^[0-9a-f]{64}$/);assert.ok(Object.values(row.evidence).every(v=>typeof v!=='string'||v.length<60));
});
test('evidence must be complete, a candidate, on the active version, and above EVERY threshold (re-checked from the counts)',()=>{
 const P=o=>E.buildProposal(base(o)).problems;
 assert.ok(P({analysis:{...analysis(),dataComplete:false}}).includes('data_incomplete'));
 const few=analysis({bad:2});assert.ok(P({analysis:few}).includes('not_a_candidate'));
 // A tampered analysis that claims "candidate" with too little behind it is still refused.
 const a=analysis();
 for(const [o,code] of [[{independentRequests:19},'threshold:independent_requests'],[{rated:9},'threshold:rated'],[{rated:10,independentRequests:21},'threshold:rated_share'],
  [{distinctWeeks:1},'threshold:weeks'],[{reasonCounts:{weak_lyrics:{...a.reasonCounts.weak_lyrics,attributed:3}}},'threshold:pattern'],
  [{reasonCounts:{weak_lyrics:{...a.reasonCounts.weak_lyrics,attributed:4}}},'threshold:pattern'],
  [{reasonCounts:{weak_lyrics:{...a.reasonCounts.weak_lyrics,distinctBriefs:2}}},'threshold:distinct_briefs'],
  [{reasonCounts:{weak_lyrics:{...a.reasonCounts.weak_lyrics,distinctBriefs:null}}},'threshold:distinct_briefs'],
  [{reasonCounts:{weak_lyrics:{...a.reasonCounts.weak_lyrics,shared:6}}},'attribution_shared']])
  assert.ok(P({analysis:{...a,...o}}).includes(code),code+' '+JSON.stringify(o));
 assert.ok(P({analysis:{...a,active:false}}).includes('not_active_version'));
 assert.ok(P({analysis:{...a,content_sha256:'0'.repeat(64)}}).includes('analysis_not_on_active_version'));
 assert.ok(P({analysis:{...a,activeDays:null}}).includes('active_since_unknown'));
 assert.ok(P({analysis:{...a,activeDays:6}}).includes('active_less_than_7_days'));
 assert.ok(P({analysis:null}).includes('no_analysis'));
});
test('only a skill weakness: the reason must be the analysis\'s, explained by this skill, never a preference or "other"',()=>{
 const P=o=>E.buildProposal(base(o)).problems;
 assert.ok(P({weakness:{reason:'too_long',hypothesis:'Πολύ μεγάλα κομμάτια.'}}).includes('reason_not_a_candidate_reason'));
 for(const reason of ['wrong_style','other']){const p=P({weakness:{reason,hypothesis:'Κάτι.'},analysis:{...analysis(),candidateReasons:[reason]}});
  assert.ok(p.includes('reason_not_a_skill_weakness'),reason)}
 assert.ok(P({weakness:{reason:'wrong_style',hypothesis:'x y z'},analysis:{...analysis(),candidateReasons:['wrong_style']}}).includes('reason_not_explained_by_skill'));
});
test('cooldowns and frequency: 4 weeks after a rejection, one per skill per week, none open',()=>{
 const P=proposals=>E.buildProposal(base({proposals})).problems;
 const X=o=>({director_id:'studio-director',skill_name:'songwriting',week:'2026-10-05',status:'superseded',from_content_sha256:ACTIVE_SHA,...o});
 assert.ok(P([X({status:'rejected',cooldown_until:'2026-12-20'})]).includes('cooldown_after_rejection'));
 assert.deepEqual(P([X({status:'rejected',cooldown_until:'2026-12-02'})]),[],'cooldown ends on its date');
 assert.ok(P([X({week:'2026-11-30',status:'withdrawn'})]).includes('already_proposed_this_week'));
 assert.ok(P([X({status:'presented'})]).includes('open_proposal'));
 assert.ok(P([X({status:'approved'})]).includes('open_proposal'));
 assert.deepEqual(P([X({status:'rejected',cooldown_until:'2026-12-20',skill_name:'suno-prompting'})]),[],'per skill');
});
test('the candidate must pass the Evaluation Framework: one segment, <= 5 lines, other layers untouched, privacy, version bump',()=>{
 const bump=t=>t.replace('version: "1.1"','version: "1.2"');
 const P=edit=>E.buildProposal(base({candidateRoot:candidate(edit)})).problems;
 assert.ok(P(t=>t.replace(GUIDE18,GUIDE18+' Shorter verses.')).includes('candidate:version_not_increased'));
 assert.ok(P(t=>bump(t).replace(GUIDE18,GUIDE18+'\n'+Array.from({length:6},(_,i)=>'Rule '+i+'.').join('\n'))).includes('candidate:too_many_lines_changed'));
 assert.ok(P(t=>bump(t).replace(GUIDE18,GUIDE18+' One.').replace('answer normally;','answer plainly;')).includes('candidate:too_many_segments_changed'));
 assert.ok(P(t=>bump(t).replace(GUIDE18,GUIDE18+' Ask test@example.com.')).includes('candidate:privacy:personal_pattern:email'));
 assert.ok(P(t=>bump(t).replace(GUIDE18,GUIDE18+' The owner prefers minor keys.')).includes('candidate:authority_or_layer_language'));
 assert.ok(P(t=>t).includes('candidate:no_content_change'));
});
test('privacy of the Developer\'s text (it goes into a public PR): no personal data, hashes, ids, links, private sources or owner text',()=>{
 const H=hypothesis=>E.buildProposal(base({weakness:{reason:'weak_lyrics',hypothesis}})).problems;
 const ownerLine=Object.values(require('../server/owner-defaults/crow.cjs').SEGMENTS).flat().find(l=>l.trim().length>=20).trim();
 for(const [text,code] of [['Γράψε στο owner@example.com','hypothesis:personal_pattern:email'],['Κάτι '+'a'.repeat(64),'hypothesis:hash_or_fingerprint'],
  ['run 11111111-1111-4111-8111-111111111111','hypothesis:identifier'],['δες https://example.com','hypothesis:link'],
  ['Όπως λέει η σημείωσή σου','hypothesis:private_source_reference'],['From the feedback note','hypothesis:private_source_reference'],
  [ownerLine,'hypothesis:project_or_owner_text'],['x'.repeat(401),'hypothesis:too_long'],['','hypothesis:missing']])
  assert.ok(H(text).includes(code),code);
 assert.ok(E.buildProposal(base({risks:[{risk:'call +30 210 123 4567',mitigation:'ok'}]})).problems.includes('risk1:personal_pattern:phone'));
 assert.ok(E.buildProposal(base({risks:[{risk:'ok risk',mitigation:''}]})).problems.includes('mitigation1:missing'));
 assert.ok(E.buildProposal(base({risks:Array.from({length:7},()=>({risk:'r',mitigation:'m'}))})).problems.includes('risks:invalid'));
});
test('expected improvement is a hypothesis below the real baseline count',()=>{
 const P=expected=>E.buildProposal(base({expected})).problems;
 assert.ok(P({targetAtMost:6,text:'Ίδιο.'}).includes('expected:not_below_baseline'));
 assert.ok(P({targetAtMost:-1,text:'x'}).includes('expected:not_below_baseline'));
 assert.ok(P({targetAtMost:2.5,text:'x'}).includes('expected:not_below_baseline'));
 assert.ok(P({targetAtMost:2,text:''}).includes('expected:missing'));
});
test('with synthetic replies the deterministic comparison must be eligible; a regression or persistent failure blocks',()=>{
 const ok=E.buildProposal(base({replies:{old:REPLIES,new:REPLIES}}));
 assert.equal(ok.ok,true);assert.equal(ok.proposal.evaluation.status,'deterministic_checks_passed');
 assert.equal(ok.proposal.evaluation.replyComparison.release,'eligible_for_release');
 const broken={...REPLIES,'en-night-ferry':REPLIES['en-night-ferry'].replace(/\n\[End\]$/,'')};
 assert.ok(E.buildProposal(base({replies:{old:REPLIES,new:broken}})).problems.includes('evaluation:regression'));
 assert.ok(E.buildProposal(base({replies:{old:broken,new:broken}})).problems.includes('evaluation:persistent_required_failures'));
 const {['en-general-week']:_,...partial}=REPLIES;
 assert.ok(E.buildProposal(base({replies:{old:REPLIES,new:partial}})).problems.includes('evaluation:missing_replies'));
});
test('Crow only; Dave, Mike and the others are refused',()=>{
 for(const d of ['wellbeing-director','markets-director','listening-director','shop-director'])
  assert.ok(E.buildProposal(base({directorId:d})).problems.includes('not_in_v2_pilot'),d);
});
test('the segment diff is exact and minimal',()=>{
 assert.deepEqual(E.segmentDiff(['a','b','c'],['a','x','c','d']),[' a','-b','+x',' c','+d']);
 assert.deepEqual(E.segmentDiff(['a'],['a']),[' a']);
});
test('inert: no network, model, Suno, database or file writes; nothing in the running server uses it; skills unchanged',()=>{
 const src=fs.readFileSync('server/skills/proposals/proposal-engine.cjs','utf8').split('\n').filter(l=>!/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
 assert.doesNotMatch(src,/fetch\(|https?:\/\/(?!\|)|process\.env|createSession|sendAndWait|copilot|writeFile|appendFile|mkdir|rmSync|unlink|child_process|\/rpc\/|service_role/i);
 const users=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){if(p!==path.join('server','skills','proposals'))walk(p);continue}
  if(/\.(c?js|mjs)$/.test(e.name)&&/proposal-engine/.test(fs.readFileSync(p,'utf8')))users.push(p)}};
 walk('server');walk('js');walk('supabase/functions');
 assert.deepEqual(users,[],'only the offline Developer script uses it');
 assert.deepEqual(V.checkCandidate({candidateRoot:'.github/skills',skill:'songwriting'}).problems.sort(),['no_content_change','version_not_increased'],'the active skill is untouched');
});
test('the Developer script works offline only when switched on, and prints the document and row',()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'pw-spec-'));tmp.push(d);
 const b=base();
 fs.writeFileSync(path.join(d,'spec.json'),JSON.stringify({directorId:b.directorId,skill:b.skill,candidateRoot:b.candidateRoot,analysis:b.analysis,
  proposals:[],weakness:b.weakness,expected:b.expected,risks:b.risks}));
 // The script uses the real clock: the synthetic analysis is still a candidate (active since October).
 const r=spawnSync(process.execPath,['scripts/skill-proposal.cjs',path.join(d,'spec.json')],{env:{...process.env,PAPERWORLD_SKILL_PROPOSALS:'on'},encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/# Πρόταση βελτίωσης: songwriting v1\.1 → v1\.2/);assert.match(r.stdout,/<!-- row -->\n\{/);
});
