'use strict';
// Shared Autonomy A1.5 against REAL PostgreSQL: retry and redo inherit the parent's authority, contract, confirmation,
// goal and attestation exactly. The REAL writers run here: the automatic retry (paperworld-task-dispatch queueRetry),
// the owner's redo (Render mission API) and the CI initiative (paperworld-watch), with the production trigger set
// (A0, v2 guard and inheritance, Luna guards, A1.4 confirmation trigger), reached as service_role through the PostgREST
// emulator. Contract missions are created by the real A1.4 intake. No AI call, no network, no GitHub (stubbed).
// Run: PGDATABASE=<db with tests/sql/paperworld-a1-5-retry-redo.sql applied> node --test tests/integration/retry-redo-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {makePostgrestEmulator}=require('./postgrest-emulator.cjs');
const {makeMattTaskIntake}=require('../../server/v5-matt-task-intake.cjs');
const {makeAutonomousMissionApi}=require('../../server/v5-autonomous-mission-api.cjs');
const {makeProposalStore}=require('../../server/authority/owner-proposals.cjs');

const OWNER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
const MATT='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',LUNA_THREAD='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const LUNA='listening-director',JOEY='pokemon-director';
const SECRET='sb_secret_synthetic';
const SPEC={title:'Fix the Archive tab',summary:'Restore the Archive tab list rendering.',acceptance:['The Archive tab lists past concerts'],
 requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:3};
const JOEY_SPEC={title:'Fix the battle scene freeze',summary:'Stop the battle scene from freezing.',acceptance:['The battle scene no longer freezes'],
 requiredTests:['godot_smoke'],allowedPaths:['scripts/','scenes/'],maxFiles:3};

const psql=sql=>execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',sql],
 {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const one=sql=>{const out=psql('select coalesce(to_jsonb(x),\'null\'::jsonb) from ('+sql+') x limit 1');return out?JSON.parse(out):null};
const row=id=>one("select id,owner_id,thread_id,project_id,goal,status,engine,spec,policy,last_error,authority_era from public.paperworld_autonomous_missions_v5 where id='"+id+"'");
const attestation=id=>one("select verified_by,parent_id,goal_sha256,thread_id,project_id from public.paperworld_contract_attestations_v2 where mission_id='"+id+"'");
const steps=id=>Number(psql("select count(*) from public.paperworld_autonomous_steps_v5 where mission_id='"+id+"'"));
const count=()=>Number(psql('select count(*) from public.paperworld_autonomous_missions_v5'));
const uuid=()=>crypto.randomUUID();
const sha=t=>crypto.createHash('sha256').update(t).digest('hex');
const base=makePostgrestEmulator();
const query=async(resource,method='GET',body)=>{
 const r=await base('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/'+resource,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(!r.ok)throw Error((await r.json()).message);return r.json();
};
const identity={authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true};
const headers={origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'};
const stop=(id,status='failed',reason='trusted_verification_failed')=>
 psql("update public.paperworld_autonomous_missions_v5 set status='"+status+"',last_error='"+reason+"' where id='"+id+"'");
// fault injection: fail the Nth call whose URL matches (an interrupted request), or log every call
function faulty(match,{times=1}={}){
 let left=times;
 return async(url,init)=>{if(left>0&&String(url).includes(match)){left--;throw Error('interrupted')}return base(url,init)};
}
let dispatchModule;
const dispatcher=async(fetcher=base)=>{
 dispatchModule??=await import('../../supabase/functions/paperworld-task-dispatch/index.mjs');
 return dispatchModule.createTaskDispatcher({fetcher,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET})})[k]});
};
const api=(fetcher=base)=>makeAutonomousMissionApi({fetcher,secret:SECRET,guard:identity});
const redo=(missionId,fetcher=base,threadId=MATT)=>api(fetcher).handle({headers,action:'redo',body:JSON.stringify({missionId,threadId})});
const contractMission=async({directorId=LUNA,message='Fix the Archive tab without touching the tests',spec=SPEC,contracts=true}={})=>{
 const id=uuid();
 const r=await makeMattTaskIntake({secret:SECRET,enabled:()=>true,contracts:()=>contracts,fetcher:base}).submit({ownerId:OWNER,threadId:MATT,
  requestId:id,directorId,message,modelOutput:JSON.stringify(spec)});
 assert.equal(r.state,'queued',JSON.stringify(r));
 return id;
};
// a legacy mission (no policy.authority, like every production row today): the real writer with the flags off, then
// the A0 decision removed with the triggers bypassed, as only a test can
const legacyMission=async({directorId=JOEY,message='The battle scene freezes, fix it',spec=JOEY_SPEC}={})=>{
 const id=await contractMission({directorId,message,spec,contracts:false});
 psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set policy=policy-'authority' where id='"+id+"'");
 return id;
};
const AUTH=['authority','contract','confirmation'];
const inherited=(child,parent,label)=>{
 for(const k of AUTH)assert.deepEqual(child.policy[k],parent.policy[k],label+': '+k);
 for(const k of ['owner_id','thread_id','project_id','goal'])assert.equal(child[k],parent[k],label+': '+k);
 for(const k of ['maxSteps','maxAiCalls','maxAttempts','additionalSpendUsd','noAutoMerge','noAutoDeploy','permissions'])
  assert.deepEqual(child.policy[k],parent.policy[k],label+': budget '+k);
};

