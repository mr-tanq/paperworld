'use strict';
// Skills Engine V2, PR 8: monitoring a deployed version against the previous one, and rollback PROPOSALS
// (never automatic). Synthetic data only; no AI; no network; the golden prompts are untouched.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {compareVersions,rollbackEvidence,RULES}=require('../server/skills/monitoring/version-monitor.cjs');
const {makeSkillEvolution}=require('../server/skills/skill-evolution-view.cjs');
const {makeMonitorObserve}=require('../server/skills/monitoring/monitor-observe.cjs');
const {check}=require('../scripts/skill-rollback-check.cjs');
const SPROP=require('../js/skill-proposals.js'),SP=require('../js/skill-passport.js');
const ORIGIN='https://mr-tanq.github.io',BEARER='Bearer owner.jwt.token1234';
const NEW='a'.repeat(64),OLD='0'.repeat(64),OTHER='e'.repeat(64);
const PROPOSAL='11111111-2222-4333-8444-555555555555';
const NOW=Date.parse('2026-12-01T12:00:00Z');

// ---------- pure comparison ----------
const A=(o={})=>({skill_version:'1.1',content_sha256:NEW,model:'model-a',surface:'chat',dataComplete:true,missing:[],
 independentRequests:30,rated:20,needsWork:4,reasonCounts:{weak_lyrics:{needsWork:2}},...o});
const P=(o={})=>A({skill_version:'1.0',content_sha256:OLD,...o});
const cmp=(analyses,reason='weak_lyrics')=>compareVersions({analyses,current:{sha:NEW},previous:{sha:OLD},reason});
test('minimum sample on BOTH sides before any conclusion',()=>{
 for(const small of [{independentRequests:19},{rated:9},{rated:14,independentRequests:30},{missing:['two_weeks']},{dataComplete:false}]){
  assert.equal(cmp([A({...small,needsWork:9}),P()])[0].state,'collecting','current '+JSON.stringify(small));
  assert.equal(cmp([A({needsWork:9}),P(small)])[0].state,'collecting','previous '+JSON.stringify(small));
 }
 const r=cmp([A({needsWork:9})])[0];assert.equal(r.state,'collecting');assert.equal(r.previous,null,'no previous data: collecting, never a verdict');
 assert.equal(r.delta,null);
 // exactly 50% rated is enough
 assert.equal(cmp([A({rated:15,independentRequests:30}),P({rated:15,independentRequests:30})])[0].state,'no_clear_change');
});
test('regression: needs-work +15 points, OR the targeted reason rose',()=>{
 const r=cmp([A({needsWork:7}),P({needsWork:4})])[0];// 35% vs 20%
 assert.equal(r.state,'regression');assert.equal(r.delta.needsWorkShare,0.15);
 assert.equal(cmp([A({needsWork:6}),P({needsWork:4})])[0].state,'no_clear_change','+10 points alone is not a regression');
 assert.equal(cmp([A({reasonCounts:{weak_lyrics:{needsWork:3}}}),P()])[0].state,'regression','the targeted reason rose');
 assert.equal(cmp([A({reasonCounts:{weak_lyrics:{needsWork:3}}}),P()],null)[0].state,'no_clear_change','without a reason only the overall rule applies');
 assert.deepEqual(RULES,{regressionNeedsWorkPoints:0.15,materialWorseningPoints:0.05});
});
test('improved: the reason went down and needs-work did not get materially worse',()=>{
 assert.equal(cmp([A({reasonCounts:{weak_lyrics:{needsWork:0}}}),P()])[0].state,'improved');
 assert.equal(cmp([A({needsWork:4,independentRequests:40,rated:24,reasonCounts:{weak_lyrics:{needsWork:0}}}),P()])[0].state,'improved','needs-work went down too');
});
test('improved needs-work worsening strictly below 5 points',()=>{
 // 4/20 -> 5/20 is exactly +5 points: not "improved"
 assert.equal(cmp([A({needsWork:5,reasonCounts:{weak_lyrics:{needsWork:0}}}),P()])[0].state!=='regression',true);
 const r=cmp([A({needsWork:5,reasonCounts:{weak_lyrics:{needsWork:0}}}),P()])[0];
 assert.equal(r.delta.needsWorkShare,0.05);assert.equal(r.state,'no_clear_change');
});
test('only comparable data: same model and surface, each side by its exact content hash',()=>{
 const rows=cmp([A({needsWork:9}),P({model:'model-b'}),P({surface:'delegation'}),P({content_sha256:OTHER}),A({model:'model-b',surface:'chat'})]);
 assert.deepEqual(rows.map(r=>r.model+'|'+r.surface),['model-a|chat','model-b|chat']);
 assert.equal(rows[0].state,'collecting','the previous data is on another model/surface/hash');
 assert.equal(rows[1].previous.contentSha256,OLD);
});
test('rollback evidence: aggregates only, possible cause (not proof)',()=>{
 const e=rollbackEvidence(cmp([A({needsWork:9}),P()])[0]);
 assert.equal(e.state,'regression');assert.equal(e.causality,'possible_cause_not_proven');
 assert.equal(e.current.contentSha256,NEW);assert.equal(e.previous.contentSha256,OLD);
 assert.deepEqual(Object.keys(e).sort(),['causality','current','delta','model','previous','reason','rules','state','surface']);
 assert.deepEqual(Object.keys(e.current).sort(),['contentSha256','independentRequests','needsWork','rated','reasonNeedsWork','version'],'aggregates only: no text, no ids');
});

