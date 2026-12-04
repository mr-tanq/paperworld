'use strict';
// Production hotfix (A0 acceptance failure, 2026-12-04 16:29 UTC, reply bc473458-c8dc-4e93-8881-d5e0828d13c2,
// Outcome Ledger run 04fffdce-c432-4520-8f54-eb21e50eb01c). The owner asked Luna to investigate with Data Health and
// App Inspector, without code changes and without a Developer task. Production classified it as ordinary
// conversation: no investigation mission, no evidence, and Luna asked the owner to run the workflows by hand,
// although fresh digest-verified reports were already stored.
// These tests pin the exact request and run it end to end through the real intake and the real Luna Health
// service, with a synthetic database. No network, no AI, no production state.
const test=require('node:test'),assert=require('node:assert/strict');
const X=require('../server/luna/execution.cjs');
const {lunaMode,diagnosticKinds,requestRestrictions,ownerAuthority}=X;
const {makeMattTaskIntake}=require('../server/v5-matt-task-intake.cjs');
const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
const {createLunaOutcomes}=require('../server/luna/luna-outcomes.cjs');
const LUNA='listening-director',BOTH=['data_health','app_inspection'];

const PRODUCTION='Θέλω να εξετάσεις την τρέχουσα κατάσταση του Listening Mirror χρησιμοποιώντας το Data Health και το App Inspector. '+
 'Ανάλαβε εσύ ολόκληρη τη διερεύνηση, εντόπισε το σημαντικότερο πραγματικό πρόβλημα και παρουσίασέ μου τεκμηριωμένα ευρήματα. '+
 'Μην κάνεις αλλαγές στον κώδικα και μην ξεκινήσεις Developer task.';

test('the exact production request is a read-only investigation of both diagnostics',()=>{
 assert.equal(lunaMode(PRODUCTION),'read_only');
 assert.deepEqual(diagnosticKinds(PRODUCTION),BOTH);
 const r=requestRestrictions(PRODUCTION);
 assert.equal(r.repository,true);assert.deepEqual([...r.unresolved],[]);
 const a=ownerAuthority(PRODUCTION,{directorId:LUNA});
 assert.deepEqual([a.mode,a.writes],['read_only',false]);
 // the same request through Matt's router never gains Joey's routed hand-off either
 assert.equal(ownerAuthority(PRODUCTION,{directorId:'pokemon-director',routed:true}).writes,false);
});

test('equivalent phrasings in Greek, Greeklish and English',()=>{
 for(const message of [
  'Εξέτασε το Listening Mirror με χρήση του Data Health και του App Inspector, χωρίς αλλαγές στον κώδικα.',
  'Κάνε διερεύνηση μέσω του Data Health και του App Inspector. Μην κάνεις καμία αλλαγή.',
  'Χρησιμοποιώντας το Data Health και το App Inspector, βρες το σημαντικότερο πρόβλημα. Να μην γίνει καμία αλλαγή στον κώδικα.',
  'Thelw na exetaseis to Listening Mirror xrisimopoiontas to Data Health kai to App Inspector. Min kaneis allages ston kodika kai min ksekiniseis developer task.',
  'Examine the current state of Listening Mirror using Data Health and App Inspector. Do not make changes to the code and do not start a Developer task.',
  'Investigate Listening Mirror via Data Health and the App Inspector; do not start a developer task.'
 ]){
  assert.deepEqual(diagnosticKinds(message),BOTH,message);
  assert.equal(lunaMode(message),'read_only',message);
  assert.equal(ownerAuthority(message,{directorId:LUNA}).writes,false,message);
 }
});

test('the new restriction forms are structural and keep their scope',()=>{
 // whole repository
 for(const message of ['Μην κάνεις αλλαγές στον κώδικα','Μην κάνεις αλλαγές','Να μην γίνει καμία αλλαγή στα αρχεία',
  'Min kaneis allages ston kodika','Μην ξεκινήσεις Developer task','Do not start a developer task','Don\'t open any coding task',
  'Min ksekiniseis developer task'])
  assert.equal(lunaMode(message),'read_only',message);
 // scoped: the repair stays authorised, only the named area is protected
 for(const [message,paths] of [
  ['Φτιάξε το Archive tab, μην κάνεις αλλαγές στο CSS',['css/']],
  ['Ftiaxe to Archive tab, min kaneis allages sta tests',['tests/']],
  ['Fix the Archive tab and do not make changes to the server',['server/']]
 ]){
  const a=ownerAuthority(message,{directorId:LUNA});
  assert.deepEqual([a.mode,a.writes,[...a.protectedPaths]],['code_change',true,paths],message);
 }
 // a negation after "and/και" starts a new restriction: it is not swallowed into the previous object
 assert.deepEqual([...requestRestrictions('Fix the list without touching scripts and do not touch tests').paths],['scripts/','tests/']);
 assert.deepEqual([...requestRestrictions('Φτιάξε τη λίστα χωρίς να πειράξεις τα scripts και μην αλλάξεις τα τεστ').paths],['scripts/','tests/']);
});

