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
const {createDirectorReplyPersistence}=require('../../server/director-reply-persistence.cjs');
const {createMattPersistence}=require('../../server/matt-conversation-persistence.cjs');
const {makeAutonomousMissionApi}=require('../../server/v5-autonomous-mission-api.cjs');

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
// Direct chat and Matt delegation with contextual confirmation (contracts and confirmations on). Like the app, the
// harness stores the owner's message ('human') before calling the server, and the server's REAL persistence modules
// store the replies ('agent'), so the database sees the same thread as in production.
const SECRET='sb_secret_synthetic';
const identity={authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true};
function world({failSave=false,failPublish=false,interveneAfterSave=false}={}){
 const real=makeProposalStore({query});
 // failPublish: the proposals table refuses the insert. interveneAfterSave: a concurrent agent message lands right
 // after the reply is saved, so the database refuses to arm (the reply is no longer the latest).
 const store={...real,insert:async row=>{if(failPublish)throw Error('insert_refused');return real.insert(row)}};
 const intervene=async(ok,a)=>{if(ok===true&&interveneAfterSave&&!/^[0-9a-f]{8}-[0-9a-f]{4}-8/.test(a.requestId))
  agentNote(a.threadId,'Ειδοποίηση: ολοκληρώθηκε έλεγχος.');return ok};
 const proposals=makeOwnerProposals({store,enabled:()=>true});
 const seen={prompts:[],replies:[],hold:null,started:0};
 const clientFactory=async()=>({start:async()=>{},stop:async()=>{},
  listModels:async()=>[{id:'m',billing:{tokenPrices:{inputPrice:1,outputPrice:1,batchSize:1000}}}],
  createSession:async()=>({sendAndWait:async({prompt})=>{seen.prompts.push(prompt);seen.started++;
   if(seen.hold){const h=seen.hold;seen.hold=null;await h}
   return {data:{content:seen.replies.shift()??'Εντάξει.'}}},disconnect:async()=>{}})});
 const directorSave=createDirectorReplyPersistence({fetcher,identity,secret:SECRET});
 const mattSave=createMattPersistence({fetcher,secret:SECRET});
 const common={oauth:{getLinkedToken:()=>'gho_TEST123456789'},guard:identity,
  budgetVerified:()=>true,clientFactory,taskIntake:intake(),ownerProposals:proposals,contracts:()=>true,fetcher};
 const chat=makeDirectorChat({...common,
  memoryLoader:{load:async a=>({actor:a.actor,projectId:a.actor===LUNA?'workshop':'pokemon',text:'notes',included:1,capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:'',messageCount:0})},
  replyPersistence:{save:async a=>failSave?false:intervene(await directorSave.save(a),a)},mattThreadLookup:async()=>MATT});
 const matt=makeDelegation({...common,
  memoryLoader:{load:async a=>({projectId:a.actor===LUNA?'workshop':'pokemon',included:1,text:'notes',untrustedContent:true,actor:a.actor,capabilitiesGranted:[]})},
  persistence:{save:async a=>failSave?false:intervene(await mattSave.save(a),a)},handoffLedger:{record:async()=>true},teamSnapshot:{load:async()=>({})},
  diagnostics:()=>{}});
 const headers={origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'};
 const note=(threadId,message)=>query('paperworld_agent_messages','POST',{id:uuid(),thread_id:threadId,owner_id:OWNER,role:'human',content:message.trim()});
 const say=async(agentId,message,{requestId=uuid(),threadId=agentId===LUNA?LUNA_THREAD:JOEY_THREAD,stored=true}={})=>{
  if(stored)await note(threadId,message);
  const r=await chat.handle({headers,body:JSON.stringify({agentId,threadId,requestId,message,consent:CONSENT})});
  return {...r,requestId};
 };
 const ask=async(message,{targetDirector,requestId=uuid(),stored=true}={})=>{
  if(stored)await note(MATT,message);
  const r=await matt.handle({headers,body:JSON.stringify({threadId:MATT,requestId,message,consent:MATT_CONSENT,
   ...(targetDirector?{targetDirector}:{})})});
  return {...r,requestId};
 };
 return {say,ask,seen,store};
}
const openProposals=thread=>Number(psql("select count(*) from public.paperworld_owner_proposals_v1 where thread_id='"+thread+"' and status='open'"));
const proposalStatus=id=>psql("select status from public.paperworld_owner_proposals_v1 where id='"+id+"'");
const missions=()=>Number(psql('select count(*) from public.paperworld_autonomous_missions_v5'));
const reset=()=>psql("set session_replication_role=replica;update public.paperworld_owner_proposals_v1 set status='superseded' where status in ('open','pending')");
const agentNote=(thread,text)=>psql("insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content) values('"+uuid()+"','"+thread+"','"+OWNER+"','agent','"+text+"')");
const OFFER='Φαίνεται ότι η λίστα φιλτράρεται λάθος. Θέλεις να το διορθώσω;';

test('Self benchmark: Luna proposes, the owner says "ναι", and exactly that proposal runs without repeating the instruction',async()=>{
 reset();
 const w=world();
 const source='Το Archive δεν δείχνει τις παλιές συναυλίες. Τι πιστεύεις;';
 w.seen.replies.push(OFFER);
 const first=await w.say(LUNA,source);
 assert.equal(first.status,200);
 assert.ok(first.body.proposal,'a server-issued proposal');
 assert.match(first.body.content,/Αν απαντήσεις «ναι», ξεκινά αυτή η εργασία κώδικα στο Listening Mirror/);
 // armed only because exactly the reply the owner sees is stored as the reply of the source request
 assert.equal(proposalStatus(first.body.proposal.id),'open');
 const stored=psql("select content from public.paperworld_agent_messages where id='"+first.requestId+"'");
 assert.equal(stored,first.body.content);
 assert.equal(psql("select reply_sha256 from public.paperworld_owner_proposals_v1 where id='"+first.body.proposal.id+"'"),sha(stored));
 // the owner's short confirmation: the reply turn, then the specification turn, then the task
 w.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'ναι');
 assert.equal(yes.status,200);
 assert.equal(yes.body.confirmedProposal,first.body.proposal.id);
 assert.equal(yes.body.execution,'task_queued');
 const m=mission(yes.requestId);
 assert.equal(m.status,'queued');
 assert.match(m.goal,/Θέλεις να το διορθώσω/);assert.match(m.goal,/Αρχικό αίτημα: Το Archive δεν δείχνει/);
 // provenance: the consumed proposal record and the immutable authorized goal
 assert.deepEqual(m.policy.confirmation,{proposalId:first.body.proposal.id,sourceRequestId:first.requestId,goalSha256:sha(m.goal)});
 assert.equal(m.policy.contract.provenance.ref.requestId,yes.requestId,'the confirming request is the provenance');
 assert.deepEqual({mode:m.policy.contract.mode,writes:m.policy.contract.writes,protectedPaths:m.policy.contract.protectedPaths},
  {mode:'code_change',writes:true,protectedPaths:[]});
 assert.equal(attestation(yes.requestId).goal_sha256,sha(m.goal));
 assert.match(w.seen.prompts[w.seen.prompts.length-1],/Θέλεις να το διορθώσω/,'the specification turn was given the proposal');
 const p=one("select status,consumed_request_id from public.paperworld_owner_proposals_v1 where id='"+first.body.proposal.id+"'");
 assert.deepEqual(p,{status:'consumed',consumed_request_id:yes.requestId});
 // single use: another "yes" is conversation, no task
 const before=missions();
 const again=await w.say(LUNA,'ναι');
 assert.equal(again.body.execution,'chat_only');assert.equal(missions(),before);
 // an idempotent replay of the confirming request (a lost response, a restarted server; the app stores nothing new)
 const fresh=world();
 fresh.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const replay=await fresh.say(LUNA,'ναι',{requestId:yes.requestId,stored:false});
 assert.equal(replay.body.confirmedProposal,first.body.proposal.id);
 assert.equal(missions(),before);assert.equal(steps(yes.requestId),5);
});