// ---------- the evolution view: monitoring field ----------
let n=0;
function run({day,sha,version,verdict,reasons=[]}){
 const i=++n;
 return {run_id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),director_id:'studio-director',surface:'chat',engine:'on',
  started_at:new Date(Date.UTC(2026,8,1)+day*86400000+i*1000).toISOString(),effective_status:'succeeded',usage_status:'recorded',usage_reconciliation:'match',
  skills:[{name:'songwriting',version,contentSha256:sha,source:'skill'}],fallbacks:[],result_link_status:'linked',latest_verdict:verdict,latest_reasons:reasons,
  run_purpose:'production',brief_fingerprint:String(i).padStart(8,'0')+'c'.repeat(56),request_key_sha256:String(i).padStart(8,'0')+'d'.repeat(56),
  requested_model:'model-a',models:['model-a']};
}
const side=(sha,version,start,bad)=>Array.from({length:24},(_,i)=>run({day:start+i,sha,version,verdict:i<20?(i<bad?'needs_work':'useful'):null,reasons:i<bad?['weak_lyrics']:[]}));
const HISTORY=[{seq:1,proposal_id:null,skill_name:'songwriting',event:'baseline',version:'1.0',content_sha256:OLD,at:'2026-09-01T00:00:00Z'},
 {seq:2,proposal_id:PROPOSAL,skill_name:'songwriting',event:'deployed',version:'1.1',content_sha256:NEW,previous_version:'1.0',previous_content_sha256:OLD,at:'2026-10-01T00:00:00Z'}];
function db({runs,history=HISTORY,failProposals=false}){
 const calls=[];
 const fetcher=async(url,o)=>{calls.push({url,method:o.method,auth:o.headers?.Authorization});const u=new URL(url);
  const json=b=>({ok:true,status:200,json:async()=>b});
  if(u.pathname.endsWith('/paperworld_skill_run_facts_v1')){const or=u.searchParams.get('or');return json(or?[]:runs)}
  if(u.pathname.endsWith('/paperworld_skill_evolution_v1'))return json(u.searchParams.get('seq')==='gt.0'?history:[]);
  if(u.pathname.endsWith('/paperworld_skill_proposals_v1')){if(failProposals)return {ok:false,status:500,json:async()=>({})};
   assert.equal(u.searchParams.get('select'),'id,evidence');return json([{id:PROPOSAL,evidence:{reason:'weak_lyrics'}}])}
  throw Error('unexpected '+u.pathname)};
 return {fetcher,calls};
}
const ACTIVE=[{name:'songwriting',skill_name:'songwriting',version:'1.1',skill_version:'1.1',contentSha256:NEW,content_sha256:NEW,source:'skill'}];
const view=(d,o={})=>makeSkillEvolution({fetcher:d.fetcher,guard:{authenticate:async()=>({ownerId:'x'})},clock:()=>NOW,
 activeFor:{'studio-director':()=>ACTIVE},warn:()=>{},...o});
const ask=(a)=>a.handle({headers:{origin:ORIGIN,authorization:BEARER},body:JSON.stringify({directorId:'studio-director'})});
test('the Passport view compares the deployed version with the previous one (owner token, GET only)',async()=>{
 const d=db({runs:[...side(OLD,'1.0',0,2),...side(NEW,'1.1',30,8)]});
 const r=await ask(view(d));assert.equal(r.status,200);
 const m=r.body.skills[0].monitoring;
 assert.equal(m.proposalId,PROPOSAL);assert.equal(m.reason,'weak_lyrics');
 assert.deepEqual(m.previous,{version:'1.0',contentSha256:OLD});assert.deepEqual(m.current,{version:'1.1',contentSha256:NEW});
 assert.equal(m.comparisons.length,1);assert.equal(m.comparisons[0].state,'regression');
 assert.ok(d.calls.every(c=>c.method==='GET'&&c.auth===BEARER));
});
test('monitoring is null unless the latest activation is a deployment of the running hash; reason read is fail-soft',async()=>{
 const runs=[...side(OLD,'1.0',0,2),...side(NEW,'1.1',30,8)];
 const rolled=[...HISTORY,{seq:3,proposal_id:PROPOSAL,skill_name:'songwriting',event:'rolled_back',version:'1.0',content_sha256:OLD,previous_version:'1.1',previous_content_sha256:NEW,at:'2026-11-01T00:00:00Z'}];
 assert.equal((await ask(view(db({runs,history:rolled})))).body.skills[0].monitoring,null);
 assert.equal((await ask(view(db({runs,history:HISTORY.slice(0,1)})))).body.skills[0].monitoring,null,'baseline only');
 const soft=(await ask(view(db({runs,failProposals:true})))).body.skills[0].monitoring;
 assert.equal(soft.reason,null);assert.equal(soft.comparisons[0].state,'regression','the overall rule still applies');
});

