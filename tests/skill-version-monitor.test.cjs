'use strict';
// Skills Engine V2, PR 8: monitoring a deployed version against the previous one, and rollback PROPOSALS
// (never automatic). Synthetic data only; no AI; no network; the golden prompts are untouched.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {compareVersions,rollbackEvidence,RULES,POINTS}=require('../server/skills/monitoring/version-monitor.cjs');
const {makeSkillEvolution}=require('../server/skills/skill-evolution-view.cjs');
const {makeMonitorObserve,MIN_INTERVAL_MS}=require('../server/skills/monitoring/monitor-observe.cjs');
const {check}=require('../scripts/skill-rollback-check.cjs');
const SPROP=require('../js/skill-proposals.js'),SP=require('../js/skill-passport.js');
const ORIGIN='https://mr-tanq.github.io',BEARER='Bearer owner.jwt.token1234';
const NEW='a'.repeat(64),OLD='0'.repeat(64),OTHER='e'.repeat(64);
const PROPOSAL='11111111-2222-4333-8444-555555555555';
const NOW=Date.parse('2026-12-01T12:00:00Z');

// ---------- pure comparison ----------
// The Proposal Engine's metric: the reason's ATTRIBUTED count over rated (shared / unexplained do not count).
const RC=(attributed,needsWork=attributed)=>({weak_lyrics:{needsWork,attributed,shared:needsWork-attributed,unexplained:0}});
const A=(o={})=>({skill_version:'1.1',content_sha256:NEW,model:'model-a',surface:'chat',dataComplete:true,missing:[],
 independentRequests:30,rated:20,needsWork:4,reasonCounts:RC(2),...o});
const P=(o={})=>A({skill_version:'1.0',content_sha256:OLD,...o});
const cmp=(analyses,reason='weak_lyrics')=>compareVersions({analyses,current:{sha:NEW},previous:{sha:OLD},reason});
test('minimum sample on BOTH sides before any conclusion',()=>{
 for(const small of [{independentRequests:19},{rated:9},{rated:14,independentRequests:30},{missing:['weeks']},{dataComplete:false},{dataComplete:undefined}]){
  assert.equal(cmp([A({...small,needsWork:9}),P()])[0].state,'collecting','current '+JSON.stringify(small));
  assert.equal(cmp([A({needsWork:9}),P(small)])[0].state,'collecting','previous '+JSON.stringify(small));
 }
 const r=cmp([A({needsWork:9})])[0];assert.equal(r.state,'collecting');assert.equal(r.previous,null,'no previous data: collecting, never a verdict');
 assert.equal(r.delta,null);
 assert.equal(cmp([A({rated:15,independentRequests:30}),P({rated:15,independentRequests:30})])[0].state,'no_clear_change','exactly 50% rated is enough');
});
test('the targeted reason uses the Proposal Engine metric (attributed), not every needs-work mention',()=>{
 // The same reason rose only as SHARED with other skills: not the skill's own, so not a regression by itself.
 assert.equal(cmp([A({reasonCounts:RC(2,5)}),P({reasonCounts:RC(2,2)})])[0].state,'no_clear_change');
 assert.equal(cmp([A({reasonCounts:RC(3,3)}),P()])[0].state,'regression','attributed rose');
 const r=cmp([A({reasonCounts:RC(3,6)}),P()])[0];assert.equal(r.current.reasonAttributed,3);assert.equal(r.current.reasonShare,3/20);
 assert.equal(RULES.metric,'reason_share_of_comparable_rated_independent_requests');
});
test('exact decisions (integers): +15 points exactly is a regression, +5 points exactly is material',()=>{
 const r=cmp([A({needsWork:7}),P({needsWork:4})])[0];// 35% vs 20%: 0.35-0.2 is 0.1499999... in floating point
 assert.equal(0.35-0.2<0.15,true,'the floating-point trap is real');
 assert.equal(r.state,'regression');assert.equal(r.delta.needsWorkShare,0.15);
 assert.equal(cmp([A({needsWork:6}),P({needsWork:4})])[0].state,'no_clear_change','+10 points alone is not a regression');
 // Different denominators: 8/23 vs 4/20 = +14.78 points (rounds to 0.148): not a regression; 9/26 = +14.6.
 assert.equal(cmp([A({needsWork:8,rated:23}),P()])[0].state,'no_clear_change');
 // 0.2 -> 0.25 is exactly +5: NOT an improvement (needs-work must worsen by LESS than 5 points).
 assert.equal(cmp([A({needsWork:5,reasonCounts:RC(0)}),P()])[0].state,'no_clear_change');
 assert.equal(cmp([A({needsWork:5,rated:21,reasonCounts:RC(0)}),P()])[0].state,'improved','+3.8 points with the reason down');
 assert.equal(cmp([A({reasonCounts:RC(0)}),P()])[0].state,'improved');
 assert.deepEqual(POINTS,{regression:15,material:5});
});
test('no targeted reason: nothing is decided (fail-closed)',()=>{
 for(const reason of [null,undefined,''])assert.equal(compareVersions({analyses:[A({needsWork:12}),P()],current:{sha:NEW},previous:{sha:OLD},reason})[0].state,'reason_unknown');
});
test('only comparable data: same model and surface, each side by its exact content hash',()=>{
 const rows=cmp([A({needsWork:9}),P({model:'model-b'}),P({surface:'delegation'}),P({content_sha256:OTHER}),A({model:'model-b',surface:'chat'})]);
 assert.deepEqual(rows.map(r=>r.model+'|'+r.surface),['model-a|chat','model-b|chat']);
 assert.equal(rows[0].state,'collecting','the previous data is on another model/surface/hash');
 assert.equal(rows[1].previous.contentSha256,OLD);
});
test('rollback evidence: one epoch, aggregates only, possible cause (not proof)',()=>{
 const e=rollbackEvidence(cmp([A({needsWork:9}),P()])[0],{deployedSeq:2,epochs:{current:{from:'2026-10-01T00:00:00Z',to:null}}});
 assert.equal(e.state,'regression');assert.equal(e.complete,true);assert.equal(e.deployedSeq,2);assert.equal(e.causality,'possible_cause_not_proven');
 assert.equal(e.current.contentSha256,NEW);assert.equal(e.previous.contentSha256,OLD);
 assert.deepEqual(Object.keys(e.current).sort(),['contentSha256','independentRequests','needsWork','rated','reasonAttributed','version'],'aggregates only: no text, no ids');
});