test('Self benchmark in English, with the owner\'s restrictions carried into the confirmed task',async()=>{
 reset();
 const w=world();
 w.seen.replies.push('The list is filtered by the wrong date. Do you want me to fix the date filter?');
 const first=await w.say(LUNA,'The Archive tab looks wrong, what do you think? Do not touch the tests and do not merge.');
 assert.ok(first.body.proposal);
 assert.match(first.body.content,/χωρίς αλλαγές σε: tests\/, χωρίς merge/);
 w.seen.replies.push('On it.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'Yes, go ahead');
 const c=mission(yes.requestId).policy.contract;
 assert.deepEqual({protectedPaths:c.protectedPaths,merge:c.boundaries.merge},{protectedPaths:['tests/'],merge:'never'});
});

// ---------------------------------------------------------------------------------------------------
// Hotfix: the production Self benchmark (2026-12-05). The owner's exact request; Luna's reply reconstructed with
// synthetic text in the same shape as production (a detailed Developer task written as statements, ending by telling
// the owner to create it manually; no question). Production recorded the owner turn and ZERO proposals.
const SELF_REQUEST='Παρατήρησα ότι η καρτέλα Self δεν ενημερώνεται καθημερινά. Τι πιστεύεις ότι συμβαίνει; Μπορείς να μου '+
 'προτείνεις μια συγκεκριμένη εργασία για τον Developer ώστε να διερευνήσει και να διορθώσει το πρόβλημα;';
const SELF_ANALYSIS='Το πιο πιθανό είναι ότι η καθημερινή ενημέρωση της καρτέλας Self δεν τρέχει ή αποτυγχάνει σιωπηλά, '+
 'οπότε η καρτέλα δείχνει τα δεδομένα της τελευταίας επιτυχημένης ενημέρωσης.\n\n'+
 'Συγκεκριμένη εργασία για τον Developer:\n'+
 '1. Να ελέγξει πότε έγινε η τελευταία επιτυχημένη ενημέρωση των δεδομένων της Self.\n'+
 '2. Να εντοπίσει γιατί η καθημερινή ενημέρωση δεν εκτελείται ή αποτυγχάνει.\n'+
 '3. Να το διορθώσει και να προσθέσει έλεγχο που αποτυγχάνει όταν τα δεδομένα είναι παλαιότερα από μία μέρα.';
const SELF_PRODUCTION=SELF_ANALYSIS+'\n\nΔεν μπορώ να δημιουργήσω εγώ την εργασία· θα πρέπει να τη δημιουργήσεις '+
 'χειροκίνητα για τον Developer.';
const SELF_TASK='Διερεύνησε γιατί η καρτέλα Self δεν ενημερώνεται καθημερινά, διόρθωσε την καθημερινή ενημέρωση και '+
 'πρόσθεσε έλεγχο που αποτυγχάνει όταν τα δεδομένα της είναι παλαιότερα από μία μέρα.';
const SELF_STRUCTURED=SELF_ANALYSIS+'\n\nΑυτή είναι η πρότασή μου για τον Developer.\nPAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK});
const proposalsOf=requestId=>Number(psql("select count(*) from public.paperworld_owner_proposals_v1 where source_request_id='"+requestId+"'"));

test('Self benchmark (production 2026-12-05): the exact owner request gets a structured proposal in the same model turn',async()=>{
 reset();
 const w=world();
 // 1. The turn is told, in the same prompt, that it cannot execute but that the server can prepare a pending proposal.
 w.seen.replies.push(SELF_STRUCTURED);
 const first=await w.say(LUNA,SELF_REQUEST);
 assert.equal(first.status,200);
 assert.equal(w.seen.prompts.length,1,'one model turn, no extra call');
 const prompt=w.seen.prompts[0];
 assert.match(prompt,/you CANNOT execute tools/,'no immediate execution authority');
 assert.match(prompt,/PENDING PROPOSALS[\s\S]*The server CAN prepare a pending proposal[\s\S]*PAPERWORLD_OFFER \{"task":/);
 assert.match(prompt,/Never tell the owner to create the task manually/);
 // 2. The server issued, stored and armed a proposal; the structured line is never shown; the notice quotes the task.
 assert.ok(first.body.proposal,'a server-issued proposal');
 assert.equal(proposalsOf(first.requestId),1);
 assert.equal(proposalStatus(first.body.proposal.id),'open');
 assert.doesNotMatch(first.body.content,/PAPERWORLD_OFFER/);
 assert.ok(first.body.content.startsWith(SELF_ANALYSIS));
 assert.ok(first.body.content.includes('Προτεινόμενη εργασία για τον Developer: «'+SELF_TASK+'»'));
 assert.match(first.body.content,/Αν απαντήσεις «ναι», ξεκινά αυτή η εργασία κώδικα στο Listening Mirror\. Η πρόταση ισχύει 30 λεπτά/);
 const stored=psql("select content from public.paperworld_agent_messages where id='"+first.requestId+"'");
 assert.equal(stored,first.body.content);
 const row=one("select decision,goal,offer,reply_sha256 from public.paperworld_owner_proposals_v1 where id='"+first.body.proposal.id+"'");
 assert.equal(row.reply_sha256,sha(stored));
 assert.equal(row.offer,SELF_TASK);
 assert.deepEqual(row.decision,{v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]});
 assert.equal(row.goal,'Πρόταση της Luna που ενέκρινε ο owner: «'+SELF_TASK+'»\nΑρχικό αίτημα: '+SELF_REQUEST);
 // 3. "ναι" runs exactly that proposal, once, with the goal bound to the owner's request.
 w.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'ναι');
 assert.equal(yes.body.confirmedProposal,first.body.proposal.id);
 assert.equal(yes.body.execution,'task_queued');
 const m=mission(yes.requestId);
 assert.equal(m.status,'queued');assert.equal(m.goal,row.goal);
 assert.deepEqual(m.policy.confirmation,{proposalId:first.body.proposal.id,sourceRequestId:first.requestId,goalSha256:sha(m.goal)});
 assert.equal(attestation(yes.requestId).goal_sha256,sha(m.goal));
 assert.ok(w.seen.prompts[2].includes(SELF_TASK),'the specification turn was given the confirmed task');
 assert.doesNotMatch(w.seen.prompts[1],/PENDING PROPOSALS/,'a confirmation turn is never offered a new proposal');
 const before=missions();
 assert.equal((await w.say(LUNA,'ναι')).body.execution,'chat_only');assert.equal(missions(),before,'single use');
});

