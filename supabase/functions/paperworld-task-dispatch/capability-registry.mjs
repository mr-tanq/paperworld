// Shared Autonomy A1.1 — the shared, versioned Capability Registry.
//
// One reviewed source of truth for WHO (which Director) may be granted WHAT (which capability) on WHICH project.
// It is code, changed only through a reviewed PR: never data from a database, a model, a spec or the owner's text.
// Nothing here performs an action, makes a network call, reads a clock or calls a model.
//
// Derivation (no new facts are invented here):
//  - coding projects (repository, allowed paths, test ids, max files) are READ from projects.mjs, the dispatcher's
//    trusted project registry, so they cannot drift from what the Task Engine enforces today;
//  - the Directors, their roles and their UI projects mirror js/agents.js; private projects mirror
//    server/skills/skill-registry.cjs; the per-project legacy capabilities and the restricted actions mirror
//    server/v5-autonomous-policy.cjs; test paths mirror server/v5-task-spec.cjs. Parity tests
//    (tests/a1-capability-registry.test.cjs) fail if any of those sources and this registry diverge.
//
// `requiresProject`: the capability is implemented only for a Director with a Task Engine project.
// Capability status (what a contract may carry):
//  - implemented  an existing, tested code path performs it under the existing safeguards. Only these are executable.
//  - planned      the interface is defined (READ_ONLY_INTERFACES below) but nothing executes it. Never executable.
//  - unavailable  declared by a legacy policy, but no autonomous executor exists. Never executable.
// Effects:
//  - read        retrieves EXISTING evidence or files; changes nothing and starts nothing;
//  - trigger     starts a NEW run of a trusted, reviewed workflow (A1.2: kept apart from read, so retrieving a report
//                and starting a workflow are never the same grant); changes no repository and no application data;
//  - execute     runs the trusted verification workflow on a Developer head, no repository change;
//  - write       creates a branch or a draft pull request;
//  - restricted  merge, deploy, spend, …: NEVER part of an authority contract; governed by their own owner switches.
// Unknown capabilities, Directors and projects fail closed: every lookup returns a refusal, never a default.
import {REGISTRY as ENGINE_PROJECTS} from './projects.mjs';

export const REGISTRY_VERSION=2;
export const STATUSES=Object.freeze(['implemented','planned','unavailable']);
export const EFFECTS=Object.freeze(['read','trigger','execute','write','restricted']);
const ID=/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
const DIRECTOR_ID=/^[a-z][a-z0-9-]{1,40}$/;
function fail(code){const e=new Error(code);e.code=code;throw e}
const freeze=o=>Object.freeze(o);