// ---------- the evolution view: monitoring per deployment epoch ----------
let n=0;
function run({day,sha,version,verdict,reasons=[]}){
 const i=++n;
 return {run_id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),director_id:'studio-director',surface:'chat',engine:'on',
  started_at:new Date(Date.UTC(2026,8,1)+day*86400000+i*1000).toISOString(),effective_status:'succeeded',usage_status:'recorded',usage_reconciliation:'match',
  skills:[{name:'songwriting',version,contentSha256:sha,source:'skill'}],fallbacks:[],result_link_status:'linked',latest_verdict:verdict,latest_reasons:reasons,
  run_purpose:'production',brief_fingerprint:String(i).padStart(8,'0')+'c'.repeat(56),request_key_sha256:String(i).padStart(8,'0')+'d'.repeat(56),
  requested_model:'model-a',models:['model-a']};
}
// 24 requests over 24 days, 20 rated, `bad` of them needing work for weak lyrics.
const side=(sha,version,start,bad)=>Array.from({length:24},(_,i)=>run({day:start+i,sha,version,verdict:i<20?(i<bad?'needs_work':'useful'):null,reasons:i<bad?['weak_lyrics']:[]}));
const H=(seq,event,sha,version,at,o={})=>({seq,proposal_id:null,skill_name:'songwriting',event,version,content_sha256:sha,at,...o});
const DEPLOYED=(seq,at,id=PROPOSAL)=>H(seq,'deployed',NEW,'1.1',at,{proposal_id:id,previous_version:'1.0',previous_content_sha256:OLD});
const HISTORY=[H(1,'baseline',OLD,'1.0','2026-09-01T00:00:00Z'),DEPLOYED(2,'2026-10-01T00:00:00Z')];
function db({runs,history=HISTORY,failProposals=false,failHistory=false,reason='weak_lyrics'}){
 const calls=[];
 const fetcher=async(url,o)=>{calls.push({url,method:o.method,auth:o.headers?.Authorization});const u=new URL(url);
  const json=b=>({ok:true,status:200,json:async()=>b});
  if(u.pathname.endsWith('/paperworld_skill_run_facts_v1')){
   const sorted=[...runs].sort((a,b)=>a.started_at<b.started_at?-1:a.started_at>b.started_at?1:a.run_id<b.run_id?-1:1);
   const m=(u.searchParams.get('or')||'').match(/^\(started_at\.gt\."([^"]+)",and\(started_at\.eq\."([^"]+)",run_id\.gt\.([0-9a-f-]{36})\)\)$/);
   const rows=m?sorted.filter(r=>r.started_at>m[1]||(r.started_at===m[2]&&r.run_id>m[3])):sorted;
   return json(rows.slice(0,Number(u.searchParams.get('limit'))))}
  if(u.pathname.endsWith('/paperworld_skill_evolution_v1')){if(failHistory)return {ok:false,status:500,json:async()=>({})};return json(u.searchParams.get('seq')==='gt.0'?history:[])}
  if(u.pathname.endsWith('/paperworld_skill_proposals_v1')){if(failProposals)return {ok:false,status:500,json:async()=>({})};
   assert.equal(u.searchParams.get('select'),'id,evidence');return json([{id:PROPOSAL,evidence:{reason}},{id:PROPOSAL2,evidence:{reason}}])}
  throw Error('unexpected '+u.pathname)};
 return {fetcher,calls};
}
const PROPOSAL2='11111111-2222-4333-8444-666666666666';
const ACTIVE=[{name:'songwriting',skill_name:'songwriting',version:'1.1',skill_version:'1.1',contentSha256:NEW,content_sha256:NEW,source:'skill'}];
const view=(d,o={})=>makeSkillEvolution({fetcher:d.fetcher,guard:{authenticate:async()=>({ownerId:'x'})},clock:()=>NOW,
 activeFor:{'studio-director':()=>ACTIVE},warn:()=>{},...o});
