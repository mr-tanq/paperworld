/* Paperworld owner-authenticated autonomous mission intake and read-only status.
 * No unattended work, scheduling, AI calls, billing, or GitHub writes here.
 */
'use strict';
const {trustedLunaInitiative}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
// A1.8: the one execution-authority reader (contracts through authorize(); legacy rows only when the database
// classified them as legacy) and the database's answer about new legacy descendants.
const {taskWritesAllowed,legacyDescendantAllowed,hasContract}=require('../supabase/functions/paperworld-task-dispatch/execution-authority.mjs');
const {inheritPolicy,sameMissionRow,resumableMission,buildDraftContract,buildPrivateContract}=require('../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');
// A1.7: an owner draft of a coding project carries a non-executable v2 contract (basis owner_draft, writes:false).
// It is never attested, planned or queued: real work is a separate mission from the normal planning intake.
// A1.R1: both Director maps and the redo allowlist are DERIVED from the shared Capability Registry.
const {ENGINE_VIEWS,isEngineProject}=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const DRAFT_DIRECTORS=Object.freeze(Object.fromEntries(ENGINE_VIEWS.engineProjectIds.map(id=>[id,ENGINE_VIEWS.engineProjects[id].director])));
// A1.8: a draft of a Director without an engine project (Studio, Wellbeing) carries a PRIVATE contract (no repository,
// no writes, zero files): never attested, planned, queued, simulated or piloted.
const PRIVATE_DIRECTORS=Object.freeze(Object.fromEntries(Object.entries(ENGINE_VIEWS.policyProjects)
 .filter(([id,p])=>p.repository===null&&!isEngineProject(id)).map(([id,p])=>[id,p.director])));
// The simulation and the Copilot pilot predate contracts: they never queue a contract mission of any basis.
const contractRefusal=policy=>!policy||typeof policy!=='object'||!Object.hasOwn(policy,'contract')?null:
 policy.contract?.provenance?.basis==='owner_draft'?'owner_draft_not_executable':'contract_mission_not_executable';
