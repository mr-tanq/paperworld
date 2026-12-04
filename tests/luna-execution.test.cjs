'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {makeMattTaskIntake}=require('../server/v5-matt-task-intake.cjs');
const {lunaMode,diagnosticKinds,missionAcknowledgement}=require('../server/luna/execution.cjs');
const {FILES}=require('../server/listening-repo-reader.cjs');
const ownerId='11111111-1111-4111-8111-111111111111';
const requestId='22222222-2222-4222-8222-222222222222';
const threadId='33333333-3333-4333-8333-333333333333';
const token='synthetic_owner_token_123456789';
const json=value=>Response.json(value);

test('read-only mode ignores model authority and never uses coding RPCs or a GitHub mutation',async()=>{
 for(const message of ['Investigate missing artwork. Do not edit any code.',
  'Διερεύνησε τις εικόνες χωρίς αλλαγές στον κώδικα.', 'Τσέκαρε το TicketSwap χωρίς αλλαγές στον κώδικα',
  'Θέλω μόνο ένα report']){
  let row;
  const calls=[];
  const fetcher=async(url,args)=>{
   const u=new URL(url);
   calls.push([u.hostname,u.pathname,args.method]);
   if(u.hostname==='api.github.com'){
    const file=u.pathname.split('/contents/')[1];
    assert.ok(Object.values(FILES).flat().includes(file));
    assert.equal(args.method,'GET');
    assert.equal(args.headers.Authorization,undefined);
    return json({type:'file',path:file,encoding:'base64',size:4,content:'dGVzdA==',sha:'a'.repeat(40)});
   }
   assert.equal(u.pathname,'/rest/v1/paperworld_autonomous_missions_v5');
   if(args.method==='POST')row=JSON.parse(args.body);
   if(args.method==='PATCH')row={...row,...JSON.parse(args.body)};
   return json([row]);
  };
  const intake=makeMattTaskIntake({fetcher,secret:'sb_secret_synthetic'});
  const result=await intake.submit({ownerId,threadId,requestId,directorId:'listening-director',
   message,modelOutput:JSON.stringify({maxFiles:1,allowedPaths:['js/']})});
  assert.equal(result.mode,'read_only');
  assert.equal(row.policy.executionMode,'read_only');
  assert.equal(row.policy.maxAiCalls,0);
  assert.equal(row.spec,undefined);
  assert.equal(result.report.kind,'static_repository');
  assert.ok(calls.some(([host])=>host==='api.github.com'));
 }
});
test('standing authorization accepts actionable maintenance and explicit restrictions override it',()=>{
 assert.equal(lunaMode('Authorize code changes: fix the concert list.'),'code_change');
 assert.equal(lunaMode('Εγκρίνω αλλαγές κώδικα: διόρθωσε τη λίστα.'),'code_change');
 assert.equal(lunaMode('Authorize code changes: investigate only.'),'read_only');
 assert.equal(lunaMode('Εγκρίνω αλλαγές κώδικα: μην αλλάξεις αρχεία.'),'read_only');
 assert.deepEqual(diagnosticKinds('Τρέξε την Υγεία Δεδομένων'),['data_health']);
 assert.deepEqual(diagnosticKinds('Run the App Inspector'),['app_inspection']);
 assert.deepEqual(diagnosticKinds('Do not run the App Inspector'),[]);
 assert.deepEqual(diagnosticKinds('Verify production health for Listening Mirror'),['app_inspection']);
 assert.deepEqual(diagnosticKinds('Check the data freshness'),['data_health']);
 assert.equal(lunaMode('Authorize code changes: check production health'),'read_only');
 assert.deepEqual(diagnosticKinds('What does App Inspector do?'),[]);
});
test('exact TicketSwap behavior and equivalent Greeklish and English intents',()=>{
 const requests=[
  ['Το TicketSwap έχει πρόβλημα, για τσέκαρέ το','maintenance'],
  ['Φτιάξε το TicketSwap','code_change'],
  ['Τσέκαρε το TicketSwap χωρίς αλλαγές στον κώδικα','read_only'],
  ['Θέλω μόνο ένα report','read_only'],
  ['Τρέξε το Data Health και το App Inspector','read_only'],
  ['Τι πιστεύεις για το TicketSwap;','conversation'],
  ['To TicketSwap exei provlima, gia tsekare to','maintenance'],
  ['Ftiaxe to TicketSwap','code_change'],
  ['Tsekare to TicketSwap xoris allages ston kodika','read_only'],
  ['Thelo mono ena report','read_only'],
  ['Ti pisteveis gia to TicketSwap?','conversation'],
  ['TicketSwap is broken, can you check it?','maintenance'],
  ['Fix TicketSwap','code_change'],
  ['Check TicketSwap without changing any files','read_only'],
  ['I want only a report','read_only'],
  ['What do you think about TicketSwap?','conversation'],
  ['Take a look and see what you can do.','conversation']
 ];
 for(const [request,mode] of requests)assert.equal(lunaMode(request),mode,request);
 assert.deepEqual(diagnosticKinds(requests[4][0]),['data_health','app_inspection']);
});
test('maintenance codes only with a concrete finding; a cited line must match the fetched blob and is provenance only',async()=>{
 const message='Το TicketSwap έχει πρόβλημα, για τσέκαρέ το';
 const quote='return pendingTickets.length < 0;';
 const path='js/ticketswap-check.js',sha='a'.repeat(40);
 const task={title:'Fix invalid TicketSwap ticket check',summary:'A valid ticket count cannot be negative.',
  allowedPaths:['js/'],requiredTests:['festival_revisit'],acceptance:['Valid counts are accepted'],maxFiles:1};
 for(const [decision,expectWrite] of [
  [{finding:{path,line:1,quote,problem:'The test rejects every possible ticket count.'},task},true],
  [{finding:{path,line:1,quote:'return fabricatedCount <= 0;',problem:'Claims an issue in source that is not present.'},task},false],
  [{finding:{path,line:1,quote,problem:'The test rejects every possible ticket count.'},task:{...task,allowedPaths:['.github/']}},false],
  [{finding:null},false]
 ]){
  const calls=[];
  const file=Buffer.from(quote);
  let row;
  const intake=makeMattTaskIntake({secret:'sb_secret_synthetic',enabled:()=>true,fetcher:async(url,args)=>{
   const u=new URL(url);
   if(u.hostname==='api.github.com'){
    assert.equal(args.method,'GET');
    return json({type:'file',path:u.pathname.split('/contents/')[1],encoding:'base64',size:file.length,content:file.toString('base64'),sha});
   }
   calls.push(u.pathname);
   if(u.pathname.endsWith('_controller_v5'))return json([{engine:'v1',dispatch_enabled:true,live_adapters:['copilot_agent']}]);
   if(u.pathname.endsWith('_plan_task')||u.pathname.endsWith('_queue_task'))return json(true);
   assert.ok(u.pathname.endsWith('_missions_v5'));
   if(args.method==='POST')row=JSON.parse(args.body);
   if(args.method==='PATCH')row={...row,...JSON.parse(args.body)};
   return json(row?[row]:[]);
  }});
  const source=await intake.maintenanceEvidence(message);
  const out=await intake.submit({ownerId,threadId,requestId,directorId:'listening-director',message,source,
   modelOutput:JSON.stringify(decision)});
  assert.equal(out.state,expectWrite?'queued':'completed');
  assert.equal(calls.some(url=>url.includes('_queue_task')),expectWrite);
  if(expectWrite){
   assert.equal(row.policy.lunaExecution,'maintenance_fix');
   assert.deepEqual(row.policy.lunaFinding,{kind:'source_line_match',path,sha,line:1});
   assert.equal(row.policy.authority.finding.diagnosis,'unverified','a quote match never verifies the diagnosis');
  }else assert.equal(row.policy.executionMode,'read_only');
 }
});
test('acknowledgements distinguish durable states, evidence and pending diagnostics',()=>{
 const statuses=['planned','queued','working','reported','failed','verified'];
 const messages=statuses.map(state=>missionAcknowledgement({state,mode:'read_only'}));
 assert.equal(new Set(messages).size,statuses.length);
 for(const message of messages){
  assert.match(message,/μόνο για ανάγνωση/);
  assert.doesNotMatch(message,/διορθ|Developer/);
 }
 assert.match(missionAcknowledgement({state:'completed',mode:'read_only',
  report:{kind:'app_inspection',diagnosticState:'requested'}}),/Εκκρεμεί επαληθευμένη αναφορά/);
});
const SMOKE='Θέλω να αναλάβεις εσύ τη διερεύνηση. Χρησιμοποίησε τους διαθέσιμους μηχανισμούς Data Health και App Inspector ή ανάθεσε την απαραίτητη διερεύνηση στον κατάλληλο worker. Θέλω τεκμηριωμένο report, χωρίς αλλαγές στον κώδικα και χωρίς μη εγκεκριμένο κόστος.';
const BOTH=['data_health','app_inspection'];
test('the exact Greek smoke request persists both pending diagnostics and never enters task_v1',async()=>{
 assert.deepEqual(diagnosticKinds(SMOKE),BOTH);
 assert.deepEqual(diagnosticKinds('Run Data Health and App Inspector without making code changes.'),BOTH);
 assert.deepEqual(diagnosticKinds('Χρησιμοποίησε Data Health και App Inspector χωρίς να αλλάξεις κώδικα.'),BOTH);
 assert.deepEqual(diagnosticKinds('Run Data Health and App Inspector without using paid AI.'),BOTH);
 assert.deepEqual(diagnosticKinds('Χρησιμοποίησε Data Health και App Inspector χωρίς να χρησιμοποιήσεις πληρωμένο AI.'),BOTH);
 assert.deepEqual(diagnosticKinds('Run Data Health, but do not run App Inspector.'),['data_health']);
 assert.deepEqual(diagnosticKinds('Run Data Health and do not run App Inspector.'),['data_health']);
 assert.equal(lunaMode(SMOKE),'read_only');
 let row,requests=0;
 const intake=makeMattTaskIntake({secret:'sb_secret_synthetic',fetcher:async(url,args)=>{
  const u=new URL(url);
  if(u.pathname.endsWith('/paperworld-luna-health')){
   assert.deepEqual(JSON.parse(args.body),{action:'diagnostic',kinds:BOTH});
   requests++;
   return json({state:'pending',statuses:{data_health:'requested',app_inspection:'pending'}});
  }
  assert.equal(u.pathname,'/rest/v1/paperworld_autonomous_missions_v5');
  if(args.method==='POST'){
   if(row)return new Response(null,{status:409});
   row=JSON.parse(args.body);
  }else assert.equal(args.method,'GET');
  return json([row]);
 }});
 const input={ownerId,threadId,requestId,directorId:'listening-director',message:SMOKE,token,
  modelOutput:JSON.stringify({maxFiles:1,allowedPaths:['js/']})};
 assert.equal((await intake.submit(input)).state,'verifying');
 assert.equal((await intake.submit(input)).state,'verifying');
 assert.equal(row.policy.executionMode,'read_only');
 assert.equal(row.spec,undefined);
 assert.equal(requests,1);
});
test('both diagnostics share an owner boundary and ingest gate, and each dispatch is durably deduped',async()=>{
 const {createLunaHealth}=await import('../supabase/functions/paperworld-luna-health/index.mjs');
 let cached=false;
 const claimed=new Set(),dispatches=[],calls=[];
 const service=createLunaHealth({environment:key=>({
  PAPERWORLD_OWNER_ID:ownerId,PAPERWORLD_LUNA_DIAGNOSTICS:'on',
  PAPERWORLD_LUNA_DIAGNOSTIC_ACTIONS_TOKEN:'synthetic_actions_token_12345678',
  GITHUB_COPILOT_USER_TOKEN:'synthetic_read_token_123456789',
  SUPABASE_SERVICE_ROLE_KEY:'synthetic_service_key_123456789'
 })[key],fetcher:async(url,args)=>{
  const u=new URL(url);
  calls.push(u.hostname);
  if(u.pathname==='/auth/v1/user')return json({id:args.headers.Authorization==='Bearer '+token?ownerId:threadId});
  if(u.pathname.endsWith('_report_v1')){
   const kind=JSON.parse(args.body).p_kind;
   return json(cached?{kind,runId:123,checks:[]}:null);
  }
  if(u.pathname.endsWith('_begin_ingest_v1'))return json({state:'allowed',known:[]});
  if(u.pathname.endsWith('_reconcile_diagnostics_v1'))return json(cached?[]:BOTH);
  if(u.pathname.endsWith('_claim_v1')){
   const claim=JSON.parse(args.body);
   assert.equal(claim.p_owner,ownerId);
   if(claimed.has(claim.p_kind))return json('pending');
   claimed.add(claim.p_kind);return json('claimed');
  }
  assert.equal(u.hostname,'api.github.com');
  const match=/^\/repos\/mr-tanq\/paperworld\/actions\/workflows\/(luna-(?:app-inspector|data-health)\.yml)(?:\/(runs|dispatches))?$/.exec(u.pathname);
  assert.ok(match);
  if(!match[2])return json({id:1,path:'.github/workflows/'+match[1],state:'active'});
  if(match[2]==='runs')return json({workflow_runs:[]});
  assert.equal(args.method,'POST');
  assert.equal(args.headers.Authorization,'Bearer synthetic_actions_token_12345678');
  assert.deepEqual(JSON.parse(args.body),{ref:'main'});
  dispatches.push(match[1]);
  return new Response(null,{status:204});
 }});
 const request=(bearer=token)=>service.handle(new Request('https://example.invalid/',{
  method:'POST',headers:{Authorization:'Bearer '+bearer},
  body:JSON.stringify({action:'diagnostic',kinds:BOTH})
 }));
 assert.equal((await request('synthetic_other_owner_123456')).status,403);
 assert.equal(calls.includes('api.github.com'),false);
 const results=await Promise.all([request(),request()]).then(rs=>Promise.all(rs.map(r=>r.json())));
 assert.ok(results.every(r=>r.state==='pending'));
 for(const kind of BOTH)assert.deepEqual(results.map(r=>r.statuses[kind]).sort(),['pending','requested']);
 assert.deepEqual(dispatches.sort(),['luna-app-inspector.yml','luna-data-health.yml']);
 cached=true;calls.length=0;
 assert.equal((await (await request()).json()).state,'verified');
 assert.equal(calls.includes('api.github.com'),false);
});
test('diagnostic provenance supports a cited observation and cannot verify an execution or deployment claim',()=>{
 const {facts}=require('../server/luna/luna-outcomes.cjs');
 const {validateTurn}=require('../server/luna/validators.cjs');
 const evidence=facts.executionReview({report:{kind:'diagnostics',verified:true,
  evidence:{app_inspection:{runId:731}}}});
 const verdict=(text,validator)=>validateTurn({turnKind:'investigation_review',text,facts:evidence})
  .find(item=>item.validator===validator).verdict;
 assert.equal(verdict('I inspected the report from run #731.','evidence'),'no_violation_found');
 assert.equal(verdict('I inspected the report from run #999.','evidence'),'fail');
 assert.equal(verdict('We opened a PR.','execution_claim'),'fail');
 assert.equal(verdict('The fix is live.','production_claim'),'fail');
});