// ---------- the observe route ----------
const ON={PAPERWORLD_SKILL_PROPOSALS:'on'};
function observer({flag=true,evo,secret='sb_secret_x',env=ON,rpcReply={}}={}){
 const calls=[];
 const fetcher=async(url,o)=>{calls.push({url,method:o.method,body:o.body?JSON.parse(o.body):null,key:o.headers.apikey});
  const json=b=>({ok:true,status:200,json:async()=>b});
  if(url.includes('/paperworld_skill_evolution_settings_v1'))return json([{proposals_enabled:flag}]);
  const name=url.split('/rpc/')[1];
  if(name==='paperworld_skill_observe_active_v1')return json(rpcReply.observe||{recorded:[]});
  if(name==='paperworld_skill_rollback_propose_v1')return json(rpcReply.propose||{state:'proposed'});
  throw Error('unexpected '+url)};
 const evolution={handle:async()=>evo||{status:200,body:{enabled:true,skills:[]}}};
 const m=makeMonitorObserve({fetcher,env,secret,guard:{authenticate:async()=>({ownerId:'owner-1'})},evolution,warn:()=>{},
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
test('observe records the running skill files only; no regression -> no rollback proposal',async()=>{
 const {m,calls}=observer({rpcReply:{observe:{recorded:[{event:'deployed'}]}}});
 const r=await post(m);assert.equal(r.status,200);
 assert.deepEqual(r.body,{state:'observed',recorded:[{skill:'songwriting',event:'deployed'}],rollbacks:[]});
 const rpcs=calls.filter(c=>c.url.includes('/rpc/'));
 assert.equal(rpcs.length,1,'the built-in entry is not observed');
 assert.deepEqual(rpcs[0].body,{p_owner:'owner-1',p_director:'studio-director',p_skill:'songwriting',p_version:'1.1',p_sha:NEW});
 assert.equal(rpcs[0].key,'sb_secret_x');
});
test('a regression only PROPOSES a rollback, with evidence; nothing is applied or reverted',async()=>{
 const reg=cmp([A({needsWork:9}),P()])[0];
 const evo={status:200,body:{enabled:true,skills:[{name:'songwriting',active:{contentSha256:NEW},monitoring:{proposalId:PROPOSAL,comparisons:[reg]}},
  {name:'suno-prompting',active:{contentSha256:OTHER},monitoring:{proposalId:PROPOSAL,comparisons:[{...reg,state:'no_clear_change'}]}}]}};
 const {m,calls}=observer({evo});
 const r=await post(m);assert.equal(r.status,200);assert.deepEqual(r.body.rollbacks,[{skill:'songwriting',state:'proposed'}]);
 const p=calls.find(c=>c.url.endsWith('/rpc/paperworld_skill_rollback_propose_v1'));
 assert.equal(p.body.p_proposal,PROPOSAL);assert.equal(p.body.p_active_sha,NEW);assert.deepEqual(p.body.p_evidence,rollbackEvidence(reg));
 assert.equal(calls.filter(c=>c.url.includes('rollback_propose')).length,1);
 assert.ok(!calls.some(c=>/apply|decide|revert/.test(c.url)),'no apply, no decision, no revert');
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
 const rb=SPROP.toRollbacks({enabled:true,rollbacks:[{id:'r1',status:'proposed',skill_name:'songwriting',from_version:'1.1',to_version:'1.0',evidence:rollbackEvidence(cmp([A({needsWork:9}),P()])[0])},
  {id:'r2',status:'done',skill_name:'songwriting',from_version:'1.1',to_version:'1.0',evidence:{}}]});
 assert.equal(rb.length,2);assert.equal(rb[0].status,'proposed');assert.match(rb[0].label,/περιμένει την απόφασή σου/);
 assert.equal(rb[0].open,true);assert.equal(rb[1].open,false,'only a proposed rollback can be decided');
 assert.match(rb[0].evidence,/Πιθανή αιτία, όχι απόδειξη/);assert.match(rb[0].evidence,/\+25 μονάδες/);
 assert.deepEqual(SPROP.toRollbacks({rollbacks:[{id:'r1',status:'proposed'}]}),[],'nothing while disabled');assert.deepEqual(SPROP.toRollbacks({}),[]);assert.deepEqual(SPROP.toRollbacks(null),[]);
 const src=fs.readFileSync(path.join(__dirname,'..','js','skill-proposals.js'),'utf8');
 assert.match(src,/Εγκρίνω την επιστροφή/);assert.match(src,/Κράτα τη νέα έκδοση/);
});
