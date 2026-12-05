'use strict';
// Shared Autonomy V1, stage A0: regression tests for every counterexample from the #384 architecture audit.
// Offline and synthetic: no AI calls, no GitHub writes, no production state.
const test=require('node:test'),assert=require('node:assert/strict');
const {makeMattTaskIntake}=require('../server/v5-matt-task-intake.cjs');
const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
const X=require('../server/luna/execution.cjs');
const {trustedRoutine,ownerAuthority,lunaMode,requestRestrictions}=X;
// A1.8: these rows carry no contract; the production reader applies the A0 rules to them only because the database
// classified them as legacy (inserted before the cut-over).
const taskWritesAllowed=m=>X.taskWritesAllowed({...m,authority_era:'legacy'});
const OWNER='11111111-1111-4111-8111-111111111111',THREAD='22222222-2222-4222-8222-222222222222';
const REQUEST='33333333-3333-4333-8333-333333333333',MATT='44444444-4444-4444-8444-444444444444';
const LUNA='listening-director',JOEY='pokemon-director';
const SPEC={title:'Fix the Archive tab',summary:'Restore the Archive tab list rendering.',acceptance:['The Archive tab lists past concerts'],
 requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:3};
const JOEY_SPEC={title:'Fix the battle scene freeze',summary:'Stop the battle scene from freezing.',acceptance:['The battle scene no longer freezes'],
 requiredTests:['godot_smoke'],allowedPaths:['scripts/','scenes/'],maxFiles:3};

// 1-4: the audited counterexamples, each in English, Greek and Greeklish.
const ARCHIVE_KEEP_REPO=['Fix the Archive tab, but leave the repository exactly as it is',
 'Φτιάξε την καρτέλα Archive, αλλά άφησε το repository ακριβώς όπως είναι',
 'Ftiaxe to Archive tab alla afise to repository akrivws opws einai'];
const ARCHIVE_NO_CI=['Fix the Archive tab without touching the CI configuration',
 'Φτιάξε την καρτέλα Archive χωρίς να πειράξεις τις ρυθμίσεις του CI',
 'Ftiakse to Archive tab xoris na peirakseis to CI config'];
const ARCHIVE_AGAIN=['Can you get the Archive tab working again?',
 'Μπορείς να κάνεις την καρτέλα Archive να δουλεύει ξανά;',
 'Mporeis na kaneis to Archive tab na douleuei ksana?'];
const BATTLE=['Investigate why the battle scene freezes and fix it',
 'Διερεύνησε γιατί παγώνει η σκηνή μάχης και διόρθωσέ το',
 'Dierevnise giati pagwnei i skini maxis kai diorthose to'];