test('denials, questions and unrelated wording do not request diagnostics',()=>{
 for(const [message,kinds] of [
  ['Τι κάνει το App Inspector;',[]],
  ['What does App Inspector do?',[]],
  ['Πώς δουλεύει το Data Health;',[]],
  ['Μην χρησιμοποιήσεις το App Inspector, τρέξε μόνο το Data Health',['data_health']],
  ['Χωρίς να χρησιμοποιήσεις το Data Health, τρέξε το App Inspector',['app_inspection']],
  ['Min xrisimopoiiseis to App Inspector',[]],
  ['Do not use the App Inspector, run Data Health',['data_health']],
  ['Run Data Health without using the App Inspector',['data_health']]
 ])assert.deepEqual(diagnosticKinds(message),kinds,message);
 assert.equal(lunaMode('Τι κάνει το App Inspector;'),'conversation');
});

test('PR #385 review: denials of the new request verbs and informational questions request nothing',()=>{
 for(const message of ['Do not examine Data Health','Do not inspect the App Inspector','Don\'t investigate Data Health',
  'Μην εξετάσεις το Data Health','Min xrhsimopoiiseis to App Inspector','How do I use Data Health?'])
  assert.deepEqual(diagnosticKinds(message),[],message);
});

// Every request verb, alone and denied, in every language: a verb that can request a diagnostic can always be denied.
const VERBS={
 en:{forms:['Run','Request','Check','Show','Use','Examine','Investigate','Inspect','Refresh','Fetch','Start','Get','Verify'],
  deny:['Do not ','Don\'t ','Never ','Avoid ','No need to '],tail:' Data Health'},
 el:{forms:['Χρησιμοποίησε','Τρέξε','Έλεγξε','Εξέτασε','Διερεύνησε','Ζήτησε','Δείξε μου'],
  deny:['Μην ','Μη ','Χωρίς να ','Δεν θέλω να '],denied:['χρησιμοποιήσεις','τρέξεις','ελέγξεις','εξετάσεις','διερευνήσεις','ζητήσεις','δείξεις'],tail:' το Data Health'},
 gl:{forms:['Xrisimopoiise','Xrhsimopoihse','Trekse','Elegxe','Eksetase','Exetase','Dierevnise'],
  deny:['Min ','Mhn ','Xoris na ','Den thelo na '],denied:['xrisimopoiiseis','xrhsimopoihseis','trekseis','elegxeis','eksetaseis','exetaseis','dierevniseis'],tail:' to Data Health'}
};
test('every request verb requests the diagnostic, and every denied form requests nothing (en/el/gl)',()=>{
 for(const [lang,v] of Object.entries(VERBS)){
  for(const form of v.forms)assert.deepEqual(diagnosticKinds(form+v.tail),['data_health'],lang+': '+form);
  for(const neg of v.deny)for(const form of v.denied||v.forms.map(f=>f.toLowerCase())){
   const message=neg+form+v.tail;
   assert.deepEqual(diagnosticKinds(message),[],lang+': '+message);
   // a denial of one diagnostic never removes a separate request for the other
   const other=lang==='en'?message+', run App Inspector':lang==='el'?message+', τρέξε το App Inspector':message+', trekse to App Inspector';
   assert.deepEqual(diagnosticKinds(other),['app_inspection'],other);
  }
 }
});
test('informational questions are not execution requests; requests phrased as questions still are',()=>{
 for(const message of ['How do I use Data Health?','How does the App Inspector work?','How to use the App Inspector?',
  'What is Data Health?','What does App Inspector do?','Why does Data Health use so much time?','Can I use Data Health on my phone?',
  'Πώς χρησιμοποιώ το Data Health;','Πώς να τρέξω το App Inspector;','Τι είναι το Data Health;','Τι κάνει το App Inspector;',
  'Γιατί αργεί το Data Health;','Pws xrisimopoiw to Data Health?','Ti einai to App Inspector?','Pws douleuei to Data Health?'])
  assert.deepEqual(diagnosticKinds(message),[],message);
 for(const [message,kinds] of [
  ['Can you run Data Health?',['data_health']],['Could you check the App Inspector?',['app_inspection']],
  ['Μπορείς να τρέξεις το Data Health;',['data_health']],['Mporeis na trekseis to App Inspector?',['app_inspection']],
  ['Τι δείχνει το τελευταίο Data Health;',['data_health']],['Show me the latest App Inspector results',['app_inspection']]
 ])assert.deepEqual(diagnosticKinds(message),kinds,message);
 // the production fixture is unchanged
 assert.deepEqual(diagnosticKinds(PRODUCTION),BOTH);
 assert.equal(lunaMode(PRODUCTION),'read_only');
});