const ask=(a)=>a.handle({headers:{origin:ORIGIN,authorization:BEARER},body:JSON.stringify({directorId:'studio-director'})});
const mon=async(o)=>(await ask(view(db(o)))).body.skills[0].monitoring;
test('the Passport view compares the deployed version with the previous one (owner token, GET only)',async()=>{
 const d=db({runs:[...side(OLD,'1.0',0,2),...side(NEW,'1.1',30,8)]});
 const r=await ask(view(d));assert.equal(r.status,200);
 const m=r.body.skills[0].monitoring;
 assert.equal(m.state,'ok');assert.equal(m.proposalId,PROPOSAL);assert.equal(m.reason,'weak_lyrics');assert.equal(m.deployedSeq,2);
 assert.deepEqual(m.epochs,{current:{from:'2026-10-01T00:00:00Z',to:null},previous:{from:'2026-09-01T00:00:00Z',to:'2026-10-01T00:00:00Z'}});
 assert.deepEqual(m.previous,{version:'1.0',contentSha256:OLD});assert.deepEqual(m.current,{version:'1.1',contentSha256:NEW});
 assert.equal(m.comparisons.length,1);assert.equal(m.comparisons[0].state,'regression');
 assert.equal(m.comparisons[0].current.reasonAttributed,8);assert.equal(m.comparisons[0].previous.reasonAttributed,2);
 assert.ok(d.calls.every(c=>c.method==='GET'&&c.auth===BEARER));
});
test('per deployment EPOCH: runs of the same hash from an earlier activation are never reused',async()=>{
 // Deployed (Oct), rolled back (Nov 1), deployed AGAIN (Nov 10). The bad October runs of the new hash belong to the
 // first epoch; the Sept runs of the old hash belong to ITS first epoch. A lifetime total per hash would find a regression.
 const history=[...HISTORY,H(3,'rolled_back',OLD,'1.0','2026-11-01T00:00:00Z',{proposal_id:PROPOSAL,previous_version:'1.1',previous_content_sha256:NEW}),
  DEPLOYED(4,'2026-11-10T00:00:00Z',PROPOSAL2)];
 const lifetime=await mon({runs:[...side(OLD,'1.0',0,2),...side(NEW,'1.1',30,8)]});
 assert.equal(lifetime.comparisons[0].state,'regression','sanity: one epoch each side');
 let m=await mon({runs:[...side(OLD,'1.0',0,2),...side(NEW,'1.1',30,8)],history});
 assert.equal(m.state,'ok');assert.equal(m.deployedSeq,4);assert.equal(m.proposalId,PROPOSAL2);
 assert.deepEqual(m.epochs.current,{from:'2026-11-10T00:00:00Z',to:null});
 assert.deepEqual(m.epochs.previous,{from:'2026-11-01T00:00:00Z',to:'2026-11-10T00:00:00Z'});
 assert.deepEqual(m.comparisons,[],'no run of the new hash since its new deployment: nothing to compare');
 // New-epoch runs of the new hash exist, but the old hash has no run in ITS last epoch: collecting, never the Sept data.
 m=await mon({runs:[...side(OLD,'1.0',0,2),...side(NEW,'1.1',30,8),...side(NEW,'1.1',71,8)],history});
 assert.equal(m.comparisons.length,1);assert.equal(m.comparisons[0].state,'collecting');assert.equal(m.comparisons[0].previous,null);
 assert.equal(m.comparisons[0].current.independentRequests,24,'only the 24 runs of the new epoch');
});
test('fail-closed: incomplete or mismatching history, incomplete runs, unknown reason -> no comparison',async()=>{
 const runs=[...side(OLD,'1.0',0,2),...side(NEW,'1.1',30,8)];
 for(const [o,state] of [[{failHistory:true},'history_incomplete'],[{history:[DEPLOYED(2,'2026-10-01T00:00:00Z')]},'history_incomplete'],
  [{history:[H(1,'baseline',OTHER,'1.0','2026-09-01T00:00:00Z'),DEPLOYED(2,'2026-10-01T00:00:00Z')]},'history_mismatch'],
  [{failProposals:true},'reason_unknown'],[{reason:null},'reason_unknown']]){
  const m=await mon({runs,...o});assert.equal(m.state,state,JSON.stringify(o));assert.deepEqual(m.comparisons,[],state+': nothing decided');
 }
 const capped=(await ask(view(db({runs}),{pageSize:10,maxRunPages:2}))).body.skills[0].monitoring;
 assert.equal(capped.state,'runs_incomplete');assert.deepEqual(capped.comparisons,[]);
 const rolled=[...HISTORY,H(3,'rolled_back',OLD,'1.0','2026-11-01T00:00:00Z',{proposal_id:PROPOSAL,previous_version:'1.1',previous_content_sha256:NEW})];
 assert.equal(await mon({runs,history:rolled}),null,'the latest activation is not a deployment of the running hash');
 assert.equal(await mon({runs,history:HISTORY.slice(0,1)}),null,'baseline only');
});

