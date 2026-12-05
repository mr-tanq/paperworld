import {extractTrustedJson,validateAttestation} from './artifact.mjs';
import {protectedFile} from './luna-mode.mjs';
import {ENGINE_VIEWS} from './capability-registry.mjs';
/* GitHub operations for Paperworld Task Engine v1.
 * Pure dependency-injected adapter. No IO at import, no implicit retries.
 * The dispatcher MUST reserve a DB effect before createIssue/assign/dispatchVerify.
 * mergeVerified runs only when the owner enabled auto-merge and is idempotent by PR state.
 */
const HOST='https://api.github.com';
// A1.R1: the repositories this adapter may touch are DERIVED from the shared Capability Registry (the engine projects),
// never listed here; tests/fixtures/a1-r1-engine-lists.json pins them to the pre-migration values.
const PROJECTS=Object.freeze(Object.fromEntries(ENGINE_VIEWS.engineProjectIds.map(id=>
 [id,Object.freeze({repo:ENGINE_VIEWS.engineProjects[id].repository})])));
const escapeRe=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const LINKED_REPOS='(?:'+ENGINE_VIEWS.repositories.map(escapeRe).join('|')+')';
const SHA=/^[a-f0-9]{40}$/i;
const ISSUE_MARKER=/<!-- paperworld:([a-zA-Z0-9:_-]{8,160}) -->/;
const COPILOT=new Set(['Copilot','copilot-swe-agent[bot]']);
function getProject(id){if(!Object.hasOwn(PROJECTS,id))throw Error('project_not_allowed');return PROJECTS[id]}
function repoPath(projectId,resource){const repo=getProject(projectId).repo;
 if(typeof resource!=='string'||!resource.startsWith('/')||resource.includes('..')||
  resource.includes('://')||resource.includes('#')||resource.includes('\\'))
  throw Error('invalid_repo_resource');
 return '/repos/'+repo+resource;
}
function markerFor(effectKey){
 if(typeof effectKey!=='string'||!/^[a-zA-Z0-9:_-]{8,160}$/.test(effectKey))
  throw Error('invalid_effect_key');
 return '<!-- paperworld:'+effectKey+' -->';
}
function isCopilotAssigned(issue){return (issue?.assignees||[]).some(x=>COPILOT.has(x?.login))}
function linkedIssue(body,number){
 if(typeof body!=='string'||!Number.isSafeInteger(number)||number<1)return false;
 // '#1' must not match '#10', and only the exact repository is allowed.
 return new RegExp('(?:^|[^0-9])#'+number+'\\b').test(body)||
  new RegExp(LINKED_REPOS+'#'+number+'\\b').test(body);
}
function makeTaskGithub({fetcher=fetch,token}={}){
 if(typeof token!=='string'||token.length<20||typeof fetcher!=='function')
  throw Error('github_credential_unavailable');
 async function api(project,resource,{method='GET',body}={}){
  const path=repoPath(project,resource);
  const res=await fetcher(HOST+path,{
   method,redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',
    'Authorization':'Bearer '+token,'User-Agent':'paperworld-v1',
    ...(body===undefined?{}:{'Content-Type':'application/json'})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  if(!res?.ok)throw Error('github_http_'+(res?.status||0));
  if(res.status===204)return null;
  return res.json();
 }
 async function getIssue(project,issueNumber,effectKey){
  if(!Number.isSafeInteger(issueNumber)||issueNumber<1)throw Error('bad_issue_number');
  const issue=await api(project,'/issues/'+issueNumber);
  if(issue?.state!=='open'||typeof issue?.body!=='string'||issue.pull_request||
   !issue.body.includes(markerFor(effectKey)))throw Error('issue_effect_not_verified');
  return issue;
 }
 async function findExistingIssue(project,effectKey){
  const marker=markerFor(effectKey),found=[];
  // Never trust search hits alone. Each candidate is independently fetched.
  const issues=await api(project,'/issues?state=all&per_page=100');
  if(!Array.isArray(issues))throw Error('invalid_issue_list');
  for(const issue of issues){
   if(issue?.pull_request||!issue?.body?.includes(marker))continue;
   const n=issue.number;
   if(!Number.isSafeInteger(n)||n<1)continue;
   const exact=await api(project,'/issues/'+n);
   if(exact?.body?.includes(marker))found.push(exact);
  }
  if(found.length>1)throw Error('ambiguous_issue_identity');
  return found[0]||null;
 }
 async function createIssue(project,{effectKey,title,body}){
  const marker=markerFor(effectKey);
  if(typeof title!=='string'||title.length<1||title.length>120||
   typeof body!=='string'||body.length<1||body.length>5000)
   throw Error('invalid_task_brief');
  const existing=await findExistingIssue(project,effectKey);
  if(existing)return {state:'existing',issueNumber:existing.number,
   issueUrl:existing.html_url};
  // External POST is once only; caller tracks intent and uncertain response.
  try{
   const created=await api(project,'/issues',{method:'POST',body:{
    title,body:body+'\n\n'+marker
   }});
   if(!created?.number||!created?.html_url)throw Error('created_issue_response_missing');
   return {state:'created',issueNumber:created.number,issueUrl:created.html_url};
  }catch(_){return {state:'uncertain',reconcile:true};}
 }
 async function assignCopilot(project,{issueNumber,effectKey,base='main'}){
  const issue=await getIssue(project,issueNumber,effectKey);
  if(isCopilotAssigned(issue))return {state:'already_assigned',issueNumber};
  if(base!=='main')throw Error('untrusted_base_branch');
  try{
   const result=await api(project,'/issues/'+issueNumber+'/assignees',{
    method:'POST',body:{assignees:['copilot-swe-agent[bot]'],
     agent_assignment:{target_repo:getProject(project).repo,base_branch:'main',
      custom_instructions:'Follow repository instructions. Make a Draft PR; do not merge, deploy, edit workflows or expose secrets.'}}
   });
   if(isCopilotAssigned(result))return {state:'assigned',issueNumber};
   return {state:'uncertain',reconcile:true};
  }catch(_){return {state:'uncertain',reconcile:true};}
 }
 async function reconcileAssignment(project,{issueNumber,effectKey}){
  const issue=await getIssue(project,issueNumber,effectKey);
  return isCopilotAssigned(issue)?{state:'confirmed',issueNumber}:{state:'uncertain'};
 }
 async function findLinkedPr(project,{issueNumber,effectKey}){
  const issue=await getIssue(project,issueNumber,effectKey);
  if(!isCopilotAssigned(issue))throw Error('agent_assignment_unverified');
  // Link metadata is supporting evidence, not sufficient by itself.
  const timeline=await api(project,'/issues/'+issueNumber+'/timeline?per_page=100');
  if(!Array.isArray(timeline))throw Error('issue_timeline_unavailable');
  const candidates=new Set();
  for(const e of timeline){
   const n=e?.source?.issue?.number;
   if(e?.event==='cross-referenced'&&e.source?.issue?.pull_request&&
      Number.isSafeInteger(n))candidates.add(n);
  }
  const prs=[];
  for(const n of candidates){
   const p=await api(project,'/pulls/'+n);
   if(p?.state==='open'&&p?.draft===true&&p.base?.ref==='main'&&
      /^copilot\/[A-Za-z0-9._-]{1,120}$/.test(p.head?.ref||'')&&
      linkedIssue(p.body,issueNumber))prs.push(p);
  }
  if(prs.length>1)return {state:'ambiguous'};
  if(prs.length===0)return {state:'waiting'};
  return {state:'found',pr:prs[0]};
 }
 // Has the Copilot session on this PR finished? Observed on real PRs:
 // the timeline shows "Copilot started work" / "Copilot finished work", and
 // Copilot removes the "[WIP]" prefix from the title when it is done. The
 // caller still requires an unchanged head across two polls, and the trusted
 // verification + sha-guarded merge protect against any later push.
 async function agentFinished(project,prNumber){
  if(!Number.isSafeInteger(prNumber)||prNumber<1)throw Error('invalid_pr_number');
  let lastStart=-1,lastFinish=-1;
  try{
   const timeline=await api(project,'/issues/'+prNumber+'/timeline?per_page=100');
   if(Array.isArray(timeline))timeline.forEach((e,i)=>{
    const name=String(e?.event||'').toLowerCase();
    if(!name.includes('copilot'))return;
    if(/start/.test(name))lastStart=i;
    else if(/finish|complete|stopp?ed|end/.test(name))lastFinish=i;
   });
  }catch(_){}
  if(lastFinish>lastStart)return {finished:true,signal:'timeline'};
  const pr=await getPull(project,prNumber);
  const title=String(pr?.title||'').trim();
  if(title&&!/^\[\s*wip\s*\]/i.test(title)&&lastStart<0)return {finished:true,signal:'title'};
  return {finished:false,signal:null};
 }
 async function assertScopedChanges(project,prNumber,allowedPaths,maxFiles,protectedPaths=[]){
  const rows=await api(project,'/pulls/'+prNumber+'/files?per_page=100');
  if(!Array.isArray(rows)||rows.length<1||rows.length>maxFiles)
   throw Error('file_count_denied');
  const allowed=Array.isArray(allowedPaths)?allowedPaths:[];
  if(rows.some(f=>typeof f.filename!=='string'||f.filename.startsWith('.github/')||
    f.filename.startsWith('.paperworld/')||f.filename.startsWith('assets/')||
    f.filename.startsWith('addons/')||
    !allowed.some(p=>f.filename.startsWith(p))||
    // A0: files and directories the owner protected, with or without a trailing slash (shared pathCovers rule).
    (Array.isArray(protectedPaths)&&protectedFile(f.filename,protectedPaths))||
    !['added','modified'].includes(f.status)))
    throw Error('file_policy_denied');
  return rows.map(f=>f.filename);
 }
 async function changedFileCount(project,prNumber){
  const rows=await api(project,'/pulls/'+prNumber+'/files?per_page=100');
  if(!Array.isArray(rows))throw Error('pr_files_unavailable');
  return rows.length;
 }
 async function dispatchVerify(project,{missionId,headSha,requiredTests,workflow='paperworld-verify.yml'}){
  if(!/^[a-f0-9-]{36}$/i.test(missionId)||!SHA.test(headSha)||
   !Array.isArray(requiredTests)||requiredTests.length<1||requiredTests.length>10||
   workflow!=='paperworld-verify.yml')throw Error('unsafe_verification_request');
  try{
   const result=await api(project,'/actions/workflows/'+workflow+'/dispatches',{
    method:'POST',body:{ref:'main',return_run_details:true,
     inputs:{commit_sha:headSha,mission:missionId,
      required_tests:JSON.stringify(requiredTests)}}
   });
   const runId=result?.workflow_run_id||result?.id;
   if(!Number.isSafeInteger(runId)||runId<1)
    return {state:'uncertain',reconcile:true};
   return {state:'submitted',runId,headSha};
  }catch(_){return {state:'uncertain',reconcile:true};}
 }
 async function getVerifiedRun(project,{runId,headSha,mainSha,workflow='paperworld-verify.yml'}){
  if(!Number.isSafeInteger(runId)||runId<1||!SHA.test(headSha)||!SHA.test(mainSha)||
   workflow!=='paperworld-verify.yml')throw Error('invalid_run_provenance');
  const run=await api(project,'/actions/runs/'+runId);
  if(run?.event!=='workflow_dispatch'||run?.head_branch!=='main'||
    run?.head_sha!==mainSha||run?.run_attempt!==1||
    run?.path!=='.github/workflows/'+workflow||
    run?.status!=='completed'||run?.conclusion!=='success')
    throw Error('untrusted_workflow_run');
  return run;
 }
 async function getRun(project,runId){
  if(!Number.isSafeInteger(runId)||runId<1)throw Error('bad_run_id');
  return api(project,'/actions/runs/'+runId);
 }
 async function findDispatchedRun(project,{missionId,headSha,since}={}){
  if(!/^[a-f0-9-]{36}$/i.test(missionId||'')||!SHA.test(headSha||'')||
   !Number.isFinite(Date.parse(since||'')))throw Error('bad_run_reconcile_scope');
  const response=await api(project,
   '/actions/workflows/paperworld-verify.yml/runs?event=workflow_dispatch&per_page=100');
  const title='paperworld-verify '+headSha+' '+missionId;
  const candidates=(response?.workflow_runs||[]).filter(r=>
   r?.display_title===title&&r.event==='workflow_dispatch'&&
   r.head_branch==='main'&&r.path==='.github/workflows/paperworld-verify.yml'&&
   r.run_attempt===1&&Date.parse(r.created_at)>=Date.parse(since)-2000);
  if(candidates.length>1)return {state:'ambiguous'};
  if(candidates.length===0)return {state:'not_found'};
  const run=await getRun(project,candidates[0].id);
  if(run.event!=='workflow_dispatch'||run.display_title!==title||
   run.head_branch!=='main'||run.run_attempt!==1||
   !SHA.test(run.head_sha||''))return {state:'ambiguous'};
  return {state:'found',run};
 }
 async function getPull(project,number){
  if(!Number.isSafeInteger(number)||number<1)throw Error('invalid_pr_number');
  return api(project,'/pulls/'+number);
 }
 // Owner-enabled auto-merge of a VERIFIED head only. GitHub's own `sha` guard
 // refuses the merge if anything was pushed after verification, and branch
 // protection still applies. The pull request state is the source of truth,
 // so a lost response is re-read instead of retried blindly.
 async function graphql(query,variables){
  const res=await fetcher(HOST+'/graphql',{method:'POST',redirect:'error',
   signal:AbortSignal.timeout(12000),headers:{'Accept':'application/vnd.github+json',
    'Authorization':'Bearer '+token,'User-Agent':'paperworld-v1',
    'Content-Type':'application/json'},body:JSON.stringify({query,variables})});
  if(!res?.ok)throw Error('github_graphql_'+(res?.status||0));
  const data=await res.json();
  if(Array.isArray(data?.errors)&&data.errors.length)throw Error('github_graphql_refused');
  return data?.data;
 }
 async function mergeVerified(project,{prNumber,headSha,title}){
  if(!Number.isSafeInteger(prNumber)||prNumber<1||!SHA.test(headSha||'')||
   typeof title!=='string'||!title.trim()||title.length>120)throw Error('unsafe_merge_request');
  const merged=pr=>pr?.merged===true&&pr.head?.sha===headSha&&SHA.test(pr.merge_commit_sha||'')?
   {state:'merged',mergeSha:pr.merge_commit_sha}:null;
  const pr=await getPull(project,prNumber);
  const already=merged(pr);
  if(already)return already;
  if(pr?.state!=='open'||pr.head?.sha!==headSha||pr.base?.ref!=='main')
   return {state:'head_moved'};
  // main moved on and this PR now conflicts with it: say so plainly.
  if(pr.mergeable===false||pr.mergeable_state==='dirty')return {state:'blocked',reason:'merge_conflict'};
  if(pr.draft===true){
   if(!/^[A-Za-z0-9_=-]{4,120}$/.test(pr.node_id||''))return {state:'blocked',reason:'ready_for_review_refused'};
   try{
    await graphql('mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}',
     {id:pr.node_id});
   }catch(_){return {state:'blocked',reason:'ready_for_review_refused'}}
  }
  try{
   const r=await api(project,'/pulls/'+prNumber+'/merge',{method:'PUT',body:{
    sha:headSha,merge_method:'squash',commit_title:title.trim()+' (#'+prNumber+')'}});
   if(r?.merged===true&&SHA.test(r.sha||''))return {state:'merged',mergeSha:r.sha};
  }catch(_){}
  const latest=await getPull(project,prNumber);
  const after=merged(latest);
  return after||{state:'blocked',reason:latest?.mergeable===false||latest?.mergeable_state==='dirty'?
   'merge_conflict':'github_refused_merge'};
 }
 async function trustedMain(project,pinnedBlob){
  if(!/^[a-f0-9]{40}$/i.test(pinnedBlob))throw Error('invalid_workflow_pin');
  const ref=await api(project,'/git/ref/heads/main');
  const mainSha=ref?.object?.sha;
  if(!SHA.test(mainSha||''))throw Error('untrusted_main_sha');
  const content=await api(project,
   '/contents/.github/workflows/paperworld-verify.yml?ref='+mainSha);
  if(content?.sha!==pinnedBlob)throw Error('trusted_verifier_changed');
  return {mainSha,workflowBlob:content.sha};
 }
 async function readTrustedAttestation(project,{runId,headSha,mainSha,missionId,requiredTests}){
  const run=await getVerifiedRun(project,{runId,headSha,mainSha});
  if(!run||run.conclusion!=='success')throw Error('untrusted_verification_run');
  const a=await api(project,'/actions/runs/'+runId+'/artifacts?per_page=100');
  const matches=(a?.artifacts||[]).filter(x=>x.name==='paperworld-result'&&
   x.expired!==true&&x.workflow_run?.id===runId);
  if(matches.length!==1||!Number.isSafeInteger(matches[0].id))
   throw Error('trusted_artifact_missing');
  const base=HOST+repoPath(project,'/actions/artifacts/'+matches[0].id+'/zip');
  const tokenHeaders={'Accept':'application/vnd.github+json',
   'X-GitHub-Api-Version':'2026-03-10','Authorization':'Bearer '+token,
   'User-Agent':'paperworld-v1'};
  const redirect=await fetcher(base,{method:'GET',redirect:'manual',
    signal:AbortSignal.timeout(12000),headers:tokenHeaders});
  if(redirect?.status!==302&&redirect?.status!==301)
   throw Error('artifact_redirect_unavailable');
  const location=redirect.headers?.get('location');
  let u;
  try{u=new URL(location)}catch(_){throw Error('artifact_location_invalid')}
  if(u.protocol!=='https:'||
   !(u.hostname.endsWith('.githubusercontent.com')||
     u.hostname.endsWith('.blob.core.windows.net')||
     u.hostname.endsWith('.actions.githubusercontent.com')))
   throw Error('artifact_location_untrusted');
  const body=await fetcher(u.toString(),{method:'GET',redirect:'error',
    signal:AbortSignal.timeout(12000),headers:{}});
  if(!body?.ok)throw Error('artifact_download_failed');
  const archive=await body.arrayBuffer();
  const decoded=await extractTrustedJson(archive);
  return validateAttestation(decoded,{projectId:project,headSha,missionId,requiredTests});
 }
 return Object.freeze({getIssue,findExistingIssue,createIssue,getPull,getRun,findDispatchedRun,
  assignCopilot,reconcileAssignment,findLinkedPr,assertScopedChanges,
  dispatchVerify,getVerifiedRun,trustedMain,readTrustedAttestation,mergeVerified,agentFinished,changedFileCount});
}
export {makeTaskGithub,repoPath,linkedIssue,markerFor,PROJECTS};