// ---------------------------------------------------------------------------------------------------
// The capability catalogue. `enforcedBy` names the code that performs and bounds an implemented capability, so a
// reviewer can check the claim; `phase` names the roadmap stage that will implement a planned one.
const CATALOGUE=[
 // Coding engine (V5 Task Engine). Legacy ids, unchanged from v5-autonomous-policy.cjs.
 {id:'plan',requiresProject:true,status:'implemented',effect:'read',summary:'Plan a bounded Developer task spec (server-validated).',
  enforcedBy:'server/v5-task-planner.cjs, server/v5-task-spec.cjs, sql paperworld_v5_plan_task'},
 {id:'read_repo',requiresProject:true,status:'implemented',effect:'read',summary:'Read files of the project repository.',
  enforcedBy:'server/listening-repo-reader.cjs, server/pokemon-repo-reader.cjs'},
 {id:'write_branch',requiresProject:true,status:'implemented',effect:'write',summary:'A Developer session writes a branch inside allowed paths.',
  enforcedBy:'paperworld-task-dispatch (create_issue/start_agent), github.mjs assertScopedChanges'},
 {id:'run_tests',requiresProject:true,status:'implemented',effect:'execute',summary:'Run the trusted verification workflow on an exact head.',
  enforcedBy:'paperworld-task-dispatch (verify), github.mjs dispatchVerify/readTrustedAttestation'},
 {id:'draft_pr',requiresProject:true,status:'implemented',effect:'write',summary:'Open a draft pull request for review.',
  enforcedBy:'paperworld-task-dispatch (await_agent/verify/report)'},
 // Luna's read-only diagnostics (L18). A1.2 splits each into two capabilities: retrieving an EXISTING fresh,
 // digest-verified report, and TRIGGERING a new run of the trusted diagnostic workflow when none is fresh.
 ...['data_health','app_inspection'].flatMap(kind=>{
  const name=kind==='data_health'?'Data Health':'App Inspector';
  return [
   {id:'diagnostics.'+kind+'.read_report',requiresProject:true,status:'implemented',effect:'read',
    summary:'Retrieve the latest fresh, digest-verified '+name+' report (no new run).',
    enforcedBy:'sql paperworld_luna_diagnostic_report_v1; server/v5-matt-task-intake.cjs readyInvestigation'},
   {id:'diagnostics.'+kind+'.run',requiresProject:true,status:'implemented',effect:'trigger',
    summary:'Start a new run of the trusted '+name+' workflow (one claimed dispatch, rate-limited).',
    enforcedBy:'supabase/functions/paperworld-luna-health requestDiagnostic; sql paperworld_luna_diagnostic_claim_v1'}];
 }),
 // Bounded read-only GitHub Actions evidence (A2). Interface only: NOT executable until implemented and tested.
 {id:'github.actions.list_runs',requiresProject:true,status:'planned',effect:'read',phase:'A2',
  summary:'List recent workflow runs of the project repository (metadata only).'},
 {id:'github.actions.read_jobs',requiresProject:true,status:'planned',effect:'read',phase:'A2',
  summary:'Read the jobs and step conclusions of one workflow run.'},
 {id:'github.actions.read_logs',requiresProject:true,status:'planned',effect:'read',phase:'A2',
  summary:'Read a bounded, redacted excerpt of one job log.'},
 // Project discovery (Reflections benchmark). Bounded exploration of the WHOLE allowed repository tree replaces the
 // fixed per-category sample (README.md, package.json and one model file) that discovery requests get today (A2).
 {id:'repository.explore',requiresProject:true,status:'planned',effect:'read',phase:'A2',
  summary:'Explore the allowed repository tree: list, search and read selected files within fixed caps.'},
 // Durable multi-stage project coordination: one owner-approved project, several stages and missions over time (A3).
 {id:'project.coordinate',requiresProject:true,status:'planned',effect:'trigger',phase:'A3',
  summary:'Coordinate a multi-stage project: durable stages, owner checkpoints, follow-up missions.'},
 // Starting or re-running a GitHub workflow is a TRIGGER, never part of retrieving evidence. No executor and no
 // roadmap phase: it needs its own owner decision (credentials with actions:write, rate limits) before it is planned.
 {id:'github.actions.rerun',requiresProject:true,status:'unavailable',effect:'trigger',phase:'owner_decision',
  summary:'Re-run or dispatch a workflow of the project repository.'},
 // Non-coding Directors: declared by the legacy policy, no autonomous executor yet (F, formerly A4).
 {id:'draft_lyrics',status:'unavailable',effect:'read',phase:'F',summary:'Draft lyrics (today only in owner chat).'},
 {id:'draft_brief',status:'unavailable',effect:'read',phase:'F',summary:'Draft a song brief (today only in owner chat).'},
 {id:'draft_plan',status:'unavailable',effect:'read',phase:'F',summary:'Draft a training plan (today only in owner chat).'},
 {id:'research_public',status:'unavailable',effect:'read',phase:'F',summary:'Public research (no autonomous executor).'},
 // Restricted actions: never part of a contract. Mirrors RESTRICTED in server/v5-autonomous-policy.cjs.
 ...['merge','deploy','publish','send_email','send_message','external_health_data','paid_suno','purchase',
  'unlimited_ai','run_untrusted_code_with_secrets'].map(id=>({id,status:'unavailable',effect:'restricted',
  summary:'Outside the authority contract; governed by its own owner switch or not allowed.'}))
];
const CODING=['plan','read_repo','write_branch','run_tests','draft_pr'];
const ACTIONS_READ=['github.actions.list_runs','github.actions.read_jobs','github.actions.read_logs'];
const PROJECT=['repository.explore','project.coordinate'];
const DIAGNOSTICS=['diagnostics.data_health.read_report','diagnostics.data_health.run',
 'diagnostics.app_inspection.read_report','diagnostics.app_inspection.run'];

