/* Luna 2.0, L9 — paperworld-luna-verify: Trusted Verification of a finding's fix (no AI).
 * One entry only: the OWNER asks to verify one pull request for one finding:
 *   POST {"action":"verify","findingId":"<uuid>","prNumber":<n>}  with their own Supabase access token.
 * NOT deployed by its pull request; separate from paperworld-luna-health (the running pipeline is
 * untouched). DEPLOYMENT (later, after review): verify_jwt=false, authentication is done HERE, fail closed.
 *
 * What it proves, and what it never does:
 *  - owner only: PAPERWORLD_OWNER_ID must be configured and the verified session (/auth/v1/user) must be
 *    that user; the trigger secret is refused here without being sent on;
 *  - the database first (paperworld_luna_begin_verification_v1): rate limit, the finding is the owner's,
 *    Listening Mirror only (Friends Edition stays monitor-only), it has an L8 task, and WHICH trusted
 *    reports (and the commit each inspected) may serve as production evidence — all before GitHub;
 *  - GitHub, GET only, mr-tanq/concerts only: the pull request (merged? into main? its EXACT head and
 *    merge commit); the REQUIRED CI = the project's trusted verifier only, under the V5 Task Engine's
 *    contract (L11.1; paperworld-task-dispatch/github.mjs dispatchVerify/findDispatchedRun/getVerifiedRun
 *    and artifact.mjs): `paperworld-verify.yml` runs by workflow_dispatch on main, titled
 *    "paperworld-verify <tested sha> <mission>". The run's head_sha is the EXECUTION commit (main), never
 *    the tested commit. Exactly one such run for the PR's exact head (none = missing, several = ambiguous;
 *    nothing is ever dispatched); its jobs; the workflow blob AT THE EXECUTION commit (the database pins
 *    it); and, for a successful run, its single `paperworld-result` artifact, parsed and validated by the
 *    Task Engine's own extractTrustedJson + validateAttestation (project, exact tested commit, mission,
 *    every required test passed and executed). The database then checks the mission is the owner's and
 *    its required test ids are exactly the attested ones. Unrelated check runs are never read and never
 *    count; and for each offered report whether its commit contains the merge commit (compare API:
 *    identical or ahead, with the merge as merge base);
 *  - the database then re-derives everything it holds and RECORDS a stage in the append-only ledger
 *    (paperworld_luna_record_verification_v1). It never resolves a finding: only a newer trusted Luna
 *    report can, through the normal ingestion and the L9 resolution guard;
 *  - bounded: one deadline, a cap on GitHub requests, no redirects; responses carry codes only.
 * No merge, no deploy, no assignment, no notification, no AI, no write to GitHub. */
import {extractTrustedJson,validateAttestation} from '../paperworld-task-dispatch/artifact.mjs';
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLIC_KEY='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const API='https://api.github.com',REPO='mr-tanq/concerts';
const LIMITS=Object.freeze({budgetMs:25000,requestMs:8000,githubRequests:12,runs:100,jobs:100,reports:2,artifactBytes:1048576});
const PROJECT='listening';// the Task Engine's project id for mr-tanq/concerts (attested in the result artifact)
// where GitHub may redirect an artifact download (the same hosts the Task Engine accepts)
const ARTIFACT_HOSTS=['.githubusercontent.com','.blob.core.windows.net','.actions.githubusercontent.com'];
const WORKFLOW='paperworld-verify.yml',WORKFLOW_PATH='.github/workflows/'+WORKFLOW;
const ORIGINS=new Set(['https://mr-tanq.github.io']);
const SHA=/^[0-9a-f]{40}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(v)&&Number.isFinite(Date.parse(v));
// job / run conclusions: success counts; these fail; anything else (neutral, skipped, null, unknown) is `other`
const FAILED=new Set(['failure','cancelled','timed_out','action_required','startup_failure','stale']);
const cors=origin=>ORIGINS.has(origin)?{'access-control-allow-origin':origin,'vary':'origin',
 'access-control-allow-headers':'authorization, content-type, apikey','access-control-allow-methods':'POST, OPTIONS'}:{};