// ---------------------------------------------------------------------------------------------------
// End to end: Luna's chat handler -> real intake -> real Luna Health service -> synthetic database.
const owner='11111111-1111-4111-8111-111111111111',thread='22222222-2222-4222-8222-222222222222';
const requestId='bc473458-c8dc-4e93-8881-d5e0828d13c2';
const ownerToken='synthetic.owner.session.token.0123456789';
function world({fresh=true}={}){
 const missions=new Map(),calls={github:0,dispatch:0,health:[]};
 const generatedAt=new Date(Date.now()-3*3600000).toISOString();
 const evidence={
  data_health:{kind:'data_health',runId:9101,generatedAt,artifactDigestVerified:true,
   checks:[{id:'festival_freshness',status:'fail',observation:'12 festival sources older than 7 days'}]},
  app_inspection:{kind:'app_inspection',runId:9102,generatedAt,artifactDigestVerified:true,
   checks:[{id:'archive_tab',status:'pass',observation:'Archive tab renders 240 rows'}]}
 };
 let health;
 const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
 // The same semantics as paperworld_luna_reconcile_diagnostics_v1 (sql/paperworld_luna_execution_v1.sql).
 const reconcile=()=>{for(const m of missions.values()){
  if(m.status!=='verifying'||m.policy?.executionMode!=='read_only'||m.report?.kind!=='diagnostics')continue;
  const found=Object.fromEntries(m.report.kinds.filter(k=>fresh).map(k=>[k,evidence[k]]));
  if(Object.keys(found).length===m.report.kinds.length)Object.assign(m,{status:'completed',updated_at:new Date().toISOString(),
   report:{kind:'diagnostics',kinds:m.report.kinds,evidence:found,verified:true,diagnosticState:'verified'}});
 }return fresh?[]:BOTH};
 const fetcher=async(url,args={})=>{
  const u=new URL(url),method=args.method||'GET';
  if(u.hostname==='api.github.com'){calls.github++;if(/dispatches$/.test(u.pathname))calls.dispatch++;
   return json(/runs$/.test(u.pathname)?{workflow_runs:[]}:{id:1,path:'.github/workflows/'+u.pathname.split('/').pop(),state:'active'})}
  if(u.pathname==='/functions/v1/paperworld-luna-health'){
   calls.health.push(JSON.parse(args.body));
   return health.handle(new Request(url,{method,headers:args.headers,body:args.body}));
  }
  if(u.pathname==='/auth/v1/user')return json({id:args.headers.Authorization==='Bearer '+ownerToken?owner:thread});
  if(u.pathname==='/rest/v1/rpc/paperworld_luna_diagnostic_report_v1'){const {p_kind}=JSON.parse(args.body);return json(fresh?evidence[p_kind]:null)}
  if(u.pathname==='/rest/v1/rpc/paperworld_luna_reconcile_diagnostics_v1')return json(reconcile());
  if(u.pathname==='/rest/v1/rpc/paperworld_luna_begin_ingest_v1')return json({state:'allowed',known:[]});
  if(u.pathname==='/rest/v1/rpc/paperworld_luna_diagnostic_claim_v1')return json('claimed');
  if(u.pathname==='/rest/v1/paperworld_autonomous_missions_v5'){
   const q=u.searchParams,match=m=>[...q.entries()].every(([k,v])=>{
    if(k==='id')return m.id===v.slice(3);
    if(k==='owner_id')return m.owner_id===v.slice(3);
    if(k==='thread_id')return m.thread_id===v.slice(3);
    if(k==='project_id')return m.project_id===v.slice(3);
    if(k==='status')return m.status===v.slice(3);
    if(k==='policy->>executionMode')return m.policy?.executionMode===v.slice(3);
    if(k==='report->>kind')return m.report?.kind===v.slice(3);
    if(k==='report->>reviewedAt')return m.report?.reviewedAt===undefined;
    if(k==='report->kinds')return JSON.stringify(m.report?.kinds)===v.slice(3);
    return true;
   });
   if(method==='POST'){const row=JSON.parse(args.body);if(missions.has(row.id))return json({},409);
    missions.set(row.id,{...row,updated_at:new Date().toISOString()});return json([missions.get(row.id)],201)}
   const rows=[...missions.values()].filter(match);
   if(method==='PATCH'){for(const m of rows)Object.assign(m,JSON.parse(args.body));return json(rows)}
   return json(rows);
  }
  throw Error('unexpected request '+method+' '+u.hostname+u.pathname);
 };
 return {missions,calls,fetcher,evidence,setHealth:h=>{health=h}};
}
async function runChat(w,message=PRODUCTION){
 const {createLunaHealth}=await import('../supabase/functions/paperworld-luna-health/index.mjs');
 w.setHealth(createLunaHealth({fetcher:w.fetcher,environment:key=>({
  PAPERWORLD_OWNER_ID:owner,PAPERWORLD_LUNA_DIAGNOSTICS:'on',
  PAPERWORLD_LUNA_DIAGNOSTIC_ACTIONS_TOKEN:'synthetic_actions_token_12345678',
  GITHUB_COPILOT_USER_TOKEN:'synthetic_read_token_123456789',SUPABASE_SERVICE_ROLE_KEY:'synthetic_service_key_123456789'})[key]}));
 const intake=makeMattTaskIntake({fetcher:w.fetcher,secret:'sb_secret_synthetic'});
 const seen={prompts:[],surfaces:[],submits:0,saved:null};
 const api=makeDirectorChat({
  oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:owner}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>({actor:a.actor,projectId:'workshop',text:'',included:0,capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:'',messageCount:0})},
  replyPersistence:{save:async a=>{seen.saved=a.content;return true}},
  budgetVerified:()=>true,fetcher:w.fetcher,
  taskIntake:{...intake,available:async()=>true,submit:async()=>{seen.submits++;throw Error('no task may be submitted')}},
  lunaOutcomes:(()=>{const real=createLunaOutcomes({env:{}});
   return {...real,begin:a=>{seen.surfaces.push(a.surface);return real.begin(a)}}})(),
  mattThreadLookup:async()=>thread,
  clientFactory:async()=>({start:async()=>{},stop:async()=>{},
   listModels:async()=>[{id:'m',billing:{tokenPrices:{inputPrice:1,outputPrice:1,batchSize:1000}}}],
   createSession:async()=>({sendAndWait:async({prompt})=>{seen.prompts.push(prompt);
    return {data:{content:'Τα επαληθευμένα ευρήματα: Data Health run #9101 …'}}},disconnect:async()=>{}})})
 });
 const r=await api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer '+ownerToken},
  body:JSON.stringify({agentId:LUNA,threadId:thread,requestId,message,consent:CONSENT})});
 return {r,seen};
}