test('multi-generation retries carry the exact authority, contract, goal and attestation; the retry limit holds',async()=>{
 const d=await dispatcher();
 const root=await contractMission();
 const r0=row(root);
 assert.ok(r0.policy.contract&&r0.policy.authority,'a contract mission (A1.4 writer)');
 assert.deepEqual(r0.policy.contract.protectedPaths,['tests/']);
 assert.equal(attestation(root).verified_by,'server_owner_session');
 let parent=r0;const chain=[root];
 for(const depth of [1,2]){
  stop(parent.id);
  const r=await d.queueRetry(row(parent.id),'trusted_verification_failed');
  assert.equal(r.state,'retry_queued',JSON.stringify(r));
  const child=row(r.missionId);
  inherited(child,r0,'generation '+depth);
  assert.equal(child.status,'queued');assert.equal(steps(child.id),5);
  assert.equal(child.policy.retryOf,parent.id);assert.equal(child.policy.retryDepth,depth);
  // the attestation is inherited from the direct parent, bound to the same goal, thread and project
  assert.deepEqual(attestation(child.id),{verified_by:'inherited',parent_id:parent.id,goal_sha256:attestation(root).goal_sha256,
   thread_id:MATT,project_id:'listening'});
  // the spec keeps its allowed paths; the last try narrows to at most 3 files, never widens
  assert.deepEqual(child.spec.allowedPaths,r0.spec.allowedPaths);
  assert.ok(child.spec.maxFiles<=r0.spec.maxFiles);
  if(depth===2)assert.match(child.spec.summary,/LAST TRY/);
  chain.push(child.id);parent=child;
 }
 // the third stop is not retried: two retries per original, as before
 stop(parent.id);
 const n=count();
 assert.deepEqual(await d.queueRetry(row(parent.id),'trusted_verification_failed'),{state:'not_retried'});
 assert.equal(count(),n);
 // a retry is never attested by the server: only inheritance authorizes it
 assert.equal(await query('rpc/paperworld_execution_contract_attest_v2','POST',{p_mission:chain[1],p_owner:OWNER}),'already_attested');
 assert.equal(attestation(chain[1]).verified_by,'inherited');
});

