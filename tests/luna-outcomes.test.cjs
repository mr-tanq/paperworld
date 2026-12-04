'use strict';
// Luna Intelligence Stage 2 (L15) — Luna's executions in the Outcome Ledger. Synthetic, offline: the REAL server code
// and the REAL ledger, with a recording fake network and fake SDK sessions. No AI call, no network, no cost.
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createOutcomeLedger,drainLedgers}=require('../server/skills/outcome-ledger.cjs');
const {createLunaOutcomes,hintKey,skillContext}=require('../server/luna/luna-outcomes.cjs');
const {lunaSkills}=require('../server/luna/luna-skills.cjs');
const {sdk,memoryOf}=require('./helpers/luna-fakes.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',OTHER='99999999-9999-4999-8999-999999999999';
const THREAD='22222222-2222-4222-8222-222222222222',MATT_THREAD='44444444-4444-4444-8444-444444444444';
const REQ='33333333-3333-4333-8333-333333333333',REQ2='55555555-5555-4555-8555-555555555555';
const PROPOSAL='66666666-6666-4666-8666-666666666666';
const SALT='synthetic-test-salt-0123456789abcdef-0123456789';
const ON={PAPERWORLD_LUNA_OUTCOMES:'on',PAPERWORLD_BRIEF_SALT:SALT};
const HEADERS=Object.freeze({origin:'https://mr-tanq.github.io',authorization:'Bearer aaaaa.bbbbb.ccccc'});
const SPEC_OK=JSON.stringify({title:'Show concerts again',summary:'Make the concert list render its rows.',
 acceptance:['The concert list shows synthetic rows'],requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:1});
const SPEC_BAD=JSON.stringify({title:'Synthetic task',summary:'Synthetic summary.',acceptance:['Synthetic criterion'],
 requiredTests:['synthetic'],allowedPaths:['js/'],maxFiles:1});
const tick=()=>new Promise(r=>setTimeout(r,15));
async function settled(){for(let i=0;i<4;i++){await drainLedgers(2000);await tick()}}

// A recording fake network: ledger writes succeed (or fail); hint correlation answers {state}.
function network({fail=false,hintState='recorded',routes=()=>undefined}={}){
 const calls=[];
 const reply=(x,status=200)=>({ok:true,status,json:async()=>x,text:async()=>x===null?'':JSON.stringify(x)});
 const fetcher=async(url,opts={})=>{
  const u=String(url),body=opts.body?JSON.parse(opts.body):null;
  calls.push({url:u,method:opts.method||'GET',body,prefer:opts.headers?.Prefer||null});
  if(/\/rest\/v1\/(rpc\/paperworld_skill_run_hint_v1|paperworld_skill_)/.test(u)){
   if(fail)return {ok:false,status:500,json:async()=>null};
   return u.includes('/rpc/paperworld_skill_run_hint_v1')?reply({state:hintState}):reply(null,201);
  }
  const r=routes(u,opts.method||'GET',body);
  if(r!==undefined)return reply(r);
  throw Error('no_network_in_tests');
 };
 return {calls,fetcher};
}
function recorder(net,env=ON){
 const ledger=createOutcomeLedger({fetcher:net.fetcher,secret:'sb_secret_SYNTHETIC_TEST_ONLY',env:{},warn:()=>{}});
 return {ledger,outcomes:createLunaOutcomes({ledger,env,warn:()=>{}})};
}
// The ledger's writes, grouped per run.
function runsOf(calls){
 const runs=new Map();
 const get=id=>{if(!runs.has(id))runs.set(id,{row:null,finish:[],usage:[],validations:[],exceptions:[],link:[],ref:[]});return runs.get(id)};
 for(const c of calls){
  const id=(c.url.match(/run_id=eq\.([0-9a-f-]{36})/)||[])[1];
  if(c.method==='POST'&&c.url.includes('paperworld_skill_runs_v1?on_conflict=run_id'))get(c.body.run_id).row=c.body;
  else if(c.method==='PATCH'&&id&&c.url.includes('technical_status=eq.started'))get(id).finish.push(c.body);
  else if(c.method==='PATCH'&&id&&c.url.includes('result_message_id=is.null'))get(id).link.push(c.body);
  else if(c.method==='PATCH'&&id&&c.url.includes('result_ref_id=is.null'))get(id).ref.push(c.body);
  else if(c.url.includes('paperworld_skill_run_usage_v1'))for(const u of c.body)get(u.run_id).usage.push(u);
  else if(c.url.includes('paperworld_skill_run_validations_v1'))for(const v of c.body)get(v.run_id).validations.push(v);
  else if(c.url.includes('paperworld_skill_run_exceptions_v1'))for(const e of c.body)get(e.run_id).exceptions.push(e);
 }
 return [...runs.values()].filter(r=>r.row);
}
const lunaRuns=calls=>runsOf(calls).filter(r=>r.row.turn_kind);
const ledgerCalls=calls=>calls.filter(c=>/paperworld_skill_/.test(c.url));

async function chat({net,outcomes,ledger,agentId='listening-director',message='What should we improve next?',reply='Synthetic Luna reply.',
 canDelegate=false,spec=SPEC_OK,requestId=REQ,failAt=null,persist=true}){
 const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
 const s=sdk([reply,spec],{failAt});
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>memoryOf(a.actor,{'listening-director':'workshop','studio-director':'studio','pokemon-director':'pokemon'}[a.actor])},
  threadRecall:{load:async()=>({text:'',messageCount:0})},
  replyPersistence:{save:async()=>{net.calls.push({url:'local:reply_saved',method:'SAVE'});return persist}},
  taskIntake:{available:async()=>canDelegate,submit:async({requestId:r})=>({state:'planned',missionId:r,title:'Synthetic task'})},
  mattThreadLookup:async()=>MATT_THREAD,fetcher:net.fetcher,outcomeLedger:ledger,lunaOutcomes:outcomes,
  budgetVerified:()=>true,clock:()=>Date.parse('2026-12-01T10:00:00Z'),clientFactory:s.factory});
 const r=await api.handle({headers:HEADERS,body:JSON.stringify({agentId,threadId:THREAD,requestId,message,consent:CONSENT})});
 await settled();
 return {r,prompts:s.prompts};
}
async function matt({net,outcomes,ledger,intent,intake=false,spec=SPEC_OK,report='Synthetic Luna report.',failAt=null}){
 const {makeDelegation,CONSENT}=require('../server/matt-delegation.cjs');
 const s=sdk([JSON.stringify(intent),intent.action==='build'&&intake?spec:report,'Synthetic Matt summary.'],{failAt});
 const gateway=makeDelegation({oauth:{getLinkedToken:()=>'gho_VALID_TEST_ONLY'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},budgetVerified:async()=>true,
  persistence:{save:async()=>true},handoffLedger:{configured:false,record:async()=>false},
  teamSnapshot:{load:async()=>({tasks:[]})},
  taskIntake:{available:async()=>intake,submit:async()=>({state:'planned',missionId:REQ,projectId:'listening',title:'Synthetic task'})},
  memoryLoader:{load:async p=>memoryOf(p.actor,{'listening-director':'workshop','studio-director':'studio','pokemon-director':'pokemon'}[p.actor])},
  fetcher:net.fetcher,outcomeLedger:ledger,lunaOutcomes:outcomes,clientFactory:s.factory});
 const r=await gateway.handle({headers:HEADERS,body:JSON.stringify({threadId:THREAD,requestId:REQ,message:intake?'Authorize code changes: fix the concert list.':'Synthetic request about the concert list.',consent:CONSENT})});
 await settled();
 return {r,prompts:s.prompts};
}
async function investigate({net,outcomes,ledger,review='Synthetic Luna review.',category='artwork',failAt=null}){
 const {makeWorkerDelegation,CONSENT}=require('../server/matt-worker-delegation.cjs');
 const {FILES}=require('../server/listening-repo-reader.cjs');
 const s=sdk(['listening-director',category,'Synthetic worker analysis. ANALYSIS_ONLY',review,'Synthetic Matt report.'],{failAt});
 const gateway=makeWorkerDelegation({oauth:{getLinkedToken:()=>'gho_VALID_FAKE_ONLY'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},budgetVerified:async()=>true,clock:()=>Date.parse('2026-12-01T10:00:00Z'),
  workerJournal:{configured:false},handoffLedger:{configured:false},
  memoryLoader:{load:async()=>memoryOf('listening-director','workshop')},jobMemory:{create:async()=>{},append:async()=>{}},
  reader:{read:async(name,options)=>{const paths=options?.selectedPaths||FILES[name];
   return {repository:'mr-tanq/concerts',ref:'main',category:name,readOnly:true,
    files:paths.map(p=>({path:p,sha:'a'.repeat(40),url:'https://github.com/mr-tanq/concerts/blob/main/'+p,lines:'L1 const synthetic = true;'}))}}},
  fetcher:net.fetcher,outcomeLedger:ledger,lunaOutcomes:outcomes,diagnostic:()=>{},clientFactory:s.factory});
 const r=await gateway.handle({headers:HEADERS,body:JSON.stringify({threadId:THREAD,requestId:REQ,message:'Investigate missing concert pictures',consent:CONSENT})});
 await settled();
 return {r,prompts:s.prompts,FILES};
}
async function ideas({net,outcomes,ledger}){
 const {makeInitiativeProposals}=require('../server/initiative-proposals.cjs');
 const s=sdk(['{"title":"Synthetic idea","why":"A synthetic reason.","task":"A synthetic task."}']);
 const routes=(u,method)=>{
  if(u.includes('paperworld_initiative_runs_v1'))return [{token:'x'}];
  if(u.includes('paperworld_agent_threads'))return [{id:MATT_THREAD}];
  if(u.includes('paperworld_director_memory'))return [{title:'Synthetic',body:'note'}];
  if(u.includes('paperworld_proposals_v1')&&method==='POST')return [{id:PROPOSAL}];
  return [];
 };
 const n={calls:net.calls,fetcher:async(url,opts={})=>{
  const u=String(url);
  if(/paperworld_skill_/.test(u))return net.fetcher(url,opts);
  net.calls.push({url:u,method:opts.method||'GET',body:opts.body?JSON.parse(opts.body):null});
  const x=routes(u,opts.method||'GET');
  return {ok:true,status:200,json:async()=>x,text:async()=>JSON.stringify(x)};
 }};
 const api=makeInitiativeProposals({fetcher:n.fetcher,clientFactory:s.factory,secret:'sb_secret_SYNTHETIC_TEST_ONLY',ownerId:OWNER,
  tokenFor:()=>'gho_TEST',clock:()=>Date.parse('2026-12-01T10:00:00Z'),outcomeLedger:ledger,lunaOutcomes:outcomes});
 const r=await api.run({token:'77777777-7777-4777-8777-777777777777'});
 await settled();
 return {r,prompts:s.prompts};
}
const without=(b,keys)=>{const o=JSON.parse(JSON.stringify(b));for(const k of keys)delete o[k];return o};