test('Self benchmark: the production reply itself (no structured line) is reproduced: no proposal, nothing guessed from prose',async()=>{
 reset();
 const w=world();
 w.seen.replies.push(SELF_PRODUCTION);
 const r=await w.say(LUNA,SELF_REQUEST);
 assert.equal(r.status,200);
 assert.match(w.seen.prompts[0],/PENDING PROPOSALS/,'the fixed prompt now offers the structured proposal');
 assert.equal(r.body.proposal,undefined);assert.equal(proposalsOf(r.requestId),0);
 assert.equal(r.body.content,SELF_PRODUCTION);
 assert.equal(openProposals(LUNA_THREAD),0);
 // and "ναι" afterwards is conversation, never a task
 const before=missions();
 const yes=await w.say(LUNA,'ναι');
 assert.equal(yes.body.confirmedProposal,undefined);assert.equal(missions(),before);
});

test('Self benchmark through Matt: Luna\'s structured proposal is issued in Matt\'s thread; Matt never sees the line',async()=>{
 reset();
 const w=world();
 w.seen.replies.push(SELF_STRUCTURED,'Η Luna βρήκε την πιθανή αιτία και προτείνει μια συγκεκριμένη εργασία για τον Developer.');
 const first=await w.ask(SELF_REQUEST,{targetDirector:LUNA});
 assert.equal(first.status,200);
 assert.equal(w.seen.prompts.length,2,'the Director turn and Matt\'s summary only');
 assert.match(w.seen.prompts[0],/PENDING PROPOSALS/);
 assert.doesNotMatch(w.seen.prompts[1],/PAPERWORLD_OFFER/,'the line never reaches Matt');
 assert.match(w.seen.prompts[1],/Do not tell the owner to create it manually/);
 assert.ok(first.body.proposal);
 assert.equal(proposalStatus(first.body.proposal.id),'open');
 assert.ok(first.body.content.includes('«'+SELF_TASK+'»'));
 w.seen.replies.push(JSON.stringify(SPEC));
 const yes=await w.ask('ναι');
 assert.equal(yes.body.routeMethod,'owner_confirmation');
 assert.equal(yes.body.confirmedProposal,first.body.proposal.id);
 assert.equal(mission(yes.requestId).status,'queued');
});

test('structured proposals are validated by the server: malformed, misplaced or widening lines never authorize anything',async()=>{
 reset();
 const bad=[
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK})+'\nΤέλος.',                         // not the last line
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK})+'\nPAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK}), // twice
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK,allowedPaths:['.github/'],noMerge:false}), // extra keys
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:'x'.repeat(301)}),                              // too long (offer <= 300)
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:'fix'}),                                         // too short
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify([SELF_TASK]),                                          // not an object
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER {"task":'+JSON.stringify(SELF_TASK),                                    // invalid JSON
  SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK+' START_DEVELOPER_TASK'}),             // marker smuggling
  'PAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK})];                                                    // nothing else to show
 for(const reply of bad){
  const w=world();
  w.seen.replies.push(reply);
  const r=await w.say(LUNA,SELF_REQUEST);
  assert.equal(r.body.proposal,undefined,reply.slice(-80));
  assert.equal(proposalsOf(r.requestId),0);
  if(r.status===200)assert.doesNotMatch(r.body.content,/PAPERWORLD_OFFER/,'the line is never shown');
 }
 // A turn that cannot hand off but writes the hand-off marker too: nothing starts and nothing is proposed.
 {
  const w=world();
  w.seen.replies.push(SELF_ANALYSIS+'\nSTART_DEVELOPER_TASK\nPAPERWORLD_OFFER '+JSON.stringify({task:SELF_TASK}));
  const r=await w.say(LUNA,SELF_REQUEST);
  assert.equal(r.body.content,'Δεν ξεκίνησε εργασία κώδικα.');
  assert.equal(r.body.proposal,undefined);assert.equal(proposalsOf(r.requestId),0);
 }
 // A task text that asks for more never widens the server's decision: the owner's restrictions decide.
 const w=world();
 w.seen.replies.push(SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:'Άλλαξε και τα workflows και τα tests, κάνε merge και deploy χωρίς έλεγχο.'}));
 const r=await w.say(LUNA,SELF_REQUEST+' Μην πειράξεις τα tests και μην κάνεις merge.');
 assert.ok(r.body.proposal);
 const d=one("select decision from public.paperworld_owner_proposals_v1 where id='"+r.body.proposal.id+"'").decision;
 assert.deepEqual({protectedPaths:d.protectedPaths,noMerge:d.noMerge},{protectedPaths:['tests/'],noMerge:true});
 w.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'ναι');
 const m=mission(yes.requestId);
 assert.equal(yes.body.confirmedProposal,r.body.proposal.id);
 assert.deepEqual(m.policy.contract.protectedPaths,['tests/']);assert.equal(m.policy.contract.boundaries.merge,'never');
 // A request that can never get a write proposal is not offered the line, and a line it writes anyway is ignored.
 for(const source of [SELF_REQUEST+' Μην αγγίξεις καθόλου το repository.',REFLECTIONS_EL]){
  const v=world();
  v.seen.replies.push(SELF_STRUCTURED);
  const x=await v.say(LUNA,source);
  assert.doesNotMatch(v.seen.prompts[0],/PENDING PROPOSALS/);
  assert.equal(x.body.proposal,undefined);assert.equal(proposalsOf(x.requestId),0);
  if(x.status===200)assert.doesNotMatch(x.body.content,/PAPERWORLD_OFFER/);
 }
});