test('owner redo after needs_you carries the exact authority, contract and confirmation; a second tap starts nothing',async()=>{
 const d=await dispatcher();
 const root=await contractMission({message:'Fix the Archive tab, do not touch the CI configuration'});
 const r0=row(root);
 assert.deepEqual(r0.policy.contract.protectedPaths,['.github/']);
 stop(root);
 const retry=await d.queueRetry(row(root),'trusted_verification_failed');
 stop(retry.missionId,'needs_you','agent_files_out_of_scope');
 const res=await redo(retry.missionId);
 assert.equal(res.status,200,JSON.stringify(res.body));
 const red=row(res.body.missionId);
 inherited(red,r0,'redo');
 assert.equal(red.status,'queued');assert.equal(steps(red.id),5);
 assert.equal(red.policy.redoOf,retry.missionId);assert.equal(red.policy.retryOf,undefined,'the lineage is the redo');
 assert.equal(red.policy.retryDepth,row(retry.missionId).policy.retryDepth,'the retry budget is not reset by a redo');
 assert.deepEqual(attestation(red.id),{verified_by:'inherited',parent_id:retry.missionId,goal_sha256:attestation(root).goal_sha256,
  thread_id:MATT,project_id:'listening'});
 const n=count();
 const again=await redo(retry.missionId);
 assert.equal(again.body.already,true);assert.equal(count(),n);
 // a redo of the redo, and a retry of the redo, keep the same authorization
 stop(red.id,'needs_you','merge_conflict');
 const red2=await redo(red.id);assert.equal(red2.status,200);inherited(row(red2.body.missionId),r0,'redo of redo');
 stop(red2.body.missionId,'failed','merge_conflict');
 const rr=await d.queueRetry(row(red2.body.missionId),'merge_conflict');
 assert.equal(rr.state,'retry_queued',JSON.stringify(rr));inherited(row(rr.missionId),r0,'retry of redo');
 // the redo is the owner's, of the owner's own thread: another owner or thread cannot redo it
 const otherOwner=await makeAutonomousMissionApi({fetcher:base,secret:SECRET,guard:{authenticate:async()=>({ownerId:OTHER}),ownsThread:async()=>true}})
  .handle({headers,action:'redo',body:JSON.stringify({missionId:retry.missionId,threadId:MATT})});
 assert.equal(otherOwner.status,409);
 assert.equal((await redo(retry.missionId,base,LUNA_THREAD)).status,409);
});

test('a confirmed mission (A1.4) keeps its confirmation through retry and redo, and the database checks it is the parent\'s',async()=>{
 // a consumed proposal, exactly as the A1.4 path leaves it
 const src=uuid(),req=uuid(),p=uuid();
 const decision={v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]};
 const goal='Luna: διόρθωση του φίλτρου στο Archive. Αρχικό αίτημα: Το Archive δεν δείχνει τις παλιές συναυλίες.';
 const reply='Θέλεις να το διορθώσω;';
 await query('rpc/paperworld_owner_turn_v1','POST',{p_owner:OWNER,p_thread:LUNA_THREAD,p_request:src});
 await query('paperworld_owner_proposals_v1','POST',{id:p,owner_id:OWNER,thread_id:LUNA_THREAD,director_id:LUNA,source_request_id:src,
  decision,goal,offer:reply,reply_sha256:sha(reply),status:'pending'});
 await query('paperworld_agent_messages','POST',{id:src,thread_id:LUNA_THREAD,owner_id:OWNER,role:'agent',content:reply});
 assert.equal(await query('rpc/paperworld_owner_proposal_arm_v1','POST',{p_proposal:p,p_owner:OWNER}),true);
 await query('paperworld_agent_messages','POST',{id:uuid(),thread_id:LUNA_THREAD,owner_id:OWNER,role:'human',content:'ναι'});
 await query('rpc/paperworld_owner_turn_v1','POST',{p_owner:OWNER,p_thread:LUNA_THREAD,p_request:req});
 const consumed=await makeProposalStore({query}).consume({ownerId:OWNER,threadId:LUNA_THREAD,requestId:req,text:'ναι',directorId:LUNA});
 assert.equal(consumed?.id,p);
 const r=await makeMattTaskIntake({secret:SECRET,enabled:()=>true,contracts:()=>true,fetcher:base}).submit({ownerId:OWNER,threadId:MATT,
  requestId:req,directorId:LUNA,message:goal,request:'ναι',modelOutput:JSON.stringify(SPEC),
  confirmation:{id:p,sourceRequestId:src,decision,goal,directorId:LUNA}});
 assert.equal(r.state,'queued',JSON.stringify(r));
 const r0=row(req);
 assert.deepEqual(r0.policy.confirmation,{proposalId:p,sourceRequestId:src,goalSha256:sha(goal)});
 const d=await dispatcher();
 stop(req);
 const retry=await d.queueRetry(row(req),'trusted_verification_failed');
 assert.equal(retry.state,'retry_queued');inherited(row(retry.missionId),r0,'confirmed retry');
 stop(retry.missionId,'needs_you','agent_no_changes');
 const red=await redo(retry.missionId);
 assert.equal(red.status,200,JSON.stringify(red.body));inherited(row(red.body.missionId),r0,'confirmed redo');
 // tampering: a retry with another, a dropped or an added confirmation is refused by the database
 const fake=row(req);
 for(const [label,policy] of [['another confirmation',{...fake.policy,confirmation:{...fake.policy.confirmation,goalSha256:sha('x')}}],
  ['dropped confirmation',(({confirmation,...rest})=>rest)(fake.policy)]])
  await assert.rejects(query('paperworld_autonomous_missions_v5','POST',{id:uuid(),owner_id:OWNER,thread_id:MATT,project_id:'listening',
   goal,status:'draft',policy:{...policy,retryOf:req,retryReason:'trusted_verification_failed',retryDepth:1}}),/owner_confirmation_inheritance/,label);
});

