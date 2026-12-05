'use strict';
// Shared Autonomy A1.4 — offline unit tests for the Director integration (no database, no model, no network).
// The real-PostgreSQL flow is tests/integration/director-integration-postgres.cjs.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const A1=require('../server/authority/a1-contracts.cjs');
const P=require('../server/authority/owner-proposals.cjs');
const I=require('../supabase/functions/paperworld-task-dispatch/intent.mjs');
const {ownerAuthority}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');

const LUNA='listening-director',JOEY='pokemon-director';
const RID='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',RID2='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const OWNER='11111111-1111-4111-8111-111111111111';
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');

test('flags: contracts and confirmations are off by default; confirmations need contracts; semantic activation stays off',()=>{
 assert.equal(A1.contractsEnabled({}),false);
 assert.equal(A1.confirmationsEnabled({}),false);
 assert.equal(A1.confirmationsEnabled({PAPERWORLD_A1_CONFIRMATIONS:'on'}),false);
 assert.equal(A1.contractsEnabled({PAPERWORLD_A1_CONTRACTS:'on'}),true);
 assert.equal(A1.confirmationsEnabled({PAPERWORLD_A1_CONTRACTS:'on',PAPERWORLD_A1_CONFIRMATIONS:'on'}),true);
 assert.equal(A1.contractsEnabled({PAPERWORLD_A1_CONTRACTS:'true'}),false,'only the exact value enables it');
 assert.equal(A1.SEMANTIC_ACTIVATION,false);
});

test('the model intent reader is not wired into any production writer',()=>{
 for(const f of ['server/authority/a1-contracts.cjs','server/authority/owner-proposals.cjs','server/v5-matt-task-intake.cjs',
  'server/director-direct-chat.cjs','server/matt-delegation.cjs']){
  const s=read(f);
  assert.ok(!/proposalInstruction|extractProposal/.test(s),f);
 }
});

test('classifyReply: only a pure confirmation confirms; a decline declines; everything else is other',()=>{
 for(const t of ['ναι','Ναι!','yes','Yes, go ahead','ok','οκ προχώρα','κάν\' το','nai','ok kane to','Luna ναι','sure, fix it','ναι, προχώρα 👍'])
  assert.equal(P.classifyReply(t),'confirm',t);
 for(const t of ['όχι','no','not now','άσ\' το','oxi','no thanks'])
  assert.equal(P.classifyReply(t),'decline',t);
 for(const t of ['yes?','ναι;','ναι αλλά μην πειράξεις τα tests','ok thanks','maybe later','yes, and also update the README',
  'ok delete the database','','   ','why?','x'.repeat(81),'fix the login too',null,undefined,42])
  assert.equal(P.classifyReply(t),'other',String(t));
});

test('detectOffer: a question offering a code change, in English, Greek and Greeklish; statements and other questions are not offers',()=>{
 assert.match(P.detectOffer('The list is filtered wrongly. Do you want me to fix it?'),/fix it\?$/);
 assert.match(P.detectOffer('Φαίνεται ότι η λίστα φιλτράρεται λάθος. Θέλεις να το διορθώσω;'),/διορθώσω;$/);
 assert.match(P.detectOffer('To filtro einai lathos. Theleis na to ftiaxo?'),/ftiaxo\?$/);
 for(const t of ['I fixed it.','Do you like the new colours?','Θέλεις να σου εξηγήσω πώς δουλεύει;','I can fix it if you want.',null])
  assert.equal(P.detectOffer(t),null,String(t));
});

test('proposalDecision: server-computed from the source request, never wider; no proposal for repository-wide restrictions or discovery',()=>{
 assert.deepEqual({...P.proposalDecision({source:'The Archive tab looks wrong',directorId:LUNA,sourceRequestId:RID})},
  {v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]});
 const r=P.proposalDecision({source:'The Archive tab looks wrong. Do not touch the tests and do not merge.',directorId:LUNA,sourceRequestId:RID});
 assert.deepEqual([...r.protectedPaths],['tests/']);assert.equal(r.noMerge,true);
 assert.equal(P.proposalDecision({source:'Fix the archive, the code must stay untouched',directorId:LUNA,sourceRequestId:RID}),null);
 assert.equal(P.proposalDecision({source:'Luna, take ownership of Reflections. Research and propose a phased plan. No code yet.',
  directorId:LUNA,sourceRequestId:RID}),null);
 assert.equal(P.proposalDecision({source:'The Archive tab looks wrong',directorId:'matt',sourceRequestId:RID}),null);
 assert.equal(P.proposalDecision({source:'The Archive tab looks wrong',directorId:'studio-director',sourceRequestId:RID}),null);
 assert.ok(Object.isFrozen(r));
});