const respond=(status,body,origin='')=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store',...cors(origin)}});
const code=e=>{const m=String(e&&e.message||'');return /^[a-z][a-z0-9_]{2,60}$/.test(m)?m:'verify_error'};

// The facts of one pull request, exactly as the ledger takes them. Anything unexpected fails closed.
function pullFacts(pr,number){
 if(!pr||typeof pr!=='object'||pr.number!==number||pr.base?.repo?.full_name!==REPO||typeof pr.base?.ref!=='string'||
  !SHA.test(pr.head?.sha||''))throw Error('github_pull_unexpected');
 const merged=pr.merged===true;
 if(merged&&(!SHA.test(pr.merge_commit_sha||'')||!ISO(pr.merged_at)))throw Error('github_pull_unexpected');
 if(!merged&&!['open','closed'].includes(pr.state))throw Error('github_pull_unexpected');
 return {state:merged?'merged':pr.state,baseRef:pr.base.ref.slice(0,100),headSha:pr.head.sha,
  mergeCommitSha:merged?pr.merge_commit_sha:null,mergedAt:merged?new Date(Date.parse(pr.merged_at)).toISOString():null};
}
// The trusted verifier's run for this PR, found exactly as the Task Engine finds its own dispatched run
// (findDispatchedRun): workflow_dispatch on main, attempt 1, this workflow file in mr-tanq/concerts, titled
// "paperworld-verify <the PR's exact head> <mission uuid>". The run's head_sha is the EXECUTION commit and
// is never compared with the PR head. found (with the mission from the title) | missing | ambiguous.
const TITLE=/^paperworld-verify ([0-9a-f]{40}) ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
// A list answer is evidence only when it is COMPLETE: GitHub's total_count equals what this one page returned
// (and fits the page). A match on the first page of a longer or paginated list never proves uniqueness.
const complete=(list,key,max)=>Array.isArray(list?.[key])&&Number.isSafeInteger(list?.total_count)&&
 list.total_count===list[key].length&&list.total_count<=max;
function dispatchedRun(list,headSha){
 const all=Array.isArray(list?.workflow_runs)?list.workflow_runs:null;
 if(!all)throw Error('github_runs_unexpected');
 if(!complete(list,'workflow_runs',LIMITS.runs))return {state:'incomplete'};
 const hits=all.filter(r=>{const m=TITLE.exec(r?.display_title||'');return m&&m[1]===headSha&&Number.isSafeInteger(r.id)&&r.id>0&&
  r.event==='workflow_dispatch'&&r.head_branch==='main'&&r.path===WORKFLOW_PATH&&r.repository?.full_name===REPO&&
  r.run_attempt===1&&SHA.test(r.head_sha||'')});
 if(hits.length>1)return {state:'ambiguous'};
 if(!hits.length)return {state:'missing'};
 return {state:'found',id:hits[0].id};
}
// The run itself, re-read by id: the same identity again, or it is not this run (ambiguous).
function runIdentity(run,id,headSha){
 const m=TITLE.exec(run?.display_title||'');
 if(run?.id!==id||!m||m[1]!==headSha||run.event!=='workflow_dispatch'||run.head_branch!=='main'||run.path!==WORKFLOW_PATH||
  run.repository?.full_name!==REPO||!SHA.test(run.head_sha||'')||!Number.isSafeInteger(run.run_attempt))return null;
 return {id,missionId:m[2],testedSha:m[1],executionSha:run.head_sha,runAttempt:run.run_attempt};
}
const str=v=>typeof v==='string'?v.slice(0,60):null;
// Every job of that run. An incomplete list or a job of another run is never success.
function jobFacts(list,runId){
 const jobs=Array.isArray(list?.jobs)?list.jobs:null;
 const total=Number.isSafeInteger(list?.total_count)?list.total_count:-1;
 if(!jobs||total<0)throw Error('github_jobs_unexpected');
 const j={total:Math.min(total,9999),success:0,failed:0,pending:0,other:0};
 if(jobs.length!==total||total>LIMITS.jobs){j.other=j.total;return j}
 for(const x of jobs){
  if(x?.run_id!==runId)j.other++;
  else if(x.status!=='completed')j.pending++;
  else if(x.conclusion==='success')j.success++;
  else if(FAILED.has(x.conclusion))j.failed++;
  else j.other++;
 }
 return j;
}
// The CI evidence exactly as the ledger takes it.
const NO_JOBS=Object.freeze({total:0,success:0,failed:0,pending:0,other:0});
function ciFacts(discovery,run=null,{jobs=NO_JOBS,blob=null,attestation='not_read',requiredTests=[]}={}){
 const found=discovery==='found'&&run;
 return {workflow:WORKFLOW,discovery:found?'found':['ambiguous','incomplete'].includes(discovery)?discovery:'missing',runId:found?run.id:null,
  runAttempt:found?run.runAttempt:null,event:found?str(run.event):null,status:found?str(run.status):null,conclusion:found?str(run.conclusion):null,
  executionSha:found?run.executionSha:null,workflowBlob:found&&SHA.test(blob||'')?blob:null,
  testedSha:found?run.testedSha:null,missionId:found?run.missionId:null,
  attestation:found?attestation:'not_read',requiredTests:found&&attestation==='verified'?requiredTests:[],jobs:found?jobs:{...NO_JOBS}};
}
// Does `sha` (what a trusted report inspected) contain `merge`? Only identical/ahead with the merge as base.
function contains(cmp,merge){
 return (cmp?.status==='identical'||cmp?.status==='ahead')&&cmp?.merge_base_commit?.sha===merge&&cmp?.base_commit?.sha===merge;
}