test('OFF by default: no Luna run, no ledger call, and exactly the same replies on every Luna surface',async()=>{
 for(const flow of [
  o=>chat({...o,canDelegate:true,message:'Authorize code changes: fix the concert list.',reply:'I will hand this over. START_DEVELOPER_TASK'}),
  o=>matt({...o,intent:{director:'listening-director',action:'investigate'}}),
  o=>matt({...o,intent:{director:'listening-director',action:'build'},intake:true}),
  o=>investigate(o)]){
  const off=network(),offRec=recorder(off,{});
  const a=await flow({net:off,...offRec});
  assert.deepEqual(ledgerCalls(off.calls),[],'OFF: nothing written');
  const on=network(),onRec=recorder(on);
  const b=await flow({net:on,...onRec});
  assert.ok(lunaRuns(on.calls).length>=1,'ON records');
  assert.deepEqual(b.prompts,a.prompts,'recording never changes a prompt');
  assert.deepEqual(b.r,a.r,'recording never changes what the owner gets');
 }
 // the flag is read on every call; anything but "on" is off; a disabled ledger wins
 for(const v of ['','off','true','1','ON ']){
  const net=network();const rec=recorder(net,{PAPERWORLD_LUNA_OUTCOMES:v,PAPERWORLD_BRIEF_SALT:SALT});
  await chat({net,...rec});
  assert.deepEqual(ledgerCalls(net.calls),[],'flag '+JSON.stringify(v));
 }
 const net=network();
 const ledger=createOutcomeLedger({fetcher:net.fetcher,secret:'sb_secret_SYNTHETIC_TEST_ONLY',env:{PAPERWORLD_SKILL_LEDGER:'off'},warn:()=>{}});
 await chat({net,ledger,outcomes:createLunaOutcomes({ledger,env:ON,warn:()=>{}})});
 assert.deepEqual(ledgerCalls(net.calls),[],'PAPERWORLD_SKILL_LEDGER=off wins');
});