test('v1 and legacy missions: retry and redo keep exactly their previous policy shape (no contract is ever added)',async()=>{
 const d=await dispatcher();
 // a v1 row: the A0 decision (policy.authority) without a contract, as written with the A1.4 flags off
 const v1=await contractMission({contracts:false});
 const p1=row(v1);
 assert.ok(p1.policy.authority);assert.equal(p1.policy.contract,undefined);
 stop(v1);
 const r1=await d.queueRetry(row(v1),'trusted_verification_failed');
 assert.equal(r1.state,'retry_queued',JSON.stringify(r1));
 assert.deepEqual(row(r1.missionId).policy,{...p1.policy,retryOf:v1,retryReason:'trusted_verification_failed',retryDepth:1},'the pre-A1.5 shape');
 assert.equal(attestation(r1.missionId),null);
 stop(r1.missionId,'needs_you','agent_no_changes');
 const rd=await redo(r1.missionId);
 assert.equal(rd.status,200,JSON.stringify(rd.body));
 const {retryOf,retryReason,...kept}=row(r1.missionId).policy;
 assert.deepEqual(row(rd.body.missionId).policy,{...kept,redoOf:r1.missionId},'the pre-A1.5 redo shape');
 // a legacy row: no authority at all (all production rows today); the A0 fallback still governs it
 const legacy=await legacyMission();
 const policy=row(legacy).policy;
 assert.equal(policy.authority,undefined);
 stop(legacy);
 const lr=await d.queueRetry(row(legacy),'trusted_verification_failed');
 assert.equal(lr.state,'retry_queued',JSON.stringify(lr));
 assert.deepEqual(row(lr.missionId).policy,{...policy,retryOf:legacy,retryReason:'trusted_verification_failed',retryDepth:1});
 stop(lr.missionId,'needs_you','agent_no_changes');
 const lrd=await redo(lr.missionId);
 assert.equal(lrd.status,200,JSON.stringify(lrd.body));
 assert.deepEqual(row(lrd.body.missionId).policy,{...policy,retryDepth:1,redoOf:lr.missionId});
});