function createLunaVerify({environment,fetcher=fetch,clock=Date.now}={}){
 const env=k=>environment?.(k);
 const token=()=>{const t=env('GITHUB_COPILOT_USER_TOKEN');return typeof t==='string'&&t.length>=20?t:null};
 function dbKey(){
  try{const m=JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default;if(typeof m==='string'&&m.startsWith('sb_secret_'))return m}catch(_){}
  const l=env('SUPABASE_SERVICE_ROLE_KEY');return typeof l==='string'&&l.length>20?l:null;
 }
 function budget(){
  const until=clock()+LIMITS.budgetMs;let requests=0;
  return {
   timeout(ms){const left=until-clock();if(left<=0)throw Error('time_budget_exhausted');return AbortSignal.timeout(Math.min(ms,left))},
   request(){if(++requests>LIMITS.githubRequests)throw Error('request_budget_exhausted')}
  };
 }
 // GitHub: GET only, mr-tanq/concerts only, no redirects followed.
 async function github(b,resource){
  if(typeof resource!=='string'||!resource.startsWith('/')||resource.split(/[/?]/).some(x=>x==='..'||x==='.')||resource.includes('://')||resource.includes('#'))
   throw Error('github_resource_denied');
  b.request();
  const r=await fetcher(API+'/repos/'+REPO+resource,{method:'GET',redirect:'error',signal:b.timeout(LIMITS.requestMs),
   headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'paperworld-luna-verify',Authorization:'Bearer '+token()}});
  if(!r?.ok)throw Error('github_http_'+(r?.status||0));
  return r.json();
 }
 // The download is read as a stream and stopped as soon as it passes the cap: an oversized artifact is never
 // buffered whole (a declared Content-Length over the cap is refused before reading anything).
 async function readCapped(res,max){
  const declared=Number(res.headers?.get?.('content-length'));
  if(Number.isFinite(declared)&&declared>max)throw Error('artifact_size_denied');
  const reader=res.body?.getReader?.();
  if(!reader)throw Error('artifact_download_failed');
  const parts=[];let n=0;
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   if(!(value instanceof Uint8Array))throw Error('artifact_download_failed');
   n+=value.byteLength;
   if(n>max){try{await reader.cancel()}catch(_){}throw Error('artifact_size_denied')}
   parts.push(value);
  }
  const out=new Uint8Array(n);let o=0;for(const p of parts){out.set(p,o);o+=p.byteLength}
  return out;
 }
 // The trusted result artifact of one run: exactly one live `paperworld-result` of THAT run, its download
 // redirected (never followed automatically) to a GitHub storage host and fetched WITHOUT the token.
 async function resultArtifact(b,runId){
  const list=await github(b,'/actions/runs/'+runId+'/artifacts?per_page=100');
  if(!complete(list,'artifacts',100))throw Error('artifact_list_incomplete');
  const hits=list.artifacts.filter(x=>x?.name==='paperworld-result'&&x.expired!==true&&x.workflow_run?.id===runId);
  if(hits.length!==1||!Number.isSafeInteger(hits[0].id)||hits[0].id<1)throw Error('trusted_artifact_missing');
  b.request();
  const r=await fetcher(API+'/repos/'+REPO+'/actions/artifacts/'+hits[0].id+'/zip',{method:'GET',redirect:'manual',signal:b.timeout(LIMITS.requestMs),
   headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'paperworld-luna-verify',Authorization:'Bearer '+token()}});
  if(r?.status!==302&&r?.status!==301)throw Error('artifact_redirect_unavailable');
  let u;try{u=new URL(r.headers?.get?.('location')||'')}catch(_){throw Error('artifact_location_invalid')}
  if(u.protocol!=='https:'||!ARTIFACT_HOSTS.some(h=>u.hostname.endsWith(h)))throw Error('artifact_location_untrusted');
  b.request();
  const body=await fetcher(u.toString(),{method:'GET',redirect:'error',signal:b.timeout(LIMITS.requestMs),headers:{}});
  if(!body?.ok)throw Error('artifact_download_failed');
  return extractTrustedJson(await readCapped(body,LIMITS.artifactBytes));
 }
 // The REQUIRED CI under the Task Engine's trusted contract. Missing or ambiguous evidence is reported as such
 // (the database records it as unverified); nothing is ever dispatched to obtain evidence.
 async function trustedCi(b,headSha){
  const found=dispatchedRun(await github(b,'/actions/workflows/'+WORKFLOW+'/runs?event=workflow_dispatch&branch=main&per_page='+LIMITS.runs),headSha);
  if(found.state!=='found')return ciFacts(found.state);
  const raw=await github(b,'/actions/runs/'+found.id);
  const id=runIdentity(raw,found.id,headSha);
  if(!id)return ciFacts('ambiguous');
  const run={...id,event:raw.event,status:raw.status,conclusion:raw.conclusion};
  const jobs=jobFacts(await github(b,'/actions/runs/'+id.id+'/attempts/'+id.runAttempt+'/jobs?per_page='+LIMITS.jobs),id.id);
  // the workflow that EXECUTED: its blob at the execution commit (main), not at the tested head
  const file=await github(b,'/contents/'+WORKFLOW_PATH+'?ref='+id.executionSha);
  const blob=file?.type==='file'&&file?.path===WORKFLOW_PATH?file.sha:null;
  if(raw.status!=='completed'||raw.conclusion!=='success')return ciFacts('found',run,{jobs,blob});
  let attestation='invalid',requiredTests=[];
  try{
   const report=await resultArtifact(b,id.id);
   // the attested ids are re-checked by the database against the mission's own required tests
   const ids=Array.isArray(report?.required_tests)?report.required_tests.map(t=>t?.id):[];
   const proof=validateAttestation(report,{projectId:PROJECT,headSha:id.testedSha,missionId:id.missionId,requiredTests:ids});
   if(proof?.verified===true&&proof.headSha===headSha&&proof.requiredTests.every(t=>/^[a-z0-9_.-]{1,60}$/.test(t))){
    attestation='verified';requiredTests=[...proof.requiredTests];
   }
  }catch(e){
   const c=code(e);
   if(['time_budget_exhausted','request_budget_exhausted'].includes(c))throw e;
   attestation=/^(github_http_|artifact_redirect|artifact_download|artifact_list_incomplete|trusted_artifact_missing)/.test(c)?'unavailable':'invalid';
  }
  return ciFacts('found',run,{jobs,blob,attestation,requiredTests});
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
 // The whole verification for one owner, one finding, one pull request.
 async function verify(owner,findingId,prNumber,b=budget()){
  const scope=await rpc(b,'paperworld_luna_begin_verification_v1',{p_owner:owner,p_finding:findingId});
  if(scope?.findingId!==findingId||scope?.repository!==REPO||!Array.isArray(scope.reports)||scope.reports.length>LIMITS.reports||
   !scope.reports.every(x=>UUID.test(x?.inspectionId||'')&&SHA.test(x?.sha||'')))throw Error('scope_unexpected');
  const pr=pullFacts(await github(b,'/pulls/'+prNumber),prNumber);
  const ci=await trustedCi(b,pr.headSha);
  const reports=[];
  if(pr.state==='merged'){
   for(const x of scope.reports){
    const cmp=await github(b,'/compare/'+pr.mergeCommitSha+'...'+x.sha);
    reports.push({inspectionId:x.inspectionId,sha:x.sha,containsMerge:contains(cmp,pr.mergeCommitSha)});
   }
  }
  const evidence={prNumber,state:pr.state,baseRef:pr.baseRef,headSha:pr.headSha,mergeCommitSha:pr.mergeCommitSha,mergedAt:pr.mergedAt,ci,reports};
  const rec=await rpc(b,'paperworld_luna_record_verification_v1',{p_owner:owner,p_finding:findingId,p_evidence:evidence});
  if(rec?.state!=='recorded'||typeof rec.stage!=='string'||typeof rec.reason!=='string')throw Error('record_unexpected');
  return {state:'recorded',stage:rec.stage,reason:rec.reason,findingStatus:rec.findingStatus,
   attribution:rec.attribution==='task_produced'?'task_produced':'owner_linked',
   evidenceKind:['deployed_commit','source_checkout'].includes(rec.evidenceKind)?rec.evidenceKind:null,
   pr:{number:prNumber,state:pr.state,headSha:pr.headSha,mergeCommitSha:pr.mergeCommitSha},ci};
 }
 async function sameSecret(a,c){
  const [x,y]=await Promise.all([a,c].map(v=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))));
  const p=new Uint8Array(x),q=new Uint8Array(y);let d=0;for(let i=0;i<p.length;i++)d|=p[i]^q[i];return d===0;
 }
 async function handle(request){
  const origin=request.headers.get('origin')||'';
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:cors(origin)});
  if(request.method!=='POST')return respond(405,{error:'method_not_allowed'},origin);
  const ownerId=env('PAPERWORLD_OWNER_ID');
  if(typeof ownerId!=='string'||!UUID.test(ownerId))return respond(503,{error:'owner_not_configured'},origin);
  if(!dbKey()||!token())return respond(503,{error:'credentials_unavailable'},origin);
  let body;try{body=await request.json()}catch(_){return respond(400,{error:'invalid_request'},origin)}
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==3||body.action!=='verify'||
   typeof body.findingId!=='string'||!UUID.test(body.findingId)||!Number.isSafeInteger(body.prNumber)||body.prNumber<1||body.prNumber>100000000)
   return respond(400,{error:'invalid_action'},origin);
  // The scheduled trigger secret is never an owner session: refused, and never sent anywhere.
  const trigger=env('PAPERWORLD_DISPATCH_TRIGGER_SECRET');
  if(typeof trigger==='string'&&trigger.length>=32&&await sameSecret(request.headers.get('authorization')||'','Bearer '+trigger))
   return respond(401,{error:'unauthorized'},origin);
  const b=budget();
  let owner;try{owner=await ownerOf(b,request.headers.get('authorization')||'')}catch(_){owner=null}
  if(!owner)return respond(401,{error:'unauthorized'},origin);
  if(owner!==ownerId.toLowerCase())return respond(403,{error:'owner_only'},origin);
  try{return respond(200,await verify(owner,body.findingId.toLowerCase(),body.prNumber,b),origin)}
  catch(e){
   const c=code(e);
   if(c==='luna_rate_limited')return respond(429,{error:'rate_limited'},origin);
   if(/^luna_/.test(c))return respond(409,{error:c},origin);
   if(c==='github_http_404')return respond(404,{error:'pull_request_not_found'},origin);
   return respond(503,{error:'verify_unavailable'},origin);
  }
 }
 return Object.freeze({handle,verify});
}
export {createLunaVerify,LIMITS,pullFacts,dispatchedRun,runIdentity,jobFacts,ciFacts,contains};
if(typeof Deno!=='undefined'&&typeof Deno.serve==='function')Deno.serve(createLunaVerify({environment:k=>Deno.env.get(k)}).handle);