test('proposalGoal and the notice name the proposal, the source request and the boundaries',()=>{
 const g=P.proposalGoal({source:'Το Archive δεν δουλεύει',offer:'Θέλεις να το διορθώσω;',directorId:LUNA});
 assert.match(g,/^Πρόταση της Luna που ενέκρινε ο owner: «Θέλεις να το διορθώσω;»/);
 assert.match(g,/Αρχικό αίτημα: Το Archive δεν δουλεύει/);
 assert.ok(g.length<=1200);
 assert.equal(P.TTL_MS,30*60*1000);
});

test('confirmationIntent: only an exact owner-message code-change decision; the restrictions are the stored ones',()=>{
 const d={v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:['tests/','.github/'],noMerge:true};
 const intent=I.confirmationIntent(d,{directorId:LUNA,requestId:RID});
 assert.equal(intent.action,'change');assert.equal(intent.purpose,'change');
 assert.deepEqual(intent.restrictions,{repository:false,paths:['.github/','tests/'],noMerge:true,unresolved:[]});
 for(const bad of [{...d,mode:'read_only'},{...d,writes:false},{...d,basis:'director_route'},{...d,v:2},{...d,noMerge:false},
  {...d,protectedPaths:[1]},{...d,finding:{id:'x'}}])
  assert.throws(()=>I.confirmationIntent(bad,{directorId:LUNA,requestId:RID}),undefined,JSON.stringify(bad));
 // the contract built from it is bound to the confirming request, never another
 const {decision,intent:i2}=A1.ownerDecision({request:'ναι',directorId:LUNA,requestId:RID,confirmation:{decision:d}});
 assert.deepEqual(decision,d);
 const {authority,contract}=A1.ownerContract({decision,intent:i2,directorId:LUNA,ownerId:OWNER,requestId:RID});
 assert.deepEqual(authority,d);
 assert.equal(contract.mode,'code_change');assert.deepEqual([...contract.protectedPaths].sort(),['.github/','tests/']);
 assert.equal(contract.boundaries.merge,'never');assert.equal(contract.boundaries.deploy,'never');
 assert.throws(()=>A1.ownerContract({decision,intent:i2,directorId:LUNA,ownerId:OWNER,requestId:RID2}),/intent_request_mismatch/);
});

test('narrowToInvestigation: a maintenance check becomes read-only without writes; nothing else is narrowed',()=>{
 const msg='TicketSwap is broken, can you check it?';
 const d=ownerAuthority(msg,{directorId:LUNA});
 const {decision}=A1.investigationDecision({request:msg,directorId:LUNA,requestId:RID});
 assert.equal(decision.mode,'read_only');assert.equal(decision.writes,false);
 if(d.mode==='maintenance'){
  const n=I.narrowToInvestigation(d,I.readIntent(msg,{directorId:LUNA,requestId:RID}));
  assert.deepEqual({mode:n.mode,writes:n.writes},{mode:'read_only',writes:false});
 }
 const change=ownerAuthority('Fix the Archive tab',{directorId:LUNA});
 assert.throws(()=>I.narrowToInvestigation(change,I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID})));
 assert.throws(()=>A1.investigationDecision({request:'Fix the Archive tab',directorId:LUNA,requestId:RID}),/investigation_decision_invalid/);
});

test('Reflections discovery is never a change, in English and Greek',()=>{
 for(const m of ['Luna, take ownership of Reflections, our listening recap. Act as Project Owner. Research, inspect our repository and data, and propose a phased implementation plan. No code yet.',
  'Luna, θέλω να αναλάβεις το νέο project Reflections. Ξεκίνα με διερεύνηση του repository, των διαθέσιμων δεδομένων και πρότεινε σχέδιο υλοποίησης σε φάσεις. Όχι κώδικα ακόμα.']){
  const {decision}=A1.ownerDecision({request:m,directorId:LUNA,requestId:RID});
  assert.equal(decision.writes,false,m);assert.notEqual(decision.mode,'code_change',m);
 }
});