// ---------- the observe route ----------
const ON={PAPERWORLD_SKILL_PROPOSALS:'on'};
function observer({flag=true,evo,secret='sb_secret_x',env=ON,rpcReply={},clock}={}){
 const calls=[];
 const fetcher=async(url,o)=>{calls.push({url,method:o.method,body:o.body?JSON.parse(o.body):null,key:o.headers.apikey});
  const json=b=>({ok:true,status:200,json:async()=>b});
  if(url.includes('/paperworld_skill_evolution_settings_v1'))return json([{proposals_enabled:flag}]);
  const name=url.split('/rpc/')[1];
  if(name==='paperworld_skill_observe_active_v1')return json(rpcReply.observe||{recorded:[]});
  if(name==='paperworld_skill_rollback_propose_v1')return json(rpcReply.propose||{state:'proposed'});
  throw Error('unexpected '+url)};
 const evolution={handle:async()=>evo||{status:200,body:{enabled:true,skills:[]}}};
 const m=makeMonitorObserve({fetcher,env,secret,guard:{authenticate:async()=>({ownerId:'owner-1'})},evolution,warn:()=>{},...(clock?{clock}:{}),
  activeFor:{'studio-director':()=>[{name:'songwriting',version:'1.1',contentSha256:NEW,source:'skill'},{name:'tone',version:'1.0',contentSha256:OTHER,source:'built-in'}]}});
 return {m,calls};
}
const post=(m,body={directorId:'studio-director'},h={})=>m.handle({headers:{origin:ORIGIN,authorization:BEARER,...h},body:JSON.stringify(body)});
test('observe: off by default (404), then origin, token, body, director, secret and the database flag',async()=>{
 assert.equal((await post(observer({env:{}}).m)).status,404);
 assert.equal((await post(observer().m,undefined,{origin:'https://evil.example'})).status,403);
 assert.equal((await post(observer().m,undefined,{authorization:'Bearer x'})).status,401);
 assert.equal((await post(observer().m,{directorId:'studio-director',x:1})).status,400);
 assert.equal((await post(observer().m,{directorId:'wellbeing-director'})).status,400,'Dave and Mike are excluded; Crow only');
 assert.equal((await post(observer().m,{directorId:'markets-director'})).status,400);
 assert.equal((await post(observer({secret:'nope'}).m)).status,503);
 const off=observer({flag:false});assert.equal((await post(off.m)).status,403);
 assert.ok(!off.calls.some(c=>c.url.includes('/rpc/')),'no RPC while the flag is off');
});
test('observe reports the LOADED skill files only (the database decides real use); no regression -> no proposal',async()=>{
 const {m,calls}=observer({rpcReply:{observe:{recorded:[{event:'loaded'}]}}});
 const r=await post(m);assert.equal(r.status,200);
 assert.deepEqual(r.body,{state:'observed',recorded:[{skill:'songwriting',event:'loaded'}],rollbacks:[]});
 const rpcs=calls.filter(c=>c.url.includes('/rpc/'));
 assert.equal(rpcs.length,1,'the built-in entry is not observed');
 assert.deepEqual(rpcs[0].body,{p_owner:'owner-1',p_director:'studio-director',p_skill:'songwriting',p_version:'1.1',p_sha:NEW});
 assert.equal(rpcs[0].key,'sb_secret_x');
});
const EPOCHS={current:{from:'2026-10-01T00:00:00Z',to:null},previous:{from:'2026-09-01T00:00:00Z',to:'2026-10-01T00:00:00Z'}};
test('a regression in a complete epoch only PROPOSES a rollback, with that epoch\'s evidence; nothing is applied or reverted',async()=>{
 const reg=cmp([A({needsWork:9}),P()])[0];
 const evo={status:200,body:{enabled:true,skills:[{name:'songwriting',active:{contentSha256:NEW},monitoring:{state:'ok',proposalId:PROPOSAL,reason:'weak_lyrics',deployedSeq:2,epochs:EPOCHS,comparisons:[reg]}},
  {name:'suno-prompting',active:{contentSha256:OTHER},monitoring:{state:'ok',proposalId:PROPOSAL,reason:'weak_lyrics',deployedSeq:3,epochs:EPOCHS,comparisons:[{...reg,state:'no_clear_change'}]}}]}};
 const {m,calls}=observer({evo});
 const r=await post(m);assert.equal(r.status,200);assert.deepEqual(r.body.rollbacks,[{skill:'songwriting',state:'proposed'}]);
 const p=calls.find(c=>c.url.endsWith('/rpc/paperworld_skill_rollback_propose_v1'));
 assert.equal(p.body.p_proposal,PROPOSAL);assert.equal(p.body.p_active_sha,NEW);
 assert.deepEqual(p.body.p_evidence,rollbackEvidence(reg,{deployedSeq:2,epochs:EPOCHS}));assert.equal(p.body.p_evidence.deployedSeq,2);
 assert.equal(calls.filter(c=>c.url.includes('rollback_propose')).length,1);
 assert.ok(!calls.some(c=>/apply|decide|revert/.test(c.url)),'no apply, no decision, no revert');
});
test('fail-closed: no rollback proposal without a complete epoch and the targeted reason',async()=>{
 const reg=cmp([A({needsWork:9}),P()])[0];
 for(const monitoring of [{state:'history_incomplete',comparisons:[reg]},{state:'reason_unknown',proposalId:PROPOSAL,deployedSeq:2,comparisons:[reg]},
  {state:'runs_incomplete',proposalId:PROPOSAL,reason:'weak_lyrics',deployedSeq:2,comparisons:[reg]},{state:'ok',proposalId:PROPOSAL,reason:null,deployedSeq:2,comparisons:[reg]},
  {state:'ok',proposalId:PROPOSAL,reason:'weak_lyrics',comparisons:[reg]},{state:'ok',proposalId:PROPOSAL,reason:'too_long',deployedSeq:2,comparisons:[reg]}]){
  const {m,calls}=observer({evo:{status:200,body:{enabled:true,skills:[{name:'songwriting',active:{contentSha256:NEW},monitoring}]}}});
  const r=await post(m);assert.equal(r.status,200);assert.deepEqual(r.body.rollbacks,[]);
  assert.ok(!calls.some(c=>c.url.includes('rollback_propose')),JSON.stringify(monitoring.state));
 }
});
test('cadence: at most once per owner every 10 minutes; later it re-checks with new data',async()=>{
 let t=Date.parse('2026-12-01T12:00:00Z');const {m,calls}=observer({clock:()=>t});
 assert.equal(MIN_INTERVAL_MS,600000);
 assert.equal((await post(m)).body.state,'observed');
 const rpcs=()=>calls.filter(c=>c.url.includes('/rpc/')).length;const first=rpcs();
 t+=9*60*1000;const again=await post(m);
 assert.deepEqual(again.body,{state:'too_soon',retryAfterSeconds:60});assert.equal(rpcs(),first,'nothing observed too soon');
 t+=60*1000;assert.equal((await post(m)).body.state,'observed');assert.ok(rpcs()>first,'observed again with the new data');
});
test('observe failures are a clean 503',async()=>{
 const fetcher=async(url)=>url.includes('settings')?{ok:true,json:async()=>[{proposals_enabled:true}]}:{ok:false,status:500,json:async()=>({})};
 const m=makeMonitorObserve({fetcher,env:ON,secret:'sb_secret_x',guard:{authenticate:async()=>({ownerId:'o'})},evolution:{handle:async()=>({status:200,body:{}})},warn:()=>{},
  activeFor:{'studio-director':()=>[{name:'songwriting',version:'1.1',contentSha256:NEW,source:'skill'}]}});
 const r=await post(m);assert.equal(r.status,503);assert.equal(r.body.error,'observe_failed');
});