test('direct chat: one run for Luna\'s reply — surface, turn, model, owner, linked reply, deduplicated and reconciled usage',async()=>{
 const net=network();const rec=recorder(net);
 const {r}=await chat({net,...rec});
 assert.equal(r.status,200);
 const runs=lunaRuns(net.calls);
 assert.equal(runs.length,1);
 const [x]=runs;
 assert.equal(x.row.owner_id,OWNER,'the authenticated owner, never a body field');
 assert.equal(x.row.director_id,'listening-director');
 assert.deepEqual([x.row.surface,x.row.turn_kind,x.row.result_author,x.row.requested_model],['chat','reply','director','test-model']);
 assert.match(x.row.prompt_sha256,/^[0-9a-f]{64}$/);
 assert.equal(x.row.brief_fingerprint,null,'brief HMAC only with the server salt in the ledger env');
 assert.deepEqual(x.row.skills,[],'chat selects no Luna skill (no explicit task)');
 assert.equal(x.usage.length,1,'one model call, its usage event sent twice plus a replay: one row');
 assert.equal(x.usage[0].usage_id,'call-0');
 assert.equal(x.finish.length,1);
 assert.equal(x.finish[0].technical_status,'succeeded');
 assert.equal(x.finish[0].usage_reconciliation,'match');
 assert.deepEqual(x.link,[{result_message_id:REQ,result_kind:'director_reply',result_linked_at:x.link[0].result_linked_at,result_link_status:'linked'}]);
 assert.deepEqual(x.validations.map(v=>v.validator).sort(),['evidence','execution_claim','friends_edition','production_claim','repository']);
 assert.ok(x.validations.every(v=>v.verdict==='no_violation_found'));
 assert.deepEqual(x.exceptions,[],'a routine success records no exception and notifies nobody');
});