test('acceptance: the production request persists an investigation with the stored, digest-verified evidence',async()=>{
 const w=world();
 const {r,seen}=await runChat(w);
 assert.equal(r.status,200);
 // 1. a durable read-only investigation mission, keyed by the request id
 const m=w.missions.get(requestId);
 assert.ok(m,'investigation mission persisted');
 assert.equal(m.policy.executionMode,'read_only');assert.equal(m.spec,undefined);assert.equal(m.engine,undefined);
 // 2. both fresh reports were reused: no workflow dispatch, no GitHub call at all
 assert.deepEqual(w.calls.health,[{action:'diagnostic',kinds:BOTH}]);
 assert.equal(w.calls.github,0);assert.equal(w.calls.dispatch,0);
 // 3. the mission holds the verified evidence of both diagnostics
 assert.equal(m.status,'completed');
 assert.equal(m.report.verified,true);
 assert.deepEqual(m.report.evidence,w.evidence);
 // 4. Luna answers from that evidence (investigation-review), in one turn, with no task and no planner
 assert.deepEqual(seen.surfaces,['investigation-review']);
 assert.equal(seen.prompts.length,1);
 assert.match(seen.prompts[0],/SERVER EXECUTION RECORD/);
 assert.match(seen.prompts[0],/"runId":9101/);assert.match(seen.prompts[0],/"runId":9102/);
 assert.match(seen.prompts[0],/run #ID and generation date/);
 assert.equal(seen.submits,0);
 assert.equal(r.body.execution,'read_only');
 assert.ok(seen.saved,'the reply is persisted');
 // 5. the evidence is marked reviewed once, so it is not presented again as new
 assert.ok(m.report.reviewedAt);
});

test('acceptance: without fresh reports the request is persisted as pending and the workflows are requested once',async()=>{
 const w=world({fresh:false});
 const {r,seen}=await runChat(w);
 assert.equal(r.status,200);
 const m=w.missions.get(requestId);
 assert.equal(m.status,'verifying');assert.equal(m.report.verified,false);
 assert.equal(w.calls.dispatch,2,'one dispatch per workflow, by the server, never by the owner');
 assert.deepEqual(seen.surfaces,['chat']);
 assert.match(seen.prompts[0],/"state":"verifying"/);
 assert.equal(seen.submits,0);
 assert.equal(r.body.execution,'read_only');
});