const crypto=require('node:crypto');
const {createSupabaseGuard}=require('./supabase-identity-guard.cjs');
const {missionSpec}=require('./v5-autonomous-policy.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUB='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const ORIGIN='https://mr-tanq.github.io';
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function makeAutonomousMissionApi({fetcher=globalThis.fetch,
 secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 guard=createSupabaseGuard({baseUrl:BASE,publicKey:PUB,fetcher})}={}){
 const configured=typeof secret==='string'&&
  (secret.startsWith('sb_secret_')||secret.startsWith('eyJ'));
 async function query(method,resource,body){
  if(!configured)throw Error('autonomous_store_not_configured');
  const response=await fetcher(BASE+'/rest/v1/'+resource,{
   method,redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),
    Accept:'application/json','Content-Type':'application/json',
    ...(method==='POST'?{Prefer:'return=representation'}:{})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response?.ok)throw Error('autonomous_store_unavailable');
  const rows=await response.json();
  if(!Array.isArray(rows))throw Error('autonomous_store_invalid_reply');
  return rows;
 }
 // A1.8: the database's answer about the cut-over ({active, cutoverAt}); null when it cannot be read (fail closed).
 async function cutoverState(){
  if(!configured)return null;
  try{
   const response=await fetcher(BASE+'/rest/v1/rpc/paperworld_v5_authority_cutover_state',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),
     Accept:'application/json','Content-Type':'application/json'},body:'{}'});
   return response?.ok?await response.json():null;
  }catch(_){return null}
 }
 async function handle({headers={},body,action}={}){
  const deny=(status,error)=>({status,body:{error}});
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  if(!['create','list','status','simulate','pilot','redo'].includes(action)||typeof body!=='string'||
   Buffer.byteLength(body,'utf8')>5500)return deny(400,'invalid_request');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  let input;try{input=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  if(!UUID.test(input?.threadId||''))return deny(400,'invalid_thread');
  let ownerId;try{
   const token=bearer.slice(7);
   ({ownerId}=await guard.authenticate(token));
   if(!await guard.ownsThread({token,ownerId,threadId:input.threadId,agentId:'matt'}))
    return deny(404,'thread_not_found');
  }catch(_){return deny(401,'unauthorized')}
  if(!configured)return deny(503,'autonomous_store_not_configured');
  try{
   if(action==='status'){
    const rows=await query('GET',
     'paperworld_autonomous_controller_v5?select=last_tick_at,tick_count,dispatch_enabled,live_adapters,credit_snapshot,credit_snapshot_at,credit_stop_at,allow_unmetered_copilot&singleton=eq.true&limit=1');
    const last=rows.length===1?rows[0].last_tick_at:null;
    const millis=typeof last==='string'?Date.parse(last):NaN;
    const healthy=Number.isFinite(millis)&&
     millis<=Date.now()+60000&&Date.now()-millis<15*60*1000;
    const conf=rows.length===1?rows[0]:null;
    const lastCredit=conf?.credit_snapshot_at?Date.parse(conf.credit_snapshot_at):NaN;
    const pilotQueueEnabled=conf?.dispatch_enabled===true&&
      Array.isArray(conf?.live_adapters)&&conf.live_adapters.includes('copilot_agent')&&
      (conf?.allow_unmetered_copilot===true||
       (Number.isFinite(conf?.credit_snapshot)&&
        Number.isFinite(conf?.credit_stop_at)&&
        conf.credit_snapshot<conf.credit_stop_at&&
        Number.isFinite(lastCredit)&&Date.now()-lastCredit<24*60*60*1000));
    return {status:200,body:{controller:{
     supervisor:healthy?'active':'not_verified',
     lastTickAt:Number.isFinite(millis)?last:null,
     autonomousExecution:false,modelCallsEnabled:false,pilotQueueEnabled,
     nextPhase:'verified_worker_dispatch'
    }}};
   }
   if(action==='list'){
    const qs=new URLSearchParams({select:'id,owner_id,project_id,goal,status,policy,spec,report,last_error,created_at,updated_at,authority_era',
     owner_id:'eq.'+ownerId,thread_id:'eq.'+input.threadId,
     order:'created_at.desc',limit:'20'});
    const rows=await query('GET','paperworld_autonomous_missions_v5?'+qs);
    return {status:200,body:{missions:rows.map(r=>({
     id:r.id,projectId:r.project_id,goal:r.goal,status:r.status,
     title:typeof r.spec?.title==='string'?r.spec.title.slice(0,120):null,
     ...(r.policy?.executionMode==='read_only'?{mode:'read_only'}:{}),
     ...(r.project_id==='listening'&&!taskWritesAllowed(r)?{writeBlocked:true}:{}),
     simulation:r.policy?.executionMode==='simulation',
     // Who started it: the owner, a Director's own initiative, or the automatic retry.
     source:r.policy?.initiative===true?'initiative':r.policy?.retryOf?'retry':'owner',
     // Which attempt this one redoes (id only), so the first try is not counted twice.
     retryOf:UUID.test(r.policy?.retryOf||'')?r.policy.retryOf:null,
     redoOf:UUID.test(r.policy?.redoOf||'')?r.policy.redoOf:null,
     report:r.status==='completed'?r.report:null,
     // Stop reason code only (never free text), so the card can explain it.
     lastError:['needs_you','failed'].includes(r.status)&&/^[a-z_]{1,60}$/.test(r.last_error||'')?r.last_error:null,
     createdAt:r.created_at,updatedAt:r.updated_at}))}};
   }
   if(action==='pilot'){
    if(Object.keys(input).sort().join(',')!=='consent,missionId,threadId'||
     input.consent!==true||!UUID.test(input.missionId||''))
     return deny(400,'explicit_pilot_consent_required');
    const qs=new URLSearchParams({
     select:'id,project_id,status,policy',id:'eq.'+input.missionId,
     owner_id:'eq.'+ownerId,thread_id:'eq.'+input.threadId,limit:'1'});
    const found=await query('GET','paperworld_autonomous_missions_v5?'+qs);
    if(found.length===1&&contractRefusal(found[0].policy))return deny(409,contractRefusal(found[0].policy));
    if(found.length!==1||found[0].project_id!=='pokemon'||
     found[0].status!=='draft'||
     found[0].policy?.maxAiCalls!==0||
     found[0].policy?.additionalSpendUsd!==0)
     return deny(409,'copilot_pilot_not_ready');
    const res=await fetcher(BASE+'/rest/v1/rpc/paperworld_v5_queue_copilot_pilot',{
     method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
     headers:{apikey:secret,...(secret.startsWith('eyJ')?
      {Authorization:'Bearer '+secret}:{}),
      Accept:'application/json','Content-Type':'application/json'},
     body:JSON.stringify({p_mission:input.missionId,p_issue:1})});
    if(!res?.ok)throw Error('copilot_pilot_queue_unavailable');
    if(await res.json()!==true)return deny(409,'copilot_pilot_disabled_or_unavailable');
    return {status:200,body:{
     queued:true,missionId:input.missionId,
     repository:'mr-tanq/pokemon-echoes',issueNumber:1,
     execution:'real_copilot_pilot',autoMerge:false,autoDeploy:false,
     sessionBudget:1}};
   }
   // One tap "Ξαναδοκίμασε": the owner hands a stopped coding task back to the
   // Developer with the SAME bounded spec (plus why it stopped). A new mission,
   // so every budget cap, trusted test and merge rule still applies. Its id is
   // derived from the original, so a double tap can never start it twice.
   if(action==='redo'){
    if(Object.keys(input).sort().join(',')!=='missionId,threadId'||!UUID.test(input.missionId||''))
     return deny(400,'invalid_mission');
    const qs=new URLSearchParams({select:'id,owner_id,thread_id,project_id,goal,status,engine,spec,policy,last_error,authority_era',
     id:'eq.'+input.missionId,owner_id:'eq.'+ownerId,thread_id:'eq.'+input.threadId,limit:'1'});
    const [orig]=await query('GET','paperworld_autonomous_missions_v5?'+qs);
    if(!orig||orig.engine!=='v1'||!isEngineProject(orig.project_id)||
     !['needs_you','failed'].includes(orig.status)||!orig.spec||typeof orig.spec!=='object')
     return deny(409,'mission_not_redoable');
    // Luna L8 finding tasks are not executable until a separate owner path (the database also refuses it).
    if(!taskWritesAllowed(orig)||orig.policy?.source==='luna_finding')return deny(409,'luna_task_not_executable');
    const b=crypto.createHash('sha256').update('paperworld-owner-redo:'+orig.id).digest().subarray(0,16);
    b[6]=(b[6]&0x0f)|0x40;b[8]=(b[8]&0x3f)|0x80;const h=b.toString('hex');
    const id=h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
    const cols='id,status,owner_id,thread_id,project_id,goal,policy,engine,spec';
    let [prior]=await query('GET','paperworld_autonomous_missions_v5?'+new URLSearchParams({select:cols,id:'eq.'+id,limit:'1'}));
    const why=/^[a-z_]{1,60}$/.test(orig.last_error||'')?orig.last_error:'stopped';
    const note='\n\nThe owner asked to try again (previous attempt stopped: '+why+'). '+
     'Find the root cause, keep the change small and within the allowed paths.';
    const spec={...orig.spec,summary:String(orig.spec.summary||'').slice(0,800-note.length)+note};
    // A1.5: the redo carries the original's authority, contract and confirmation verbatim (inheritPolicy, shared with
    // the automatic retry); the CI lineage keys are dropped and re-added only for a trusted Luna CI repair, as before.
    const {initiativeKey,initiativeWorkflow,initiativeRun}=orig.policy||{};
    let policy;
    try{policy=inheritPolicy(orig.policy,{drop:['retryOf','retryReason','initiative','initiativeKey','initiativeWorkflow','initiativeRun'],
     lineage:{...(orig.project_id==='listening'&&trustedLunaInitiative(orig)?
      {lunaExecution:'ci_repair',initiativeKey,initiativeWorkflow,initiativeRun}:{}),redoOf:orig.id}})}
    catch(_){return deny(409,'redo_authority_invalid')}
    const row={id,owner_id:ownerId,thread_id:input.threadId,project_id:orig.project_id,goal:orig.goal,policy};
    // A1.8: a redo of a legacy (contract-less) mission is a new legacy row: only while the database says the cut-over is
    // inactive (an unreadable answer refuses; the database refuses the insert as well). An existing redo row resumes.
    if(!prior&&!hasContract(orig)){
     if(!legacyDescendantAllowed(await cutoverState()))return deny(409,'legacy_redo_after_cutover');
    }
    if(!prior){
     // a concurrent tap may insert first: the deterministic id makes it the same row
     try{await query('POST','paperworld_autonomous_missions_v5',{...row,status:'draft'})}
     catch(e){[prior]=await query('GET','paperworld_autonomous_missions_v5?'+new URLSearchParams({select:cols,id:'eq.'+id,limit:'1'}));
      if(!prior)throw e}
    }
    if(prior){
     // a row at the redo id is this redo only if it is exactly the row this writer writes (also when it already runs)
     if(!sameMissionRow(prior,row))return deny(409,'redo_conflict');
     if(!['draft','planned'].includes(prior.status))
      return {status:200,body:{queued:true,missionId:id,title:orig.spec.title||null,already:true}};
     // an interrupted redo resumes only with exactly the expected execution scope (engine and bounded spec)
     if(!resumableMission(prior,row,{engine:'v1',spec}))return deny(409,'redo_conflict');
    }
    const rpc=async(name,args)=>{const r=await fetcher(BASE+'/rest/v1/rpc/'+name,{method:'POST',redirect:'error',
     signal:AbortSignal.timeout(8000),headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),
      Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(args)});
     if(!r?.ok)throw Error('redo_rpc_unavailable');return r.json()};
    if(!prior||prior.status==='draft'){
     if(await rpc('paperworld_v5_plan_task',{p_mission:id,p_spec:spec})!==true)return deny(409,'redo_plan_refused');
    }
    if(await rpc('paperworld_v5_queue_task',{p_mission:id})!==true)return deny(409,'redo_queue_refused');
    return {status:200,body:{queued:true,missionId:id,title:orig.spec.title||null}};
   }
   if(action==='simulate'){
    if(Object.keys(input).sort().join(',')!=='missionId,threadId'||
     !UUID.test(input.missionId||''))return deny(400,'invalid_mission');
    const qs=new URLSearchParams({select:'id,owner_id,thread_id,status,project_id,policy',
     id:'eq.'+input.missionId,owner_id:'eq.'+ownerId,
     thread_id:'eq.'+input.threadId,limit:'1'});
    const found=await query('GET','paperworld_autonomous_missions_v5?'+qs);
    if(found.length===1&&contractRefusal(found[0].policy))return deny(409,contractRefusal(found[0].policy));
    if(found.length!==1||found[0].status!=='draft'||
     found[0].policy?.maxAiCalls!==0||found[0].policy?.additionalSpendUsd!==0)
     return deny(409,'simulation_mission_not_ready');
    const response=await fetcher(BASE+'/rest/v1/rpc/paperworld_v5_queue_mission',{
     method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
     headers:{apikey:secret,...(secret.startsWith('eyJ')?
      {Authorization:'Bearer '+secret}:{}),
      Accept:'application/json','Content-Type':'application/json'},
     body:JSON.stringify({p_mission:input.missionId,p_mode:'simulation'})});
    if(!response?.ok)throw Error('simulation_queue_rpc_unavailable');
    const started=await response.json();
    if(started!==true)return deny(409,'simulation_already_queued');
    return {status:200,body:{queued:true,missionId:input.missionId,
     execution:'simulation_only',aiCalls:0,realWork:false}};
   }
   if(!['threadId','projectId','goal'].every(k=>Object.hasOwn(input,k))||
    Object.keys(input).length!==3)return deny(400,'invalid_mission');
   let spec;try{spec=missionSpec({
    ownerId,threadId:input.threadId,projectId:input.projectId,goal:input.goal
   })}catch(_){return deny(400,'invalid_mission')}
   // Cap owner draft accumulation; no browser can raise caps or grant AI.
   const capQuery=new URLSearchParams({select:'id',owner_id:'eq.'+ownerId,
    status:'eq.draft',limit:'21'});
   const existing=await query('GET','paperworld_autonomous_missions_v5?'+capQuery);
   if(existing.length>=20)return deny(409,'too_many_unstarted_missions');
   let policy=spec.policy;
   if(Object.hasOwn(DRAFT_DIRECTORS,spec.projectId)){
    try{policy={...spec.policy,contract:buildDraftContract({directorId:DRAFT_DIRECTORS[spec.projectId],owner:ownerId,mission:spec.id})}}
    catch(_){return deny(400,'invalid_mission')}
   }else if(Object.hasOwn(PRIVATE_DIRECTORS,spec.projectId)){
    try{policy={...spec.policy,contract:buildPrivateContract({directorId:PRIVATE_DIRECTORS[spec.projectId],owner:ownerId,mission:spec.id})}}
    catch(_){return deny(400,'invalid_mission')}
   }else return deny(400,'invalid_mission');
   const payload={id:spec.id,owner_id:ownerId,thread_id:input.threadId,
    project_id:spec.projectId,goal:spec.goal,status:'draft',policy};
   const rows=await query('POST','paperworld_autonomous_missions_v5',payload);
   if(rows.length!==1||rows[0].owner_id!==ownerId||rows[0].status!=='draft'||
    rows[0].id!==spec.id)throw Error('invalid_created_mission');
   return {status:201,body:{mission:{id:spec.id,projectId:spec.projectId,
    director:spec.director,goal:spec.goal,status:'draft',
    execution:'not_started',spendingAllowed:false}}};
  }catch(_){return deny(503,'autonomous_store_unavailable')}
 }
 return Object.freeze({handle});
}
// A1.R1: the derived Director maps are exported read-only so their parity with the pre-migration values is tested.
module.exports=Object.freeze({makeAutonomousMissionApi,DRAFT_DIRECTORS,PRIVATE_DIRECTORS});
