/* Authenticated Matt -> Task Engine v1 intake.
 * Called ONLY after Matt's existing owner authentication, AI route and
 * project-isolated Director memory have completed. Render has no GitHub write
 * token: this module writes only owner-scoped drafts + trusted SQL RPCs.
 */
'use strict';
const {createRepoReader}=require('./listening-repo-reader.cjs');
const {listeningCategory}=require('./v5-source-fact-worker.cjs');
const {lunaMode,diagnosticKind}=require('./luna/execution.cjs');
const {missionSpec}=require('./v5-autonomous-policy.cjs');
const {parseModelSpec}=require('./v5-task-planner.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const CODING=new Set(['listening-director','pokemon-director']);
function makeMattTaskIntake({fetcher=globalThis.fetch,
 secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 enabled=()=>process.env.PAPERWORLD_V1_INTAKE_ENABLED==='yes'}={}){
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
 // This execution path has no checkout, shell, mutation adapter or GitHub token.
 // A durable claim precedes network reads/diagnostics and prevents request replays.
 async function investigate({ownerId,threadId,requestId,message,token}){
  if(![ownerId,threadId,requestId].every(x=>UUID.test(x||''))||
   typeof message!=='string'||!message.trim()||message.length>1200)throw Error('task_identity_invalid');
  const scope='id=eq.'+requestId+'&owner_id=eq.'+ownerId+'&thread_id=eq.'+threadId+
   '&project_id=eq.listening&policy->>executionMode=eq.read_only';
  const base={missionId:requestId,projectId:'listening',mode:'read_only',title:'Listening Mirror investigation'};
  const mission=missionSpec({id:requestId,ownerId,threadId,projectId:'listening',goal:message});
  try{
   const [created]=await query('paperworld_autonomous_missions_v5','POST',{
    id:requestId,owner_id:ownerId,thread_id:threadId,project_id:'listening',goal:message,
    status:'working',policy:{...mission.policy,executionMode:'read_only'}});
   if(created?.id!==requestId||created.status!=='working')throw Error('investigation_claim_unconfirmed');
  }catch(error){
   const [existing]=await query('paperworld_autonomous_missions_v5?'+scope+'&select=goal,status,report');
   if(existing?.goal!==message)throw error;
   return {...base,state:existing.status,report:existing.report};
  }
  let report,state;
  try{
   const kind=diagnosticKind(message);
   if(kind){
    if(typeof token!=='string'||!token)throw Error('diagnostic_owner_missing');
    const res=await fetcher(BASE+'/functions/v1/paperworld-luna-health',{
     method:'POST',redirect:'error',signal:AbortSignal.timeout(49000),
     headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
     body:JSON.stringify({action:'diagnostic',kind})
    });
    if(!res?.ok)throw Error('diagnostic_unavailable');
    const result=await res.json();
    if(!['verified','requested','pending','unavailable'].includes(result?.state))throw Error('diagnostic_unconfirmed');
    report={kind,verified:result.state==='verified',diagnosticState:result.state,
     ...(result.state==='verified'?{evidence:result.report}:{})};
   }else{
    const category=listeningCategory(message);
    const packet=await createRepoReader({fetcher}).read(category);
    if(packet.readOnly!==true||packet.files.some(file=>! /^[a-f0-9]{40}$/.test(file.sha||'')))
     throw Error('source_unverified');
    report={kind:'static_repository',verified:true,repository:packet.repository,ref:packet.ref,
     files:packet.files.map(({path,sha,lines})=>({path,sha,excerpt:lines.slice(0,1000)}))};
   }
   state=report.diagnosticState==='unavailable'?'failed':'completed';
  }catch(_){state='failed';report={verified:false,error:'investigation_unavailable'}}
  const [stored]=await query('paperworld_autonomous_missions_v5?'+scope+'&status=eq.working','PATCH',
   {status:state,report,updated_at:new Date().toISOString()});
  if(stored?.status!==state||stored.id!==requestId)throw Error('investigation_result_unconfirmed');
  return {...base,state,report:stored.report};
 }
 async function submit({ownerId,threadId,requestId,directorId,message,modelOutput,token}={}){
  if(![ownerId,threadId,requestId].every(x=>UUID.test(x||''))||
    !CODING.has(directorId)||typeof message!=='string'||
    !message.trim()||message.length>1200)throw Error('task_identity_invalid');
  const luna=directorId==='listening-director';
  if(luna&&lunaMode(message)==='read_only')return investigate({ownerId,threadId,requestId,message,token});
  if(!await available())return Object.freeze({state:'disabled'});
  const projectId=directorId==='listening-director'?'listening':'pokemon';
  // Never take a project ID, owner, repository, roles or permissions from AI.
  const spec=parseModelSpec(modelOutput,{projectId,directorId});
  const scope='select=id,owner_id,thread_id,project_id,goal,status,spec,policy,report';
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
   if(prior.owner_id!==ownerId||prior.thread_id!==threadId||
    prior.project_id!==projectId||prior.goal!==message)
    throw Error('task_replay_scope_conflict');
   if(luna&&prior.policy?.lunaExecution!=='code_change')throw Error('legacy_write_authorization_required');
   if(prior.status!=='draft'&&prior.status!=='planned')
    return acknowledge(prior);
  }
  const mission=missionSpec({id:requestId,ownerId,threadId,projectId,
   goal:message,limit:{maxSteps:5,maxAiCalls:0,maxAttempts:2}});
  // requestId becomes a durable unique mission ID; a replay cannot spend twice.
  if(!prior){
   try{
    const created=await query('paperworld_autonomous_missions_v5','POST',{
     id:mission.id,owner_id:ownerId,thread_id:threadId,
     project_id:mission.projectId,goal:mission.goal,status:'draft',
     policy:{...mission.policy,...(luna?{lunaExecution:'code_change'}:{})}});
    if(!Array.isArray(created)||created.length!==1||
      created[0].id!==requestId||created[0].owner_id!==ownerId||
      created[0].thread_id!==threadId||created[0].status!=='draft')
     throw Error('task_draft_not_confirmed');
   }catch(err){
    // Only a verified owner/thread-scoped row can resolve a concurrent
    // requestId insert. Never treat an arbitrary database error as success.
    prior=await lookup();
    if(!prior||prior.owner_id!==ownerId||prior.thread_id!==threadId||
     prior.project_id!==projectId||prior.goal!==message)throw err;
    if(luna&&prior.policy?.lunaExecution!=='code_change')throw Error('legacy_write_authorization_required');
    if(prior.status!=='draft'&&prior.status!=='planned')
     return acknowledge(prior);
   }
  }
  if(!prior||prior.status==='draft'){
   const plan=await query('rpc/paperworld_v5_plan_task','POST',{
    p_mission:requestId,p_spec:spec});
   if(plan!==true){
    const after=await lookup();
    if(!after||after.owner_id!==ownerId||after.thread_id!==threadId||
     after.project_id!==projectId||after.goal!==message||
     after.status!=='planned')throw Error('task_plan_refused');
   }
  }
  const queue=await query('rpc/paperworld_v5_queue_task','POST',{
   p_mission:requestId});
  if(queue!==true){
   const after=await lookup();
   if(after&&after.owner_id===ownerId&&after.thread_id===threadId&&
    after.project_id===projectId&&after.goal===message&&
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
 return Object.freeze({available,submit,investigate});
}
module.exports=Object.freeze({makeMattTaskIntake});