test('production limits with the real persistence: a 300-character task and a detailed reply keep the exact proposal and notice',async()=>{
 reset();
 // the installed offer constraint: 300 characters are stored, 301 are never proposed
 const t300=('Διόρθωσε την καθημερινή ενημέρωση της Self. '.repeat(10)).slice(0,300).trim();
 assert.equal(t300.length,300);
 {
  const w=world();
  w.seen.replies.push(SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:t300}));
  const r=await w.say(LUNA,SELF_REQUEST);
  assert.ok(r.body.proposal,'300 characters: stored');
  assert.equal(psql("select length(offer) from public.paperworld_owner_proposals_v1 where id='"+r.body.proposal.id+"'"),'300');
  assert.equal(proposalStatus(r.body.proposal.id),'open');
 }
 // a detailed reply: exactly at the 2000-character Director limit with the notice, and one character over
 const notice=(task)=>'Προτεινόμενη εργασία για τον Developer: «'+task+'»\nΑν απαντήσεις «ναι», ξεκινά αυτή η εργασία κώδικα στο Listening Mirror. '+
  'Η πρόταση ισχύει 30 λεπτά και μόνο για την επόμενη απάντησή σου.';
 const n=notice(t300);
 for(const extra of [0,1,1500]){
  const analysis=('Η καθημερινή ενημέρωση της Self δεν τρέχει. '.repeat(80)).slice(0,2000-2-n.length+extra).trim()+'.';
  const body=analysis.slice(0,Math.max(0,2000-2-n.length+extra));
  reset();
  const w=world();
  w.seen.replies.push(body+'\nPAPERWORLD_OFFER '+JSON.stringify({task:t300}));
  const r=await w.say(LUNA,SELF_REQUEST);
  assert.equal(r.status,200);
  assert.ok(r.body.proposal,'issued (extra '+extra+')');
  assert.equal(r.body.persisted,true,'stored by the real persistence');
  const stored=psql("select content from public.paperworld_agent_messages where id='"+r.requestId+"'");
  assert.equal(stored,r.body.content,'the owner sees exactly what is stored');
  assert.ok(stored.length<=2000);
  assert.ok(stored.endsWith('\n\n'+n),'the exact notice, whole');
  if(extra===0)assert.equal(stored,body.trim()+'\n\n'+n,'at the limit: nothing shortened');
  else assert.ok(stored.includes('[…] Η ανάλυση συντομεύτηκε εδώ, ώστε να χωρέσει ολόκληρη η πρόταση.'),'over the limit: shortened visibly');
  assert.equal(psql("select reply_sha256 from public.paperworld_owner_proposals_v1 where id='"+r.body.proposal.id+"'"),sha(stored));
  assert.equal(proposalStatus(r.body.proposal.id),'open');
  if(extra===1500){
   w.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
   const yes=await w.say(LUNA,'ναι');
   assert.equal(yes.body.confirmedProposal,r.body.proposal.id);
   assert.equal(mission(yes.requestId).status,'queued');
   assert.ok(mission(yes.requestId).goal.includes('«'+t300+'»'),'the exact proposal runs');
  }
 }
 // Matt's thread: a long summary at and over the envelope limits keeps the notice whole
 for(const extra of [0,1,3000]){
  reset();
  const w=world();
  const summary=('Η Luna εξήγησε την αιτία. '.repeat(400)).slice(0,5500-2-n.length+extra);
  w.seen.replies.push(SELF_ANALYSIS+'\nPAPERWORLD_OFFER '+JSON.stringify({task:t300}),summary);
  const r=await w.ask(SELF_REQUEST,{targetDirector:LUNA});
  assert.equal(r.status,200);assert.ok(r.body.proposal,'Matt (extra '+extra+')');assert.equal(r.body.persisted,true);
  const raw=psql("select content from public.paperworld_agent_messages where id='"+r.requestId+"'");
  assert.ok(raw.length<=6000);
  const text=JSON.parse(raw.slice('@paperworld-matt:v1:'.length)).text;
  assert.equal(text,r.body.content);assert.ok(text.endsWith('\n\n'+n));
  assert.equal(psql("select reply_sha256 from public.paperworld_owner_proposals_v1 where id='"+r.body.proposal.id+"'"),sha(raw));
  if(extra)assert.ok(text.includes('[…] Η ανάλυση συντομεύτηκε εδώ'));else assert.ok(!text.includes('συντομεύτηκε'));
 }
});

test('ambiguous, late, expired or declined confirmations never start work; restricted or discovery requests get no proposal',async()=>{
 reset();
 const w=world();
 for(const reply of ['ναι αλλά μην πειράξεις τα tests','yes?','ok thanks','maybe later','yes, and also update the README']){
  w.seen.replies.push(OFFER);
  assert.ok((await w.say(LUNA,'Τι πιστεύεις για το Archive;')).body.proposal);
  const n=missions();
  const r=await w.say(LUNA,reply);
  assert.equal(r.body.confirmedProposal,undefined,reply);
  assert.ok(!['task_queued','task_planned'].includes(r.body.execution),reply);
  assert.equal(openProposals(LUNA_THREAD),0,'the proposal is closed: '+reply);
  // a later "yes" can never reach back to it
  const late=await w.say(LUNA,'ναι');
  assert.equal(late.body.confirmedProposal,undefined);assert.equal(missions(),n+(r.body.taskMission?1:0));
 }
 // expired (the database clock decides; the lifetime is moved back as only a test can)
 w.seen.replies.push(OFFER);
 const old=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 psql("set session_replication_role=replica;update public.paperworld_owner_proposals_v1 set created_at=now()-interval '40 minutes',"+
  "armed_at=now()-interval '39 minutes',expires_at=now()-interval '10 minutes' where id='"+old.body.proposal.id+"'");
 assert.equal((await w.say(LUNA,'ναι')).body.confirmedProposal,undefined);
 assert.equal(proposalStatus(old.body.proposal.id),'expired');
 // declined
 w.seen.replies.push(OFFER);
 const declined=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 assert.equal((await w.say(LUNA,'όχι')).body.confirmedProposal,undefined);
 assert.equal(proposalStatus(declined.body.proposal.id),'declined');
 // a repository-wide restriction, an unresolved restriction or a discovery request: the offer stays words only
 for(const source of ['Investigate the Archive tab, read only','Fix the archive, the code must stay untouched',REFLECTIONS_EN]){
  w.seen.replies.push(OFFER);
  const r=await w.say(LUNA,source);
  assert.equal(r.body.proposal,undefined,source);
  assert.equal(openProposals(LUNA_THREAD),0);
 }
});

test('a proposal is confirmable only after its exact reply is stored: a failed save leaves it unconfirmable',async()=>{
 reset();
 const broken=world({failSave:true});
 broken.seen.replies.push(OFFER);
 const first=await broken.say(LUNA,'Τι πιστεύεις για το Archive;');
 assert.equal(first.status,200);assert.equal(first.body.persisted,false);
 assert.equal(first.body.proposal,undefined,'never offered as confirmable');
 assert.equal(psql("select string_agg(status,',') from public.paperworld_owner_proposals_v1 where source_request_id='"+first.requestId+"'"),'withdrawn');
 const n=missions();
 const w=world();
 const yes=await w.say(LUNA,'ναι');
 assert.equal(yes.body.confirmedProposal,undefined);assert.equal(missions(),n);
 // the same in Matt's thread
 broken.seen.replies.push('The list is filtered by the wrong date. Do you want me to fix the date filter?','Luna found it. Do you want me to fix it?');
 const viaMatt=await broken.ask('What do you think about the Archive tab?',{targetDirector:LUNA});
 assert.equal(viaMatt.status,200);assert.equal(viaMatt.body.proposal,undefined);
 assert.equal((await w.ask('yes')).body.confirmedProposal,undefined);assert.equal(missions(),n);
});