test('owner restrictions survive the dual-write; a read for one request never builds another request\'s contract',()=>{
 for(const [m,paths,noMerge] of [['Fix the Archive tab without touching the tests',['tests/'],undefined],
  ['Φτιάξε την καρτέλα Archive και μην κάνεις merge',[],true]]){
  const {decision,intent}=A1.ownerDecision({request:m,directorId:LUNA,requestId:RID});
  const {authority,contract}=A1.ownerContract({decision,intent,directorId:LUNA,ownerId:OWNER,requestId:RID});
  assert.deepEqual([...authority.protectedPaths],paths,m);assert.deepEqual([...contract.protectedPaths],paths,m);
  assert.equal(contract.boundaries.merge,noMerge?'never':'owner_switch');
  assert.equal(contract.provenance.ref.requestId,RID);assert.equal(contract.subject.owner,OWNER);
  assert.throws(()=>A1.ownerContract({decision,intent,directorId:LUNA,ownerId:OWNER,requestId:RID2}),/intent_request_mismatch/);
 }
});

test('authorize refuses a row of another mission, owner or project, a missing or different contract, before any RPC',async()=>{
 const {decision,intent}=A1.ownerDecision({request:'Fix the Archive tab',directorId:LUNA,requestId:RID});
 const {authority,contract}=A1.ownerContract({decision,intent,directorId:LUNA,ownerId:OWNER,requestId:RID});
 const calls=[];const query=async(...a)=>{calls.push(a);return 'server_owner_session'};
 const row={id:RID,owner_id:OWNER,project_id:'listening',policy:{authority,contract}};
 const base={query,contract,ownerId:OWNER,directorId:LUNA,requestId:RID,projectId:'listening'};
 await assert.rejects(A1.authorize({...base,row:{...row,id:RID2}}),/contract_row_mismatch/);
 await assert.rejects(A1.authorize({...base,row:{...row,owner_id:'22222222-2222-4222-8222-222222222222'}}),/contract_row_mismatch/);
 await assert.rejects(A1.authorize({...base,row:{...row,project_id:'pokemon'}}),/contract_row_mismatch/);
 await assert.rejects(A1.authorize({...base,row:{...row,policy:{authority}}}),/contract_missing/);
 await assert.rejects(A1.authorize({...base,row:{...row,policy:{authority,contract:{...contract,protectedPaths:[]}}},
  contract:{...contract,protectedPaths:['tests/']}}),/contract_row_mismatch/);
 assert.equal(calls.length,0);
 assert.equal(await A1.authorize({...base,row}),'server_owner_session');
 assert.deepEqual(calls[0],['rpc/paperworld_execution_contract_attest_v2','POST',{p_mission:RID,p_owner:OWNER}]);
 await assert.rejects(A1.authorize({...base,row,query:async()=>'refused'}),/contract_attestation_refused/);
});

