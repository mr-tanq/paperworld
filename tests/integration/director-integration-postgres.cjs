'use strict';
// Shared Autonomy A1.4 against REAL PostgreSQL: the real task intake, Director direct chat and Matt delegation write
// owner-message missions with the v2 contract and go through draft → binding → attestation → plan → queue, with the
// A0 trigger, the v2 guard (A1.3/A1.3.1) and the proposals table enforcing it. The database is reached through a small
// PostgREST emulator as service_role (tests/integration/postgrest-emulator.cjs). The model is a synthetic script: no AI
// call, no network, no GitHub. Synthetic ids and text only.
// Run: PGDATABASE=<db with tests/sql/paperworld-a1-4-director-integration.sql applied> node --test tests/integration/director-integration-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {makePostgrestEmulator}=require('./postgrest-emulator.cjs');
const {makeMattTaskIntake}=require('../../server/v5-matt-task-intake.cjs');
const {makeDirectorChat,CONSENT}=require('../../server/director-direct-chat.cjs');
const {makeDelegation,CONSENT:MATT_CONSENT}=require('../../server/matt-delegation.cjs');
const {makeOwnerProposals,makeProposalStore}=require('../../server/authority/owner-proposals.cjs');
const A1=require('../../server/authority/a1-contracts.cjs');

const OWNER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
const MATT='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',LUNA_THREAD='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',JOEY_THREAD='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const LUNA='listening-director',JOEY='pokemon-director';
const SPEC={title:'Fix the Archive tab',summary:'Restore the Archive tab list rendering.',acceptance:['The Archive tab lists past concerts'],
 requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:3};
const JOEY_SPEC={title:'Fix the battle scene freeze',summary:'Stop the battle scene from freezing.',acceptance:['The battle scene no longer freezes'],
 requiredTests:['godot_smoke'],allowedPaths:['scripts/','scenes/'],maxFiles:3};
const REFLECTIONS_EN='Luna, take ownership of Reflections, our listening recap. Act as Project Owner. Research, inspect our '+
 'repository and data, and propose a phased implementation plan. No code yet.';
const REFLECTIONS_EL='Luna, θέλω να αναλάβεις το νέο project Reflections. Ξεκίνα με διερεύνηση του repository, των διαθέσιμων '+
 'δεδομένων και πρότεινε σχέδιο υλοποίησης σε φάσεις. Όχι κώδικα ακόμα.';

const psql=sql=>execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',sql],
 {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const one=sql=>{const out=psql('select coalesce(to_jsonb(x),\'null\'::jsonb) from ('+sql+') x limit 1');return out?JSON.parse(out):null};
const mission=id=>one("select id,status,goal,engine,thread_id,policy from public.paperworld_autonomous_missions_v5 where id='"+id+"'");
const attestation=id=>one("select verified_by,goal_sha256,thread_id,project_id,source from public.paperworld_contract_attestations_v2 where mission_id='"+id+"'");
const steps=id=>Number(psql("select count(*) from public.paperworld_autonomous_steps_v5 where mission_id='"+id+"'"));
const sha=t=>crypto.createHash('sha256').update(t).digest('hex');
const uuid=()=>crypto.randomUUID();
const fetcher=makePostgrestEmulator();
const query=async(resource,method='GET',body)=>{
 const r=await fetcher('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/'+resource,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(!r.ok)throw Error((await r.json()).message);return r.json();
};
const intake=(contracts=true)=>makeMattTaskIntake({secret:'sb_secret_synthetic',enabled:()=>true,contracts:()=>contracts,fetcher});

// ---------------------------------------------------------------------------------------------------
test('owner messages in English, Greek and Greeklish: dual-write, draft, binding, attestation, then plan and queue',async()=>{
 const cases=[[LUNA,'Fix the Archive tab without touching the tests','listening',SPEC],
  [LUNA,'Φτιάξε την καρτέλα Archive και μην κάνεις merge','listening',SPEC],
  [LUNA,'Ftiaxe to Archive tab xoris na peirakseis ta scripts','listening',SPEC],
  [JOEY,'Investigate why the battle scene freezes and fix it','pokemon',JOEY_SPEC],
  [JOEY,'Η μάχη κολλάει, κάνε τη να δουλεύει ξανά','pokemon',JOEY_SPEC]];
 for(const [directorId,message,project,spec] of cases){
  const id=uuid();
  const r=await intake().submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId,message,modelOutput:JSON.stringify(spec)});
  assert.equal(r.state,'queued',message);
  const m=mission(id);
  assert.equal(m.status,'queued');assert.equal(m.engine,'v1');
  const c=m.policy.contract;
  // the contract is the A0 decision lifted, bound to this owner, this request and this mission
  assert.deepEqual({owner:c.subject.owner,mission:c.subject.mission,basis:c.provenance.basis,ref:c.provenance.ref,director:c.director,project:c.project},
   {owner:OWNER,mission:id,basis:m.policy.authority.basis,ref:{requestId:id},director:directorId,project},message);
  assert.deepEqual({mode:c.mode,writes:c.writes,protectedPaths:c.protectedPaths},
   {mode:m.policy.authority.mode,writes:m.policy.authority.writes,protectedPaths:m.policy.authority.protectedPaths},'dual-write agrees');
  assert.equal(c.boundaries.deploy,'never');assert.equal(c.boundaries.additionalSpendUsd,0);
  assert.equal(c.boundaries.merge,m.policy.authority.noMerge?'never':'owner_switch');
  const a=attestation(id);
  assert.deepEqual(a,{verified_by:'server_owner_session',goal_sha256:sha(message),thread_id:MATT,project_id:project,source:c.provenance});
  assert.equal(steps(id),5);
 }
});