// ---------------------------------------------------------------------------------------------------
// The Directors. `project` is the engine project (null when the Director has no Task Engine project); `uiProject`
// is the village project of js/agents.js. Every Director is listed; only coding Directors have engine projects.
const DIRECTORS=[
 // routeGrantsWrites mirrors ownerAuthority() (A0): a Director or Matt route keeps Joey's standing pre-L18 hand-off
 // authorisation; Luna's conversation never codes. Changing it is an authority change and needs owner review.
 {id:'listening-director',role:'Luna',uiProject:'workshop',project:'listening',private:false,routeGrantsWrites:false,
  capabilities:[...CODING,...DIAGNOSTICS,...ACTIONS_READ,'github.actions.rerun',...PROJECT]},
 {id:'pokemon-director',role:'Joey',uiProject:'pokemon',project:'pokemon',private:false,routeGrantsWrites:true,
  capabilities:[...CODING,...ACTIONS_READ,'github.actions.rerun',...PROJECT]},
 {id:'studio-director',role:'Crow',uiProject:'studio',project:null,private:false,
  capabilities:['plan','draft_lyrics','draft_brief','research_public']},
 {id:'wellbeing-director',role:'Dave',uiProject:'wellbeing',project:null,private:true,
  capabilities:['plan','draft_plan','research_public']},
 {id:'shop-director',role:'James',uiProject:'shop',project:null,private:false,capabilities:[]},
 {id:'markets-director',role:'Mike',uiProject:'markets',project:null,private:true,capabilities:[]}
];
// The legacy policy (v5-autonomous-policy.cjs) keys the non-coding Directors by these project names.
const LEGACY_PROJECT=freeze({'studio-director':'studio','wellbeing-director':'wellbeing'});