test('proposal lifecycle: confirm only through the database, bound to the exact stored reply, armed only after a save',async()=>{
 const calls=[];
 let consumed=null,closed=1,armed=true;
 const store={
  turn:async a=>{calls.push(['turn',a]);return true},
  insert:async row=>{calls.push(['insert',row]);return row},
  arm:async a=>{calls.push(['arm',a]);return armed},
  withdraw:async a=>{calls.push(['withdraw',a]);return true},
  consume:async a=>{calls.push(['consume',a]);return consumed},
  close:async a=>{calls.push(['close',a]);return closed}};
 const p=P.makeOwnerProposals({store,enabled:()=>true});
 const T='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',R=crypto.randomUUID();
 // a turn is recorded for every request; invalid ids record nothing
 assert.equal(await p.turn({ownerId:OWNER,threadId:T,requestId:R}),true);
 assert.equal(await p.turn({ownerId:OWNER,threadId:'x',requestId:R}),false);
 // a pure confirmation asks the database to consume; the server never decides adjacency or expiry itself
 assert.equal((await p.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:R,text:'ναι'})).state,'none');
 assert.deepEqual(calls.at(-1),['consume',{ownerId:OWNER,threadId:T,requestId:R,text:'ναι',directorId:LUNA}]);
 consumed={id:crypto.randomUUID(),owner_id:OWNER,thread_id:T,director_id:LUNA,source_request_id:RID,decision:{v:1},goal:'g',offer:'o',replayed:true};
 const ok=await p.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:R,text:'yes, go ahead'});
 assert.equal(ok.state,'confirmed');assert.equal(ok.replayed,true);assert.equal(ok.proposal.goal,'g');
 // a decline or any other message only closes
 assert.equal((await p.resolve({ownerId:OWNER,threadId:T,requestId:R,text:'όχι'})).state,'declined');
 assert.deepEqual(calls.at(-1),['close',{ownerId:OWNER,threadId:T,status:'declined'}]);
 assert.equal((await p.resolve({ownerId:OWNER,threadId:T,requestId:R,text:'ναι αλλά όχι τα tests'})).state,'closed');
 assert.deepEqual(calls.at(-1),['close',{ownerId:OWNER,threadId:T,status:'superseded'}]);
 closed=0;assert.equal((await p.resolve({ownerId:OWNER,threadId:T,requestId:R,text:'ok thanks'})).state,'none');
 // the draft carries nothing stored; publish binds it to the exact stored text, settle arms it only after a save
 const args={ownerId:OWNER,threadId:T,directorId:LUNA,sourceRequestId:RID,source:'Το Archive δεν δουλεύει',reply:'Θέλεις να το διορθώσω;',available:async()=>true};
 const draft=await p.prepare(args);
 assert.ok(draft?.id);assert.equal(calls.filter(c=>c[0]==='insert').length,0);
 assert.equal(await p.prepare({...args,available:async()=>false}),null,'no Developer: no proposal');
 assert.equal(await p.prepare({...args,reply:'Το διόρθωσα.'}),null,'no offer: no proposal');
 assert.equal(await p.prepare({...args,directorId:'studio-director'}),null);
 const text='Θέλεις να το διορθώσω;\n\n'+P.proposalNotice(draft);
 assert.equal(await p.publish(draft,text),true);
 const row=calls.at(-1)[1];
 assert.equal(row.status,'pending');assert.equal(row.reply_sha256,P.sha256(text));
 assert.ok(!('expires_at' in row)&&!('created_at' in row),'the database sets the lifetime');
 assert.equal(await p.settle(draft,false),false);assert.equal(calls.at(-1)[0],'withdraw','a failed save withdraws it');
 assert.equal(await p.settle(draft,true),true);assert.equal(calls.at(-1)[0],'arm');
 armed=false;assert.equal(await p.settle(draft,true),false);assert.equal(calls.at(-1)[0],'withdraw','a refused arm withdraws it');
 // the notice the owner reads is never ahead of the database
 armed=true;
 const plain='Θέλεις να το διορθώσω;';
 const offered=await p.offer(draft,plain);
 assert.equal(offered.text,text);assert.equal(offered.proposal,draft);
 assert.deepEqual({...await p.offer(null,plain)},{text:plain,proposal:null},'no draft: the plain reply');
 const refusing=P.makeOwnerProposals({store:{...store,insert:async()=>{throw Error('refused')}},enabled:()=>true});
 assert.deepEqual({...await refusing.offer(draft,plain)},{text:plain,proposal:null},'publication fails: no notice');
 assert.deepEqual({...await p.offer(draft,plain,()=>{throw Error('too long')})},{text:plain,proposal:null},'unstorable: no notice');
 assert.equal((await p.conclude({proposal:draft,persisted:true,reply:plain,text})).text,text,'armed: the notice stands');
 const unsaved=await p.conclude({proposal:draft,persisted:false,reply:plain,text});
 assert.deepEqual({...unsaved},{text:plain,proposal:null,corrected:false},'unsaved: withdrawn, no notice');
 armed=false;const corrections=[];
 const late=await p.conclude({proposal:draft,persisted:true,reply:plain,text,saveCorrection:async t=>{corrections.push(t);return true}});
 assert.deepEqual({...late},{text:plain+'\n\n'+P.PROPOSAL_INACTIVE,proposal:null,corrected:true},'refused arm: the owner is told');
 assert.deepEqual(corrections,[P.PROPOSAL_INACTIVE]);assert.equal(calls.at(-1)[0],'withdraw');
 assert.equal((await p.conclude({proposal:draft,persisted:true,reply:plain,text,saveCorrection:async()=>{throw Error('down')}})).text,
  plain+'\n\n'+P.PROPOSAL_INACTIVE,'even when the correction cannot be stored, the live reply is truthful');
 assert.doesNotMatch(P.PROPOSAL_INACTIVE,/Αν απαντήσεις «ναι»/);
 assert.equal(P.correctionId(RID),P.correctionId(RID.toUpperCase()),'stable');assert.notEqual(P.correctionId(RID),RID);
 assert.match(P.correctionId(RID),/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 assert.equal(P.correctionId('x'),null);
 // off: nothing is recorded, resolved or offered
 const off=P.makeOwnerProposals({store,enabled:()=>false});
 const before=calls.length;
 assert.equal(await off.turn({ownerId:OWNER,threadId:T,requestId:R}),false);
 assert.equal((await off.resolve({ownerId:OWNER,threadId:T,requestId:R,text:'ναι'})).state,'off');
 assert.equal(await off.prepare(args),null);
 assert.equal(calls.length,before);
 // the confirmation record binds the proposal and its goal
 assert.deepEqual({...P.confirmationRecord({id:'p',sourceRequestId:'s',goal:'g'})},{proposalId:'p',sourceRequestId:'s',goalSha256:P.sha256('g')});
});

