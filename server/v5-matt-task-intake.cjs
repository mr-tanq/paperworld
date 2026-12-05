/* Authenticated Matt -> Task Engine v1 intake.
 * Called ONLY after Matt's existing owner authentication, AI route and
 * project-isolated Director memory have completed. Render has no GitHub write
 * token: this module writes only owner-scoped drafts + trusted SQL RPCs.
 */
'use strict';
const {createRepoReader}=require('./listening-repo-reader.cjs');
const {listeningCategory}=require('./v5-source-fact-worker.cjs');
const {ownerAuthority}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
// A1.8: a replayed request is read through the one execution-authority reader (contract via authorize(); a legacy row
// only when the database classified it as legacy).
const {taskWritesAllowed}=require('../supabase/functions/paperworld-task-dispatch/execution-authority.mjs');
const {diagnosticKinds,maintenancePlan,protectSpec}=require('./luna/execution.cjs');
const {missionSpec}=require('./v5-autonomous-policy.cjs');
const {parseModelSpec}=require('./v5-task-planner.cjs');
// Shared Autonomy A1.4: dual-write v1+v2, draft -> binding -> attestation -> plan (off unless PAPERWORLD_A1_CONTRACTS=on).
const A1=require('./authority/a1-contracts.cjs');
const {confirmationRecord}=require('./authority/owner-proposals.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const CODING=new Set(['listening-director','pokemon-director']);
function makeMattTaskIntake({fetcher=globalThis.fetch,
 secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 enabled=()=>process.env.PAPERWORLD_V1_INTAKE_ENABLED==='yes',
 contracts=()=>A1.contractsEnabled()}={}){
 const configured=typeof secret==='string'&&
  (secret.startsWith('sb_secret_')||secret.startsWith('eyJ'));
 async function query(resource,method='GET',body){
  if(!configured||typeof fetcher!=='function')throw Error('task_intake_unavailable');
  const response=await fetcher(BASE+'/rest/v1/'+resource,{
   method,redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?
    {Authorization:'Bearer '+secret}:{}),
    Accept:'application/json','Content-Type':'application/json',
    ...(method!=='GET'?{Prefer:'return=representation'}:{})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  if(!response?.ok)throw Error('task_store_unavailable');
  return response.json();
 }
 async function available(){
  if(enabled()!==true||!configured)return false;
  const rows=await query('paperworld_autonomous_controller_v5?'+
   'select=engine,dispatch_enabled,live_adapters&singleton=eq.true&limit=1');
  return Array.isArray(rows)&&rows.length===1&&rows[0].engine==='v1'&&
   rows[0].dispatch_enabled===true&&
   Array.isArray(rows[0].live_adapters)&&
   rows[0].live_adapters.includes('copilot_agent');
 }
 const investigationScope=(ownerId,threadId)=>'owner_id=eq.'+ownerId+'&thread_id=eq.'+threadId+
  '&project_id=eq.listening&policy->>executionMode=eq.read_only';
 async function readyInvestigation({ownerId,threadId,message}){
  if(!configured||![ownerId,threadId].every(x=>UUID.test(x||'')))return null;
  const since=new Date(Date.now()-86400000).toISOString();
  const expected=diagnosticKinds(message);
  const scope=expected.length?'&report->kinds=cs.'+encodeURIComponent(JSON.stringify(expected)):'';
  const [row]=await query('paperworld_autonomous_missions_v5?'+investigationScope(ownerId,threadId)+scope+
   '&status=eq.completed&report->>kind=eq.diagnostics&report->>reviewedAt=is.null&updated_at=gte.'+since+
   '&select=id,goal,status,report&order=updated_at.desc&limit=1');
  const reports=Object.values(row?.report?.evidence||{});
  if(row?.report?.verified!==true||!reports.length||reports.some(report=>
   !(Date.parse(report.generatedAt)>Date.now()-48*3600000)))return null;
  return {missionId:row.id,goal:row.goal,mode:'read_only',
   state:row.status,title:'Listening Mirror investigation',report:row.report};
 }
 async function investigationReviewed({ownerId,threadId,task}){
  if(!task||task.report?.kind!=='diagnostics'||task.report.verified!==true||
   ![ownerId,threadId,task.missionId].every(x=>UUID.test(x||'')))return;
  await query('paperworld_autonomous_missions_v5?'+investigationScope(ownerId,threadId)+
   '&id=eq.'+task.missionId+'&status=eq.completed&report->>reviewedAt=is.null','PATCH',
   {report:{...task.report,reviewedAt:new Date().toISOString()}});
 }
 async function maintenanceEvidence(message){
  const packet=await createRepoReader({fetcher}).read(listeningCategory(message));
  if(packet.readOnly!==true||packet.files.some(file=>! /^[a-f0-9]{40}$/.test(file.sha||'')))
   throw Error('source_unverified');
  return {kind:'static_repository',verified:true,repository:packet.repository,ref:packet.ref,
   files:packet.files.map(({path,sha,lines})=>{
    const end=lines.length<=2000?lines.length:Math.max(0,lines.lastIndexOf('\n',2000));
    return {path,sha,excerpt:lines.slice(0,end)};
   })};
 }
 // This execution path has no checkout, shell, mutation adapter or GitHub token.
 // A durable claim precedes network reads/diagnostics and prevents request replays.
 async function investigate({ownerId,threadId,requestId,message,request=message,token,source}){
  if(![ownerId,threadId,requestId].every(x=>UUID.test(x||''))||
   typeof message!=='string'||!message.trim()||message.length>1200||
   typeof request!=='string'||!request.trim()||request.length>1200)throw Error('task_identity_invalid');
  const scope=investigationScope(ownerId,threadId)+'&id=eq.'+requestId;
  let kinds=diagnosticKinds(message);
  const base={missionId:requestId,projectId:'listening',mode:'read_only',title:'Listening Mirror investigation',goal:message};
  const mission=missionSpec({id:requestId,ownerId,threadId,projectId:'listening',goal:message});
  let initial=kinds.length?'verifying':'working';
  // A replay must find exactly this request's row: same goal and, with contracts, the same stored contract.
  let expected=null;
  const read=async()=>{const [row]=await query('paperworld_autonomous_missions_v5?'+scope+'&select=goal,status,report,policy');
   if(row?.goal!==message||!A1.sameStoredContract(row.policy,expected))return null;
   return {...base,state:row.status,report:row.report}};
  // A1.4: a read-only contract (narrowed from a maintenance check when no fault was named) is claimed as a draft,
  // bound and attested, and only then started. The draft insert is the durable claim, as the started row was before.
  let contract=null,policy={...mission.policy,executionMode:'read_only'};
  if(contracts()===true){
   let pair;
   try{
    const {decision,intent}=A1.investigationDecision({request,directorId:'listening-director',requestId});
    pair=A1.ownerContract({decision,intent,directorId:'listening-director',ownerId,requestId});
   }catch(_){throw Error('contract_decision_refused')}
   contract=pair.contract;policy={...policy,authority:pair.authority,contract:pair.contract};
  }
  expected=contract?{authority:policy.authority,contract}:null;
  // A1.4: a report is requested only for the diagnostics this contract may READ; whether a new run may be STARTED is
  // decided at the execution boundary (paperworld-luna-health and paperworld_luna_diagnostic_claim_v2), per kind,
  // from this stored, attested contract. Never from the message again, never from model output.
  if(contract){
   kinds=kinds.filter(kind=>contract.capabilities.includes('diagnostics.'+kind+'.read_report'));
   initial=kinds.length?'verifying':'working';
  }
  const claimed=contract?'draft':initial;
  let created;
  try{
   [created]=await query('paperworld_autonomous_missions_v5','POST',{
    id:requestId,owner_id:ownerId,thread_id:threadId,project_id:'listening',goal:message,
    status:claimed,policy,
    ...(kinds.length?{report:{kind:'diagnostics',kinds,verified:false,diagnosticState:'pending'}}:{})});
   if(created?.id!==requestId||created.status!==claimed)throw Error('investigation_claim_unconfirmed');
  }catch(error){
   const existing=await read();
   if(!existing)throw error;
   return existing;
  }
  if(contract){
   await A1.authorize({query,row:created,contract,ownerId,directorId:'listening-director',requestId,projectId:'listening'});
   const [started]=await query('paperworld_autonomous_missions_v5?'+scope+'&status=eq.draft','PATCH',{status:initial});
   if(started?.id!==requestId||started.status!==initial)throw Error('investigation_claim_unconfirmed');
  }
  if(kinds.length){
   // The mission is durable before invoking the owner-authenticated pipeline.
   // Lost HTTP responses never justify a second dispatch.
   if(typeof token!=='string'||!token)throw Error('diagnostic_owner_missing');
   let unavailable=false;
   try{
    const res=await fetcher(BASE+'/functions/v1/paperworld-luna-health',{
     method:'POST',redirect:'error',signal:AbortSignal.timeout(49000),
     headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
     body:JSON.stringify({action:'diagnostic',kinds,...(contract?{missionId:requestId}:{})})
    });
    unavailable=res?.status===401||res?.status===403||(res?.ok&&(await res.json()).state==='unavailable');
   }catch(_){}
   if(unavailable){
    await query('paperworld_autonomous_missions_v5?'+scope+'&status=eq.verifying','PATCH',
     {status:'failed',report:{kind:'diagnostics',kinds,verified:false,diagnosticState:'unavailable'}});
   }
   const existing=await read();
   if(!existing)throw Error('investigation_result_unconfirmed');
   return existing;
  }
  let report,state;
  try{
   report=source===undefined?await maintenanceEvidence(message):source;
   if(!report)throw Error('source_unverified');
   state='completed';
  }catch(_){state='failed';report={verified:false,error:'investigation_unavailable'}}
  const [stored]=await query('paperworld_autonomous_missions_v5?'+scope+'&status=eq.working','PATCH',
   {status:state,report,updated_at:new Date().toISOString()});
  if(stored?.status!==state||stored.id!==requestId)throw Error('investigation_result_unconfirmed');
  return {...base,state,report:stored.report};
 }
 async function submit({ownerId,threadId,requestId,directorId,message,request=message,modelOutput,token,source,confirmation=null}={}){
  if(![ownerId,threadId,requestId].every(x=>UUID.test(x||''))||
    !CODING.has(directorId)||typeof message!=='string'||
    !message.trim()||message.length>1200||typeof request!=='string'||!request.trim()||request.length>1200)throw Error('task_identity_invalid');
  const luna=directorId==='listening-director';
  // A0: the owner's current message is interpreted once, here. Every later stage enforces this stored decision.
  // Joey keeps his standing hand-off (this call means his Director or Matt's router chose the Developer).
  // `request` is the owner's CURRENT message; `message` may add earlier owner context for the Developer's brief.
  // A1.4 (contracts on): the same A0 decision, narrowed only by the deterministic intent (discovery never writes), or
  // the stored decision of a server-issued proposal the owner just confirmed. Model output never reaches it.
  const useContracts=contracts()===true;
  if(confirmation&&!useContracts)throw Error('confirmation_requires_contracts');
  let authority,intent=null;
  if(useContracts){
   try{({decision:authority,intent}=A1.ownerDecision({request,directorId,requestId,routed:!luna,confirmation}))}
   catch(_){throw Error('contract_decision_refused')}
  }else authority=ownerAuthority(request,{directorId,routed:!luna});
  const mode=authority.mode;
  if(!luna&&!authority.writes)return {state:'analysis_only'};
  if(mode==='read_only')return investigate({ownerId,threadId,requestId,message,request,token});
  if(!authority.writes)return {state:'analysis_only'};
  if(!await available())return Object.freeze({state:'disabled'});
  const projectId=luna?'listening':'pokemon';
  // Luna's maintenance check becomes code only when her planner names a concrete fault. A quoted line that
  // matches the fetched file is provenance for that claim, never proof that the diagnosis is right: the
  // Developer's regression test and trusted verification decide that.
  const finding=luna&&mode==='maintenance'?maintenancePlan(modelOutput,source):null;
  if(luna&&mode==='maintenance'&&!finding)return investigate({ownerId,threadId,requestId,message,request,token,source});
  let spec;
  try{spec=protectSpec(parseModelSpec(finding?.spec||modelOutput,{projectId,directorId}),authority,finding)}
  catch(error){
   if(luna&&mode==='maintenance')return investigate({ownerId,threadId,requestId,message,request,token,source});
   throw error;
  }
  const execution={...(luna?(finding?{lunaExecution:'maintenance_fix',lunaFinding:finding.reference}:
   {lunaExecution:'code_change'}):{}),
   authority:{...authority,...(finding?{finding:{problem:finding.problem,provenance:finding.reference,diagnosis:'unverified'}}:{})},
   ...(confirmation?{confirmation:confirmationRecord(confirmation)}:{})};
  // Dual-write: the v1 decision stays the enforced field; the contract beside it must map back to it exactly.
  if(useContracts){
   try{execution.contract=A1.ownerContract({decision:execution.authority,intent,directorId,ownerId,requestId}).contract}
   catch(_){throw Error('contract_decision_refused')}
  }
  // Steps 2 and 3 of the A1.3 flow, before any plan: the stored row is bound and attested, or nothing executes.
  const attest=row=>useContracts&&row?.policy?.contract&&row.status==='draft'?
   A1.authorize({query,row,contract:execution.contract,ownerId,directorId,requestId,projectId}):null;
  // A replay (a lost response, a restarted server) must meet exactly what this request stores: same owner, thread,
  // project and goal, and the same stored authority, contract and confirmation. Never only the ids.
  const expected=useContracts?{authority:execution.authority,contract:execution.contract,confirmation:execution.confirmation??null}:null;
  const same=row=>row&&row.owner_id===ownerId&&row.thread_id===threadId&&row.project_id===projectId&&row.goal===message&&
   A1.sameStoredContract(row.policy,expected);
  let created=null;
  const scope='select=id,owner_id,thread_id,project_id,goal,status,spec,policy,report,authority_era';
  const lookup=async()=>{
   const rows=await query('paperworld_autonomous_missions_v5?'+
    scope+'&id=eq.'+requestId+'&limit=1');
   return Array.isArray(rows)&&rows.length===1?rows[0]:null;
  };
  const acknowledge=existing=>Object.freeze({
   state:existing.status==='draft'?'planned':existing.status,
   missionId:requestId,projectId,mode:luna?'code_change':undefined,report:existing.report,title:existing.spec?.title||spec.title,
   autoMerge:false,autoDeploy:false,replayed:true
  });
  let prior=await lookup();
  if(prior){
   if(!same(prior))throw Error('task_replay_scope_conflict');
   if(!taskWritesAllowed(prior))throw Error('legacy_write_authorization_required');
   if(prior.status!=='draft'&&prior.status!=='planned')
    return acknowledge(prior);
  }
  const mission=missionSpec({id:requestId,ownerId,threadId,projectId,
   goal:message,limit:{maxSteps:5,maxAiCalls:0,maxAttempts:2}});
  // requestId becomes a durable unique mission ID; a replay cannot spend twice.
  if(!prior){
   try{
    created=await query('paperworld_autonomous_missions_v5','POST',{
     id:mission.id,owner_id:ownerId,thread_id:threadId,
     project_id:mission.projectId,goal:mission.goal,status:'draft',
     policy:{...mission.policy,...execution}});
    if(!Array.isArray(created)||created.length!==1||
      created[0].id!==requestId||created[0].owner_id!==ownerId||
      created[0].thread_id!==threadId||created[0].status!=='draft')
     throw Error('task_draft_not_confirmed');
   }catch(err){
    created=null;
    // Only a verified owner/thread-scoped row can resolve a concurrent
    // requestId insert. Never treat an arbitrary database error as success.
    prior=await lookup();
    if(!same(prior))throw err;
    if(!taskWritesAllowed(prior))throw Error('legacy_write_authorization_required');
    if(prior.status!=='draft'&&prior.status!=='planned')
     return acknowledge(prior);
   }
  }
  await attest(prior||created?.[0]);
  if(!prior||prior.status==='draft'){
   const plan=await query('rpc/paperworld_v5_plan_task','POST',{
    p_mission:requestId,p_spec:spec});
   if(plan!==true){
    const after=await lookup();
    if(!same(after)||after.status!=='planned')throw Error('task_plan_refused');
   }
  }
  const queue=await query('rpc/paperworld_v5_queue_task','POST',{
   p_mission:requestId});
  if(queue!==true){
   const after=await lookup();
   if(same(after)&&
    ['queued','running','working','verifying','completed','paused_budget','needs_you'].includes(after.status))
    return acknowledge(after);
   return Object.freeze({
   state:'planned',mode:luna?'code_change':undefined,missionId:requestId,projectId,title:spec.title,
   message:'The task is planned but not queued. No Worker started.',
   autoMerge:false,autoDeploy:false});
  }
  return Object.freeze({state:'queued',mode:luna?'code_change':undefined,missionId:requestId,projectId,
   directorId,title:spec.title,acceptance:spec.acceptance,
   requiredTests:spec.requiredTests,repository:spec.repository,
   autoMerge:false,autoDeploy:false});
 }
 return Object.freeze({available,submit,investigate,maintenanceEvidence,readyInvestigation,investigationReviewed});
}
module.exports=Object.freeze({makeMattTaskIntake});