// ---------------------------------------------------------------------------------------------------
// Build and check once, at load: a malformed registry is a startup error, never a silent default.
function build(){
 const caps={};
 for(const c of CATALOGUE){
  if(!ID.test(c.id)||Object.hasOwn(caps,c.id))fail('registry_capability_id:'+c.id);
  if(!STATUSES.includes(c.status)||!EFFECTS.includes(c.effect))fail('registry_capability_shape:'+c.id);
  if(c.effect==='restricted'&&c.status==='implemented')fail('registry_restricted_executable:'+c.id);
  if(c.status==='implemented'&&typeof c.enforcedBy!=='string')fail('registry_unenforced:'+c.id);
  caps[c.id]=freeze({id:c.id,status:c.status,effect:c.effect,summary:c.summary,
   requiresProject:c.requiresProject===true,
   ...(c.enforcedBy?{enforcedBy:c.enforcedBy}:{}),...(c.phase?{phase:c.phase}:{})});
 }
 const directors={},projects={};
 for(const d of DIRECTORS){
  if(!DIRECTOR_ID.test(d.id)||Object.hasOwn(directors,d.id))fail('registry_director_id:'+d.id);
  if(new Set(d.capabilities).size!==d.capabilities.length)fail('registry_director_duplicate:'+d.id);
  for(const c of d.capabilities){
   if(!Object.hasOwn(caps,c))fail('registry_director_unknown_capability:'+d.id+':'+c);
   if(caps[c].effect==='restricted')fail('registry_director_restricted:'+d.id+':'+c);
  }
  let engine=null;
  if(d.project!==null){
   const p=Object.hasOwn(ENGINE_PROJECTS,d.project)?ENGINE_PROJECTS[d.project]:null;
   if(!p||p.director!==d.id||Object.hasOwn(projects,d.project))fail('registry_project:'+d.id);
   engine=freeze({id:d.project,repository:p.repository,allowedPaths:freeze([...p.allowedPaths]),
    testIds:freeze([...p.testIds]),maxFiles:p.maxFiles});
   projects[d.project]=d.id;
  }
  // A Director that can write must have an engine project to bound the write.
  if(!engine&&d.capabilities.some(c=>['write','execute','trigger'].includes(caps[c].effect)))
   fail('registry_unbounded_write:'+d.id);
  if(d.routeGrantsWrites===true&&!engine)fail('registry_route_without_project:'+d.id);
  directors[d.id]=freeze({id:d.id,role:d.role,uiProject:d.uiProject,private:d.private,project:engine,
   routeGrantsWrites:d.routeGrantsWrites===true,
   capabilities:freeze([...d.capabilities])});
 }
 // Every engine project of the dispatcher belongs to exactly one registered Director.
 for(const id of Object.keys(ENGINE_PROJECTS))if(!Object.hasOwn(projects,id))fail('registry_orphan_project:'+id);
 return {caps:freeze(caps),directors:freeze(directors),projects:freeze(projects)};
}
const BUILT=build();

// ---------------------------------------------------------------------------------------------------
// Read API. Every unknown id is a refusal (null, false or an empty list), never a default.
export function capability(id){
 return typeof id==='string'&&Object.hasOwn(BUILT.caps,id)?BUILT.caps[id]:null;
}
export function director(id){
 return typeof id==='string'&&Object.hasOwn(BUILT.directors,id)?BUILT.directors[id]:null;
}
export function directorForProject(projectId){
 return typeof projectId==='string'&&Object.hasOwn(BUILT.projects,projectId)?director(BUILT.projects[projectId]):null;
}
export function directors(){return Object.keys(BUILT.directors)}
export function capabilities(){return Object.keys(BUILT.caps)}
export function legacyProject(directorId){
 const d=director(directorId);
 if(!d)return null;
 return d.project?d.project.id:(Object.hasOwn(LEGACY_PROJECT,d.id)?LEGACY_PROJECT[d.id]:null);
}
export function isExecutable(id){
 const c=capability(id);
 return !!c&&c.status==='implemented'&&c.effect!=='restricted';
}
// The deterministic capability check. It answers only whether the REGISTRY lets this Director hold this capability
// now. It never grants anything: an authority contract (authority-contract.mjs) must also carry it.
export function check(directorId,capabilityId){
 const c=capability(capabilityId);
 if(!c)return freeze({allowed:false,reason:'capability_unknown'});
 if(c.effect==='restricted')return freeze({allowed:false,reason:'capability_restricted'});
 const d=director(directorId);
 if(!d)return freeze({allowed:false,reason:'director_unknown'});
 if(!d.capabilities.includes(c.id))return freeze({allowed:false,reason:'capability_not_registered_for_director'});
 if(c.status==='planned')return freeze({allowed:false,reason:'capability_planned'});
 if(c.status!=='implemented')return freeze({allowed:false,reason:'capability_unavailable'});
 // Engine capabilities are implemented only for a Director with a Task Engine project (Crow's legacy 'plan' is not).
 if(c.requiresProject&&!d.project)return freeze({allowed:false,reason:'capability_unavailable_for_director'});
 return freeze({allowed:true,reason:'registered_and_implemented'});
}
// The executable capabilities of a Director, optionally limited to some effects.
export function executableFor(directorId,effects=EFFECTS){
 const d=director(directorId);
 if(!d)return freeze([]);
 return freeze(d.capabilities.filter(id=>check(d.id,id).allowed&&effects.includes(BUILT.caps[id].effect)));
}