test('luna-health: with a contract mission, a report request never dispatches a workflow; only a granted run does',async()=>{
 const {createLunaHealth}=await import('../supabase/functions/paperworld-luna-health/index.mjs');
 const owner=OWNER,token='synthetic.owner.token123';
 const run=async({permission,missionId=RID,contracts='on',kinds=['data_health']})=>{
  const seen={dispatch:0,claims:[]};
  const json=v=>new Response(JSON.stringify(v),{status:200,headers:{'Content-Type':'application/json'}});
  const fetcher=async(url,args={})=>{
   const u=new URL(url);
   if(u.hostname==='api.github.com'){if(/dispatches$/.test(u.pathname)){seen.dispatch++;return new Response(null,{status:204})}
    return json(/runs/.test(u.pathname)?{workflow_runs:[]}:{id:1,path:'.github/workflows/'+u.pathname.split('/').pop(),state:'active'})}
   if(u.pathname==='/auth/v1/user')return json({id:owner});
   if(u.pathname==='/rest/v1/rpc/paperworld_luna_diagnostic_permission_v1')return json(permission);
   if(u.pathname==='/rest/v1/rpc/paperworld_luna_diagnostic_report_v1')return json(null);
   if(u.pathname==='/rest/v1/rpc/paperworld_luna_begin_ingest_v1')return json({state:'allowed',known:[]});
   if(u.pathname==='/rest/v1/rpc/paperworld_luna_reconcile_diagnostics_v1')return json(kinds);
   if(/paperworld_luna_diagnostic_claim_v[12]$/.test(u.pathname)){seen.claims.push(u.pathname.split('_').pop());return json('claimed')}
   throw Error('unexpected '+u.pathname);
  };
  const health=createLunaHealth({fetcher,environment:k=>({PAPERWORLD_OWNER_ID:owner,PAPERWORLD_LUNA_DIAGNOSTICS:'on',
   PAPERWORLD_A1_CONTRACTS:contracts,PAPERWORLD_LUNA_DIAGNOSTIC_ACTIONS_TOKEN:'synthetic_actions_token_12345678',
   GITHUB_COPILOT_USER_TOKEN:'synthetic_read_token_123456789',SUPABASE_SERVICE_ROLE_KEY:'synthetic_service_key_123456789'})[k]});
  const body={action:'diagnostic',kinds,...(missionId?{missionId}:{})};
  const r=await health.handle(new Request('https://x.supabase.co/functions/v1/paperworld-luna-health',{method:'POST',
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)}));
  return {status:r.status,body:await r.json(),...seen};
 };
 const read=await run({permission:'read'});
 assert.equal(read.status,200);assert.equal(read.dispatch,0);assert.deepEqual(read.claims,[]);
 assert.equal(read.body.statuses.data_health,'not_permitted');
 const none=await run({permission:'none'});
 assert.equal(none.status,403);assert.equal(none.body.error,'capability_not_granted');assert.equal(none.dispatch,0);
 const granted=await run({permission:'run'});
 assert.equal(granted.status,200);assert.deepEqual(granted.claims,['v2'],'the database re-checks the run at the claim');assert.equal(granted.dispatch,1);
 const missing=await run({permission:'run',missionId:null});
 assert.equal(missing.status,400);assert.equal(missing.body.error,'mission_required');assert.equal(missing.dispatch,0);
 const legacy=await run({permission:'run',missionId:null,contracts:'off'});
 assert.deepEqual(legacy.claims,['v1'],'contracts off: the pre-A1.4 path is unchanged');
});