test('the notice is truthful: a failed publication, save or arming never tells the owner that "yes" starts work',async()=>{
 const {PROPOSAL_INACTIVE,correctionId}=require('../../server/authority/owner-proposals.cjs');
 const {decode}=require('../../js/matt-history.js');
 const NOTICE=/Αν απαντήσεις «ναι»/;
 const stored=id=>psql("select coalesce((select content from public.paperworld_agent_messages where id='"+id+"'),'')");
 const rows=src=>psql("select coalesce(string_agg(status,','),'') from public.paperworld_owner_proposals_v1 where source_request_id='"+src+"'");
 const mattText=id=>{const c=stored(id);return c?decode(c).text:''};
 for(const path of ['direct','matt']){
  const send=(w,msg)=>path==='direct'?w.say(LUNA,msg):w.ask(msg,{targetDirector:LUNA});
  const text=id=>path==='direct'?stored(id):mattText(id);
  const queue=w=>path==='direct'?w.seen.replies.push(OFFER):w.seen.replies.push(OFFER,'Luna found it. Do you want me to fix it?');
  // 1. publication fails: nothing is stored as a proposal, and neither the live nor the stored reply mentions one
  reset();
  let w=world({failPublish:true});queue(w);
  let r=await send(w,'Τι πιστεύεις για το Archive;');
  assert.equal(r.status,200,path);assert.equal(r.body.persisted,true);assert.equal(r.body.proposal,undefined);
  assert.doesNotMatch(r.body.content,NOTICE,path+': no notice without a published proposal');
  assert.doesNotMatch(text(r.requestId),NOTICE);assert.equal(rows(r.requestId),'');
  let n=missions();
  assert.equal((await send(world(),'ναι')).body.confirmedProposal,undefined);assert.equal(missions(),n);
  // 2. the save fails: the proposal is withdrawn and the reply the owner receives carries no notice
  reset();
  w=world({failSave:true});queue(w);
  r=await send(w,'Τι πιστεύεις για το Archive;');
  assert.equal(r.status,200,path);assert.equal(r.body.persisted,false);assert.equal(r.body.proposal,undefined);
  assert.doesNotMatch(r.body.content,NOTICE,path+': no notice on an unsaved reply');
  assert.equal(stored(r.requestId),'');assert.equal(rows(r.requestId),'withdrawn');
  assert.equal(stored(correctionId(r.requestId)),'','nothing stored, nothing to correct');
  // 3. saved, but the database refuses to arm (a message landed after the reply): withdrawn, and the owner is told
  // so, live and in the stored history, right after the stored reply that carries the (now void) notice
  reset();
  w=world({interveneAfterSave:true});queue(w);
  r=await send(w,'Τι πιστεύεις για το Archive;');
  assert.equal(r.status,200,path);assert.equal(r.body.persisted,true);assert.equal(r.body.proposal,undefined);
  assert.doesNotMatch(r.body.content,NOTICE,path+': the live reply never offers an unarmed proposal');
  assert.ok(r.body.content.endsWith(PROPOSAL_INACTIVE),path+': the live reply carries the correction');
  assert.match(text(r.requestId),NOTICE,'the stored reply was bound to the proposal');
  assert.equal(rows(r.requestId),'withdrawn');
  assert.equal(text(correctionId(r.requestId)),PROPOSAL_INACTIVE,path+': the correction is stored too');
  n=missions();
  assert.equal((await send(world(),'ναι')).body.confirmedProposal,undefined);assert.equal(missions(),n);
 }
});

test('next-message semantics on every path: an intervening status question, notification or owner message invalidates the proposal',async()=>{
 reset();
 const w=world();
 const n0=missions();
 // Matt's thread: offer, then a status question answered by Matt WITHOUT any model turn (early return), then "yes"
 w.seen.replies.push('The list is filtered by the wrong date. Do you want me to fix the date filter?','Luna found it. Do you want me to fix it?');
 const first=await w.ask('What do you think about the Archive tab?',{targetDirector:LUNA});
 assert.ok(first.body.proposal);
 const mattTurns=()=>Number(psql("select count(*) from public.paperworld_owner_turns_v1 where thread_id='"+MATT+"'"));
 const before=mattTurns();
 const status=await w.ask('Τι κάνει η ομάδα τώρα;');
 assert.equal(status.body.routeMethod,'owner_status');
 assert.equal(mattTurns(),before+1,'the early-return path recorded its turn');
 const yes=await w.ask('yes');
 assert.equal(yes.body.confirmedProposal,undefined,'the status question came between');
 assert.notEqual(yes.body.routeMethod,'owner_confirmation');
 assert.notEqual(proposalStatus(first.body.proposal.id),'open');
 // a request that was rejected early (another request active) still took its place in the thread
 w.seen.replies.push(OFFER);
 const second=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 assert.ok(second.body.proposal);
 const turnsBefore=Number(psql("select count(*) from public.paperworld_owner_turns_v1 where thread_id='"+LUNA_THREAD+"'"));
 const busy=world();
 busy.seen.hold=new Promise(()=>{});// never answers: this request stays active
 const pending=busy.say(LUNA,'Πες μου για το Archive',{stored:false});pending.catch(()=>{});
 while(busy.seen.started===0)await new Promise(r=>setTimeout(r,20));
 const rejected=await busy.say(LUNA,'Και κάτι ακόμα',{stored:false});
 assert.equal(rejected.status,429);
 assert.equal(Number(psql("select count(*) from public.paperworld_owner_turns_v1 where thread_id='"+LUNA_THREAD+"'")),turnsBefore+2);
 assert.equal((await w.say(LUNA,'ναι')).body.confirmedProposal,undefined);
 // a notification (an agent message from another path) after the offer
 w.seen.replies.push(OFFER);
 const third=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 agentNote(LUNA_THREAD,'Synthetic notification');
 assert.equal((await w.say(LUNA,'ναι')).body.confirmedProposal,undefined);
 assert.equal(proposalStatus(third.body.proposal.id),'superseded');
 // another owner message stored through another path (no server turn), then "yes"
 w.seen.replies.push(OFFER);
 const fourth=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 await query('paperworld_agent_messages','POST',{id:uuid(),thread_id:LUNA_THREAD,owner_id:OWNER,role:'human',content:'Και το login;'});
 assert.equal((await w.say(LUNA,'ναι')).body.confirmedProposal,undefined);
 assert.notEqual(proposalStatus(fourth.body.proposal.id),'consumed');
 assert.equal(missions(),n0);
});