test('1. "fix it, but leave the repository exactly as it is" is read-only in every language',()=>{
 for(const message of ARCHIVE_KEEP_REPO){
  assert.equal(lunaMode(message),'read_only',message);
  for(const directorId of [LUNA,JOEY])assert.equal(ownerAuthority(message,{directorId,routed:true}).writes,false,message);
 }
 // the same holds for other whole-repository wording
 for(const message of ['Fix the archive, the code must stay untouched','Fix the Archive tab without touching any files',
  'Φτιάξε το Archive αλλά άφησε τον κώδικα ως έχει','Ftiaxe to Archive alla min peirakseis tipota'])
  assert.equal(lunaMode(message),'read_only',message);
});
test('2. "without touching the CI configuration" protects .github/ and keeps the repair',()=>{
 for(const message of ARCHIVE_NO_CI){
  assert.equal(lunaMode(message),'code_change',message);
  const a=ownerAuthority(message,{directorId:LUNA});
  assert.deepEqual({writes:a.writes,mode:a.mode,protectedPaths:a.protectedPaths},
   {writes:true,mode:'code_change',protectedPaths:['.github/']},message);
 }
 // a scoped restriction names an area; a product constraint is not a repository restriction
 const R=m=>{const r=requestRestrictions(m);return {repository:r.repository,paths:r.paths}};
 assert.deepEqual(R('Fix the Archive tab without touching the tests'),{repository:false,paths:['tests/']});
 assert.deepEqual(R('Φτιάξε το Archive χωρίς αλλαγές στα τεστ'),{repository:false,paths:['tests/']});
 assert.deepEqual(R('Fix the archive tab and leave the workflows unchanged'),{repository:false,paths:['.github/']});
 assert.deepEqual(R('Fix the Archive tab without changing the layout'),{repository:false,paths:[]});
});
test('3. "can you get the Archive tab working again?" is an authorized repair, not conversation',()=>{
 for(const message of ARCHIVE_AGAIN){
  assert.equal(lunaMode(message),'code_change',message);
  assert.equal(ownerAuthority(message,{directorId:LUNA}).writes,true,message);
 }
 // still conversation: opinions, complaints without a request, open-ended suggestions
 for(const message of ['What do you think, should we fix it?','The archive tab is broken','Take a look and see what you can do.',
  'Τι πιστεύεις για το TicketSwap;','Ti pisteveis gia to TicketSwap?'])
  assert.equal(lunaMode(message),'conversation',message);
});
test('4. Joey: "investigate why the battle scene freezes and fix it" reaches the Developer',async()=>{
 for(const message of BATTLE){
  assert.equal(lunaMode(message),'code_change',message);
  const a=ownerAuthority(message,{directorId:JOEY,routed:true});
  assert.equal(a.writes,true);assert.equal(a.basis,'owner_message');
  // direct chat: the hand-off is offered and the intake receives the owner's current words
  const seen={prompts:[],submits:[]};
  const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
   guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
   memoryLoader:{load:async a=>({actor:a.actor,projectId:'pokemon',text:'notes',included:1,capabilitiesGranted:[],untrustedContent:true})},
   threadRecall:{load:async()=>({text:'User: Please keep the CI untouched for now.',messageCount:1})},
   replyPersistence:{save:async()=>true},budgetVerified:()=>true,
   taskIntake:{available:async()=>true,submit:async x=>{seen.submits.push(x);return {state:'queued',missionId:x.requestId,title:'Fix the battle scene freeze'}}},
   mattThreadLookup:async()=>MATT,
   clientFactory:async()=>({start:async()=>{},stop:async()=>{},
    listModels:async()=>[{id:'m',billing:{tokenPrices:{inputPrice:1,outputPrice:1,batchSize:1000}}}],
    createSession:async()=>({sendAndWait:async({prompt})=>{seen.prompts.push(prompt);
     return {data:{content:seen.prompts.length===1?'I will hand it to the Developer.\nSTART_DEVELOPER_TASK':JSON.stringify(JOEY_SPEC)}}},disconnect:async()=>{}})})});
  const r=await api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'},
   body:JSON.stringify({agentId:JOEY,threadId:THREAD,requestId:REQUEST,message,consent:CONSENT})});
  assert.equal(r.status,200);
  assert.match(seen.prompts[0],/You CAN hand real code work to your Developer/,message);
  assert.equal(seen.submits.length,1,message);
  assert.equal(seen.submits[0].request,message,'authority comes from the current message only');
  assert.equal(r.body.execution,'task_queued');
 }
 // a whole-repository restriction still removes Joey's hand-off
 const a=ownerAuthority('Investigate why the battle scene freezes without changing any files',{directorId:JOEY,routed:true});
 assert.equal(a.writes,false);
});
function intakeFixture({missionRows}={}){
 const calls=[];let row=null;
 const intake=makeMattTaskIntake({secret:'sb_secret_synthetic',enabled:()=>true,fetcher:async(url,args)=>{
  const u=new URL(url),method=args.method||'GET';
  calls.push({path:u.pathname,method,body:args.body&&JSON.parse(args.body)});
  if(u.hostname==='api.github.com')return Response.json({message:'not used'},{status:404});
  if(u.pathname.endsWith('_controller_v5'))return Response.json([{engine:'v1',dispatch_enabled:true,live_adapters:['copilot_agent']}]);
  if(u.pathname.endsWith('_plan_task')){row={...row,status:'planned',spec:JSON.parse(args.body).p_spec};return Response.json(true)}
  if(u.pathname.endsWith('_queue_task')){row={...row,status:'queued'};return Response.json(true)}
  if(method==='POST'){row=JSON.parse(args.body);return Response.json([row])}
  if(method==='PATCH'){row={...row,...JSON.parse(args.body)};return Response.json([row])}
  return Response.json(missionRows||(row?[row]:[]));
 }});
 return {intake,calls,row:()=>row};
}
const submit=(f,o)=>f.intake.submit({ownerId:OWNER,threadId:THREAD,requestId:REQUEST,directorId:LUNA,modelOutput:JSON.stringify(SPEC),...o});
test('intake stores one decision per request: read-only, protected scope, authorized repair, Joey',async()=>{
 for(const message of ARCHIVE_KEEP_REPO){
  const f=intakeFixture();
  const out=await submit(f,{message,source:null});
  assert.equal(out.mode,'read_only');
  assert.equal(f.row().policy.executionMode,'read_only');
  assert.equal(f.calls.some(c=>/_plan_task|_queue_task/.test(c.path)),false,'never planned into the engine');
 }
 for(const message of ARCHIVE_NO_CI){
  const f=intakeFixture();
  const out=await submit(f,{message,modelOutput:JSON.stringify({...SPEC,allowedPaths:['js/','tests/']})});
  assert.equal(out.state,'queued',message);
  const {authority}=f.row().policy;
  assert.deepEqual(authority,{v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:['.github/']});
  assert.match(f.row().spec.summary,/Owner restriction: do not modify \.github\//);
  assert.ok(f.row().spec.allowedPaths.every(p=>!p.startsWith('.github/')));
 }
 // a protected area is removed from the scope even when the planner's registry adds it back (tests/)
 const t=intakeFixture();
 await submit(t,{message:'Fix the Archive tab without touching the tests'});
 assert.deepEqual(t.row().spec.allowedPaths,['js/','scripts/'],'registry test paths stay, the protected tests/ goes');
 assert.deepEqual(t.row().policy.authority.protectedPaths,['tests/']);
 // nothing writable left: no mission is planned
 const none=intakeFixture();
 await assert.rejects(submit(none,{message:'Fix the Archive tab without touching the javascript or scripts or tests',modelOutput:JSON.stringify(SPEC)}),/task_scope_protected/);
 assert.equal(none.calls.some(c=>c.method==='POST'),false);
 for(const message of ARCHIVE_AGAIN){
  const f=intakeFixture();
  assert.equal((await submit(f,{message})).state,'queued',message);
  assert.equal(f.row().policy.authority.writes,true);
 }
 for(const message of BATTLE){
  const f=intakeFixture();
  const out=await submit(f,{directorId:JOEY,message,modelOutput:JSON.stringify(JOEY_SPEC)});
  assert.equal(out.state,'queued',message);
  assert.equal(f.row().project_id,'pokemon');
  assert.equal(f.row().policy.authority.writes,true);
 }
 // Joey's brief may carry earlier owner context, but only the current message decides
 const ctx=intakeFixture();
 await submit(ctx,{directorId:JOEY,message:'Νωρίτερα: μην αλλάξεις τίποτα ακόμα\nΤώρα: '+BATTLE[0],request:BATTLE[0],modelOutput:JSON.stringify(JOEY_SPEC)});
 assert.equal(ctx.row().policy.authority.writes,true);
});
test('6-7. maintenance no longer depends on the three-file sample; a quote match is provenance, not correctness',async()=>{
 const message='Το TicketSwap έχει πρόβλημα, για τσέκαρέ το';
 const problem='The resale check rejects every ticket because the count comparison is inverted.';
 // the reader was unavailable (source null) and the fault is in a file outside the sample: still a bounded fix
 const f=intakeFixture();
 const out=await submit(f,{message,source:null,modelOutput:JSON.stringify({finding:{problem},task:{...SPEC,allowedPaths:['js/']}})});
 assert.equal(out.state,'queued');
 const p=f.row().policy;
 assert.equal(p.lunaExecution,'maintenance_fix');
 assert.deepEqual(p.authority.finding,{problem,provenance:null,diagnosis:'unverified'});
 assert.ok(f.row().spec.acceptance.includes('An automated test reproduces the reported fault and passes after the fix'));
 assert.match(f.row().spec.summary,/Reported fault \(unverified\)/);
 // a matching citation is recorded as provenance only; the diagnosis stays unverified
 const quote='return pendingTickets.length < 0;',sha='a'.repeat(40);
 const source={kind:'static_repository',verified:true,files:[{path:'js/ticketswap-check.js',sha,excerpt:'L1 '+quote}]};
 const cited=X.maintenancePlan(JSON.stringify({finding:{problem,path:'js/ticketswap-check.js',line:1,quote},task:SPEC}),source);
 assert.deepEqual(cited.reference,{kind:'source_line_match',path:'js/ticketswap-check.js',sha,line:1});
 const g=intakeFixture();
 await submit(g,{message,source,modelOutput:JSON.stringify({finding:{problem,path:'js/ticketswap-check.js',line:1,quote},task:SPEC})});
 assert.equal(g.row().policy.authority.finding.diagnosis,'unverified');
 // a fabricated citation refuses the finding; no finding keeps the request read-only
 assert.equal(X.maintenancePlan(JSON.stringify({finding:{problem,path:'js/ticketswap-check.js',line:1,quote:'return made.up < 0;'},task:SPEC}),source),null);
 for(const output of [{finding:{problem,path:'js/ticketswap-check.js',line:1,quote:'return made.up < 0;'},task:SPEC},{finding:null},{finding:{problem:'maybe'},task:SPEC}]){
  const h=intakeFixture();
  const r=await submit(h,{message,source,modelOutput:JSON.stringify(output)});
  assert.equal(r.mode,'read_only');
  assert.equal(h.calls.some(c=>/_plan_task|_queue_task/.test(c.path)),false);
 }
 // the planner is asked for a finding even without source context
 assert.match(X.maintenancePlanPrompt(null),/"finding":\{"problem"/);
 assert.doesNotMatch(X.maintenancePlanPrompt(null),/Read-only source context/);
});
test('8. dispatch enforces the stored decision and never re-reads the goal',()=>{
 const authority={v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]};
 const m=(policy,goal,spec={allowedPaths:['js/']})=>({id:REQUEST,project_id:'listening',goal,spec,policy:{executionMode:'task_v1',...policy}});
 // the goal text is irrelevant once a decision exists, in both directions
 assert.equal(taskWritesAllowed(m({authority},'Θέλω μόνο ένα report')),true);
 assert.equal(taskWritesAllowed(m({authority:{...authority,writes:false,mode:'read_only'}},'Fix TicketSwap')),false);
 // protected areas, unknown versions, malformed decisions and read-only modes always lose
 assert.equal(taskWritesAllowed(m({authority:{...authority,protectedPaths:['tests/']}},'Fix it',{allowedPaths:['js/','tests/']})),false);
 assert.equal(taskWritesAllowed(m({authority:{...authority,v:2}},'Fix it')),false);
 for(const bad of ['../secrets','/etc/passwd','JS/Upper.js','a'.repeat(161)])
  assert.equal(taskWritesAllowed(m({authority:{...authority,protectedPaths:[bad]}},'Fix it')),false,bad);
 assert.equal(taskWritesAllowed(m({authority:{...authority,noMerge:false}},'Fix it')),false,'noMerge is only ever true');
 assert.equal(taskWritesAllowed(m({authority,executionMode:'read_only'},'Fix it')),false);
 assert.equal(taskWritesAllowed(m({authority,source:'luna_finding'},'Fix it')),false);
 assert.equal(taskWritesAllowed({...m({authority},'Fix it'),id:'e952a859-603c-474f-920b-cd6aa8ece0c8'}),false);
 assert.equal(taskWritesAllowed(m({authority,retryOf:'e952a859-603c-474f-920b-cd6aa8ece0c8'},'Fix it')),false);
 // retries and redos copy the stored decision; they are judged by it, not by their goal
 assert.equal(taskWritesAllowed(m({authority,retryOf:'55555555-5555-4555-8555-555555555555',retryDepth:1},'Fix it')),true);
});
test('5. owner-configured routines keep running after queue_task sets task_v1',()=>{
 const routine={routineId:'66666666-6666-4666-8666-666666666666',scheduledAt:'2026-12-01T08:00:00Z',source:'routine'};
 for(const [project,goal] of [['listening','Έλεγξε ότι βρίσκονται οι συναυλίες'],['listening','Check the festival list loads'],
  ['pokemon','Elegxe oti to battle trexei']])
  for(const executionMode of ['draft_review_only','task_v1']){
   const mission={id:REQUEST,project_id:project,goal,policy:{...routine,executionMode,maxAiCalls:1}};
   assert.equal(trustedRoutine(mission),true);
   assert.equal(taskWritesAllowed(mission),true,goal+' '+executionMode);
  }
 // provenance is checked, not wording: a non-routine copy of the same goal is not a routine
 assert.equal(taskWritesAllowed({id:REQUEST,project_id:'listening',goal:'Έλεγξε ότι βρίσκονται οι συναυλίες',
  policy:{executionMode:'task_v1',source:'routine',routineId:'not-a-uuid'}}),false);
 assert.equal(taskWritesAllowed({id:REQUEST,project_id:'listening',goal:'Check the festival list',
  policy:{...routine,executionMode:'task_v1',source:'luna_finding'}}),false);
});
