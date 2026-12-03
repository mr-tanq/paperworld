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
 *    merge commit); the REQUIRED CI = the project's trusted verifier only: the latest pull_request run of
 *    `.github/workflows/paperworld-verify.yml` for that exact head, its jobs, and the workflow file's blob
 *    at that head (the database pins the blob). Unrelated check runs are never read and never count;
 *    and for each offered report whether its commit contains the merge commit (compare API: identical
 *    or ahead, with the merge as merge base);
 *  - the database then re-derives everything it holds and RECORDS a stage in the append-only ledger
 *    (paperworld_luna_record_verification_v1). It never resolves a finding: only a newer trusted Luna
 *    report can, through the normal ingestion and the L9 resolution guard;
 *  - bounded: one deadline, a cap on GitHub requests, no redirects; responses carry codes only.
 * No merge, no deploy, no assignment, no notification, no AI, no write to GitHub. */
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLIC_KEY='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const API='https://api.github.com',REPO='mr-tanq/concerts';
const LIMITS=Object.freeze({budgetMs:25000,requestMs:8000,githubRequests:8,runs:30,jobs:100,reports:2});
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
// The trusted verifier's run for this PR: only runs of the pinned workflow file in mr-tanq/concerts.
// Prefers the latest pull_request run of the EXACT head; otherwise the latest such run of anything else
// (the database then refuses it as not the exact head). null when there is none.
function trustedRun(list,headSha){
 const all=Array.isArray(list?.workflow_runs)?list.workflow_runs:null;
 if(!all)throw Error('github_runs_unexpected');
 const ok=all.filter(r=>Number.isSafeInteger(r?.id)&&r.id>0&&r.path===WORKFLOW_PATH&&r.repository?.full_name===REPO&&SHA.test(r.head_sha||''));
 const exact=ok.filter(r=>r.head_sha===headSha&&r.event==='pull_request');
 const pick=(exact.length?exact:ok).sort((a,b)=>b.id-a.id)[0];
 return pick||null;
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
function ciFacts(run,jobs,blob){
 if(!run)return {workflow:WORKFLOW,workflowBlob:null,runId:null,runHeadSha:null,event:null,status:null,conclusion:null,
  jobs:{total:0,success:0,failed:0,pending:0,other:0}};
 return {workflow:WORKFLOW,workflowBlob:SHA.test(blob||'')?blob:null,runId:run.id,runHeadSha:run.head_sha,
  event:str(run.event),status:str(run.status),conclusion:str(run.conclusion),jobs};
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
  const run=trustedRun(await github(b,'/actions/workflows/'+WORKFLOW+'/runs?event=pull_request&head_sha='+pr.headSha+'&per_page='+LIMITS.runs),pr.headSha);
  let ci=ciFacts(null);
  if(run){
   const jobs=jobFacts(await github(b,'/actions/runs/'+run.id+'/jobs?per_page='+LIMITS.jobs),run.id);
   const file=await github(b,'/contents/'+WORKFLOW_PATH+'?ref='+pr.headSha);
   ci=ciFacts(run,jobs,file?.type==='file'&&file?.path===WORKFLOW_PATH?file.sha:null);
  }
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
export {createLunaVerify,LIMITS,pullFacts,trustedRun,jobFacts,ciFacts,contains};
if(typeof Deno!=='undefined'&&typeof Deno.serve==='function')Deno.serve(createLunaVerify({environment:k=>Deno.env.get(k)}).handle);