test('tampering: no retry or redo can drop, widen, add or move an authorization, in the writer or in the database',async()=>{
 const d=await dispatcher();
 const root=await contractMission({message:'Fix the Archive tab without touching the tests'});
 const r0=row(root);
 stop(root);
 const child=(policy,extra={})=>query('paperworld_autonomous_missions_v5','POST',{id:uuid(),owner_id:OWNER,thread_id:MATT,project_id:'listening',
  goal:r0.goal,status:'draft',policy:{...policy,retryOf:root,retryReason:'trusted_verification_failed',retryDepth:1},...extra});
 const {contract,authority,...rest}=r0.policy;
 // direct writes (a compromised or buggy writer): the database refuses each
 await assert.rejects(child({...r0.policy,contract:{...contract,protectedPaths:[]},authority:{...authority,protectedPaths:[]}}),/execution_contract/,'widened');
 await assert.rejects(child(rest),/execution_contract_inheritance/,'contract dropped');
 await assert.rejects(child({...rest,authority}),/execution_contract_inheritance/,'contract dropped, v1 kept');
 await assert.rejects(child(r0.policy,{goal:'Rewrite the whole app'}),/execution_contract_inheritance/,'another goal');
 await assert.rejects(child(r0.policy,{thread_id:LUNA_THREAD}),/execution_contract_inheritance/,'another thread');
 await assert.rejects(child(r0.policy,{project_id:'pokemon'}),/execution_contract|inheritance|project/,'another project');
 // a contract added to a legacy parent's retry
 const legacy=uuid();
 await query('paperworld_autonomous_missions_v5','POST',{id:legacy,owner_id:OWNER,thread_id:MATT,project_id:'listening',goal:r0.goal,status:'draft',
  policy:rest});
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',{id:uuid(),owner_id:OWNER,thread_id:MATT,project_id:'listening',goal:r0.goal,
  status:'draft',policy:{...r0.policy,retryOf:legacy,retryReason:'x',retryDepth:1}}),/execution_contract/,'contract added');
 // a retry's contract never changes after insert
 const ok=await d.queueRetry(row(root),'trusted_verification_failed');
 assert.equal(ok.state,'retry_queued');
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+ok.missionId,'PATCH',
  {policy:{...row(ok.missionId).policy,contract:{...contract,protectedPaths:[]}}}),/execution_contract/,'immutable');
 // the writer, handed a forged parent (in memory: a widened contract, an invalid contract, a v1/v2 disagreement)
 const n=count();
 const forged=row(root);
 assert.equal((await d.queueRetry({...forged,id:uuid(),policy:{...forged.policy,contract:{...contract,protectedPaths:[]},
  authority:{...authority,protectedPaths:[]}}},'trusted_verification_failed')).state,'retry_failed','the database refuses a forged parent');
 assert.deepEqual(await d.queueRetry({...forged,id:uuid(),policy:{...forged.policy,contract:{...contract,capabilities:'all'}}},'trusted_verification_failed'),
  {state:'not_retried'},'an invalid stored contract is never carried, nor rebuilt');
 assert.deepEqual(await d.queueRetry({...forged,id:uuid(),policy:{...forged.policy,authority:{...authority,protectedPaths:[]}}},'trusted_verification_failed'),
  {state:'not_retried'},'v1 disagreeing with v2');
 assert.equal(count(),n);
 // an unattested contract parent: its retry is stored inert and can never be planned
 psql("set session_replication_role=replica;delete from public.paperworld_contract_attestations_v2 where mission_id='"+ok.missionId+"'");
 stop(ok.missionId);
 const unattested=await d.queueRetry(row(ok.missionId),'trusted_verification_failed');
 assert.ok(['retry_plan_refused','retry_failed'].includes(unattested.state),JSON.stringify(unattested));
 const inert=one("select id from public.paperworld_autonomous_missions_v5 where policy->>'retryOf'='"+ok.missionId+"'").id;
 assert.equal(row(inert).status,'draft');assert.equal(row(inert).engine,null);assert.equal(attestation(inert),null);
 assert.equal(steps(inert),0);
});

test('duplicate execution: concurrent retries and redo taps of the same stop make one mission and one run',async()=>{
 const d=await dispatcher(),d2=await dispatcher();
 const root=await contractMission();
 stop(root);
 const n=count();
 const [a,b]=await Promise.all([d.queueRetry(row(root),'trusted_verification_failed'),d2.queueRetry(row(root),'trusted_verification_failed')]);
 assert.equal(count(),n+1,'one retry mission');
 const id=a.missionId||b.missionId;
 assert.ok([a.state,b.state].includes('retry_queued'),JSON.stringify([a,b]));
 assert.ok([a.state,b.state].every(s=>['retry_queued','already_queued','retry_plan_refused','retry_queue_refused'].includes(s)),JSON.stringify([a,b]));
 assert.equal(row(id).status,'queued');assert.equal(steps(id),5,'one run');
 // the sweep and a late duplicate see it as already queued
 assert.equal((await d.queueRetry(row(root),'trusted_verification_failed')).state,'already_queued');
 // concurrent redo taps
 stop(id,'needs_you','agent_no_changes');
 const m=count();
 const taps=await Promise.all([redo(id),redo(id),redo(id)]);
 assert.equal(count(),m+1,'one redo mission');
 const rid=taps.find(t=>t.status===200)?.body.missionId;
 assert.ok(rid);assert.ok(taps.every(t=>t.status===200||t.status===409),JSON.stringify(taps.map(t=>t.body)));
 assert.equal(row(rid).status,'queued');assert.equal(steps(rid),5);
});

