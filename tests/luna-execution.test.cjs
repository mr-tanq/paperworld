'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {makeMattTaskIntake}=require('../server/v5-matt-task-intake.cjs');
const {lunaMode,diagnosticKind,missionAcknowledgement}=require('../server/luna/execution.cjs');
const {FILES}=require('../server/listening-repo-reader.cjs');
const ownerId='11111111-1111-4111-8111-111111111111';
const requestId='22222222-2222-4222-8222-222222222222';
const threadId='33333333-3333-4333-8333-333333333333';
const token='synthetic_owner_token_123456789';
const json=value=>Response.json(value);

test('read-only mode ignores model authority and never uses coding RPCs or a GitHub mutation',async()=>{
 for(const message of ['Investigate missing artwork. Do not edit any code.',
  'Διερεύνησε τις εικόνες χωρίς αλλαγές στον κώδικα.', 'Take a look and see what you can do.']){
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
test('only explicit current owner consent authorizes coding, and restrictive language wins',()=>{
 assert.equal(lunaMode('Authorize code changes: fix the concert list.'),'code_change');
 assert.equal(lunaMode('Εγκρίνω αλλαγές κώδικα: διόρθωσε τη λίστα.'),'code_change');
 assert.equal(lunaMode('Authorize code changes: investigate only.'),'read_only');
 assert.equal(lunaMode('Εγκρίνω αλλαγές κώδικα: μην αλλάξεις αρχεία.'),'read_only');
 assert.equal(diagnosticKind('Τρέξε την Υγεία Δεδομένων'),'data_health');
 assert.equal(diagnosticKind('Run the App Inspector'),'app_inspection');
 assert.equal(diagnosticKind('Do not run the App Inspector'),null);
 assert.equal(diagnosticKind('Verify production health for Listening Mirror'),'app_inspection');
 assert.equal(diagnosticKind('Check the data freshness'),'data_health');
 assert.equal(lunaMode('Authorize code changes: check production health'),'read_only');
 assert.equal(diagnosticKind('What does App Inspector do?'),null);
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
test('diagnostic boundary reuses trusted reports, authenticates the owner, and dispatches one fixed workflow',async()=>{
 const {createLunaHealth}=await import('../supabase/functions/paperworld-luna-health/index.mjs');
 let cached=false,claimed=false,dispatches=0;
 const calls=[];
 const service=createLunaHealth({environment:key=>({
  PAPERWORLD_OWNER_ID:ownerId,PAPERWORLD_LUNA_DIAGNOSTICS:'on',
  PAPERWORLD_LUNA_DIAGNOSTIC_ACTIONS_TOKEN:'synthetic_actions_token_12345678',
  GITHUB_COPILOT_USER_TOKEN:'synthetic_read_token_123456789',
  SUPABASE_SERVICE_ROLE_KEY:'synthetic_service_key_123456789'
 })[key],fetcher:async(url,args)=>{
  const u=new URL(url);
  calls.push(u.hostname);
  if(u.pathname==='/auth/v1/user')return json({id:args.headers.Authorization==='Bearer '+token?ownerId:threadId});
  if(u.pathname.endsWith('_report_v1'))return json(cached?{kind:'app_inspection',runId:123,checks:[]}:null);
  if(u.pathname.endsWith('_begin_ingest_v1'))return json({state:'allowed',known:[]});
  if(u.pathname.endsWith('_claim_v1')){
   assert.equal(JSON.parse(args.body).p_owner,ownerId);
   if(claimed)return json('pending');
   claimed=true;return json('claimed');
  }
  assert.equal(u.hostname,'api.github.com');
  const path='/repos/mr-tanq/paperworld/actions/workflows/luna-app-inspector.yml';
  if(u.pathname===path)return json({id:1,path:'.github/workflows/luna-app-inspector.yml',state:'active'});
  if(u.pathname===path+'/runs')return json({workflow_runs:[]});
  assert.equal(u.pathname,path+'/dispatches');
  assert.equal(args.method,'POST');
  assert.deepEqual(JSON.parse(args.body),{ref:'main'});
  dispatches++;
  return new Response(null,{status:204});
 }});
 const request=(bearer=token)=>service.handle(new Request('https://example.invalid/',{
  method:'POST',headers:{Authorization:'Bearer '+bearer},
  body:JSON.stringify({action:'diagnostic',kind:'app_inspection'})
 }));
 assert.equal((await request('synthetic_other_owner_123456')).status,403);
 assert.equal(calls.includes('api.github.com'),false);
 const results=await Promise.all([request(),request()]).then(rs=>Promise.all(rs.map(r=>r.json())));
 assert.deepEqual(results.map(r=>r.state).sort(),['pending','requested']);
 assert.equal(dispatches,1);
 cached=true;calls.length=0;
 assert.equal((await (await request()).json()).report.runId,123);
 assert.equal(calls.includes('api.github.com'),false);
});