test('attribution: Matt\'s routing and summary, the Worker and the Developer are never recorded as Luna',async()=>{
 // delegation: three model calls (Matt route, Luna report, Matt summary): only Luna's call is in her run
 let net=network(),rec=recorder(net);
 await matt({net,...rec,intent:{director:'listening-director',action:'investigate'}});
 let runs=lunaRuns(net.calls);
 assert.equal(runs.length,1);
 assert.deepEqual([runs[0].row.surface,runs[0].row.turn_kind,runs[0].row.result_author],['delegation','report','matt']);
 assert.deepEqual(runs[0].usage.map(u=>u.usage_id),['call-1'],'only Luna\'s own model call');
 assert.equal(runs[0].finish[0].usage_reconciliation,'match');
 assert.equal(runs[0].link[0].result_kind,'delegated_report','the stored message is Matt\'s summary (author matt)');
 // investigation: five calls (Matt route, Luna scope, Worker, Luna review, Matt report): two Luna runs
 net=network();rec=recorder(net);
 const inv=await investigate({net,...rec});
 assert.equal(inv.r.status,200);
 runs=lunaRuns(net.calls);
 assert.deepEqual(runs.map(x=>x.row.turn_kind),['investigation_scope','investigation_review']);
 assert.deepEqual(runs.map(x=>x.usage.map(u=>u.usage_id)),[['call-1'],['call-3']],'never the Worker (call-2) or Matt (call-0, call-4)');
 assert.ok(runs.every(x=>x.row.surface==='investigation'&&x.row.result_author==='director'));
 assert.ok(runs.every(x=>x.ref[0]?.result_ref_kind==='agent_job'&&x.ref[0].result_ref_id===REQ));
 assert.notEqual(runs[0].row.request_key_sha256,runs[1].row.request_key_sha256,'scope and review are not retries of each other');
 // another Director: nothing for Luna (Joey), and Crow keeps its own unchanged run
 net=network();rec=recorder(net);
 await matt({net,...rec,intent:{director:'pokemon-director',action:'investigate'}});
 assert.deepEqual(runsOf(net.calls),[]);
 net=network();rec=recorder(net);
 await chat({net,...rec,agentId:'studio-director',message:'Write a short synthetic verse.'});
 const crow=runsOf(net.calls);
 assert.equal(crow.length,1);
 assert.equal(crow[0].row.director_id,'studio-director');
 assert.ok(!('turn_kind' in crow[0].row)&&!('result_author' in crow[0].row),'Crow rows are written exactly as before');
 assert.deepEqual(crow[0].validations,[],'no Luna validators on Crow');
});