test('interrupted requests resume on exactly the row they wrote, and never on a row written by anything else',async()=>{
 const root=await contractMission();
 const r0=row(root);
 stop(root);
 // the retry is stored as a draft, then the request dies before planning: the next attempt plans and queues it
 const broken=await dispatcher(faulty('rpc/paperworld_v5_plan_task'));
 assert.equal((await broken.queueRetry(row(root),'trusted_verification_failed')).state,'retry_failed');
 const d=await dispatcher();
 const resumed=await d.queueRetry(row(root),'trusted_verification_failed');
 assert.equal(resumed.state,'retry_queued',JSON.stringify(resumed));inherited(row(resumed.missionId),r0,'resumed retry');
 assert.equal(steps(resumed.missionId),5);
 // a race: another writer inserts the same retry between this writer's read and its insert (a stale read). The
 // insert conflicts on the deterministic id, the writer re-reads, finds exactly its own row and continues.
 const other=await contractMission();
 stop(other);
 assert.equal((await (await dispatcher(faulty('rpc/paperworld_v5_plan_task'))).queueRetry(row(other),'trusted_verification_failed')).state,'retry_failed');
 let stale=1;
 const raced=await dispatcher(async(url,init)=>{
  if(stale>0&&(!init?.method||init.method==='GET')&&/paperworld_autonomous_missions_v5\?.*id=eq\./.test(decodeURIComponent(String(url)))){stale--;return Response.json([])}
  return base(url,init);
 });
 const won=await raced.queueRetry(row(other),'trusted_verification_failed');
 assert.equal(won.state,'retry_queued',JSON.stringify(won));assert.equal(steps(won.missionId),5);
 // planned, then the request dies before queueing: the next attempt queues it once
 stop(resumed.missionId,'needs_you','agent_no_changes');
 const brokenApi=faulty('rpc/paperworld_v5_queue_task');
 assert.notEqual((await redo(resumed.missionId,brokenApi).catch(e=>({status:500,error:e.message}))).status,200);
 const redoId=one("select id from public.paperworld_autonomous_missions_v5 where policy->>'redoOf'='"+resumed.missionId+"'").id;
 assert.equal(row(redoId).status,'planned');
 const done=await redo(resumed.missionId);
 assert.equal(done.status,200,JSON.stringify(done.body));assert.equal(done.body.missionId,redoId);
 assert.equal(row(redoId).status,'queued');assert.equal(steps(redoId),5);
 // a row at the deterministic id that is NOT the one the writer would write is never planned or queued
 const legacy=await legacyMission();
 const policy=row(legacy).policy;
 assert.equal(policy.authority,undefined);
 stop(legacy);
 // occupy the retry id with a different goal, as another path might
 const first=await (await dispatcher(faulty('rpc/paperworld_v5_plan_task'))).queueRetry(row(legacy),'trusted_verification_failed');
 assert.equal(first.state,'retry_failed');
 const rid=one("select id from public.paperworld_autonomous_missions_v5 where policy->>'retryOf'='"+legacy+"'").id;
 psql("update public.paperworld_autonomous_missions_v5 set goal='Rewrite everything' where id='"+rid+"'");
 assert.deepEqual(await d.queueRetry(row(legacy),'trusted_verification_failed'),{state:'retry_conflict',missionId:rid});
 assert.equal(row(rid).status,'draft');assert.equal(steps(rid),0);
 // the same for a redo
 stop(legacy,'needs_you','agent_no_changes');
 const bad=await redo(legacy,faulty('rpc/paperworld_v5_plan_task'));
 assert.notEqual(bad.status,200);
 const did=one("select id from public.paperworld_autonomous_missions_v5 where policy->>'redoOf'='"+legacy+"'").id;
 psql("update public.paperworld_autonomous_missions_v5 set policy=policy||'{\"maxAiCalls\":5}' where id='"+did+"'");
 const conflict=await redo(legacy);
 assert.equal(conflict.status,409);assert.equal(conflict.body.error,'redo_conflict');
 assert.equal(row(did).status,'draft');assert.equal(steps(did),0);
});