test('concurrent confirmations and delayed proposal issuance never start work',async()=>{
 reset();
 const n0=missions();
 // two "ναι" sent at the same time (two tabs): neither is unambiguously the next message
 const w=world();
 w.seen.replies.push(OFFER);
 const first=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 const a=world(),b=world();
 a.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));b.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const [ra,rb]=await Promise.all([a.say(LUNA,'ναι'),b.say(LUNA,'ναι')]);
 assert.equal(ra.body.confirmedProposal,undefined);assert.equal(rb.body.confirmedProposal,undefined);
 assert.notEqual(proposalStatus(first.body.proposal.id),'consumed');
 // delayed issuance: the owner sent another message while the Director was still answering; the late offer is never armed
 const slow=world();
 let release;slow.seen.hold=new Promise(r=>{release=r});
 slow.seen.replies.push(OFFER);
 const late=slow.say(LUNA,'Τι πιστεύεις για το Archive;');
 while(slow.seen.started===0)await new Promise(r=>setTimeout(r,20));
 const other=world();
 await other.say(LUNA,'Άσχετο: πώς πάει η μέρα σου;');
 release();
 const offered=await late;
 assert.equal(offered.status,200);
 assert.equal(offered.body.proposal,undefined,'a stale offer is never confirmable');
 assert.equal(psql("select status from public.paperworld_owner_proposals_v1 where source_request_id='"+offered.requestId+"'"),'withdrawn');
 assert.equal((await w.say(LUNA,'ναι')).body.confirmedProposal,undefined);
 assert.equal(missions(),n0);
});

test('cross-thread, cross-Director and cross-owner confirmations are refused',async()=>{
 reset();
 const w=world();
 w.seen.replies.push(OFFER);
 const first=await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 assert.ok(first.body.proposal);
 // "yes" in Joey's thread or in Matt's thread does not reach Luna's proposal
 assert.equal((await w.say(JOEY,'ναι')).body.confirmedProposal,undefined);
 assert.equal((await w.ask('ναι',{targetDirector:LUNA})).body.confirmedProposal,undefined);
 assert.equal(openProposals(LUNA_THREAD),1,'still open in its own thread');
 // another owner can never consume it, even with its thread (owner and thread are part of every check)
 const store=makeProposalStore({query});
 assert.equal(await store.consume({ownerId:OTHER,threadId:LUNA_THREAD,requestId:uuid(),text:'ναι'}),null);
 const theirs=makeOwnerProposals({store,enabled:()=>true});
 assert.equal((await theirs.resolve({ownerId:OTHER,threadId:LUNA_THREAD,directorId:LUNA,requestId:uuid(),text:'ναι'})).state,'none');
 // the service role itself cannot open, consume or rewrite a proposal outside the functions
 await assert.rejects(query('paperworld_owner_proposals_v1?id=eq.'+first.body.proposal.id,'PATCH',{status:'consumed'}),/permission denied/);
 assert.equal(openProposals(LUNA_THREAD),1);
});

