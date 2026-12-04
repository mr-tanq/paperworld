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

test('the proposals store resolves only a pure confirmation, once, for the same owner and thread',async()=>{
 const clock={now:Date.parse('2026-12-04T10:00:00Z')};
 const rows=[];
 const store={
  open:async({ownerId,threadId})=>rows.filter(r=>r.owner_id===ownerId&&r.thread_id===threadId&&r.status==='open'),
  consumedBy:async({ownerId,requestId})=>rows.find(r=>r.owner_id===ownerId&&r.consumed_request_id===requestId)||null,
  close:async({ownerId,threadId,status})=>{for(const r of rows)if(r.owner_id===ownerId&&r.thread_id===threadId&&r.status==='open')r.status=status},
  issue:async row=>{for(const r of rows)if(r.owner_id===row.owner_id&&r.thread_id===row.thread_id&&r.status==='open')r.status='superseded';rows.push({...row});return row},
  consume:async({id,ownerId,threadId,requestId})=>{const r=rows.find(x=>x.id===id&&x.owner_id===ownerId&&x.thread_id===threadId&&x.status==='open');
   if(!r||Date.parse(r.expires_at)<=clock.now)return null;r.status='consumed';r.consumed_request_id=requestId;return r},
  decline:async({id})=>{const r=rows.find(x=>x.id===id);if(r)r.status='declined'}};
 let available=true;
 const p=P.makeOwnerProposals({store,clock:()=>clock.now,enabled:()=>true});
 const T='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
 const offer=()=>p.offer({ownerId:OWNER,threadId:T,directorId:LUNA,sourceRequestId:crypto.randomUUID(),
  source:'Το Archive δεν δείχνει τις παλιές συναυλίες',reply:'Θέλεις να το διορθώσω;',available:async()=>available});
 const crypto=require('node:crypto');
 const first=await offer();
 assert.ok(first?.id);
 const yesId=crypto.randomUUID();
 const ok=await p.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:yesId,text:'ναι'});
 assert.equal(ok.state,'confirmed');assert.equal(ok.proposal.id,first.id);
 // replay of the same confirming request: the same proposal, marked as a replay
 const again=await p.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:yesId,text:'ναι'});
 assert.equal(again.state,'confirmed');assert.equal(again.replayed,true);assert.equal(again.proposal.id,first.id);
 // a second "yes" is just conversation
 assert.notEqual((await p.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:crypto.randomUUID(),text:'ναι'})).state,'confirmed');
 // another Director's thread or another owner never resolves it
 await offer();
 assert.notEqual((await p.resolve({ownerId:OWNER,threadId:T,directorId:JOEY,requestId:crypto.randomUUID(),text:'ναι'})).state,'confirmed');
 await offer();
 assert.equal((await p.resolve({ownerId:'22222222-2222-4222-8222-222222222222',threadId:T,directorId:LUNA,requestId:crypto.randomUUID(),text:'ναι'})).state,'none');
 // an ambiguous reply closes it
 assert.equal((await p.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:crypto.randomUUID(),text:'ναι αλλά όχι τα tests'})).state,'closed');
 assert.equal(rows.filter(r=>r.status==='open').length,0);
 // expired
 await offer();clock.now+=P.TTL_MS+1000;
 assert.notEqual((await p.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:crypto.randomUUID(),text:'ναι'})).state,'confirmed');
 // the developer unavailable: no proposal is offered at all
 available=false;
 assert.equal(await offer(),null);
 // off: nothing is ever resolved or offered
 const off=P.makeOwnerProposals({store,clock:()=>clock.now,enabled:()=>false});
 assert.equal((await off.resolve({ownerId:OWNER,threadId:T,directorId:LUNA,requestId:crypto.randomUUID(),text:'ναι'})).state,'off');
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