test('CI initiative (paperworld-watch, real code): from a redo of a contract mission it copies neither the contract nor the lineage',async()=>{
 const d=await dispatcher();
 // Joey's latest mission is a redo of a contract mission
 const root=await contractMission({directorId:JOEY,message:'The battle scene freezes, fix it',spec:JOEY_SPEC});
 stop(root,'needs_you','agent_no_changes');
 const red=await redo(root);
 assert.equal(red.status,200,JSON.stringify(red.body));
 psql("update public.paperworld_autonomous_missions_v5 set created_at=now()+interval '1 minute' where id='"+red.body.missionId+"'");
 psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set policy=policy-'initiative' where policy->>'initiative'='true'");
 const sha40=crypto.randomBytes(20).toString('hex');
 const github=async(url,init)=>{
  const u=String(url);
  if(u.startsWith('https://api.github.com/')){
   if(u.includes('/actions/runs?'))return Response.json({workflow_runs:[{id:7,workflow_id:99,name:'Nightly',head_branch:'main',status:'completed',
    conclusion:'failure',event:'schedule',head_sha:sha40,html_url:'https://github.com/mr-tanq/pokemon-echoes/actions/runs/7',created_at:new Date().toISOString()}]});
   if(u.includes('/jobs'))return Response.json({jobs:[]});
   return Response.json({},{status:404});
  }
  return base(url,init);
 };
 const {createWatcher}=await import('../../supabase/functions/paperworld-watch/index.mjs');
 const watch=createWatcher({fetcher:github,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET}),GITHUB_COPILOT_USER_TOKEN:'ghu_synthetic'})[k]});
 const out=await watch.runOnce();
 const res=out.results.find(r=>r.projectId==='pokemon');
 assert.ok(res&&['initiative_queued','initiative_planned'].includes(res.state),JSON.stringify(out.results));
 const ci=row(res.missionId);
 // A1.7: its own ci_initiative contract, never the redo's owner contract, confirmation or lineage
 for(const k of ['authority','confirmation','retryOf','retryReason','redoOf'])assert.equal(ci.policy[k],undefined,'initiative carries no '+k);
 assert.equal(ci.policy.initiative,true);
 assert.equal(ci.policy.contract.provenance.basis,'ci_initiative');
 assert.notDeepEqual(ci.policy.contract,row(red.body.missionId).policy.contract);
 assert.equal(attestation(res.missionId).verified_by,'database_record');
 assert.ok(d);
});

// ── Final A1.5 review ────────────────────────────────────────────────────────────────────────────────────────────
// A row at the deterministic retry/redo id is reported as "already started" only when it is exactly this retry/redo,
// also when it is found by the concurrent-insert recovery; and an existing planned row is resumed only with exactly the
// expected engine and bounded spec. Tampering is simulated with the triggers bypassed, as a compromised or buggy path
// could leave a row; the writers must not trust it.
const tamper=(id,set)=>psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set "+set+" where id='"+id+"'");
const childOf=(parent,key)=>one("select id from public.paperworld_autonomous_missions_v5 where policy->>'"+key+"'='"+parent+"'")?.id;
// a fetcher whose first read of a mission by id returns nothing (a stale read before another writer's insert)
const staleOnce=()=>{let left=1;return async(url,init)=>{
 if(left>0&&(!init?.method||init.method==='GET')&&/paperworld_autonomous_missions_v5\?.*id=eq\./.test(decodeURIComponent(String(url)))&&
  !/owner_id=eq\./.test(decodeURIComponent(String(url)))){left--;return Response.json([])}
 return base(url,init)}};

test('review 1: "already queued" / "already" only for exactly this retry or redo, also after concurrent-insert recovery',async()=>{
 const d=await dispatcher();
 for(const recovery of [false,true]){
  // retry: the row at the retry id runs, but it is not this retry (another goal, a widened budget, another lineage)
  for(const [label,set] of [['another goal',"goal='Rewrite everything'"],['a widened budget',"policy=policy||'{\"maxAiCalls\":9}'"],
   ['another reason',"policy=policy||'{\"retryReason\":\"merge_conflict\"}'"]]){
   const root=await contractMission();stop(root);
   assert.equal((await (await dispatcher(faulty('rpc/paperworld_v5_queue_task'))).queueRetry(row(root),'trusted_verification_failed')).state,'retry_failed');
   const rid=childOf(root,'retryOf');assert.equal(row(rid).status,'planned');
   tamper(rid,set+",status='queued'");
   const before=steps(rid);
   const r=await (recovery?await dispatcher(staleOnce()):d).queueRetry(row(root),'trusted_verification_failed');
   assert.deepEqual(r,{state:'retry_conflict',missionId:rid},(recovery?'recovery: ':'')+label);
   assert.equal(steps(rid),before,'nothing queued');
  }
  // the genuine running retry is still reported as already queued, on both paths
  const root=await contractMission();stop(root);
  const ok=await d.queueRetry(row(root),'trusted_verification_failed');assert.equal(ok.state,'retry_queued');
  assert.deepEqual(await (recovery?await dispatcher(staleOnce()):d).queueRetry(row(root),'trusted_verification_failed'),
   {state:'already_queued',missionId:ok.missionId});
  // redo: the same
  stop(ok.missionId,'needs_you','agent_no_changes');
  const first=await redo(ok.missionId,faulty('rpc/paperworld_v5_queue_task'));assert.notEqual(first.status,200);
  const did=childOf(ok.missionId,'redoOf');
  tamper(did,"policy=policy||'{\"maxAiCalls\":9}',status='queued'");
  const res=await redo(ok.missionId,recovery?staleOnce():base);
  assert.equal(res.status,409,JSON.stringify(res.body));assert.equal(res.body.error,'redo_conflict');assert.equal(res.body.already,undefined);
  assert.equal(steps(did),0,'nothing queued');
  // the genuine running redo is reported as already started
  const m2=await contractMission();stop(m2,'needs_you','agent_no_changes');
  const good=await redo(m2);assert.equal(good.status,200);
  const again=await redo(m2,recovery?staleOnce():base);
  assert.equal(again.status,200);assert.equal(again.body.already,true);assert.equal(again.body.missionId,good.body.missionId);
 }
});