test('Matt delegation: Luna proposes through Matt, "yes" goes straight to Luna with no routing turn; Joey keeps his direct repair path',async()=>{
 reset();
 const w=world();
 w.seen.replies.push('The list is filtered by the wrong date. Do you want me to fix the date filter?',
  'Luna found the cause in the date filter. Do you want me to fix it?');
 const first=await w.ask('What do you think about the Archive tab? Do not touch the CI configuration.',{targetDirector:LUNA});
 assert.equal(first.status,200);
 assert.ok(first.body.proposal,'issued in Matt\'s thread');
 assert.equal(proposalStatus(first.body.proposal.id),'open');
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
 assert.equal(m.policy.confirmation.proposalId,first.body.proposal.id);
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

test('confirmation provenance is the consumed proposal record and its goal; replays must match the exact stored contract',async()=>{
 reset();
 const w=world();
 w.seen.replies.push(OFFER);
 const first=await w.say(LUNA,'Τι πιστεύεις για το Archive; Μην πειράξεις τα τεστ.');
 w.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'ναι');
 const m=mission(yes.requestId);
 assert.equal(m.status,'queued');
 const proposal=one("select * from public.paperworld_owner_proposals_v1 where id='"+first.body.proposal.id+"'");
 const confirmation={id:proposal.id,sourceRequestId:proposal.source_request_id,decision:proposal.decision,goal:proposal.goal,directorId:LUNA};
 // a replay with another goal or another decision for the same request is refused (not merely the same ids)
 await assert.rejects(intake().submit({ownerId:OWNER,threadId:MATT,requestId:yes.requestId,directorId:LUNA,message:proposal.goal,
  request:'ναι',modelOutput:JSON.stringify(SPEC),confirmation:{...confirmation,decision:{...proposal.decision,protectedPaths:[]}}}),
  /task_replay_scope_conflict/);
 await assert.rejects(intake().submit({ownerId:OWNER,threadId:MATT,requestId:yes.requestId,directorId:LUNA,message:proposal.goal,
  request:'ναι',modelOutput:JSON.stringify(SPEC),confirmation:{...confirmation,sourceRequestId:uuid()}}),/task_replay_scope_conflict/);
 // flags off: a contract row is never acknowledged as a contractless replay (and nothing new is started)
 const offReplay=await intake(false).submit({ownerId:OWNER,threadId:MATT,requestId:yes.requestId,directorId:LUNA,message:proposal.goal,
  modelOutput:JSON.stringify(SPEC)}).catch(e=>({error:e.message}));
 assert.ok(offReplay.error==='task_replay_scope_conflict'||offReplay.state==='analysis_only',JSON.stringify(offReplay));
 await assert.rejects(intake(false).submit({ownerId:OWNER,threadId:MATT,requestId:yes.requestId,directorId:LUNA,message:proposal.goal,
  request:'Fix the Archive tab',modelOutput:JSON.stringify(SPEC)}),/task_replay_scope_conflict/);
 // the exact replay is acknowledged, without a second mission
 const n=missions();
 const again=await intake().submit({ownerId:OWNER,threadId:MATT,requestId:yes.requestId,directorId:LUNA,message:proposal.goal,
  request:'ναι',modelOutput:JSON.stringify(SPEC),confirmation});
 assert.equal(again.replayed,true);assert.equal(missions(),n);
 // the database binds every confirmed mission to the consumed proposal, independently of the server
 const forge=(id,{goal=proposal.goal,record,decision=proposal.decision,raw=false}={})=>{
  const {intent}=A1.ownerDecision({request:'ναι',directorId:LUNA,requestId:id,confirmation:{decision}});
  const {authority,contract}=A1.ownerContract({decision,intent,directorId:LUNA,ownerId:OWNER,requestId:id});
  return query('paperworld_autonomous_missions_v5','POST',{id,owner_id:OWNER,thread_id:MATT,project_id:'listening',goal,status:'draft',
   policy:{maxSteps:5,maxAiCalls:0,maxAttempts:2,permissions:[],additionalSpendUsd:0,noAutoMerge:true,noAutoDeploy:true,authority,contract,
    ...(record===undefined?{confirmation:{proposalId:proposal.id,sourceRequestId:proposal.source_request_id,goalSha256:sha(goal)}}:
     record===null&&!raw?{}:{confirmation:record})}});
 };
 await assert.rejects(forge(uuid()),/owner_confirmation_mismatch/,'a consumed proposal reused by another request');
 // a request that consumed a proposal, but a mission that is not exactly it
 reset();
 w.seen.replies.push(OFFER);
 const offer2=await w.say(LUNA,'Τι πιστεύεις για το Archive; Μην πειράξεις τα τεστ.');
 const r2=uuid();
 await query('paperworld_agent_messages','POST',{id:uuid(),thread_id:LUNA_THREAD,owner_id:OWNER,role:'human',content:'ναι'});
 await query('rpc/paperworld_owner_turn_v1','POST',{p_owner:OWNER,p_thread:LUNA_THREAD,p_request:r2});
 const consumed=await makeProposalStore({query}).consume({ownerId:OWNER,threadId:LUNA_THREAD,requestId:r2,text:'ναι',directorId:LUNA});
 assert.equal(consumed?.id,offer2.body.proposal.id);
 const p2=one("select * from public.paperworld_owner_proposals_v1 where id='"+consumed.id+"'");
 const rec=goal=>({proposalId:p2.id,sourceRequestId:p2.source_request_id,goalSha256:sha(goal)});
 await assert.rejects(forge(r2,{record:null,goal:p2.goal,decision:p2.decision}),/owner_confirmation_mismatch/,'no confirmation record');
 await assert.rejects(forge(r2,{goal:'Something wider',record:rec('Something wider'),decision:p2.decision}),/owner_confirmation_mismatch/,'another goal');
 await assert.rejects(forge(r2,{goal:p2.goal,record:{...rec(p2.goal),goalSha256:sha('x')},decision:p2.decision}),/owner_confirmation_mismatch/,'another goal hash');
 await assert.rejects(forge(r2,{goal:p2.goal,record:rec(p2.goal),decision:{...p2.decision,protectedPaths:[]}}),/owner_confirmation_mismatch/,'a wider decision');
 // NULL never passes: an empty, null, partial or mistyped confirmation record is a mismatch (fails closed)
 const good=rec(p2.goal);
 for(const [label,record] of [['empty object',{}],['JSON null','null'],['an array',[]],['a string','x'],
  ['null proposal',{...good,proposalId:null}],['null source',{...good,sourceRequestId:null}],['null hash',{...good,goalSha256:null}],
  ['missing hash',{proposalId:good.proposalId,sourceRequestId:good.sourceRequestId}],['all null',{proposalId:null,sourceRequestId:null,goalSha256:null}],
  ['a numeric hash',{...good,goalSha256:1}],['an extra key',{...good,extra:null}]])
  await assert.rejects(forge(r2,{goal:p2.goal,record:record==='null'?null:record,decision:p2.decision,raw:record==='null'}),
   /owner_confirmation_mismatch|invalid|violates|cannot|scalar|array/,label);
 // a confirmation on a request that consumed no proposal, or a retry whose parent is unknown: refused
 await assert.rejects(forge(uuid(),{goal:p2.goal,record:{},decision:p2.decision}),/owner_confirmation_mismatch/,'empty record, no proposal');
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',{id:uuid(),owner_id:OWNER,thread_id:MATT,project_id:'listening',
  goal:p2.goal,status:'draft',policy:{maxSteps:5,maxAiCalls:0,maxAttempts:2,permissions:[],additionalSpendUsd:0,noAutoMerge:true,noAutoDeploy:true,
   retryOf:uuid(),confirmation:{}}}),/owner_confirmation_inheritance/,'an unknown parent never stands in for the check');
 await forge(r2,{goal:p2.goal,record:rec(p2.goal),decision:p2.decision});
 // and its confirmation and goal never change afterwards
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+r2,'PATCH',{policy:{...mission(r2).policy,confirmation:rec('other')}}),
  /owner_confirmation_immutable|execution_contract/);
});