// ---------------------------------------------------------------------------------------------------
// Interfaces for future bounded READ-ONLY capabilities (A2 evidence discovery). Defining an interface does NOT make a
// capability executable: `executor` stays null and isExecutable() is false until the capability is implemented,
// tested and its status changed to 'implemented' in a reviewed PR.
//
// Every request is normalised and bounded HERE, so the future executor receives only safe values:
//  - the repository is never an input: it comes from the Director's registry project;
//  - ids are positive integers; branches, URLs, hosts, paths and free text are never accepted;
//  - every result is capped (runs, jobs, bytes, lines) and stays untrusted evidence.
const POSITIVE=v=>Number.isSafeInteger(v)&&v>0;
const LIMITS=freeze({maxRuns:20,maxJobs:30,maxLogBytes:65536,maxLogLines:400,callsPerRequest:1});
const RUN_STATUSES=freeze(['completed','in_progress','queued','failure','success']);
function only(request,keys){
 if(!request||typeof request!=='object'||Array.isArray(request))fail('capability_request_invalid');
 for(const k of Object.keys(request))if(!keys.includes(k))fail('capability_request_field:'+k);
}
// Bounded repository exploration (A2, Reflections benchmark). Paths are relative and must lie inside the project's
// allowed paths or READ_ALSO; the reader returns at most maxFiles files and maxBytes in total.
const EXPLORE=freeze({maxFiles:40,maxBytesPerFile:20000,maxBytes:200000,maxEntries:2000,maxQueryLength:80});
const REL_PATH=/^(?!.*\.\.)(?!\/)[A-Za-z0-9_.\-/]{1,160}$/;
// Reading is wider than writing, but still fixed: the write-allowed paths plus the project's top-level documents.
const READ_ALSO=freeze(['README.md','package.json','index.html','docs/']);
const inside=(path,allowed)=>allowed.some(a=>{const p=a.replace(/\/+$/,'');return path===p||path.startsWith(p+'/')});
export const READ_ONLY_INTERFACES=freeze({
 'repository.explore':freeze({
  method:'GET',host:'api.github.com',resource:'/repos/{repository}/git/trees/{ref} and /repos/{repository}/contents/{path}',
  executor:null,
  // mode 'tree': list the allowed tree (entries capped); 'read': read up to maxFiles named files inside allowed paths;
  // 'search': a plain-text query over the listed tree's paths and the files already read (no code-search API).
  normalize(request={},project){
   only(request,['mode','paths','query']);
   if(!project||!Array.isArray(project.allowedPaths))fail('capability_request_project');
   if(!['tree','read','search'].includes(request.mode))fail('capability_request_mode');
   if(request.mode==='tree'){if(request.paths!==undefined||request.query!==undefined)fail('capability_request_shape');return freeze({mode:'tree'})}
   if(request.mode==='search'){
    if(request.paths!==undefined||typeof request.query!=='string'||!request.query.trim()||request.query.length>EXPLORE.maxQueryLength||
     /[\u0000-\u001f]/.test(request.query))fail('capability_request_query');
    return freeze({mode:'search',query:request.query.trim()});
   }
   if(request.query!==undefined||!Array.isArray(request.paths)||!request.paths.length||request.paths.length>EXPLORE.maxFiles||
    new Set(request.paths).size!==request.paths.length)fail('capability_request_paths');
   for(const path of request.paths)if(typeof path!=='string'||!REL_PATH.test(path)||!inside(path,[...project.allowedPaths,...READ_ALSO]))
    fail('capability_request_path');
   return freeze({mode:'read',paths:freeze([...request.paths].sort())});
  },
  result:freeze({fields:freeze(['path','sha','excerpt','truncated']),maxItems:EXPLORE.maxFiles,maxBytes:EXPLORE.maxBytes,
   maxBytesPerFile:EXPLORE.maxBytesPerFile,maxEntries:EXPLORE.maxEntries,trust:'untrusted_evidence'})
 }),
 'github.actions.list_runs':freeze({
  method:'GET',host:'api.github.com',resource:'/repos/{repository}/actions/runs',executor:null,
  normalize(request={}){
   only(request,['limit','status','workflowId']);
   const limit=request.limit===undefined?10:request.limit;
   if(!POSITIVE(limit)||limit>LIMITS.maxRuns)fail('capability_request_limit');
   if(request.status!==undefined&&!RUN_STATUSES.includes(request.status))fail('capability_request_status');
   if(request.workflowId!==undefined&&!POSITIVE(request.workflowId))fail('capability_request_workflow');
   return freeze({limit,...(request.status?{status:request.status}:{}),
    ...(request.workflowId?{workflowId:request.workflowId}:{})});
  },
  result:freeze({fields:freeze(['id','workflowId','name','event','status','conclusion','headSha','createdAt','htmlUrl']),
   maxItems:LIMITS.maxRuns,trust:'untrusted_evidence'})
 }),
 'github.actions.read_jobs':freeze({
  method:'GET',host:'api.github.com',resource:'/repos/{repository}/actions/runs/{runId}/jobs',executor:null,
  normalize(request={}){
   only(request,['runId']);
   if(!POSITIVE(request.runId))fail('capability_request_run');
   return freeze({runId:request.runId});
  },
  result:freeze({fields:freeze(['id','name','status','conclusion','steps','startedAt','completedAt']),
   maxItems:LIMITS.maxJobs,trust:'untrusted_evidence'})
 }),
 'github.actions.read_logs':freeze({
  method:'GET',host:'api.github.com',resource:'/repos/{repository}/actions/jobs/{jobId}/logs',executor:null,
  normalize(request={}){
   only(request,['jobId','maxBytes','tailLines']);
   if(!POSITIVE(request.jobId))fail('capability_request_job');
   const maxBytes=request.maxBytes===undefined?16384:request.maxBytes;
   const tailLines=request.tailLines===undefined?200:request.tailLines;
   if(!POSITIVE(maxBytes)||maxBytes>LIMITS.maxLogBytes)fail('capability_request_bytes');
   if(!POSITIVE(tailLines)||tailLines>LIMITS.maxLogLines)fail('capability_request_lines');
   return freeze({jobId:request.jobId,maxBytes,tailLines});
  },
  // Logs are redacted (tokens, secrets, e-mail addresses) before they reach a prompt or the database.
  result:freeze({fields:freeze(['jobId','excerpt','truncated','sha256']),redaction:'required',
   maxBytes:LIMITS.maxLogBytes,trust:'untrusted_evidence'})
 })
});
export const READ_ONLY_LIMITS=LIMITS;
export const EXPLORE_LIMITS=EXPLORE;
// Shape a future read-only call for a Director, without performing it. Fails closed for an unknown capability, a
// Director that does not hold it, a Director without an engine project, or a malformed request. A capability that
// is only planned is described ({executable:false}); it is never performed here or anywhere else.
export function describeReadOnlyCall(directorId,capabilityId,request){
 const c=capability(capabilityId);
 if(!c)fail('capability_unknown');
 if(!Object.hasOwn(READ_ONLY_INTERFACES,capabilityId)||c.effect!=='read')fail('capability_not_read_only_interface');
 const d=director(directorId);
 if(!d)fail('director_unknown');
 if(!d.capabilities.includes(capabilityId))fail('capability_not_registered_for_director');
 if(!d.project)fail('director_without_project');
 const i=READ_ONLY_INTERFACES[capabilityId];
 return freeze({capability:capabilityId,director:d.id,repository:d.project.repository,method:i.method,host:i.host,
  request:i.normalize(request,d.project),executable:isExecutable(capabilityId)&&typeof i.executor==='function'});
}