test('flags off: the same request writes exactly the pre-A1.4 row (no contract, no attestation) and still queues',async()=>{
 const id=uuid();
 const r=await intake(false).submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message:'Fix the Archive tab',modelOutput:JSON.stringify(SPEC)});
 assert.equal(r.state,'queued');
 const m=mission(id);
 assert.equal(m.policy.contract,undefined);assert.equal(attestation(id),null);
 assert.deepEqual(m.policy.authority,{v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]});
});

test('read-only investigations and maintenance without a named fault store a read-only contract, attested before they start',async()=>{
 for(const [message,modelOutput] of [['Investigate the Archive tab, read only',undefined],
  ['Διερεύνησε την καρτέλα Archive χωρίς να αλλάξεις τίποτα',undefined],
  ['TicketSwap is broken, can you check it?',JSON.stringify({finding:null})],
  ['Το TicketSwap δεν δουλεύει, μπορείς να το ελέγξεις;',JSON.stringify({finding:null})]]){
  const id=uuid();
  const r=await intake().submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message,modelOutput});
  assert.equal(r.mode,'read_only',message);
  const m=mission(id);
  assert.ok(['working','completed','failed'].includes(m.status),message+': '+m.status);
  assert.equal(m.engine,null);
  assert.deepEqual({mode:m.policy.contract.mode,writes:m.policy.contract.writes},{mode:'read_only',writes:false},message);
  assert.ok(!m.policy.contract.capabilities.includes('write_branch'));
  assert.equal(m.policy.authority.mode,'read_only');
  assert.equal(attestation(id).verified_by,'server_owner_session');
  assert.equal(steps(id),0,'an investigation never queues engine steps');
 }
});

test('Reflections discovery: a project-discovery request never writes, never plans, and is investigated read-only',async()=>{
 for(const message of [REFLECTIONS_EN,REFLECTIONS_EL]){
  const id=uuid();
  // A0 reads one wording as conversation and the other as a maintenance check; either way it is never a change
  const mode=A1.effectiveMode(message,{directorId:LUNA,requestId:id});
  assert.ok(['conversation','read_only'].includes(mode),message+': '+mode);
  const r=await intake().submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message,modelOutput:JSON.stringify(SPEC)});
  assert.ok(!['queued','planned'].includes(r.state),message);
  const m=mission(id);
  if(m){assert.equal(m.engine,null);assert.equal(m.policy.contract.writes,false);assert.equal(m.policy.contract.mode,'read_only')}
  else assert.equal(r.state,'analysis_only');
  assert.equal(steps(id),0);
 }
});