test('task planning: its own run, usage split from the reply in the same session, linked to the mission; Developer outcomes are not Luna\'s',async()=>{
 const net=network();const rec=recorder(net);
 const {r}=await chat({net,...rec,canDelegate:true,message:'Authorize code changes: fix the concert list.',reply:'I will hand this over. START_DEVELOPER_TASK'});
 assert.equal(r.body.execution,'task_planned');
 const runs=lunaRuns(net.calls);
 assert.deepEqual(runs.map(x=>x.row.turn_kind),['reply','task_spec']);
 const [reply,plan]=runs;
 assert.deepEqual(reply.usage.map(u=>u.usage_id),['call-0']);
 assert.deepEqual(plan.usage.map(u=>u.usage_id),['call-1'],'the specification turn only');
 assert.equal(reply.finish[0].usage_reconciliation,'match');
 assert.equal(plan.finish[0].usage_reconciliation,'match','reconciled against the totals before its own turn');
 assert.equal(plan.ref[0].result_ref_kind,'mission');
 assert.equal(plan.ref[0].result_ref_id,REQ);
 assert.equal(plan.validations.find(v=>v.validator==='task_spec').verdict,'no_violation_found');
 // a planned task supports the reply's hand-off; nothing else was executed
 assert.equal(reply.validations.find(v=>v.validator==='execution_claim').verdict,'no_violation_found');
 // Matt route: the same, through Matt; Matt's router call is not in Luna's run
 const n2=network();const r2=recorder(n2);
 await matt({net:n2,...r2,intent:{director:'listening-director',action:'build'},intake:true,spec:SPEC_BAD});
 const [p2]=lunaRuns(n2.calls);
 assert.equal(p2.row.turn_kind,'task_spec');
 assert.deepEqual(p2.usage.map(u=>u.usage_id),['call-1']);
 // an invalid specification: a skill-weakness HYPOTHESIS, never a technical failure of Luna's turn
 assert.equal(p2.finish[0].technical_status,'succeeded');
 assert.deepEqual(p2.validations.find(v=>v.validator==='task_spec'),{run_id:p2.row.run_id,validator:'task_spec',validator_version:'1',verdict:'fail',reason:'unsafe_test_id'});
 assert.deepEqual(p2.exceptions,[{run_id:p2.row.run_id,kind:'skill_weakness_hypothesis',layer:'skill',reason:'task_spec:unsafe_test_id'}]);
});

