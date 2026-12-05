/* Luna 2.0, L4 + L6.1 — paperworld-luna-health: store Luna's VERIFIED reports (no AI).
 * Two entries, each with its own credential (neither works on the other):
 *  1. The owner asks for an ingestion:  POST {"action":"ingest"}  with their own Supabase access token.
 *  2. L6.1 scheduled entry:  POST {"action":"ingest","source":"schedule"}  with the existing trigger
 *     secret (PAPERWORLD_DISPATCH_TRIGGER_SECRET), called only by paperworld_luna_pipeline_wakeup().
 *     It acts only for the configured PAPERWORLD_OWNER_ID, is refused first when env
 *     PAPERWORLD_LUNA_INGEST_CRON_OFF is set, and works only for an attempt the database claims
 *     (paperworld_luna_pipeline_begin_v1: owner enabled it, not killed, time window, <=6 attempts a day,
 *     >=25 min apart, one at a time). It asks GitHub whether TODAY's scheduled L2/L3 runs have really
 *     completed; only successful ones go through the unchanged verified ingestion below, and the
 *     outcome per kind is recorded with paperworld_luna_pipeline_finish_v1.
 * DEPLOYMENT (L6.1): deploy with verify_jwt=false. The Supabase gateway cannot check the custom
 * trigger secret, so authentication is done HERE for every request, fail closed:
 *  - manual entry: the full owner check below (Bearer token verified online with /auth/v1/user AND
 *    equal to PAPERWORLD_OWNER_ID); the trigger secret is refused on this entry without being sent on;
 *  - scheduled entry: only the trigger secret (constant-time compare), no browser origin.
 * No request reaches GitHub, storage or an ingestion RPC before one of these checks has passed.
 * Owner authorization (server side, fail closed): the existing PAPERWORLD_OWNER_ID MUST be
 * configured for this function, and the verified Supabase session (/auth/v1/user) must be that
 * user. A signed-in session alone never authorizes use of the shared GitHub token.
 * Bounded: one ingestion per owner per 60 s and 12 per hour (database gate), ONE total deadline for
 * everything (session check, database RPCs, GitHub, downloads), each workflow gets a fair share of
 * it, a cap on GitHub requests, and streamed downloads with a byte cap. Run attempts already stored
 * (listed by the gate) are skipped BEFORE any download, so old runs cannot starve newer ones.
 * For each APPROVED workflow (luna-data-health.yml -> data_health, luna-app-inspector.yml ->
 * app_inspection) it reads the latest successful runs from GitHub (GET only) and ingests a
 * run's report only when ALL of this is proven:
 *  - the workflow is the approved file of mr-tanq/paperworld and is active;
 *  - the run AND its exact attempt: that workflow id and path, branch main, event
 *    workflow_dispatch or schedule (the same on both), completed with success, repository AND head repository mr-tanq/paperworld
 *    (no fork), and its commit is on main (GitHub compare: main is identical to or ahead of it);
 *  - exactly one unexpired artifact with the approved name, of that run, commit, branch and
 *    repository, CREATED DURING THAT ATTEMPT, within the size limit, downloaded from a GitHub
 *    storage host, matching GitHub's artifact digest when GitHub provides one, holding exactly
 *    the one approved file;
 *  - the report passes the SAME shared contract the producers use (contract.mjs, generated from
 *    server/project-knowledge), is of the workflow's kind, and was generated inside the attempt,
 *    before its artifact was uploaded.
 * The database then enforces it again and decides (idempotency, ordering, trust, findings) in
 * paperworld_luna_ingest_v1. Nothing is sent anywhere else: no notification, no Developer
 * assignment, no AI. Responses carry codes and counts only. */
import {validateReport} from './contract.mjs';
import {extractSingleMember} from './zip.mjs';
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLIC_KEY='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const API='https://api.github.com',REPO='mr-tanq/paperworld';
const WORKFLOWS=Object.freeze({
 'luna-data-health.yml':Object.freeze({kind:'data_health',artifact:'luna-data-health',member:'luna-data-health.json'}),
 'luna-app-inspector.yml':Object.freeze({kind:'app_inspection',artifact:'luna-app-inspection',member:'luna-app-inspection.json'})
});
// Scheduled entry: 38 s of work + 7 s kept for the final finish RPC = 45 s, inside the 60 s HTTP
// timeout of paperworld_luna_pipeline_wakeup() (pg_net), so the caller never cuts an attempt short.
const LIMITS=Object.freeze({runs:5,artifactBytes:1048576,reportBytes:524288,clockSkewMs:120000,
 budgetMs:45000,runReserveMs:10000,githubRequests:50,requestMs:12000,
 scheduledWorkMs:38000,finishMs:7000,wakeupTimeoutMs:60000});