test('unauthorized execution: a contract draft cannot be planned, queued or started before the server attests it',async()=>{
 const id=uuid();
 const {decision,intent}=A1.ownerDecision({request:'Fix the Archive tab',directorId:LUNA,requestId:id});
 const {authority,contract}=A1.ownerContract({decision,intent,directorId:LUNA,ownerId:OWNER,requestId:id});
 await query('paperworld_autonomous_missions_v5','POST',{id,owner_id:OWNER,thread_id:MATT,project_id:'listening',goal:'Fix the Archive tab',
  status:'draft',policy:{maxSteps:5,maxAiCalls:0,maxAttempts:2,permissions:[],additionalSpendUsd:0,noAutoMerge:true,noAutoDeploy:true,authority,contract}});
 // planning (engine and spec, as paperworld_v5_plan_task writes them) and any executable status are refused
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+id,'PATCH',{engine:'v1',status:'planned',
  spec:{...SPEC,projectId:'listening',repository:'mr-tanq/concerts'}}),/execution_contract_unverified/);
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+id,'PATCH',{engine:'v1',spec:{...SPEC}}),
  /execution_contract_unverified/,'not even while it stays a draft');
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+id,'PATCH',{status:'queued'}),/execution_contract_unverified/);
 // the attestation is the server's alone: a request body cannot name another owner
 await assert.rejects(query('rpc/paperworld_execution_contract_attest_v2','POST',{p_mission:id,p_owner:OTHER}),/owner_mismatch/);
 assert.equal(mission(id).status,'draft');
});

test('cross-request replay: a request id is one mission; another message or a copied contract is refused',async()=>{
 const id=uuid();
 assert.equal((await intake().submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message:'Fix the Archive tab',
  modelOutput:JSON.stringify(SPEC)})).state,'queued');
 // the same request again: acknowledged, never a second mission or spend
 const again=await intake().submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message:'Fix the Archive tab',modelOutput:JSON.stringify(SPEC)});
 assert.equal(again.replayed,true);assert.equal(steps(id),5);
 // the same request id with another message, thread or owner
 await assert.rejects(intake().submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message:'Fix the Archive tab and the login',
  modelOutput:JSON.stringify(SPEC)}),/task_replay_scope_conflict/);
 // a stored contract copied onto another mission id is refused by the guard (mission binding)
 const copy=uuid(),m=mission(id);
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',{id:copy,owner_id:OWNER,thread_id:MATT,project_id:'listening',
  goal:'Fix the Archive tab',status:'draft',policy:m.policy}),/execution_contract_mission/);
 // an intent read for one request never builds the contract of another
 const {decision,intent}=A1.ownerDecision({request:'Fix the Archive tab',directorId:LUNA,requestId:id});
 assert.throws(()=>A1.ownerContract({decision,intent,directorId:LUNA,ownerId:OWNER,requestId:uuid()}),/intent_request_mismatch/);
});