test('flags off: the writers keep the pre-A1.4 path (contract code only behind the flag)',()=>{
 const intake=read('server/v5-matt-task-intake.cjs');
 assert.match(intake,/contracts=\(\)=>A1\.contractsEnabled\(\)/);
 for(const f of ['server/director-direct-chat.cjs','server/matt-delegation.cjs']){
  const s=read(f);
  assert.match(s,/contracts\(\)!==true/,f);
 }
 // the proposals SQL is owner-applied: never a migration that runs by itself
 assert.ok(!fs.existsSync(path.join(root,'supabase/migrations'))||
  !fs.readdirSync(path.join(root,'supabase/migrations')).some(f=>/owner_proposals/.test(f)));
});

// ---------------------------------------------------------------------------------------------------
// Hotfix (Self benchmark, production 2026-12-05): structured proposals in the existing model turn.
const SELF_REQUEST='Παρατήρησα ότι η καρτέλα Self δεν ενημερώνεται καθημερινά. Τι πιστεύεις ότι συμβαίνει; Μπορείς να μου '+
 'προτείνεις μια συγκεκριμένη εργασία για τον Developer ώστε να διερευνήσει και να διορθώσει το πρόβλημα;';
const TASK='Διερεύνησε γιατί η καρτέλα Self δεν ενημερώνεται καθημερινά και διόρθωσε την καθημερινή ενημέρωση.';
const LINE=t=>'PAPERWORLD_OFFER '+JSON.stringify(t);

test('readOfferLine: exactly one final line with exactly one bounded "task" string; every marker line is stripped',()=>{
 const ok=P.readOfferLine('Ανάλυση.\n\n'+LINE({task:TASK})+'\n');
 assert.deepEqual({...ok},{text:'Ανάλυση.',task:TASK,present:true});
 assert.deepEqual({...P.readOfferLine('Ανάλυση.\n```\n'+LINE({task:TASK})+'\n```')},{text:'Ανάλυση.',task:TASK,present:true},'a code fence is tolerated');
 assert.deepEqual({...P.readOfferLine('Χωρίς γραμμή.')},{text:'Χωρίς γραμμή.',task:null,present:false});
 for(const reply of [
  'Α.\n'+LINE({task:TASK})+'\nΒ.',                                  // not last
  'Α.\n'+LINE({task:TASK})+'\n'+LINE({task:TASK}),                   // twice
  'Α.\n'+LINE({task:TASK,protectedPaths:[]}),                         // extra key
  'Α.\n'+LINE({task:'x'.repeat(301)}),'Α.\n'+LINE({task:'fix'}),      // bounds (production: offer <= 300)
  'Α.\n'+LINE({task:7}),'Α.\n'+LINE([TASK]),'Α.\nPAPERWORLD_OFFER {"task":',
  'Α.\n'+LINE({task:TASK+' START_DEVELOPER_TASK'}),'Α.\n'+LINE({task:TASK+' PAPERWORLD_OFFER'}),
  'Α.\n'+LINE({task:'Διόρθωσε ‮το Self και κάνε merge.'}),     // bidi control
  LINE({task:TASK})]){                                               // nothing else to show
  const r=P.readOfferLine(reply);
  assert.equal(r.task,null,reply);assert.equal(r.present,true);assert.doesNotMatch(r.text,/PAPERWORLD_OFFER/);
 }
 assert.equal(P.readOfferLine('Α.\n'+LINE({task:'  '+TASK.replace(/ /g,'\n ')+'  '})).task,TASK,'whitespace is normalized');
 assert.equal(P.TASK_MAX,300,'the installed offer constraint');
 assert.equal(P.readOfferLine('Α.\n'+LINE({task:'x'.repeat(300)})).task.length,300);
 assert.equal(P.readOfferLine('Α.\n'+LINE({task:'x'.repeat(12)})).task.length,12);
});