test('daily idea: only Luna\'s idea is recorded (not Joey\'s or Crow\'s), linked to its proposal, with the Luna Skills manifest',async()=>{
 const old=process.env.PAPERWORLD_LUNA_SKILLS;process.env.PAPERWORLD_LUNA_SKILLS='on';
 try{
  const net=network();const rec=recorder(net);
  const {r}=await ideas({net,...rec});
  assert.equal(r.status,200);
  const runs=lunaRuns(net.calls);
  assert.equal(runs.length,1);
  const [x]=runs;
  assert.deepEqual([x.row.surface,x.row.turn_kind,x.row.result_author],['daily-idea','idea','director']);
  const m=lunaSkills('idea',{task:'improve'}).manifest.selected[0];
  assert.deepEqual(x.row.skills,[{name:'product-improvement',version:'1.0',sha256:m.sha256,contentSha256:m.contentSha256,source:'luna'}]);
  assert.deepEqual(x.ref[0].result_ref_kind,'proposal');
  assert.equal(x.ref[0].result_ref_id,PROPOSAL);
  assert.equal(runsOf(net.calls).length,1,'no other Director recorded');
 }finally{if(old===undefined)delete process.env.PAPERWORLD_LUNA_SKILLS;else process.env.PAPERWORLD_LUNA_SKILLS=old}
});

test('failure paths: a failed turn is technical and operational; ledger outages never change or break the reply',async()=>{
 let net=network(),rec=recorder(net);
 let {r}=await chat({net,...rec,failAt:0});
 assert.equal(r.status,503);
 let [x]=lunaRuns(net.calls);
 assert.equal(x.finish[0].technical_status,'failed');
 assert.equal(x.finish[0].error_code,'model_reply');
 assert.deepEqual(x.exceptions.map(e=>[e.kind,e.layer,e.reason]),[['turn_failed','operational','model_reply']]);
 assert.deepEqual(x.link,[{result_link_status:'not_persisted'}]);
 // Matt's summary fails AFTER Luna's report: Luna's run stays succeeded; it was not her failure
 net=network();rec=recorder(net);
 ({r}=await matt({net,...rec,intent:{director:'listening-director',action:'investigate'},failAt:2}));
 assert.equal(r.status,503);
 [x]=lunaRuns(net.calls);
 assert.equal(x.finish[0].technical_status,'succeeded');
 assert.deepEqual(x.exceptions,[]);
 assert.deepEqual(x.link,[{result_link_status:'not_persisted'}]);
 // the Worker fails: Luna's scope run is not failed
 net=network();rec=recorder(net);
 ({r}=await investigate({net,...rec,failAt:2}));
 assert.equal(r.status,503);
 const inv=lunaRuns(net.calls);
 assert.deepEqual(inv.map(y=>y.row.turn_kind),['investigation_scope']);
 assert.equal(inv[0].finish[0].technical_status,'succeeded');
 // the reply is not stored: recorded as not_persisted, never "linked"
 net=network();rec=recorder(net);
 await chat({net,...rec,persist:false});
 [x]=lunaRuns(net.calls);
 assert.deepEqual(x.link,[{result_link_status:'not_persisted'}]);
 // every ledger write fails: the owner gets exactly the same reply
 const ok=network();const okRec=recorder(ok);const good=await chat({net:ok,...okRec});
 net=network({fail:true});rec=recorder(net);
 const bad=await chat({net,...rec});
 assert.deepEqual(bad.r,good.r);
});

test('deduplication: repeated SDK events, a re-sent request and repeated finishes/records write once',async()=>{
 const net=network();const rec=recorder(net);
 const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
 const s=sdk(['Synthetic Luna reply.']);
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>memoryOf(a.actor,'workshop')},threadRecall:{load:async()=>({text:'',messageCount:0})},
  replyPersistence:{save:async()=>true},taskIntake:{available:async()=>false},fetcher:net.fetcher,outcomeLedger:rec.ledger,
  lunaOutcomes:rec.outcomes,budgetVerified:()=>true,clientFactory:s.factory});
 const body=JSON.stringify({agentId:'listening-director',threadId:THREAD,requestId:REQ,message:'Hello',consent:CONSENT});
 assert.equal((await api.handle({headers:HEADERS,body})).status,200);
 assert.equal((await api.handle({headers:HEADERS,body})).status,409,'the same request is refused, not run twice');
 await settled();
 const runs=lunaRuns(net.calls);
 assert.equal(runs.length,1);
 assert.equal(runs[0].usage.length,1);
 // every write is idempotent at the database
 for(const c of ledgerCalls(net.calls).filter(c=>c.method==='POST'&&!c.url.includes('/rpc/')))
  assert.match(c.prefer,/resolution=ignore-duplicates/,c.url);
 // the handle itself: finish/record once
 const n2=network();const r2=recorder(n2);
 const run=r2.outcomes.begin({ownerId:OWNER,surface:'chat',requestKey:REQ2,model:'test-model',prompt:'p',brief:'b',luna:lunaSkills('chat')});
 run.done();run.done();run.fail('late');
 run.check({text:'I fixed it.',facts:{executed:[],repositories:['mr-tanq/concerts'],evidence:null}});
 await settled();
 const [y]=lunaRuns(n2.calls);
 assert.equal(y.finish.length,1);
 assert.equal(y.finish[0].technical_status,'succeeded','a late fail cannot overwrite');
});