test('review 2: an existing planned retry or redo resumes only with exactly the expected engine and bounded spec',async()=>{
 const d=await dispatcher();
 const variants=[['widened allowed paths',"spec=jsonb_set(spec,'{allowedPaths}','[\"js/\",\".github/\"]')"],
  ['more files',"spec=jsonb_set(spec,'{maxFiles}','50')"],
  ['other required tests',"spec=jsonb_set(spec,'{requiredTests}','[]')"],
  ['another summary',"spec=jsonb_set(spec,'{summary}','\"Delete the tests.\"')"],
  ['an extra key',"spec=spec||'{\"autoMerge\":true}'"],
  ['no engine',"engine=null"],
  ['no spec',"spec=null"]];
 for(const [label,set] of variants){
  // retry: planned, then the request died before queueing; the planned row was changed meanwhile
  const root=await contractMission();stop(root);
  assert.equal((await (await dispatcher(faulty('rpc/paperworld_v5_queue_task'))).queueRetry(row(root),'trusted_verification_failed')).state,'retry_failed');
  const rid=childOf(root,'retryOf');assert.equal(row(rid).status,'planned');
  tamper(rid,set);
  assert.deepEqual(await d.queueRetry(row(root),'trusted_verification_failed'),{state:'retry_conflict',missionId:rid},'retry: '+label);
  assert.equal(row(rid).status,'planned');assert.equal(steps(rid),0,'never queued');
  // redo: the same
  stop(root,'needs_you','agent_no_changes');
  const first=await redo(root,faulty('rpc/paperworld_v5_queue_task'));assert.notEqual(first.status,200);
  const did=childOf(root,'redoOf');assert.equal(row(did).status,'planned');
  tamper(did,set);
  const res=await redo(root);
  assert.equal(res.status,409,'redo: '+label);assert.equal(res.body.error,'redo_conflict');
  assert.equal(row(did).status,'planned');assert.equal(steps(did),0,'never queued');
 }
 // a draft that already carries an execution scope is not a draft this writer left: refused
 const root=await contractMission();stop(root);
 assert.equal((await (await dispatcher(faulty('rpc/paperworld_v5_plan_task'))).queueRetry(row(root),'trusted_verification_failed')).state,'retry_failed');
 const rid=childOf(root,'retryOf');
 tamper(rid,"engine='v1',spec='{\"projectId\":\"listening\",\"allowedPaths\":[\"/\"]}'");
 assert.deepEqual(await d.queueRetry(row(root),'trusted_verification_failed'),{state:'retry_conflict',missionId:rid});
 assert.equal(steps(rid),0);
 // the genuine planned retry resumes and is queued exactly once
 const g=await contractMission();stop(g);
 assert.equal((await (await dispatcher(faulty('rpc/paperworld_v5_queue_task'))).queueRetry(row(g),'trusted_verification_failed')).state,'retry_failed');
 const gid=childOf(g,'retryOf');assert.equal(row(gid).status,'planned');
 const resumed=await d.queueRetry(row(g),'trusted_verification_failed');
 assert.deepEqual(resumed,{state:'retry_queued',missionId:gid});assert.equal(steps(gid),5);
});