// ---------- the Git revert check ----------
const ROOT=path.join(__dirname,'..','.github','skills');
test('rollback check: exit 0 only for the exact previous version and content hash',()=>{
 const ok=check({skill:'songwriting',version:'0.0',sha:NEW,root:ROOT});
 assert.equal(ok.ok,false);assert.equal(ok.problem,'version_mismatch');
 const now=ok.now;
 assert.deepEqual(check({skill:'songwriting',version:now.version,sha:now.contentSha256,root:ROOT}),{ok:true,now});
 assert.equal(check({skill:'songwriting',version:now.version,sha:OLD,root:ROOT}).problem,'content_mismatch');
 assert.equal(check({skill:'nope',version:'1.0',sha:OLD,root:ROOT}).problem,'skill_missing');
 const cli=path.join(__dirname,'..','scripts','skill-rollback-check.cjs');
 assert.match(execFileSync(process.execPath,[cli,'songwriting',now.version,now.contentSha256],{encoding:'utf8'}),/"ok":true/);
 assert.throws(()=>execFileSync(process.execPath,[cli,'songwriting',now.version,OLD],{stdio:'pipe'}),e=>e.status===1);
 assert.throws(()=>execFileSync(process.execPath,[cli,'songwriting','x','y'],{stdio:'pipe'}),e=>e.status===2);
});