test('natural feedback: tentative hints only, exact correlation in the database, HMAC dedup, no text; silence and praise record nothing',async()=>{
 const cases=[['Λάθος','reject'],['wrong','reject'],['From now on keep it shorter','prefer'],['Actually it should be the Tonight tab','correct'],
  ['I approve this result','approve'],['Thanks, great!',null],['Perfect',null],['ok',null],['Λάθος, αλλά ίσως',null],['"wrong" he said',null]];
 for(const [message,kind] of cases){
  const net=network();const rec=recorder(net);
  await chat({net,...rec,message});
  const hints=net.calls.filter(c=>c.url.includes('/rpc/paperworld_skill_run_hint_v1'));
  if(kind===null){assert.equal(hints.length,0,message);continue}
  assert.equal(hints.length,1,message);
  const b=hints[0].body;
  assert.deepEqual(Object.keys(b).sort(),['p_director','p_hint_key','p_kind','p_message_sha256','p_owner','p_request','p_thread']);
  assert.deepEqual([b.p_owner,b.p_director,b.p_thread,b.p_kind,b.p_request],[OWNER,'listening-director',THREAD,kind,REQ],
   'bound to THIS request, whose stored reply has the request id');
  assert.equal(b.p_hint_key,hintKey({salt:SALT,ownerId:OWNER,threadId:THREAD,requestId:REQ}));
  assert.equal(b.p_message_sha256,crypto.createHash('sha256').update(message.trim()).digest('hex'),'proof of which owner message');
  assert.ok(!JSON.stringify(net.calls).includes(message),'no feedback text anywhere');
  const order=net.calls.map(c=>c.url);
  assert.ok(order.indexOf('local:reply_saved')>=0&&order.findIndex(u=>u.includes('/rpc/'))>order.indexOf('local:reply_saved'),
   'sent only after the reply was stored: the database needs it to prove the order');
 }
 // a retried owner message has the same key (the database stores it once); another message another key
 assert.equal(hintKey({salt:SALT,ownerId:OWNER,threadId:THREAD,requestId:REQ}),hintKey({salt:SALT,ownerId:OWNER,threadId:THREAD,requestId:REQ}));
 assert.notEqual(hintKey({salt:SALT,ownerId:OWNER,threadId:THREAD,requestId:REQ}),hintKey({salt:SALT,ownerId:OTHER,threadId:THREAD,requestId:REQ}));
 // a request that is rejected, fails, or whose reply is not stored: no hint at all (nothing can be proven)
 for(const o of [{persist:false},{failAt:0}]){
  const net=network();const rec=recorder(net);
  await chat({net,...rec,message:'Λάθος',...o});
  assert.equal(net.calls.filter(c=>c.url.includes('/rpc/')).length,0,JSON.stringify(o));
 }
 {
  const net=network();const rec=recorder(net);
  const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
  const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
   memoryLoader:{load:async a=>memoryOf(a.actor,'workshop')},threadRecall:{load:async()=>({text:'',messageCount:0})},
   replyPersistence:{save:async()=>true},taskIntake:{available:async()=>false},fetcher:net.fetcher,outcomeLedger:rec.ledger,
   lunaOutcomes:rec.outcomes,budgetVerified:()=>false,clientFactory:sdk(['x']).factory});
  const r=await api.handle({headers:HEADERS,body:JSON.stringify({agentId:'listening-director',threadId:THREAD,requestId:REQ,message:'Λάθος',consent:CONSENT})});
  await settled();
  assert.equal(r.status,403);
  assert.equal(net.calls.filter(c=>c.url.includes('/rpc/')).length,0,'a rejected request records nothing');
 }
 // no salt: never an unkeyed fingerprint, nothing sent
 let net=network();let rec=recorder(net,{PAPERWORLD_LUNA_OUTCOMES:'on'});
 await chat({net,...rec,message:'Λάθος'});
 assert.equal(net.calls.filter(c=>c.url.includes('/rpc/')).length,0);
 assert.equal(await rec.outcomes.feedback({ownerId:OWNER,threadId:THREAD,requestId:REQ,text:'Λάθος'}),'no_salt');
 // other Directors and Matt's thread: no hint at all
 net=network();rec=recorder(net);
 await chat({net,...rec,agentId:'studio-director',message:'Λάθος'});
 await matt({net,...rec,intent:{director:'listening-director',action:'answer'}});
 assert.equal(net.calls.filter(c=>c.url.includes('/rpc/')).length,0);
 // what the database answers is only passed on; uncorrelated stores nothing (SQL test covers the rules)
 net=network({hintState:'uncorrelated'});rec=recorder(net);
 assert.equal(await rec.outcomes.feedback({ownerId:OWNER,threadId:THREAD,requestId:REQ,text:'Λάθος'}),'uncorrelated');
 net=network({hintState:'surprise'});rec=recorder(net);
 assert.equal(await rec.outcomes.feedback({ownerId:OWNER,threadId:THREAD,requestId:REQ,text:'Λάθος'}),'unavailable','unknown answers are not trusted');
 assert.equal(await rec.outcomes.feedback({ownerId:OWNER,threadId:THREAD,requestId:REQ,text:''}),'no_hint','silence');
});