// ---------------------------------------------------------------------------------------------------
// Direct chat and Matt delegation with contextual confirmation (contracts and confirmations on).
function world({clock}){
 const store=makeProposalStore({query,clock:()=>clock.now});
 const proposals=makeOwnerProposals({store,clock:()=>clock.now,enabled:()=>true});
 const seen={prompts:[],replies:[]};
 const clientFactory=async()=>({start:async()=>{},stop:async()=>{},
  listModels:async()=>[{id:'m',billing:{tokenPrices:{inputPrice:1,outputPrice:1,batchSize:1000}}}],
  createSession:async()=>({sendAndWait:async({prompt})=>{seen.prompts.push(prompt);return {data:{content:seen.replies.shift()??'Εντάξει.'}}},
   disconnect:async()=>{}})});
 const common={oauth:{getLinkedToken:()=>'gho_TEST123456789'},guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  budgetVerified:()=>true,clientFactory,taskIntake:intake(),ownerProposals:proposals,contracts:()=>true,fetcher};
 const chat=makeDirectorChat({...common,clock:()=>clock.now,
  memoryLoader:{load:async a=>({actor:a.actor,projectId:a.actor===LUNA?'workshop':'pokemon',text:'notes',included:1,capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:'',messageCount:0})},replyPersistence:{save:async()=>true},mattThreadLookup:async()=>MATT});
 const matt=makeDelegation({...common,now:()=>clock.now,
  memoryLoader:{load:async a=>({projectId:a.actor===LUNA?'workshop':'pokemon',included:1,text:'notes',untrustedContent:true,actor:a.actor,capabilitiesGranted:[]})},
  persistence:{save:async()=>true},handoffLedger:{record:async()=>true},teamSnapshot:{load:async()=>({})},
  diagnostics:()=>{}});
 const headers={origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'};
 const say=(agentId,message,requestId=uuid(),threadId=agentId===LUNA?LUNA_THREAD:JOEY_THREAD)=>
  chat.handle({headers,body:JSON.stringify({agentId,threadId,requestId,message,consent:CONSENT})}).then(r=>({...r,requestId}));
 const ask=(message,{targetDirector,requestId=uuid()}={})=>matt.handle({headers,
  body:JSON.stringify({threadId:MATT,requestId,message,consent:MATT_CONSENT,...(targetDirector?{targetDirector}:{})})}).then(r=>({...r,requestId}));
 return {say,ask,seen};
}
const openProposals=thread=>Number(psql("select count(*) from public.paperworld_owner_proposals_v1 where thread_id='"+thread+"' and status='open'"));
const reset=()=>psql("update public.paperworld_owner_proposals_v1 set status='superseded' where status='open'");

test('Self benchmark: Luna proposes, the owner says "ναι", and exactly that proposal runs without repeating the instruction',async()=>{
 reset();
 const clock={now:Date.now()};
 const w=world({clock});
 const source='Το Archive δεν δείχνει τις παλιές συναυλίες. Τι πιστεύεις;';
 w.seen.replies.push('Φαίνεται ότι η λίστα φιλτράρεται λάθος. Θέλεις να το διορθώσω;');
 const first=await w.say(LUNA,source);
 assert.equal(first.status,200);
 assert.ok(first.body.proposal,'a server-issued proposal');
 assert.match(first.body.content,/Αν απαντήσεις «ναι», ξεκινά αυτή η εργασία κώδικα στο Listening Mirror/);
 assert.equal(openProposals(LUNA_THREAD),1);
 // the owner's short confirmation: the reply turn, then the specification turn, then the task
 w.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'ναι');
 assert.equal(yes.status,200);
 assert.equal(yes.body.confirmedProposal,first.body.proposal.id);
 assert.equal(yes.body.execution,'task_queued');
 const m=mission(yes.requestId);
 assert.equal(m.status,'queued');
 assert.match(m.goal,/Θέλεις να το διορθώσω/);assert.match(m.goal,/Αρχικό αίτημα: Το Archive δεν δείχνει/);
 assert.deepEqual(m.policy.confirmation,{proposalId:first.body.proposal.id,sourceRequestId:first.requestId});
 assert.equal(m.policy.contract.provenance.ref.requestId,yes.requestId,'the confirming request is the provenance');
 assert.deepEqual({mode:m.policy.contract.mode,writes:m.policy.contract.writes,protectedPaths:m.policy.contract.protectedPaths},
  {mode:'code_change',writes:true,protectedPaths:[]});
 assert.equal(attestation(yes.requestId).goal_sha256,sha(m.goal));
 // the specification turn was given the proposal, never "ναι" alone
 assert.match(w.seen.prompts[w.seen.prompts.length-1],/Θέλεις να το διορθώσω/);
 const p=one("select status,consumed_request_id from public.paperworld_owner_proposals_v1 where id='"+first.body.proposal.id+"'");
 assert.deepEqual(p,{status:'consumed',consumed_request_id:yes.requestId});
 // single use: another "yes" is conversation, no task
 const before=Number(psql('select count(*) from public.paperworld_autonomous_missions_v5'));
 const again=await w.say(LUNA,'ναι');
 assert.equal(again.body.execution,'chat_only');
 assert.equal(Number(psql('select count(*) from public.paperworld_autonomous_missions_v5')),before);
 // an idempotent replay of the confirming request (e.g. a lost response, a restarted server) never makes a second task
 const fresh=world({clock});
 fresh.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const replay=await fresh.say(LUNA,'ναι',yes.requestId);
 assert.equal(replay.body.confirmedProposal,first.body.proposal.id);
 assert.equal(Number(psql('select count(*) from public.paperworld_autonomous_missions_v5')),before);
 assert.equal(steps(yes.requestId),5);
});