// Run events that may carry a report: manual dispatch, and (L6.1) the workflows' own daily schedule.
const EVENTS=Object.freeze(['workflow_dispatch','schedule']);
const KINDS=Object.freeze(['data_health','app_inspection']);
const PIPELINE_RUNS=3;
const ORIGINS=new Set(['https://mr-tanq.github.io']);
const STORAGE_HOSTS=['.blob.core.windows.net','.actions.githubusercontent.com','.githubusercontent.com'];
const SHA=/^[0-9a-f]{40}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,DIGEST=/^sha256:[0-9a-f]{64}$/;
const ISO=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)&&Number.isFinite(Date.parse(v));
const ID=v=>Number.isSafeInteger(v)&&v>0;
const cors=origin=>ORIGINS.has(origin)?{'access-control-allow-origin':origin,'vary':'origin',
 'access-control-allow-headers':'authorization, content-type, apikey','access-control-allow-methods':'POST, OPTIONS'}:{};
const respond=(status,body,origin='')=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store',...cors(origin)}});
const code=e=>{const m=String(e&&e.message||'error');return /^[a-z][a-z0-9_]{2,60}$/.test(m)?m:/^bad_report:[a-z_]{2,40}$/.test(m)?m.replace(':','_'):'ingest_error'};
async function sha256Hex(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('')}
// Read a response body as a stream, stopping as soon as it exceeds `max` bytes.
async function readCapped(res,max){
 const len=Number(res?.headers?.get?.('content-length'));
 if(Number.isFinite(len)&&len>max)throw Error('artifact_size_denied');
 if(!res?.body||typeof res.body.getReader!=='function')throw Error('artifact_stream_unavailable');
 const reader=res.body.getReader(),parts=[];let total=0;
 for(;;){
  const {done,value}=await reader.read();if(done)break;
  total+=value.byteLength;
  if(total>max){try{await reader.cancel()}catch(_){}throw Error('artifact_size_denied')}
  parts.push(value);
 }
 const out=new Uint8Array(total);let o=0;for(const p of parts){out.set(p,o);o+=p.byteLength}
 return out;
}
function createLunaHealth({environment,fetcher=fetch,clock=Date.now}={}){
 const env=k=>environment?.(k);
 const token=()=>{const t=env('GITHUB_COPILOT_USER_TOKEN');return typeof t==='string'&&t.length>=20?t:null};
 function dbKey(){
  try{const m=JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default;if(typeof m==='string'&&m.startsWith('sb_secret_'))return m}catch(_){}
  const l=env('SUPABASE_SERVICE_ROLE_KEY');return typeof l==='string'&&l.length>20?l:null;
 }
 // One ingestion = one budget: total time and number of GitHub requests.
 function budget(ms=LIMITS.budgetMs){
  const until=clock()+ms;let requests=0;
  return {
   left:()=>until-clock(),
   timeout(ms){const left=until-clock();if(left<=0)throw Error('time_budget_exhausted');return AbortSignal.timeout(Math.min(ms,left))},
   request(){if(++requests>LIMITS.githubRequests)throw Error('request_budget_exhausted')}
  };
 }
 const ghHeaders=()=>({Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'paperworld-luna-health',Authorization:'Bearer '+token()});
 // GitHub: GET only, this repository only, no redirects followed.
 async function github(b,resource){
  if(typeof resource!=='string'||!resource.startsWith('/')||resource.split(/[/?]/).some(x=>x==='..'||x==='.')||resource.includes('://')||resource.includes('#'))throw Error('github_resource_denied');
  b.request();
  const r=await fetcher(API+'/repos/'+REPO+resource,{method:'GET',redirect:'error',signal:b.timeout(LIMITS.requestMs),headers:ghHeaders()});
  if(!r?.ok)throw Error('github_http_'+(r?.status||0));
  return r.json();
 }
 async function download(b,artifactId){
  b.request();
  const r=await fetcher(API+'/repos/'+REPO+'/actions/artifacts/'+artifactId+'/zip',{method:'GET',redirect:'manual',signal:b.timeout(LIMITS.requestMs),headers:ghHeaders()});
  if(r?.status!==302&&r?.status!==301)throw Error('artifact_redirect_unavailable');
  let u;try{u=new URL(r.headers.get('location'))}catch(_){throw Error('artifact_location_invalid')}
  if(u.protocol!=='https:'||u.username||u.password||u.port||!STORAGE_HOSTS.some(h=>u.hostname.endsWith(h)))throw Error('artifact_location_untrusted');
  // The storage URL is pre-signed: no credentials are sent to it.
  const res=await fetcher(u.toString(),{method:'GET',redirect:'error',signal:b.timeout(15000),headers:{}});
  if(!res?.ok)throw Error('artifact_download_failed');
  return readCapped(res,LIMITS.artifactBytes);
 }
 async function ownerOf(b,auth){
  const t=typeof auth==='string'&&auth.startsWith('Bearer ')?auth.slice(7):'';
  if(t.length<20)return null;
  const r=await fetcher(BASE+'/auth/v1/user',{method:'GET',redirect:'error',signal:b.timeout(8000),headers:{apikey:PUBLIC_KEY,Authorization:'Bearer '+t}}).catch(()=>null);
  if(!r?.ok)return null;const u=await r.json().catch(()=>null);
  return UUID.test(u?.id||'')?u.id.toLowerCase():null;
 }
 async function rpc(b,name,body){
  const key=dbKey();if(!key)throw Error('backend_credential_unavailable');
  const r=await fetcher(BASE+'/rest/v1/rpc/'+name,{method:'POST',redirect:'error',signal:b.timeout(LIMITS.requestMs),
   headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),Accept:'application/json','Content-Type':'application/json'},
   body:JSON.stringify(body)});
  if(!r?.ok){const e=await r?.json?.().catch(()=>null);const m=String(e?.message||'');throw Error(/^luna_[a-z_]{2,40}$/.test(m)?m:'database_rejected')}
  return r.json();
 }
 async function ingestRpc(b,owner,meta,report){
  const out=await rpc(b,'paperworld_luna_ingest_v1',{p_owner:owner,p_meta:meta,p_report:report});
  if(!out||!['applied','duplicate','stored_not_applied'].includes(out.state))throw Error('database_response_invalid');
  return out.state;
 }
 const sameRun=(file,wf,x)=>x&&x.workflow_id===wf.id&&x.path==='.github/workflows/'+file&&x.head_branch==='main'&&EVENTS.includes(x.event)&&
  x.status==='completed'&&x.conclusion==='success'&&x.repository?.full_name===REPO&&x.head_repository?.full_name===REPO&&
  ID(x.repository?.id)&&x.head_repository?.id===x.repository.id&&ID(x.id)&&ID(x.run_attempt)&&x.run_attempt<=100&&SHA.test(x.head_sha||'')&&
  ISO(x.run_started_at)&&ISO(x.updated_at)&&Date.parse(x.updated_at)>=Date.parse(x.run_started_at);
 // The proofs for ONE run attempt; returns {meta, report} or throws a code.
 async function verifyRun(file,spec,wf,run,b=budget()){
  if(!sameRun(file,wf,run))throw Error('run_identity_not_verified');
  // The exact attempt: GitHub's own record of it must agree, and its times bound everything below.
  const att=await github(b,'/actions/runs/'+run.id+'/attempts/'+run.run_attempt);
  if(!sameRun(file,wf,att)||att.id!==run.id||att.run_attempt!==run.run_attempt||att.head_sha!==run.head_sha||att.event!==run.event||att.repository.id!==run.repository.id)
   throw Error('run_attempt_not_verified');
  const from=Date.parse(att.run_started_at)-LIMITS.clockSkewMs,to=Date.parse(att.updated_at)+LIMITS.clockSkewMs;
  const cmp=await github(b,'/compare/'+run.head_sha+'...main');
  if(!['identical','ahead'].includes(cmp?.status)||cmp?.behind_by!==0)throw Error('run_commit_not_on_main');
  const list=await github(b,'/actions/runs/'+run.id+'/artifacts?per_page=100');
  // Artifacts of earlier attempts share the run id: only one created DURING this attempt counts.
  const arts=(Array.isArray(list?.artifacts)?list.artifacts:[]).filter(a=>a?.name===spec.artifact&&a?.workflow_run?.id===run.id&&
   ISO(a.created_at)&&Date.parse(a.created_at)>=from&&Date.parse(a.created_at)<=to);
  if(arts.length!==1)throw Error('artifact_missing_or_ambiguous');
  const a=arts[0];
  if(a.expired!==false||!ID(a.id)||a.workflow_run.head_sha!==run.head_sha||a.workflow_run.head_branch!=='main'||
   a.workflow_run.repository_id!==run.repository.id||a.workflow_run.head_repository_id!==run.repository.id||
   !ISO(a.updated_at)||Date.parse(a.updated_at)<Date.parse(a.created_at)||!ISO(a.expires_at)||Date.parse(a.expires_at)<=clock()||
   !ID(a.size_in_bytes)||a.size_in_bytes>LIMITS.artifactBytes)throw Error('artifact_not_verified');
  if(a.digest!=null&&!(typeof a.digest==='string'&&DIGEST.test(a.digest)))throw Error('artifact_digest_invalid');
  const zip=await download(b,a.id);
  const artifactSha=await sha256Hex(zip);
  if(a.digest!=null&&a.digest!=='sha256:'+artifactSha)throw Error('artifact_digest_mismatch');
  const bytes=await extractSingleMember(zip,{name:spec.member,maxArchive:LIMITS.artifactBytes,maxMember:LIMITS.reportBytes});
  let report;try{report=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch(_){throw Error('report_not_json')}
  validateReport(report);
  if(report.kind!==spec.kind)throw Error('report_kind_mismatch');
  const gen=Date.parse(report.generatedAt);
  if(!(gen>=from&&gen<=to))throw Error('report_outside_run');
  if(gen>Date.parse(a.created_at)+LIMITS.clockSkewMs)throw Error('report_after_artifact');
  if(gen>clock()+LIMITS.clockSkewMs)throw Error('report_in_future');
  const meta={workflow:file,repository:REPO,run_id:run.id,run_attempt:run.run_attempt,head_sha:run.head_sha,head_branch:'main',event:run.event,
   run_started_at:att.run_started_at,run_updated_at:att.updated_at,artifact_id:a.id,artifact_created_at:a.created_at,artifact_bytes:zip.byteLength,
   artifact_sha256:artifactSha,artifact_digest_verified:a.digest!=null,report_bytes:bytes.byteLength,report_sha256:await sha256Hex(bytes)};
  return {meta,report};
 }
 // `known`: run attempts already stored, as "workflow#run#attempt" (from the gate).
 async function ingest(owner,b=budget(),known=new Set(),kinds=KINDS,runLimit=LIMITS.runs,stillActive=async()=>true){
  const results=[],files=Object.entries(WORKFLOWS).filter(([,spec])=>kinds.includes(spec.kind));
  for(const [i,[file,spec]] of files.entries()){
   // A fair share of what is left, so one workflow cannot starve the other.
   const shareEnd=clock()+b.left()/(files.length-i);
   let wf,runs;
   try{
    wf=await github(b,'/actions/workflows/'+file);
    if(!ID(wf?.id)||wf.path!=='.github/workflows/'+file||wf.state!=='active')throw Error('workflow_not_approved');
    const list=await github(b,'/actions/workflows/'+file+'/runs?branch=main&status=success&per_page='+runLimit);
    runs=(Array.isArray(list?.workflow_runs)?list.workflow_runs:[]).slice(0,runLimit);
   }catch(e){results.push({workflow:file,state:'rejected',error:code(e)});continue}
   // Oldest first, so the history keeps its order; the database still refuses older-over-newer.
   runs.sort((x,y)=>Date.parse(x?.run_started_at)-Date.parse(y?.run_started_at));
   for(const run of runs){
    const runId=ID(run?.id)?run.id:null;
    // Already verified and stored: nothing is downloaded again.
    if(runId&&known.has(file+'#'+runId+'#'+run.run_attempt)){results.push({workflow:file,runId,state:'already_stored'});continue}
    // Not enough time left for a whole run: stop cleanly; the next ingestion picks it up.
    if(b.left()<LIMITS.runReserveMs||shareEnd-clock()<LIMITS.runReserveMs){results.push({workflow:file,runId,state:'deferred',error:'time_budget_exhausted'});continue}
    try{const {meta,report}=await verifyRun(file,spec,wf,run,b);if(!await stillActive())return {state:'cancelled',results};results.push({workflow:file,runId,state:await ingestRpc(b,owner,meta,report)})}
    catch(e){results.push({workflow:file,runId,state:'rejected',error:code(e)})}
   }
  }
  return {state:'done',results};
 }
 // The existing gate (1 per 60 s, 12 per hour); returns the run attempts already stored.
 async function gate(b,owner){
  const g=await rpc(b,'paperworld_luna_begin_ingest_v1',{p_owner:owner});
  if(g?.state!=='allowed'||!Array.isArray(g.known)||g.known.length>200||!g.known.every(k=>Object.hasOwn(WORKFLOWS,k?.workflow)&&ID(k.run_id)&&ID(k.run_attempt)))
   throw Error('database_response_invalid');
  return new Set(g.known.map(k=>k.workflow+'#'+k.run_id+'#'+k.run_attempt));
 }
 // L6.1: where is TODAY's scheduled run of one approved workflow? GET only; no download.
 // not_started | running | succeeded (with the run) | skipped | failed
 async function scheduledRun(b,file,day){
  const wf=await github(b,'/actions/workflows/'+file);
  if(!ID(wf?.id)||wf.path!=='.github/workflows/'+file||wf.state!=='active')throw Error('workflow_not_approved');
  const list=await github(b,'/actions/workflows/'+file+'/runs?branch=main&event=schedule&per_page='+PIPELINE_RUNS);
  const today=(Array.isArray(list?.workflow_runs)?list.workflow_runs:[]).slice(0,PIPELINE_RUNS).filter(x=>x&&x.event==='schedule'&&
   x.workflow_id===wf.id&&x.path==='.github/workflows/'+file&&x.head_branch==='main'&&x.repository?.full_name===REPO&&
   x.head_repository?.full_name===REPO&&ID(x.id)&&ISO(x.created_at)&&x.created_at.slice(0,10)===day)
   .sort((x,y)=>Date.parse(y.created_at)-Date.parse(x.created_at));
  const run=today[0];
  if(!run)return {state:'not_started'};
  if(run.status!=='completed')return {state:'running',runId:run.id};
  if(run.conclusion==='success')return {state:'succeeded',runId:run.id,wf,run};
  if(run.conclusion==='skipped')return {state:'skipped',runId:run.id};// LUNA_SCHEDULED_REPORTS is not 'on'
  return {state:'failed',runId:run.id};
 }
 // L6.1: a successful scheduled run without its artifact — was the job really skipped?
 // GitHub reports a run whose only job was skipped (job `if:` false) with conclusion 'success',
 // so the real job conclusions of THAT attempt decide: skipped | failed | null (stays rejected).
 async function jobsOutcome(b,run){
  const list=await github(b,'/actions/runs/'+run.id+'/attempts/'+run.run_attempt+'/jobs?per_page=30');
  const jobs=Array.isArray(list?.jobs)?list.jobs:[];
  if(!jobs.length||!jobs.every(j=>j&&j.run_id===run.id&&j.run_attempt===run.run_attempt&&j.head_sha===run.head_sha&&j.status==='completed'))return null;
  if(jobs.every(j=>j.conclusion==='skipped'))return 'skipped';
  if(jobs.some(j=>['failure','cancelled','timed_out','action_required','startup_failure'].includes(j.conclusion)))return 'failed';
  return null;
 }
 // L6.1: what did L4 REALLY store for this run attempt? An ingest answer alone is never enough.
 // With `meta` (just verified here) the stored digests must be the same bytes; without it (stored
 // earlier) the stored record must still be exactly this scheduled run attempt.
 async function confirmStored(b,owner,file,run,meta){
  const r=await rpc(b,'paperworld_luna_pipeline_stored_v1',{p_owner:owner,p_workflow:file,p_run_id:run.id,p_run_attempt:run.run_attempt});
  if(r?.found!==true||r.workflow!==file||r.kind!==WORKFLOWS[file].kind||r.run_id!==run.id||r.run_attempt!==run.run_attempt||r.event!=='schedule'||
   typeof r.applied!=='boolean'||typeof r.artifact_digest_verified!=='boolean'||typeof r.usable!=='boolean')throw Error('stored_record_mismatch');
  if(meta&&(r.artifact_sha256!==meta.artifact_sha256||r.report_sha256!==meta.report_sha256||r.artifact_digest_verified!==meta.artifact_digest_verified))
   throw Error('stored_record_mismatch');
  // usable = applied as current + digest-verified + fresh (decided by the database)
  return r.usable===true&&r.applied===true&&r.artifact_digest_verified===true;
 }
 const storedEntry=v=>v===null||v===undefined||(v&&typeof v==='object'&&ID(v.run_id)&&typeof v.usable==='boolean');
 // L6.1 scheduled ingestion for the configured owner. Every step is bounded; the database decides
 // whether an attempt is due and records exactly what this attempt found.
 async function scheduled(owner){
  const b=budget(LIMITS.scheduledWorkMs);
  const claim=await rpc(b,'paperworld_luna_pipeline_begin_v1',{p_owner:owner});
  if(claim?.state==='not_due')return {state:'not_due',reason:/^[a-z_]{2,40}$/.test(claim.reason||'')?claim.reason:'not_due'};
  if(claim?.state!=='claimed'||!/^\d{4}-\d{2}-\d{2}$/.test(claim.day||'')||!Number.isSafeInteger(claim.attempt)||claim.attempt<1||claim.attempt>6||
   !Number.isSafeInteger(claim.revision)||claim.revision<0||!claim.stored||typeof claim.stored!=='object'||!KINDS.every(k=>storedEntry(claim.stored[k])))
   throw Error('database_response_invalid');
  // Disabled, killed or re-activated since the claim? Checked before every write.
  let cancelled=false;
  const stillActive=async()=>{
   if(cancelled)return false;
   if(env('PAPERWORLD_LUNA_INGEST_CRON_OFF')){cancelled=true;return false}
   let ok=false;try{ok=await rpc(b,'paperworld_luna_pipeline_active_v1',{p_owner:owner,p_revision:claim.revision})===true}catch(_){ok=false}
   if(!ok)cancelled=true;return ok;
  };
  const out={},found={};let error=null;
  for(const [file,spec] of Object.entries(WORKFLOWS)){
   const done=claim.stored[spec.kind];
   if(done){out[spec.kind]={state:'stored',run_id:done.run_id,usable:done.usable};continue}
   try{found[file]=await scheduledRun(b,file,claim.day)}catch(e){found[file]={state:'error'};error=error||code(e)}
   const f=found[file];
   out[spec.kind]={state:f.state==='succeeded'?'error':f.state,...(ID(f.runId)?{run_id:f.runId}:{})};
  }
  const pending=env('PAPERWORLD_LUNA_DIAGNOSTICS')==='on'?
   await reconcile(b,owner).catch(()=>[]):[];
  const ready=Object.entries(found).filter(([,f])=>f.state==='succeeded');
  if((ready.length||pending.length)&&await stillActive()){
   let known=null;
   try{known=await gate(b,owner)}catch(e){error=error||(e?.message==='luna_rate_limited'?'rate_limited':'ingest_unavailable')}
   for(const [file,f] of ready){
    const kind=WORKFLOWS[file].kind;
    if(!known)continue;// stays 'error': retried at the next attempt
    if(!await stillActive())break;
    if(b.left()<LIMITS.runReserveMs){out[kind]={state:'error',run_id:f.run.id};error=error||'time_budget_exhausted';continue}
    try{
     if(known.has(file+'#'+f.run.id+'#'+f.run.run_attempt)){
      out[kind]={state:'stored',run_id:f.run.id,usable:await confirmStored(b,owner,file,f.run,null)};continue}
     let verified;
     try{verified=await verifyRun(file,WORKFLOWS[file],f.wf,f.run,b)}
     catch(e){
      if(e?.message==='artifact_missing_or_ambiguous'){
       const real=await jobsOutcome(b,f.run).catch(()=>null);
       if(real){out[kind]={state:real,run_id:f.run.id};continue}
      }
      throw e;
     }
     if(!await stillActive())break;
     await ingestRpc(b,owner,verified.meta,verified.report);
     out[kind]={state:'stored',run_id:f.run.id,usable:await confirmStored(b,owner,file,f.run,verified.meta)};
    }catch(e){out[kind]={state:e?.message==='time_budget_exhausted'?'error':'rejected',run_id:f.run.id};error=error||code(e)}
   }
   if(known&&pending.length&&b.left()>=LIMITS.runReserveMs&&await stillActive()){
    // Use this same attempt, gate and deadline. This also discovers completed
    // workflow_dispatch runs, while leaving the schedule's day record intact.
    const missing=await reconcile(b,owner).catch(()=>[]);
    for(const kind of missing){
     if(b.left()<LIMITS.runReserveMs||!await stillActive())break;
     await ingest(owner,b,known,[kind],1,stillActive);
    }
   }
  }
  if(cancelled)error='cancelled';
  // The finish RPC has its own reserved time, so it is sent even when the work used all of its budget;
  // the database records it only if the pipeline is still on at this attempt's revision.
  const rec=await rpc(budget(LIMITS.finishMs),'paperworld_luna_pipeline_finish_v1',
   {p_owner:owner,p_day:claim.day,p_attempt:claim.attempt,p_revision:claim.revision,p_result:{...out,error}});
  return {state:'attempted',attempt:claim.attempt,recorded:typeof rec?.state==='string'?rec.state:'unknown',
   day_state:typeof rec?.day_state==='string'?rec.day_state:null,data_health:out.data_health.state,app_inspection:out.app_inspection.state,
   usable:{data_health:out.data_health.usable??null,app_inspection:out.app_inspection.usable??null},error};
 }
 async function reconcile(b,owner){
  const kinds=await rpc(b,'paperworld_luna_reconcile_diagnostics_v1',{p_owner:owner});
  if(!Array.isArray(kinds)||kinds.length>2||!kinds.every(kind=>KINDS.includes(kind)))throw Error('database_response_invalid');
  return kinds;
 }
 // One authenticated request and one ingest budget for both operations.
 // A1.4: with a contract mission, the database answers per kind from that mission's stored, attested contract:
 // 'run' (read and start a new run), 'read' (an existing report only, never a new run) or 'none' (refused).
 async function diagnostic(owner,kinds,b,missionId=null){
  const permission={};
  if(missionId){
   for(const kind of kinds){
    permission[kind]=await rpc(b,'paperworld_luna_diagnostic_permission_v1',{p_owner:owner,p_mission:missionId,p_kind:kind});
    if(!['run','read'].includes(permission[kind]))throw Error('capability_not_granted');
   }
  }
  const read=kind=>rpc(b,'paperworld_luna_diagnostic_report_v1',{p_owner:owner,p_kind:kind});
  async function missing(){
   const out=[];
   for(const kind of kinds)if((await read(kind))?.kind!==kind)out.push(kind);
   return out;
  }
  let needed=await missing(),ingestBusy=false;
  if(needed.length){
   // During a concurrent ingestion, leave the durable mission pending.
   let known;
   try{known=await gate(b,owner)}
   catch(e){if(e?.message!=='luna_rate_limited')throw e;ingestBusy=true}
   if(known)await ingest(owner,b,known,needed,1);
   needed=await missing();
  }
  const pending=await reconcile(b,owner);
  const statuses={};
  for(const kind of needed.filter(kind=>pending.includes(kind))){
   if(ingestBusy){statuses[kind]='pending';continue}
   // retrieval only: an existing report is read when it arrives; this request never starts a workflow run
   if(missionId&&permission[kind]!=='run'){statuses[kind]='not_permitted';continue}
   try{statuses[kind]=await requestDiagnostic(owner,kind,b,missionId)}
   catch(_){statuses[kind]='pending'} // ambiguous transport, let the pipeline settle it
  }
  return {state:needed.length?'pending':'verified',statuses};
 }
 // No fallback to a credential that is authorized only for report ingestion.
 async function requestDiagnostic(owner,kind,b,missionId=null){
  const file=Object.keys(WORKFLOWS).find(file=>WORKFLOWS[file].kind===kind);
  const args={p_owner:owner,p_kind:kind,...(missionId?{p_mission:missionId}:{})};
  const dispatchToken=env('PAPERWORLD_LUNA_DIAGNOSTIC_ACTIONS_TOKEN');
  if(typeof dispatchToken!=='string'||dispatchToken.length<20)return 'pending';
  const wf=await github(b,'/actions/workflows/'+file);
  if(!ID(wf?.id)||wf.path!=='.github/workflows/'+file||wf.state!=='active')throw Error('workflow_not_approved');
  const recent=await github(b,'/actions/workflows/'+file+'/runs?branch=main&per_page=10');
  if(!Array.isArray(recent?.workflow_runs))throw Error('workflow_runs_unavailable');
  if(recent.workflow_runs.some(run=>run?.status!=='completed'))return 'pending';
  // The claim immediately precedes the dispatch. For a contract mission it is v2: the database re-checks 'run'.
  const claim=missionId?await rpc(b,'paperworld_luna_diagnostic_claim_v2',args):await rpc(b,'paperworld_luna_diagnostic_claim_v1',args);
  if(claim==='not_permitted')return 'not_permitted';
  if(claim!=='claimed')return claim==='verified'?'verified':'pending';
  b.request();
  const response=await fetcher(API+'/repos/'+REPO+'/actions/workflows/'+file+'/dispatches',{
   method:'POST',redirect:'error',signal:b.timeout(LIMITS.requestMs),
   headers:{...ghHeaders(),Authorization:'Bearer '+dispatchToken,'Content-Type':'application/json'},
   body:JSON.stringify({ref:'main'})
  });
  return response?.status===204?'requested':'pending';
 }
 async function sameSecret(a,b){
  const [x,y]=await Promise.all([a,b].map(v=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))));
  const p=new Uint8Array(x),q=new Uint8Array(y);let d=0;for(let i=0;i<p.length;i++)d|=p[i]^q[i];return d===0;
 }
 async function handleScheduled(request,ownerId){
  // Independent off switch, checked before anything else on this entry.
  if(env('PAPERWORLD_LUNA_INGEST_CRON_OFF'))return respond(503,{error:'scheduled_ingest_off'});
  const secret=env('PAPERWORLD_DISPATCH_TRIGGER_SECRET');
  if(typeof secret!=='string'||secret.length<32)return respond(503,{error:'credentials_unavailable'});
  if(!await sameSecret(request.headers.get('authorization')||'','Bearer '+secret))return respond(401,{error:'unauthorized'});
  try{return respond(200,await scheduled(ownerId.toLowerCase()))}
  catch(e){return respond(503,{error:/^luna_[a-z_]{2,40}$/.test(e?.message||'')?e.message:'pipeline_unavailable'})}
 }
 async function handle(request){
  const origin=request.headers.get('origin')||'';
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:cors(origin)});
  if(request.method!=='POST')return respond(405,{error:'method_not_allowed'},origin);
  // Server-side owner authorization, fail closed: no configured owner, no ingestion.
  const ownerId=env('PAPERWORLD_OWNER_ID');
  if(typeof ownerId!=='string'||!UUID.test(ownerId))return respond(503,{error:'owner_not_configured'},origin);
  if(!dbKey()||!token())return respond(503,{error:'credentials_unavailable'},origin);
  let body;try{body=await request.json()}catch(_){return respond(400,{error:'invalid_request'},origin)}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['ingest','diagnostic'].includes(body.action))return respond(400,{error:'invalid_action'},origin);
  const keys=Object.keys(body);
  // L6.1 scheduled entry: trigger secret only, never a browser origin.
  if(body.action==='ingest'&&keys.length===2&&body.source==='schedule'){
   if(origin)return respond(403,{error:'origin_not_allowed'},origin);
   return handleScheduled(request,ownerId);
  }
  // A1.4: an optional missionId names the contract investigation the request serves; with the A1 contracts switch on
  // it is required, and the database decides per kind whether a report may be read or a run started.
  const missionId=body.action==='diagnostic'&&keys.length===3&&keys.includes('missionId')&&UUID.test(body.missionId||'')?
   body.missionId.toLowerCase():null;
  const requestDiagnostic=body.action==='diagnostic'&&(keys.length===2||missionId!==null)&&Array.isArray(body.kinds)&&
   body.kinds.length>=1&&body.kinds.length<=2&&new Set(body.kinds).size===body.kinds.length&&body.kinds.every(k=>KINDS.includes(k));
  if(body.action==='diagnostic'?!requestDiagnostic:keys.length!==1)return respond(400,{error:'invalid_action'},origin);
  // The trigger secret is never an owner session: refused here, without being sent anywhere.
  const trigger=env('PAPERWORLD_DISPATCH_TRIGGER_SECRET');
  if(typeof trigger==='string'&&trigger.length>=32&&await sameSecret(request.headers.get('authorization')||'','Bearer '+trigger))
   return respond(401,{error:'unauthorized'},origin);
  const b=budget();// ONE deadline from here on: session check, RPCs, GitHub, downloads
  let owner;try{owner=await ownerOf(b,request.headers.get('authorization')||'')}catch(_){owner=null}
  if(!owner)return respond(401,{error:'unauthorized'},origin);
  if(owner!==ownerId.toLowerCase())return respond(403,{error:'owner_only'},origin);
  if(requestDiagnostic){
   if(env('PAPERWORLD_LUNA_DIAGNOSTICS')!=='on')return respond(200,{state:'unavailable'},origin);
   if(env('PAPERWORLD_A1_CONTRACTS')==='on'&&!missionId)return respond(400,{error:'mission_required'},origin);
   try{return respond(200,await diagnostic(owner,body.kinds,b,missionId),origin)}
   catch(e){return e?.message==='capability_not_granted'?respond(403,{error:'capability_not_granted'},origin):
    respond(503,{error:'diagnostic_unavailable'},origin)}
  }
  // Rate limit BEFORE any GitHub request; the gate also lists the run attempts already stored.
  let known;
  try{known=await gate(b,owner)}catch(e){return e?.message==='luna_rate_limited'?respond(429,{error:'rate_limited'},origin):respond(503,{error:'ingest_unavailable'},origin)}
  try{return respond(200,await ingest(owner,b,known),origin)}catch(_){return respond(503,{error:'ingest_unavailable'},origin)}
 }
 return Object.freeze({handle,ingest,verifyRun,scheduled});
}
export {createLunaHealth,WORKFLOWS,LIMITS,EVENTS,KINDS,readCapped};
if(typeof Deno!=='undefined'&&typeof Deno.serve==='function')Deno.serve(createLunaHealth({environment:k=>Deno.env.get(k)}).handle);