test('privacy: no prompt, reply, brief or feedback text in any ledger write; codes, hashes and ids only',async()=>{
 const net=network();const rec=recorder(net);
 const secretWords=['SYNTHETIC NOTE','Synthetic Luna reply','Synthetic Luna report','Synthetic Matt summary','Synthetic worker analysis',
  'concert list','Investigate missing','Show concerts again'];
 await chat({net,...rec,canDelegate:true,reply:'Synthetic Luna reply. START_DEVELOPER_TASK'});
 await matt({net,...rec,intent:{director:'listening-director',action:'investigate'}});
 await investigate({net,...rec,review:'Synthetic Luna review. I fixed js/other.js and it is live now.'});
 const written=JSON.stringify(ledgerCalls(net.calls).map(c=>[c.url,c.body]));
 for(const w of secretWords)assert.ok(!written.includes(w),w);
 assert.doesNotMatch(written,/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
 // the review's false claims are recorded as codes
 const review=lunaRuns(net.calls).find(x=>x.row.turn_kind==='investigation_review');
 assert.deepEqual(review.validations.filter(v=>v.verdict==='fail').map(v=>v.validator+':'+v.reason).sort(),
  ['execution_claim:unsupported_execution_claim:code_changed','production_claim:unverified_production_claim','scope:cites_unread_file']);
 assert.ok(review.exceptions.every(e=>e.kind==='validator_fail'&&e.layer==='skill'));
});

test('skill manifest: names, versions and hashes from Luna Skills; a denied skill is an exception, never a fallback',()=>{
 assert.deepEqual(skillContext(null),{engine:'on',manifest:[],fallbacks:[],denied:[]});
 const denied={manifest:{version:'luna-skills/v1',engine:'on',status:'denied',reason:'segments_invalid',selected:[],
  denied:[{name:'developer-task-planning',reason:'segments_invalid'}]}};
 assert.deepEqual(skillContext(denied).denied,[{name:'developer-task-planning',reason:'segments_invalid'}]);
 assert.deepEqual(skillContext({manifest:{version:'other'}}).manifest,[],'unknown manifest: nothing claimed');
});