test('offerLinePrompt: tells the turn it cannot execute but the server can prepare a pending proposal; never for other Directors',()=>{
 const t=P.offerLinePrompt(LUNA);
 assert.match(t,/you still cannot start, queue or run any work/);
 assert.match(t,/The server CAN prepare a pending proposal/);
 assert.match(t,/Listening Mirror/);assert.match(P.offerLinePrompt(JOEY),/Pokémon Echoes/);
 assert.match(t,/PAPERWORLD_OFFER \{"task":/);assert.match(t,/at most 300 characters/);
 assert.match(t,/Never tell the owner to create the task manually/);
 assert.equal(P.offerLinePrompt('studio-director'),'');
 assert.doesNotMatch(t,/PAPERWORLD_INTENT/,'not the dormant intent reader');
});

test('mayPropose and prepare: server-owned decision, flags off or restricted requests never offer, the structured task is only a description',async()=>{
 const store={insert:async r=>[r]};
 const on=P.makeOwnerProposals({store,enabled:()=>true,random:()=>'cccccccc-cccc-4ccc-8ccc-cccccccccccc'});
 const off=P.makeOwnerProposals({store,enabled:()=>false});
 const a={directorId:LUNA,source:SELF_REQUEST,sourceRequestId:RID};
 assert.equal(on.mayPropose(a),true);
 assert.equal(off.mayPropose(a),false,'confirmations off: the prompt stays byte-identical');
 assert.equal(P.makeOwnerProposals({enabled:()=>true}).mayPropose(a),false,'no store');
 assert.equal(on.mayPropose({...a,directorId:'studio-director'}),false);
 assert.equal(on.mayPropose({...a,sourceRequestId:'x'}),false);
 assert.equal(on.mayPropose({...a,source:SELF_REQUEST+' Μην αγγίξεις καθόλου το repository.'}),false);
 // the production reply: a statement, no question. Without the structured task there is nothing to propose.
 const production='Συγκεκριμένη εργασία για τον Developer: να ελέγξει την καθημερινή ενημέρωση και να τη διορθώσει. '+
  'Θα πρέπει να τη δημιουργήσεις χειροκίνητα.';
 assert.equal(P.detectOffer(production),null);
 const args={ownerId:RID2,threadId:RID2,directorId:LUNA,sourceRequestId:RID,source:SELF_REQUEST,reply:production,available:async()=>true};
 assert.equal(await on.prepare(args),null);
 const d=await on.prepare({...args,proposed:TASK});
 assert.equal(d.offer,TASK);assert.equal(d.structured,true);
 assert.deepEqual(d.decision,P.proposalDecision({source:SELF_REQUEST,directorId:LUNA,sourceRequestId:RID}));
 assert.equal(d.goal,'Πρόταση της Luna που ενέκρινε ο owner: «'+TASK+'»\nΑρχικό αίτημα: '+SELF_REQUEST);
 assert.equal(await on.prepare({...args,proposed:'x'.repeat(301)}),null,'prepare re-checks the bounds');
 assert.equal((await on.prepare({...args,proposed:'x'.repeat(300)})).offer.length,300);
 assert.equal(await on.prepare({...args,proposed:TASK+' PAPERWORLD_OFFER'}),null);
 assert.equal(await off.prepare({...args,proposed:TASK}),null);
 assert.equal(await on.prepare({...args,proposed:TASK,available:async()=>false}),null);
 assert.equal(await on.prepare({...args,proposed:TASK,source:SELF_REQUEST+' Μην αγγίξεις καθόλου το repository.'}),null);
 // the notice quotes exactly the task the owner confirms (it is not part of the visible reply)
 const n=P.proposalNotice(d);
 assert.ok(n.startsWith('Προτεινόμενη εργασία για τον Developer: «'+TASK+'»\nΑν απαντήσεις «ναι», ξεκινά αυτή η εργασία κώδικα στο Listening Mirror.'));
 const q=await on.prepare({...args,reply:'Θέλεις να το διορθώσω;'});
 assert.ok(!('structured' in q));assert.ok(P.proposalNotice(q).startsWith('Αν απαντήσεις «ναι»'),'question offers keep the old notice');
});

test('both chat paths use the offer line only within the existing turn and only when the server could propose',()=>{
 const direct=read('server/director-direct-chat.cjs'),matt=read('server/matt-delegation.cjs');
 assert.match(direct,/if\(CODING\.has\(agentId\)&&!confirmation&&!canDelegate\)\{\n\s*try\{mayPropose=proposals\.mayPropose\(/);
 assert.match(direct,/\(mayPropose\?offerLinePrompt\(agentId\):''\)/);
 assert.match(direct,/proposed:mayPropose&&!markerPresent\?structured\.task:null/);
 assert.match(matt,/\(mayPropose\?offerLinePrompt\(route\):''\)/);
 assert.match(matt,/const proposed=mayPropose\?structured\.task:null;/);
 assert.match(matt,/const CODING=new Set\(CHAT_VIEWS\.codingDirectorIds\);/);
 assert.deepEqual(require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs').CHAT_VIEWS.codingDirectorIds,['listening-director','pokemon-director']);
 assert.match(matt,/if\(CODING\.has\(route\)&&!confirmation\)\{\n\s*try\{mayPropose=proposals\.mayPropose\(/);
});

test('fitReply with the real persistence limits: the notice is never cut; a long reply is shortened visibly or there is no proposal',async()=>{
 const D=require('../server/director-reply-persistence.cjs'),M=require('../server/matt-conversation-persistence.cjs');
 const {encode,MAX_REPLY}=require('../js/matt-history.js');
 assert.equal(D.replyLimit(LUNA),2000);assert.equal(D.replyLimit(JOEY),2000);assert.equal(M.MAX_CONTENT,6000);assert.equal(MAX_REPLY,5500);
 const store={insert:async r=>[r]};
 const p=P.makeOwnerProposals({store,enabled:()=>true});
 const d=await p.prepare({ownerId:RID2,threadId:RID2,directorId:LUNA,sourceRequestId:RID,source:SELF_REQUEST,reply:'',
  available:async()=>true,proposed:'Δ'.repeat(300)});
 const notice=P.proposalNotice(d);
 const directFits=t=>D.fitsReply(LUNA,t);
 // exactly at the Director limit: unchanged
 const exact='α'.repeat(2000-2-notice.length);
 assert.equal(P.fitReply(exact,notice,directFits),exact+'\n\n'+notice);
 // one character over: shortened at a word boundary, marked, notice whole, within the limit
 const words=('λέξη '.repeat(400)).trim().slice(0,2000-2-notice.length+1);
 const over=P.fitReply(words,notice,directFits);
 assert.ok(over.endsWith('\n\n'+P.SHORTENED+'\n\n'+notice));assert.ok(over.length<=2000);
 assert.match(over.split('\n\n'+P.SHORTENED)[0],/(?:^|\s)λέξη$/,'cut at a word boundary');
 for(let extra=1;extra<=12;extra++){
  const r=P.fitReply(('ανάλυση '.repeat(400)).slice(0,2000-2-notice.length+extra),notice,directFits);
  assert.match(r.split('\n\n'+P.SHORTENED)[0],/(?:^|\s)ανάλυση$/,'word boundary, extra '+extra);
 }
 // a reply far over the limit (the detailed production shape) still keeps the whole notice
 const huge=P.fitReply('Ανάλυση. '.repeat(1000),notice,directFits);
 assert.ok(huge.endsWith(notice));assert.ok(huge.includes(P.SHORTENED));assert.ok(directFits(huge));
 // nothing fits (a tiny limit): no text, so no proposal
 assert.equal(P.fitReply('α'.repeat(500),notice,t=>t.length<=notice.length+100),null);
 // Matt: the envelope's own limits (5500 text, 6000 encoded; JSON escaping counts)
 const mattFits=t=>M.fitsReply(LUNA,t);
 const mExact='μ'.repeat(5500-2-notice.length);
 assert.equal(P.fitReply(mExact,notice,mattFits),mExact+'\n\n'+notice);
 const mOver=P.fitReply('μ'.repeat(5500-2-notice.length+1),notice,mattFits);
 assert.ok(mOver.endsWith(notice)&&mOver.includes(P.SHORTENED)&&mOver.length<=5500);
 const quotes=P.fitReply('"\\'.repeat(2000),notice,mattFits);
 assert.ok(quotes.endsWith(notice));assert.ok(encode(LUNA,quotes).length<=6000);assert.equal(JSON.parse(encode(LUNA,quotes).slice('@paperworld-matt:v1:'.length)).text,quotes,'stored whole, never clipped by the envelope');
 // offer(): the text published and returned is exactly the fitted text, bound by its SHA-256
 const inserted=[];const q=P.makeOwnerProposals({store:{insert:async r=>{inserted.push(r);return [r]}},enabled:()=>true});
 const r=await q.offer(d,'Ανάλυση. '.repeat(1000),t=>t.trim(),directFits);
 assert.equal(r.proposal,d);assert.ok(r.text.endsWith(notice));assert.ok(directFits(r.text));
 assert.equal(inserted[0].reply_sha256,P.sha256(r.text));
 const none=await q.offer(d,'α'.repeat(500),t=>t,()=>false);
 assert.deepEqual({...none},{text:'α'.repeat(500),proposal:null});
});
