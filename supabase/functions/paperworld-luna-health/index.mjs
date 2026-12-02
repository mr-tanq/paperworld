/* Luna 2.0, L4 — paperworld-luna-health: store Luna's VERIFIED reports (no AI, no cron).
 * The owner (signed in, and equal to PAPERWORLD_OWNER_ID) asks for an ingestion:
 *   POST {"action":"ingest"}  with the owner's own Supabase access token.
 * For each APPROVED workflow (luna-data-health.yml -> data_health, luna-app-inspector.yml ->
 * app_inspection) it reads the latest successful runs from GitHub (GET only) and ingests a
 * run's report only when ALL of this is proven:
 *  - the workflow is the approved file of mr-tanq/paperworld and is active;
 *  - the run: that workflow id and path, branch main, event workflow_dispatch, completed with
 *    success, repository AND head repository mr-tanq/paperworld (no fork), and its commit is on
 *    main (GitHub compare: main is identical to or ahead of it);
 *  - exactly one, unexpired artifact with the approved name, of that run and commit, within the
 *    size limit, downloaded from a GitHub storage host, holding exactly the one approved file;
 *  - the report passes the SAME shared contract the producers use (contract.mjs, generated from
 *    server/project-knowledge), is of the workflow's kind, and was generated inside the run.
 * The database then enforces it again and decides (idempotency, ordering, findings) in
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
const LIMITS=Object.freeze({runs:5,artifactBytes:1048576,reportBytes:524288,clockSkewMs:120000});
const ORIGINS=new Set(['https://mr-tanq.github.io']);
const STORAGE_HOSTS=['.blob.core.windows.net','.actions.githubusercontent.com','.githubusercontent.com'];
const SHA=/^[0-9a-f]{40}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)&&Number.isFinite(Date.parse(v));
const cors=origin=>ORIGINS.has(origin)?{'access-control-allow-origin':origin,'vary':'origin',
 'access-control-allow-headers':'authorization, content-type, apikey','access-control-allow-methods':'POST, OPTIONS'}:{};
const respond=(status,body,origin='')=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store',...cors(origin)}});
const code=e=>{const m=String(e&&e.message||'error');return /^[a-z][a-z0-9_]{2,60}$/.test(m)?m:/^bad_report:[a-z_]{2,40}$/.test(m)?m.replace(':','_'):'ingest_error'};
async function sha256Hex(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('')}
function createLunaHealth({environment,fetcher=fetch,clock=Date.now}={}){
 const env=k=>environment?.(k);
 const token=()=>{const t=env('GITHUB_COPILOT_USER_TOKEN');return typeof t==='string'&&t.length>=20?t:null};
 function dbKey(){
  try{const m=JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default;if(typeof m==='string'&&m.startsWith('sb_secret_'))return m}catch(_){}
  const l=env('SUPABASE_SERVICE_ROLE_KEY');return typeof l==='string'&&l.length>20?l:null;
 }
 // GitHub: GET only, this repository only, no redirects followed.
 async function github(resource){
  if(typeof resource!=='string'||!resource.startsWith('/')||resource.split(/[/?]/).some(x=>x==='..'||x==='.')||resource.includes('://')||resource.includes('#'))throw Error('github_resource_denied');
  const r=await fetcher(API+'/repos/'+REPO+resource,{method:'GET',redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'paperworld-luna-health',Authorization:'Bearer '+token()}});
  if(!r?.ok)throw Error('github_http_'+(r?.status||0));
  return r.json();
 }
 async function download(artifactId){
  const r=await fetcher(API+'/repos/'+REPO+'/actions/artifacts/'+artifactId+'/zip',{method:'GET',redirect:'manual',signal:AbortSignal.timeout(12000),
   headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'paperworld-luna-health',Authorization:'Bearer '+token()}});
  if(r?.status!==302&&r?.status!==301)throw Error('artifact_redirect_unavailable');
  let u;try{u=new URL(r.headers.get('location'))}catch(_){throw Error('artifact_location_invalid')}
  if(u.protocol!=='https:'||u.username||u.password||u.port||!STORAGE_HOSTS.some(h=>u.hostname.endsWith(h)))throw Error('artifact_location_untrusted');
  // The storage URL is pre-signed: no credentials are sent to it.
  const b=await fetcher(u.toString(),{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{}});
  if(!b?.ok)throw Error('artifact_download_failed');
  const len=Number(b.headers?.get?.('content-length'));
  if(Number.isFinite(len)&&len>LIMITS.artifactBytes)throw Error('artifact_size_denied');
  const bytes=new Uint8Array(await b.arrayBuffer());
  if(bytes.byteLength>LIMITS.artifactBytes)throw Error('artifact_size_denied');
  return bytes;
 }
 async function ownerOf(auth){
  const t=typeof auth==='string'&&auth.startsWith('Bearer ')?auth.slice(7):'';
  if(t.length<20)return null;
  const r=await fetcher(BASE+'/auth/v1/user',{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),headers:{apikey:PUBLIC_KEY,Authorization:'Bearer '+t}}).catch(()=>null);
  if(!r?.ok)return null;const u=await r.json().catch(()=>null);
  return UUID.test(u?.id||'')?u.id:null;
 }
 async function ingestRpc(owner,meta,report){
  const key=dbKey();if(!key)throw Error('backend_credential_unavailable');
  const r=await fetcher(BASE+'/rest/v1/rpc/paperworld_luna_ingest_v1',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),Accept:'application/json','Content-Type':'application/json'},
   body:JSON.stringify({p_owner:owner,p_meta:meta,p_report:report})});
  if(!r?.ok){const e=await r?.json?.().catch(()=>null);const m=String(e?.message||'');throw Error(/^luna_[a-z_]{2,40}$/.test(m)?m:'database_rejected')}
  const out=await r.json();
  if(!out||!['applied','duplicate','stored_not_applied'].includes(out.state))throw Error('database_response_invalid');
  return out.state;
 }
 // The proofs for ONE run; returns {meta, report} or throws a code.
 async function verifyRun(file,spec,wf,run){
  if(!run||run.workflow_id!==wf.id||run.path!=='.github/workflows/'+file||run.head_branch!=='main'||run.event!=='workflow_dispatch'||
   run.status!=='completed'||run.conclusion!=='success'||run.repository?.full_name!==REPO||run.head_repository?.full_name!==REPO||
   !Number.isSafeInteger(run.id)||run.id<1||!Number.isSafeInteger(run.run_attempt)||run.run_attempt<1||!SHA.test(run.head_sha||'')||
   !ISO(run.run_started_at)||!ISO(run.updated_at))throw Error('run_identity_not_verified');
  const cmp=await github('/compare/'+run.head_sha+'...main');
  if(!['identical','ahead'].includes(cmp?.status)||cmp?.behind_by!==0)throw Error('run_commit_not_on_main');
  const list=await github('/actions/runs/'+run.id+'/artifacts?per_page=100');
  const arts=(list?.artifacts||[]).filter(a=>a?.name===spec.artifact);
  if(arts.length!==1)throw Error('artifact_missing_or_ambiguous');
  const a=arts[0];
  if(a.expired!==false||!Number.isSafeInteger(a.id)||a.id<1||a.workflow_run?.id!==run.id||a.workflow_run?.head_sha!==run.head_sha||
   !Number.isSafeInteger(a.size_in_bytes)||a.size_in_bytes<1||a.size_in_bytes>LIMITS.artifactBytes)throw Error('artifact_not_verified');
  const zip=await download(a.id);
  const bytes=await extractSingleMember(zip,{name:spec.member,maxArchive:LIMITS.artifactBytes,maxMember:LIMITS.reportBytes});
  let report;try{report=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch(_){throw Error('report_not_json')}
  validateReport(report);
  if(report.kind!==spec.kind)throw Error('report_kind_mismatch');
  const gen=Date.parse(report.generatedAt),from=Date.parse(run.run_started_at)-LIMITS.clockSkewMs,to=Date.parse(run.updated_at)+LIMITS.clockSkewMs;
  if(!(gen>=from&&gen<=to))throw Error('report_outside_run');
  if(gen>clock()+LIMITS.clockSkewMs)throw Error('report_in_future');
  const meta={workflow:file,repository:REPO,run_id:run.id,run_attempt:run.run_attempt,head_sha:run.head_sha,head_branch:'main',event:'workflow_dispatch',
   run_started_at:run.run_started_at,run_updated_at:run.updated_at,artifact_id:a.id,artifact_bytes:zip.byteLength,report_bytes:bytes.byteLength,
   report_sha256:await sha256Hex(bytes)};
  return {meta,report};
 }
 async function ingest(owner){
  const results=[];
  for(const [file,spec] of Object.entries(WORKFLOWS)){
   let wf,runs;
   try{
    wf=await github('/actions/workflows/'+file);
    if(!Number.isSafeInteger(wf?.id)||wf.path!=='.github/workflows/'+file||wf.state!=='active')throw Error('workflow_not_approved');
    const list=await github('/actions/workflows/'+file+'/runs?branch=main&event=workflow_dispatch&status=success&per_page='+LIMITS.runs);
    runs=(Array.isArray(list?.workflow_runs)?list.workflow_runs:[]).slice(0,LIMITS.runs);
   }catch(e){results.push({workflow:file,state:'rejected',error:code(e)});continue}
   // Oldest first, so the history keeps its order; the database still refuses older-over-newer.
   runs.sort((x,y)=>Date.parse(x?.run_started_at)-Date.parse(y?.run_started_at));
   for(const run of runs){
    const runId=Number.isSafeInteger(run?.id)?run.id:null;
    try{const {meta,report}=await verifyRun(file,spec,wf,run);results.push({workflow:file,runId,state:await ingestRpc(owner,meta,report)})}
    catch(e){results.push({workflow:file,runId,state:'rejected',error:code(e)})}
   }
  }
  return {state:'done',results};
 }
 async function handle(request){
  const origin=request.headers.get('origin')||'';
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:cors(origin)});
  if(request.method!=='POST')return respond(405,{error:'method_not_allowed'},origin);
  const ownerId=env('PAPERWORLD_OWNER_ID');
  if(!UUID.test(ownerId||''))return respond(503,{error:'owner_not_configured'},origin);
  if(!dbKey()||!token())return respond(503,{error:'credentials_unavailable'},origin);
  let body;try{body=await request.json()}catch(_){return respond(400,{error:'invalid_request'},origin)}
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||body.action!=='ingest')return respond(400,{error:'invalid_action'},origin);
  const owner=await ownerOf(request.headers.get('authorization')||'');
  if(!owner)return respond(401,{error:'unauthorized'},origin);
  if(owner.toLowerCase()!==ownerId.toLowerCase())return respond(403,{error:'owner_only'},origin);
  try{return respond(200,await ingest(owner),origin)}catch(_){return respond(503,{error:'ingest_unavailable'},origin)}
 }
 return Object.freeze({handle,ingest,verifyRun});
}
export {createLunaHealth,WORKFLOWS,LIMITS};
if(typeof Deno!=='undefined'&&typeof Deno.serve==='function')Deno.serve(createLunaHealth({environment:k=>Deno.env.get(k)}).handle);