test('diagnostics: reading an existing report and starting a workflow run are separate permissions at the execution boundary',async()=>{
 const bodies=[];
 const spy=async(url,init={})=>{
  if(String(url).includes('/functions/v1/paperworld-luna-health')){bodies.push(JSON.parse(init.body));return Response.json({state:'pending'})}
  return fetcher(url,init);
 };
 const lunaIntake=makeMattTaskIntake({secret:SECRET,enabled:()=>true,contracts:()=>true,fetcher:spy});
 const run=async message=>{const id=uuid();
  const r=await lunaIntake.submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message,token:'aaa.bbb.fake12345678'});
  assert.equal(r.mode,'read_only',message);return id};
 const permission=(id,kind,owner=OWNER)=>psql("select public.paperworld_luna_diagnostic_permission_v1('"+owner+"','"+id+"','"+kind+"')");
 const claim=(id,kind)=>psql("select public.paperworld_luna_diagnostic_claim_v2('"+OWNER+"','"+kind+"','"+id+"')");
 // "show me the latest report": retrieval only
 const readOnly=await run('Show me the latest Data Health report');
 assert.deepEqual(bodies.pop(),{action:'diagnostic',kinds:['data_health'],missionId:readOnly});
 assert.equal(permission(readOnly,'data_health'),'read');
 assert.equal(claim(readOnly,'data_health'),'not_permitted','a report request never starts a workflow run');
 assert.equal(permission(readOnly,'app_inspection'),'none','another diagnostic is not granted at all');
 // "run Data Health": the run is granted, and the claim proceeds exactly as before (the pipeline switch decides)
 const runIt=await run('Τρέξε το Data Health');
 assert.equal(bodies.pop().missionId,runIt);
 assert.equal(permission(runIt,'data_health'),'run');
 assert.notEqual(claim(runIt,'data_health'),'not_permitted');
 // another owner, a finished mission, or a mission without a contract: nothing
 assert.equal(permission(runIt,'data_health',OTHER),'none');
 psql("update public.paperworld_autonomous_missions_v5 set status='completed' where id='"+readOnly+"'");
 assert.equal(permission(readOnly,'data_health'),'none');
 const legacy=uuid();
 await makeMattTaskIntake({secret:SECRET,enabled:()=>true,contracts:()=>false,fetcher:spy}).submit({ownerId:OWNER,threadId:MATT,
  requestId:legacy,directorId:LUNA,message:'Τρέξε το Data Health',token:'aaa.bbb.fake12345678'});
 assert.deepEqual(bodies.pop(),{action:'diagnostic',kinds:['data_health']},'flags off: the request is unchanged');
 assert.equal(permission(legacy,'data_health'),'none');
 // NULL never passes: a NULL kind, or a contract mission with a field removed or set to JSON null, answers 'none'
 assert.equal(psql("select public.paperworld_luna_diagnostic_permission_v1('"+OWNER+"','"+runIt+"',null)"),'none','NULL kind');
 assert.equal(psql("select public.paperworld_luna_diagnostic_claim_v2('"+OWNER+"',null,'"+runIt+"')"),'not_permitted');
 const strip=(path,label)=>{
  psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set "+path+" where id='"+runIt+"'");
  assert.equal(permission(runIt,'data_health'),'none',label);
  assert.equal(claim(runIt,'data_health'),'not_permitted',label);
 };
 const saved=mission(runIt);
 const restore=()=>psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set policy='"+
  JSON.stringify(saved.policy).replace(/'/g,"''")+"'::jsonb,report=(select report from public.paperworld_autonomous_missions_v5 where id='"+runIt+"') where id='"+runIt+"'");
 assert.equal(permission(runIt,'data_health'),'run','the unmodified mission still runs');
 for(const [path,label] of [["policy=policy-'executionMode'",'executionMode removed'],
  ["policy=jsonb_set(policy,'{executionMode}','null')",'executionMode JSON null'],
  ["policy=jsonb_set(policy,'{contract}',(policy->'contract')-'writes')",'writes removed'],
  ["policy=jsonb_set(policy,'{contract,writes}','null')",'writes JSON null'],
  ["policy=jsonb_set(policy,'{contract}',(policy->'contract')-'mode')",'contract mode removed'],
  ["policy=jsonb_set(policy,'{contract}',(policy->'contract')-'capabilities')",'capabilities removed'],
  ["policy=jsonb_set(policy,'{contract,capabilities}','null')",'capabilities JSON null']]){strip(path,label);restore()}
 const report=psql("select report::text from public.paperworld_autonomous_missions_v5 where id='"+runIt+"'").replace(/'/g,"''");
 for(const [path,label] of [["report=report-'kind'",'report kind removed'],["report=report-'kinds'",'report kinds removed'],
  ["report=null",'report NULL'],["report=jsonb_set(report,'{kinds}','null')",'report kinds JSON null']]){
  strip(path,label);psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set report='"+report+"'::jsonb where id='"+runIt+"'")}
 assert.equal(permission(runIt,'data_health'),'run','restored');
});

test('retries, redo and CI initiatives keep working with contract missions (A1.5 compatibility)',async()=>{
 reset();
 const id=uuid();
 assert.equal((await intake().submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:LUNA,message:'Fix the Archive tab without touching the tests',
  modelOutput:JSON.stringify(SPEC)})).state,'queued');
 psql("update public.paperworld_autonomous_missions_v5 set status='failed',last_error='trusted_verification_failed' where id='"+id+"'");
 // the real automatic retry writer (paperworld-task-dispatch)
 const {createTaskDispatcher}=await import('../../supabase/functions/paperworld-task-dispatch/index.mjs');
 const dispatcher=createTaskDispatcher({fetcher,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET})})[k]});
 const retry=await dispatcher.queueRetry(one("select * from public.paperworld_autonomous_missions_v5 where id='"+id+"'"),'trusted_verification_failed');
 assert.equal(retry.state,'retry_queued',JSON.stringify(retry));
 const r=mission(retry.missionId);
 assert.equal(r.status,'queued');
 assert.deepEqual(r.policy.contract,mission(id).policy.contract,'the retry carries the same contract');
 // the real owner redo writer (Render mission API), on the stopped retry
 psql("update public.paperworld_autonomous_missions_v5 set status='failed',last_error='stopped' where id='"+retry.missionId+"'");
 const api=makeAutonomousMissionApi({fetcher,secret:SECRET,guard:identity});
 const redo=await api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'},action:'redo',
  body:JSON.stringify({missionId:retry.missionId,threadId:MATT})});
 assert.equal(redo.status,200,JSON.stringify(redo.body));
 assert.equal(mission(redo.body.missionId).status,'queued');
 assert.deepEqual(mission(redo.body.missionId).policy.contract,mission(id).policy.contract);
 // a confirmed mission's retry keeps its confirmation record (and the database checks it is the parent's)
 const w=world();
 w.seen.replies.push(OFFER);
 await w.say(LUNA,'Τι πιστεύεις για το Archive;');
 w.seen.replies.push('Ξεκινάω.',JSON.stringify(SPEC));
 const yes=await w.say(LUNA,'ναι');
 psql("update public.paperworld_autonomous_missions_v5 set status='failed',last_error='trusted_verification_failed' where id='"+yes.requestId+"'");
 const retry2=await dispatcher.queueRetry(one("select * from public.paperworld_autonomous_missions_v5 where id='"+yes.requestId+"'"),'trusted_verification_failed');
 assert.equal(retry2.state,'retry_queued',JSON.stringify(retry2));
 assert.deepEqual(mission(retry2.missionId).policy.confirmation,mission(yes.requestId).policy.confirmation);
 // A1.7: the CI initiative writer (paperworld-watch) never reads the latest mission's policy: its own budget, its own
 // ci_initiative contract. Copying an owner contract or confirmation onto it would be refused by the database.
 const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../supabase/functions/paperworld-watch/index.mjs'),'utf8');
 assert.doesNotMatch(src,/last\.policy|\.\.\.base/);
 const {initiativePolicy}=await import('../../supabase/functions/paperworld-watch/index.mjs');
 const {buildInitiativeContract}=await import('../../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');
 const last=mission(yes.requestId).policy;
 const key='ci:42:'+'a'.repeat(40),run='https://github.com/mr-tanq/concerts/actions/runs/1';
 const ciId=psql("select public.paperworld_initiative_mission_id_v2('listening','"+key+"')");
 const contract=buildInitiativeContract({directorId:LUNA,owner:OWNER,mission:ciId,initiativeKey:key,run});
 const ci={id:ciId,owner_id:OWNER,thread_id:MATT,project_id:'listening',goal:'Fix the failing CI run',status:'draft',
  policy:initiativePolicy({key,workflow:'42',run,contract})};
 for(const k of ['authority','confirmation','retryOf','retryReason','redoOf','routineId','source'])assert.equal(ci.policy[k],undefined,k);
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',{...ci,policy:{...ci.policy,authority:last.authority,confirmation:last.confirmation}}),
  /execution_contract|owner_confirmation/,'copying an owner authority or confirmation is refused');
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',{...ci,policy:{...ci.policy,contract:last.contract}}),
  /execution_contract/,'copying an owner contract is refused');
 const [row]=await query('paperworld_autonomous_missions_v5','POST',ci);
 assert.equal(row.status,'draft','the initiative is stored with its own contract');
 assert.equal(row.policy.contract.provenance.basis,'ci_initiative');
});

test('model output never widens a proposal or a contract',async()=>{
 reset();
 const w=world();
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