// ---------- UI ----------
test('Town Hall: rollback cards from the owner rows (status labels, no automatic action)',()=>{
 const rb=SPROP.toRollbacks({enabled:true,rollbacks:[{id:'r1',status:'proposed',skill_name:'songwriting',from_version:'1.1',to_version:'1.0',evidence:rollbackEvidence(cmp([A({needsWork:9}),P()])[0],{deployedSeq:2})},
  {id:'r2',status:'done',skill_name:'songwriting',from_version:'1.1',to_version:'1.0',evidence:{}}]});
 assert.equal(rb.length,2);assert.equal(rb[0].status,'proposed');assert.match(rb[0].label,/περιμένει την απόφασή σου/);
 assert.equal(rb[0].open,true);assert.equal(rb[1].open,false,'only a proposed rollback can be decided');
 assert.match(rb[0].evidence,/Πιθανή αιτία, όχι απόδειξη/);assert.match(rb[0].evidence,/\+25 μονάδες/);
 assert.deepEqual(SPROP.toRollbacks({rollbacks:[{id:'r1',status:'proposed'}]}),[],'nothing while disabled');assert.deepEqual(SPROP.toRollbacks({}),[]);assert.deepEqual(SPROP.toRollbacks(null),[]);
 const src=fs.readFileSync(path.join(__dirname,'..','js','skill-proposals.js'),'utf8');
 assert.match(src,/Εγκρίνω την επιστροφή/);assert.match(src,/Κράτα τη νέα έκδοση/);
});
test('Passport: fail-closed states say that nothing is concluded; the reason shows its attributed share',()=>{
 const ev=m=>SP.toEvolutionView({enabled:true,thresholds:{},excluded:{},data:{complete:true},
  skills:[{name:'songwriting',active:{version:'1.1',contentSha256:NEW,source:'skill',since:{}},analyses:[],history:[],monitoring:m}]}).skills[0].monitor;
 for(const state of ['history_incomplete','history_mismatch','runs_incomplete','reason_unknown']){
  const v=ev({state,comparisons:[]});assert.match(v.blocked,/κανένα συμπέρασμα/);assert.deepEqual(v.rows,[]);
 }
 const reg=cmp([A({needsWork:9,reasonCounts:RC(8,9)}),P()])[0];
 const v=ev({state:'ok',reason:'weak_lyrics',deployedAt:'2026-10-01T00:00:00Z',current:{version:'1.1'},previous:{version:'1.0'},
  epochs:EPOCHS,comparisons:[reg]});
 assert.equal(v.blocked,null);assert.equal(v.title,'v1.1 έναντι v1.0');assert.match(v.epoch,/μόνο από την πρώτη πραγματική χρήση/);
 assert.match(v.rows[0].text,/«Αδύναμοι στίχοι» \(αποδιδόμενο στο skill\): νέα 8 από 20 \(40%\) · προηγούμενη 2 από 20 \(10%\)/);
 assert.equal(ev(null),null);
});
// ---------- the whole cycle through the REAL view + REAL observe route ----------
test('full cycle: baseline (real runs) -> first deployment -> monitoring -> rollback proposal -> rolled back',async()=>{
 // The database's history at each stage (what SQL v8 records; that logic is tested on PostgreSQL), the runs, and the RPC calls.
 const state={runs:[],history:[],active:null,rpcs:[]};
 const fetcher=async(url,o)=>{const u=new URL(url);const json=b=>({ok:true,status:200,json:async()=>b});
  if(u.pathname.includes('/rpc/')){const name=u.pathname.split('/rpc/')[1];const body=JSON.parse(o.body);state.rpcs.push({name,body});
   return json(name==='paperworld_skill_rollback_propose_v1'?{state:'proposed'}:{state:'observed',recorded:[]})}
  if(u.pathname.endsWith('/paperworld_skill_evolution_settings_v1'))return json([{proposals_enabled:true}]);
  if(u.pathname.endsWith('/paperworld_skill_run_facts_v1'))return json(u.searchParams.get('or')?[]:state.runs);
  if(u.pathname.endsWith('/paperworld_skill_evolution_v1'))return json(u.searchParams.get('seq')==='gt.0'?state.history:[]);
  if(u.pathname.endsWith('/paperworld_skill_proposals_v1'))return json([{id:PROPOSAL,evidence:{reason:'weak_lyrics'}}]);
  throw Error('unexpected '+u.pathname)};
 const guard={authenticate:async()=>({ownerId:'owner-1'})};
 const activeFor={'studio-director':()=>[state.active]};
 let t=NOW;
 const evolution=makeSkillEvolution({fetcher,guard,clock:()=>NOW,activeFor:{'studio-director':()=>[{...state.active,skill_name:state.active.name,
  skill_version:state.active.version,content_sha256:state.active.contentSha256}]},warn:()=>{}});
 const observe=makeMonitorObserve({fetcher,env:ON,secret:'sb_secret_x',guard,evolution,activeFor,clock:()=>t,warn:()=>{}});
 const step=async()=>{t+=MIN_INTERVAL_MS;state.rpcs.length=0;const r=await post(observe);assert.equal(r.status,200);return r.body};
 const monitoring=async()=>(await evolution.handle({headers:{origin:ORIGIN,authorization:BEARER},body:JSON.stringify({directorId:'studio-director'})})).body.skills[0].monitoring;
 // 1. Only the old version has really run: the database records the BASELINE from those runs.
 state.active={name:'songwriting',version:'1.0',contentSha256:OLD,source:'skill'};
 state.runs.push(...side(OLD,'1.0',0,2));
 let b=await step();
 assert.deepEqual(state.rpcs.map(x=>x.name),['paperworld_skill_observe_active_v1'],'the loaded version is reported; nothing else');
 state.history.push(H(1,'baseline',OLD,'1.0',state.runs[0].started_at));
 assert.equal(await monitoring(),null,'no deployment yet: nothing to monitor');
 // 2. Approved, merged and deployed by a person; the first real production run of the new hash = the deployment.
 state.active={name:'songwriting',version:'1.1',contentSha256:NEW,source:'skill'};
 state.runs.push(...side(NEW,'1.1',30,8).slice(0,6));
 state.history.push(DEPLOYED(2,state.runs[24].started_at));
 b=await step();
 let m=await monitoring();
 assert.equal(m.state,'ok');assert.equal(m.epochs.previous.from,state.runs[0].started_at,'the previous epoch starts at the recorded baseline');
 assert.equal(m.comparisons[0].state,'collecting','minimum sample not reached');assert.deepEqual(b.rollbacks,[]);
 assert.ok(!state.rpcs.some(x=>x.name.includes('rollback')));
 // 3. Enough comparable data in the new epoch: a regression -> ONE rollback PROPOSAL with that epoch's evidence.
 state.runs.push(...side(NEW,'1.1',36,8).slice(6));
 b=await step();m=await monitoring();
 assert.equal(m.comparisons[0].state,'regression');
 assert.deepEqual(b.rollbacks,[{skill:'songwriting',state:'proposed'}]);
 const p=state.rpcs.find(x=>x.name==='paperworld_skill_rollback_propose_v1').body;
 assert.equal(p.p_evidence.deployedSeq,2);assert.equal(p.p_evidence.reason,'weak_lyrics');assert.equal(p.p_evidence.complete,true);
 assert.equal(p.p_evidence.previous.contentSha256,OLD);assert.equal(p.p_evidence.current.contentSha256,NEW);
 assert.equal(p.p_evidence.current.independentRequests,24);
 // 4. The owner approved; a person's Git revert runs: rolled back. Nothing more is proposed.
 state.history.push(H(3,'rollback_proposed',NEW,'1.1',state.runs.at(-1).started_at,{proposal_id:PROPOSAL}),
  H(4,'rollback_approved',OLD,'1.0',state.runs.at(-1).started_at,{proposal_id:PROPOSAL}));
 state.active={name:'songwriting',version:'1.0',contentSha256:OLD,source:'skill'};
 state.runs.push(run({day:80,sha:OLD,version:'1.0',verdict:null}));
 state.history.push(H(5,'rolled_back',OLD,'1.0',state.runs.at(-1).started_at,{proposal_id:PROPOSAL,previous_version:'1.1',previous_content_sha256:NEW}));
 b=await step();
 assert.equal(await monitoring(),null,'after the rollback there is nothing to monitor');
 assert.deepEqual(b.rollbacks,[]);assert.ok(!state.rpcs.some(x=>x.name.includes('rollback')),'no automatic rollback, no new proposal');
});