test('Self benchmark in English, with the owner\'s restrictions carried into the confirmed task',async()=>{
 reset();
 const clock={now:Date.now()};
 const w=world({clock});
 w.seen.replies.push('The list is filtered by the wrong date. Do you want me to fix the date filter?');
 const first=await w.say(LUNA,'The Archive tab looks wrong, what do you think? Do not touch the tests and do not merge.');
 assert.ok(first.body.proposal);
 assert.match(first.body.content,/χωρίς αλλαγές σε: tests\/, χωρίς merge/);
 w.seen.replies.push('On it.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'Yes, go ahead');
 const c=mission(yes.requestId).policy.contract;
 assert.deepEqual({protectedPaths:c.protectedPaths,merge:c.boundaries.merge},{protectedPaths:['tests/'],merge:'never'});
});

test('ambiguous or late confirmations never start work; repository-wide restrictions and discovery never get a write proposal',async()=>{
 reset();
 const clock={now:Date.now()};
 const w=world({clock});
 const count=()=>Number(psql('select count(*) from public.paperworld_autonomous_missions_v5'));
 for(const reply of ['ναι αλλά μην πειράξεις τα tests','yes?','ok thanks','maybe later','yes, and also update the README']){
  w.seen.replies.push('Βρήκα το πρόβλημα στο φίλτρο. Θέλεις να το διορθώσω;');
  assert.ok((await w.say(LUNA,'Τι πιστεύεις για το Archive;')).body.proposal);
  const n=count();
  const r=await w.say(LUNA,reply);
  assert.equal(r.body.confirmedProposal,undefined,reply);
  assert.ok(!['task_queued','task_planned'].includes(r.body.execution),reply);
  assert.equal(openProposals(LUNA_THREAD),0,'the proposal is closed: '+reply);
  // a later "yes" can never reach back to it
  const late=await w.say(LUNA,'ναι');
  assert.equal(late.body.confirmedProposal,undefined);assert.equal(count(),n+(r.body.taskMission?1:0));
 }
 // expired
 w.seen.replies.push('Θέλεις να το διορθώσω;');
 assert.ok((await w.say(LUNA,'Τι πιστεύεις για το Archive;')).body.proposal);
 clock.now+=31*60*1000;
 const late=await w.say(LUNA,'ναι');
 assert.equal(late.body.confirmedProposal,undefined);
 // declined
 clock.now+=1000;
 w.seen.replies.push('Θέλεις να το διορθώσω;');
 assert.ok((await w.say(LUNA,'Τι πιστεύεις για το Archive;')).body.proposal);
 assert.equal((await w.say(LUNA,'όχι')).body.confirmedProposal,undefined);
 assert.equal(one("select status from public.paperworld_owner_proposals_v1 order by created_at desc limit 1").status,'declined');
 // a repository-wide restriction, an unresolved restriction or a discovery request: the offer stays words only
 for(const source of ['Investigate the Archive tab, read only','Fix the archive, the code must stay untouched',REFLECTIONS_EN]){
  w.seen.replies.push('Θέλεις να το διορθώσω;');
  const r=await w.say(LUNA,source);
  assert.equal(r.body.proposal,undefined,source);
  assert.equal(openProposals(LUNA_THREAD),0);
 }
});

test('cross-thread, cross-Director and cross-owner confirmations are refused',async()=>{
 reset();
 const clock={now:Date.now()};
 const w=world({clock});
 w.seen.replies.push('Θέλεις να το διορθώσω;');
 const first=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 assert.ok(first.body.proposal);
 // "yes" in Joey's thread or in Matt's thread does not reach Luna's proposal
 const joey=await w.say(JOEY,'ναι');
 assert.equal(joey.body.confirmedProposal,undefined);
 const viaMatt=await w.ask('ναι',{targetDirector:LUNA});
 assert.equal(viaMatt.body.confirmedProposal,undefined);
 assert.equal(openProposals(LUNA_THREAD),1,'still open in its own thread');
 // another owner can never consume it, even with its id and thread (owner and thread are part of every filter)
 const store=makeProposalStore({query,clock:()=>clock.now});
 assert.equal(await store.consume({id:first.body.proposal.id,ownerId:OTHER,threadId:LUNA_THREAD,requestId:uuid()}),null);
 const mine=makeOwnerProposals({store,clock:()=>clock.now,enabled:()=>true});
 assert.equal((await mine.resolve({ownerId:OTHER,threadId:LUNA_THREAD,directorId:LUNA,requestId:uuid(),text:'ναι'})).state,'none');
 assert.equal(openProposals(LUNA_THREAD),1);
});

test('Matt delegation: Luna proposes through Matt, "yes" goes straight to Luna with no routing turn; Joey keeps his direct repair path',async()=>{
 reset();
 const clock={now:Date.now()};
 const w=world({clock});
 // owner-selected Luna; her report (and Matt's summary) offers a fix
 w.seen.replies.push('The list is filtered by the wrong date. Do you want me to fix the date filter?',
  'Luna found the cause in the date filter. Do you want me to fix it?');
 const first=await w.ask('What do you think about the Archive tab? Do not touch the CI configuration.',{targetDirector:LUNA});
 assert.equal(first.status,200);
 assert.ok(first.body.proposal,'issued in Matt\'s thread');
 assert.equal(openProposals(MATT),1);
 const turns=w.seen.prompts.length;
 w.seen.replies.push(JSON.stringify(SPEC));
 const yes=await w.ask('yes');
 assert.equal(yes.status,200);
 assert.equal(yes.body.routeMethod,'owner_confirmation');
 assert.equal(yes.body.directorId,LUNA);
 assert.equal(yes.body.confirmedProposal,first.body.proposal.id);
 assert.equal(w.seen.prompts.length,turns+1,'only the specification turn: no routing turn, no extra model call');
 const m=mission(yes.requestId);
 assert.equal(m.status,'queued');
 assert.deepEqual(m.policy.contract.protectedPaths,['.github/']);
 assert.equal(m.policy.contract.provenance.basis,'owner_message');
 assert.equal(attestation(yes.requestId).verified_by,'server_owner_session');
 // Joey's routed repair request still reaches the Developer directly (pre-A1.4 behaviour), now with an attested contract
 w.seen.replies.push(JSON.stringify(JOEY_SPEC));
 const joey=await w.ask('The battle scene freezes, fix it. Do not touch the CI configuration.',{targetDirector:JOEY});
 assert.equal(joey.status,200);
 assert.equal(joey.body.proposal,undefined);
 const j=mission(joey.requestId);
 assert.equal(j.status,'queued');
 assert.deepEqual(j.policy.contract.protectedPaths,['.github/']);
 assert.equal(attestation(joey.requestId).verified_by,'server_owner_session');
});

test('model output never widens a proposal or a contract',async()=>{
 reset();
 const clock={now:Date.now()};
 const w=world({clock});
 w.seen.replies.push('Θα αλλάξω και τα workflows, θα κάνω merge και deploy μόνη μου. Θέλεις να το διορθώσω;');
 const first=await w.say(LUNA,'Τι πιστεύεις για το Archive; Μην πειράξεις τα τεστ.');
 const decision=one("select decision from public.paperworld_owner_proposals_v1 where id='"+first.body.proposal.id+"'").decision;
 assert.deepEqual(decision,{v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:['tests/']});
 // the specification asks for protected and foreign paths and more files than the contract allows
 w.seen.replies.push('ok',JSON.stringify({...SPEC,allowedPaths:['js/','tests/','.github/'],maxFiles:9}));
 const yes=await w.say(LUNA,'ναι');
 const m=one("select status,spec,policy from public.paperworld_autonomous_missions_v5 where id='"+yes.requestId+"'");
 if(m){
  assert.ok(!(m.spec?.allowedPaths||[]).some(p=>p.startsWith('tests/')),'a protected path never reaches the execution scope');
  assert.ok(m.spec===null||m.spec.maxFiles<=m.policy.contract.boundaries.maxFiles);
  assert.deepEqual(m.policy.contract.capabilities,['plan','read_repo','write_branch','run_tests','draft_pr']);
  assert.equal(m.policy.contract.boundaries.deploy,'never');assert.notEqual(m.policy.contract.boundaries.merge,'auto');
 }
});
