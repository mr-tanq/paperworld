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
//    server/skills/skill-registry.cjs. Parity tests (tests/a1-capability-registry.test.cjs) fail if they diverge.
//  - A1.R1: the engine project lists flow the OTHER way: the per-project policy and restricted actions
//    (server/v5-autonomous-policy.cjs), the task-spec registry (server/v5-task-spec.cjs), github.mjs's repositories,
//    the mission API redo and Director maps, the dispatcher sweep and the routine reading are DERIVED from ENGINE_VIEWS
//    below. tests/a1-r1-registry-consumers.test.cjs pins them to their pre-migration values, and the Director-id
//    literal ratchet (scripts/director-literal-ratchet.cjs) stops new copies.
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
 {id:'listening-director',role:'Luna',uiProject:'workshop',project:'listening',private:false,
  chat:{direct:{name:'Luna',project:'Listening Mirror'},
  matt:{order:0,auto:true,consult:true,profile:{
  name:'Listening Mirror Director',project:'Listening Mirror',
  domain:'The Listening Mirror app (concert discovery and recommendations, listening data, setlists, '+
   'tickets, its UI and data workflows) and the separate, monitor-only Friends Edition. '+
   'No repository, web or live production access and no execution.',
  reportsTo:'matt'
 },routeLines:[
 'listening-director = the concert-going application: live shows, festival decisions,',
 'rejected festival revisits after lineup changes, setlists, tickets, event images,',
 'music discovery and personal listening recommendations.',
  ],worker:'listening-developer'},snapshot:{article:"Η",aliases:"luna|listening|ticket|συναυλι"}},
  routeGrantsWrites:false,
  browser:{proposals:true,skillsWeek:true},
  tables:['paperworld_skill_runs_v1','paperworld_skill_analysis_v1','paperworld_skill_proposals_v1','paperworld_skill_evolution_v1'],
  capabilities:[...CODING,...DIAGNOSTICS,...ACTIONS_READ,'github.actions.rerun',...PROJECT]},
 {id:'pokemon-director',role:'Joey',uiProject:'pokemon',project:'pokemon',private:false,
  chat:{direct:{name:'Joey',project:'Pokémon Echoes'},
  matt:{order:2,auto:true,consult:true,profile:{
  name:'Pokémon Echoes Director',project:'Pokémon Echoes',
  domain:'Godot 4 Android 2D pixel RPG, map, character sprites, narrative, '+
   'battle prototypes and design decisions. No source access or changes.',
  reportsTo:'matt'
 },routeLines:[
 'pokemon-director = developing the Pokémon Echoes game, characters, maps,',
 'story, battles, Godot engine and pixel-art workflows.',
  ],worker:'pokemon-developer'},snapshot:{article:"Ο",aliases:"joey|pokemon|ποκεμον"}},
  routeGrantsWrites:true,
  browser:{proposals:true,skillsWeek:true},
  tables:['paperworld_skill_runs_v1','paperworld_skill_analysis_v1','paperworld_skill_proposals_v1','paperworld_skill_evolution_v1'],
  capabilities:[...CODING,...ACTIONS_READ,'github.actions.rerun',...PROJECT]},
 {id:'studio-director',role:'Crow',uiProject:'studio',project:null,private:false,
  chat:{direct:{name:'Crow',project:'The Lost Wanderer'},
  matt:{order:1,auto:true,consult:true,profile:{
  name:'The Lost Wanderer Director',project:'The Lost Wanderer',
  domain:'The Lost Wanderer musical history, album timelines, artistic direction, '+
   'songwriting, visual identity and unreleased concepts. Clearly distinguish '+
   'older drafts from released or approved canon. No catalog or file access.',
  reportsTo:'matt'
 },routeLines:[
 'studio-director = composing, recording, lyrics, album history, artwork,',
 'sound direction and production of the original music project The Lost Wanderer.',
  ]},snapshot:{article:"Ο",aliases:"crow|wanderer|τραγουδ|μουσικ"}},
  browser:{proposals:true,skillsWeek:true},
  tables:['paperworld_skill_runs_v1','paperworld_skill_analysis_v1','paperworld_skill_proposals_v1','paperworld_skill_evolution_v1'],
  capabilities:['plan','draft_lyrics','draft_brief','research_public']},
 {id:'wellbeing-director',role:'Dave',uiProject:'wellbeing',project:null,private:true,
  chat:{direct:{name:'Wellbeing Director',project:'Wellbeing'},
  matt:{order:3,auto:false,consult:false,profile:{
  name:'Wellbeing Director',project:'Wellbeing',
  domain:'Careful discussion of user-approved wellness history and exercise '+
   'preferences; not a medical professional, avoid diagnosis or unsafe '+
   'prescriptions. Treat all personal context as sensitive and never share with '+
   'other projects, Matt routing or Workers.',
  reportsTo:'matt'
 },consent:'wellbeing'},snapshot:{article:"Ο",aliases:"dave|wellbeing|υγεια|ασκησ"}},
  browser:{proposals:true,mattNotifications:true},
  tables:['paperworld_skill_runs_v1'],
  capabilities:['plan','draft_plan','research_public']},
 {id:'shop-director',role:'James',uiProject:'shop',project:null,private:false,
  chat:{direct:{name:'James',project:'Digital Shop'}},
  browser:{proposals:true,mattNotifications:true,skillsWeek:true},
  tables:['paperworld_skill_runs_v1','paperworld_skill_analysis_v1','paperworld_skill_proposals_v1','paperworld_skill_evolution_v1'],
  capabilities:[]},
 {id:'markets-director',role:'Mike',uiProject:'markets',project:null,private:true,
  chat:{direct:{name:'Mike',project:'Markets'}},
  browser:{mattNotifications:true},
  tables:['paperworld_skill_runs_v1'],
  capabilities:[]}
];
// The legacy policy (v5-autonomous-policy.cjs) keys the non-coding Directors by these project names.
const LEGACY_PROJECT=freeze({'studio-director':'studio','wellbeing-director':'wellbeing'});

// ---------------------------------------------------------------------------------------------------
// Build and check once, at load: a malformed registry is a startup error, never a silent default. build() is pure: it
// reads only its arguments (A1.R1: so a proposed Director and engine project, such as Alex-lite's, can be validated
// and its derived engine lists inspected in a test, without registering it here).
function build({catalogue=CATALOGUE,directorList=DIRECTORS,engineProjects=ENGINE_PROJECTS,legacyProjects=LEGACY_PROJECT}={}){
 const caps={};
 for(const c of catalogue){
  if(!ID.test(c.id)||Object.hasOwn(caps,c.id))fail('registry_capability_id:'+c.id);
  if(!STATUSES.includes(c.status)||!EFFECTS.includes(c.effect))fail('registry_capability_shape:'+c.id);
  if(c.effect==='restricted'&&c.status==='implemented')fail('registry_restricted_executable:'+c.id);
  if(c.status==='implemented'&&typeof c.enforcedBy!=='string')fail('registry_unenforced:'+c.id);
  caps[c.id]=freeze({id:c.id,status:c.status,effect:c.effect,summary:c.summary,
   requiresProject:c.requiresProject===true,
   ...(c.enforcedBy?{enforcedBy:c.enforcedBy}:{}),...(c.phase?{phase:c.phase}:{})});
 }
 const directors={},projects={},engine={};
 for(const d of directorList){
  if(!DIRECTOR_ID.test(d.id)||Object.hasOwn(directors,d.id))fail('registry_director_id:'+d.id);
  if(new Set(d.capabilities).size!==d.capabilities.length)fail('registry_director_duplicate:'+d.id);
  for(const c of d.capabilities){
   if(!Object.hasOwn(caps,c))fail('registry_director_unknown_capability:'+d.id+':'+c);
   if(caps[c].effect==='restricted')fail('registry_director_restricted:'+d.id+':'+c);
  }
  let project=null;
  if(d.project!==null){
   const p=Object.hasOwn(engineProjects,d.project)?engineProjects[d.project]:null;
   if(!p||p.director!==d.id||Object.hasOwn(projects,d.project))fail('registry_project:'+d.id);
   // A1.R1: the full engine project as every consumer reads it; test paths must lie inside the allowed paths
   const testPaths=Array.isArray(p.testPaths)?p.testPaths:[];
   if(!Array.isArray(p.allowedPaths)||!p.allowedPaths.length||!Array.isArray(p.testIds)||!p.testIds.length||
    !Number.isSafeInteger(p.maxFiles)||p.maxFiles<1||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(p.repository||'')||
    !testPaths.every(t=>p.allowedPaths.includes(t)))fail('registry_project_shape:'+d.project);
   project=freeze({id:d.project,repository:p.repository,allowedPaths:freeze([...p.allowedPaths]),
    testIds:freeze([...p.testIds]),maxFiles:p.maxFiles});
   engine[d.project]=freeze({id:d.project,director:d.id,repository:p.repository,allowedPaths:project.allowedPaths,
    testIds:project.testIds,testPaths:freeze([...testPaths]),maxFiles:p.maxFiles});
   projects[d.project]=d.id;
  }
  // A Director that can write must have an engine project to bound the write.
  if(!project&&d.capabilities.some(c=>['write','execute','trigger'].includes(caps[c].effect)))
   fail('registry_unbounded_write:'+d.id);
  if(d.routeGrantsWrites===true&&!project)fail('registry_route_without_project:'+d.id);
  directors[d.id]=freeze({id:d.id,role:d.role,uiProject:d.uiProject,private:d.private,project,
   routeGrantsWrites:d.routeGrantsWrites===true,
   capabilities:freeze([...d.capabilities])});
 }
 // Every engine project of the dispatcher belongs to exactly one registered Director.
 for(const id of Object.keys(engineProjects))if(!Object.hasOwn(projects,id))fail('registry_orphan_project:'+id);
 for(const [id,project] of Object.entries(legacyProjects))
  if(!Object.hasOwn(directors,id)||directors[id].project||Object.hasOwn(projects,project))fail('registry_legacy_project:'+id);
 return {caps:freeze(caps),directors:freeze(directors),projects:freeze(projects),engine:freeze(engine),
  legacy:freeze({...legacyProjects}),views:engineViews(caps,directors,engine,legacyProjects),
  chatViews:chatViews(directorList,directors,legacyProjects)};
}
function buildAll(args){
 const b=build(args);
 const list=args?.directorList||DIRECTORS;
 return {...b,browserViews:browserViews(list,b.directors,b.chatViews),tableMembers:tableMembers(list,b.directors)};
}
// A1.R5: database tables whose Director column is a foreign key to an explicit, per-table membership list (generated
// into SQL by scripts/capability-registry-sql.cjs). A Director joins a table only by naming it in `tables`: registration
// alone adds it to no table, so a new Director never widens what an existing table accepts. One table per reviewed PR.
// One entry per migrated table (A1.R5 skill runs, A1.R6 skill analysis, A1.R7 skill proposals, A1.R8 skill evolution
// history); a Director joins a table only by listing it, and a listing is membership only: it grants no approval, gate,
// skill modification or execution authority.
export const MEMBERSHIP_TABLES=freeze(['paperworld_skill_runs_v1','paperworld_skill_analysis_v1','paperworld_skill_proposals_v1',
 'paperworld_skill_evolution_v1']);
function tableMembers(definitions,directors){
 const out=Object.fromEntries(MEMBERSHIP_TABLES.map(t=>[t,[]]));
 for(const raw of definitions){
  const t=raw.tables;
  if(t===undefined)continue;
  if(!Array.isArray(t)||!t.length||new Set(t).size!==t.length||!t.every(x=>typeof x==='string'&&MEMBERSHIP_TABLES.includes(x))||
   !Object.hasOwn(directors,raw.id))fail('registry_tables_shape:'+raw.id);
  for(const x of t)out[x].push(raw.id);
 }
 return freeze(Object.fromEntries(Object.entries(out).map(([k,v])=>[k,freeze(v)])));
}

// A1.R1 — the engine project lists, derived ONCE from the registry. Every former copy reads these views:
//  engineProjectIds     the Task Engine projects, in registry order (mission API redo, dispatcher sweep, routines)
//  engineProjects       repository, Director, allowed paths, test ids, test paths, file limit (v5-task-spec.cjs, github.mjs)
//  policyProjects       the legacy per-project policy (v5-autonomous-policy.cjs): every Director with a legacy project;
//                       `allowed` is its un-namespaced, non-restricted capabilities; output draft_pr for an engine
//                       project, private_draft otherwise
//  restricted           the restricted actions, in catalogue order
//  repositories         the engine repositories (github.mjs linkedIssue)
function engineViews(caps,directors,engine,legacyProjects){
 const policy={};
 for(const d of Object.values(directors)){
  const id=d.project?d.project.id:(Object.hasOwn(legacyProjects,d.id)?legacyProjects[d.id]:null);
  if(!id)continue;
  policy[id]=freeze({director:d.id,role:d.role,output:d.project?'draft_pr':'private_draft',
   allowed:freeze(d.capabilities.filter(c=>!c.includes('.')&&caps[c].effect!=='restricted')),
   repository:d.project?d.project.repository:null});
 }
 const ids=freeze(Object.keys(engine));
 return freeze({engineProjectIds:ids,engineProjects:engine,policyProjects:freeze(policy),
  restricted:freeze(Object.values(caps).filter(c=>c.effect==='restricted').map(c=>c.id)),
  repositories:freeze(ids.map(id=>engine[id].repository))});
}
// A1.R3: opt-in chat surfaces, separate from executable capabilities and SQL authority records.
// A Director registration alone never enables any chat surface.
function chatViews(definitions,directors,legacyProjects){
 const directProfiles={},memoryProjects={},delegationProfiles={},workerByDirector={},snapshotByProject={};
 const matt=[],orders=new Set(),uiProjects=new Set(),workers=new Set();
 const fields=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&
  (Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null)&&Object.keys(x).every(k=>keys.includes(k));
 const label=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
 const coding=['plan','read_repo','write_branch','run_tests','draft_pr'];
 for(const raw of definitions){
  const d=directors[raw.id],c=raw.chat;
  if(c===undefined)continue;
  const reject=()=>fail('registry_chat_shape:'+d.id);
  if(!fields(c,['direct','matt','snapshot'])||typeof d.private!=='boolean'||!fields(c.direct,['name','project'])||
   !label(c.direct.name)||!label(c.direct.project)||typeof d.uiProject!=='string'||
   !/^[a-z][a-z0-9_-]{1,63}$/.test(d.uiProject)||uiProjects.has(d.uiProject))reject();
  uiProjects.add(d.uiProject);
  directProfiles[d.id]=freeze({name:c.direct.name,project:c.direct.project});
  memoryProjects[d.id]=d.uiProject;
  if(c.matt!==undefined){
   const m=c.matt;
   if(!fields(m,['order','auto','consult','profile','routeLines','worker','consent'])||
    !Number.isSafeInteger(m.order)||m.order<0||m.order>100||orders.has(m.order)||
    typeof m.auto!=='boolean'||typeof m.consult!=='boolean'||
    !fields(m.profile,['name','project','domain','reportsTo'])||!label(m.profile.name)||!label(m.profile.project)||
    typeof m.profile.domain!=='string'||!m.profile.domain.trim()||m.profile.domain.length>1200||m.profile.reportsTo!=='matt')reject();
   // Only the existing separately consented wellbeing route is supported for a private Director.
   if(d.private?(m.auto||m.consult||m.worker!==undefined||m.routeLines!==undefined||
      m.consent!=='wellbeing'||legacyProjects[d.id]!=='wellbeing'):m.consent!==undefined)reject();
   if(m.consult&&!m.auto)reject();
   if(m.auto){
    if(!Array.isArray(m.routeLines)||!m.routeLines.length||m.routeLines.length>12||
     m.routeLines.some(x=>!label(x))||!m.routeLines[0].startsWith(d.id+' = '))reject();
   }else if(m.routeLines!==undefined)reject();
   if(m.worker!==undefined){
    if(!m.auto||!d.project||typeof m.worker!=='string'||!/^[a-z][a-z0-9-]+-developer$/.test(m.worker)||
     workers.has(m.worker)||!coding.every(x=>d.capabilities.includes(x)))reject();
    workers.add(m.worker);workerByDirector[d.id]=m.worker;
   }
   orders.add(m.order);
   matt.push({id:d.id,private:d.private,auto:m.auto,consult:m.consult,order:m.order,
    profile:freeze({...m.profile}),routeLines:freeze([...(m.routeLines||[])])});
  }
  if(c.snapshot!==undefined){
   const p=d.project?.id||(Object.hasOwn(legacyProjects,d.id)?legacyProjects[d.id]:null),v=c.snapshot;
   if(typeof p!=='string'||!/^[a-z][a-z0-9_-]{1,63}$/.test(p)||Object.hasOwn(snapshotByProject,p)||!label(d.role)||
    !fields(v,['article','aliases'])||!['Η','Ο'].includes(v.article)||typeof v.aliases!=='string'||!v.aliases||
    v.aliases.length>180||!/^[a-zα-ω|]+$/u.test(v.aliases)||v.aliases.split('|').some(x=>!x))reject();
   snapshotByProject[p]=freeze({name:d.role,article:v.article,aliases:v.aliases,private:d.private});
  }
 }
 matt.sort((a,b)=>a.order-b.order);
 for(const d of matt)delegationProfiles[d.id]=d.profile;
 const auto=matt.filter(d=>d.auto),consult=matt.filter(d=>d.consult);
 const codingDirectorIds=freeze(Object.keys(workerByDirector));
 return freeze({directProfiles:freeze(directProfiles),memoryProjects:freeze(memoryProjects),
  codingDirectorIds,workerByDirector:freeze(workerByDirector),
  autoDirectorIds:freeze(auto.map(d=>d.id)),consultDirectorIds:freeze(consult.map(d=>d.id)),
  mattTargets:freeze(['auto',...matt.map(d=>d.id)]),delegationProfiles:freeze(delegationProfiles),
  privateMattIds:freeze(matt.filter(d=>d.private).map(d=>d.id)),
  routeLines:freeze(auto.flatMap(d=>d.routeLines)),
  codingProjects:freeze(codingDirectorIds.map(id=>directors[id].project.id)),
  snapshotByProject:freeze(snapshotByProject)});
}
// A1.R4: the browser's Director membership views, derived from the registry and generated into js/director-registry.js
// (scripts/browser-director-registry.cjs). Browser-safe by construction: only a Director's id, display name, UI project
// and private flag, and membership lists of ids. Never a capability, engine project, repository, path, contract, Matt
// profile, route line, alias or any other server-only field. Character, artwork and workshop configuration stay in their
// own UI files: they are optional and never derived here. A Director registration alone adds it to no browser surface:
// each list follows an explicit opt-in (the A1.R3 chat surfaces, or `browser.proposals`, `browser.mattNotifications`,
// `browser.skillsWeek`).
function browserViews(definitions,directors,chat){
 // Each browser surface is an explicit opt-in: an A1.R3 chat surface, or a `browser` flag below. The roster (`directors`)
 // is for display lookups only; no consumer may treat roster membership as a surface.
 const OPT_INS=['proposals','mattNotifications','skillsWeek'];
 const surface={proposals:[],mattNotifications:[],skillsWeek:[]};
 const auto=new Set(chat.autoDirectorIds);
 for(const raw of definitions){
  const b=raw.browser;
  if(b===undefined)continue;
  const keys=b!==null&&typeof b==='object'&&!Array.isArray(b)&&Object.getPrototypeOf(b)===Object.prototype?Object.keys(b):null;
  if(!keys||!keys.length||!keys.every(k=>OPT_INS.includes(k)&&b[k]===true)||!Object.hasOwn(directors,raw.id))
   fail('registry_browser_shape:'+raw.id);
  const d=directors[raw.id];
  // a private Director never appears in the public skills week; Matt either relays a Director's replies or only its
  // notifications, never both
  if((b.skillsWeek&&d.private!==false)||(b.mattNotifications&&auto.has(d.id)))fail('registry_browser_shape:'+raw.id);
  for(const k of keys)surface[k].push(raw.id);
 }
 const list=Object.values(directors);
 for(const d of list)if(typeof d.role!=='string'||!/^[A-Za-z][A-Za-z -]{0,39}$/.test(d.role)||
  typeof d.uiProject!=='string'||!/^[a-z][a-z0-9_-]{1,63}$/.test(d.uiProject)||typeof d.private!=='boolean')
  fail('registry_browser_director:'+d.id);
 return freeze({
  directors:freeze(list.map(d=>freeze({id:d.id,name:d.role,uiProject:d.uiProject,private:d.private}))),
  directChatIds:freeze(Object.keys(chat.directProfiles)),
  mattTargets:chat.mattTargets,
  mattConsentIds:chat.privateMattIds,
  mattReplyIds:chat.autoDirectorIds,
  mattNotifyIds:freeze(surface.mattNotifications),
  proposalDirectorIds:freeze(surface.proposals),
  skillsWeekIds:freeze(surface.skillsWeek)});
}
const BUILT=buildAll();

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
// A1.R1 engine project reads. Unknown ids are refusals (false or null), never a default.
export const ENGINE_VIEWS=BUILT.views;
export const CHAT_VIEWS=BUILT.chatViews;
export const BROWSER_VIEWS=BUILT.browserViews;
export const TABLE_MEMBERS=BUILT.tableMembers;
export function engineProjectIds(){return BUILT.views.engineProjectIds}
export function isEngineProject(id){return typeof id==='string'&&Object.hasOwn(BUILT.engine,id)}
export function engineProject(id){return isEngineProject(id)?BUILT.engine[id]:null}
// Validate a proposed registry change (a new Director and engine project) and return its derived engine lists, without
// registering anything: the live registry above is unchanged. Throws the same startup errors as the live registry.
export function deriveEngineViews({directors:extraDirectors=[],engineProjects:extraProjects={}}={}){
 const merged={...ENGINE_PROJECTS};
 for(const [id,p] of Object.entries(extraProjects)){if(Object.hasOwn(merged,id))fail('registry_project_exists:'+id);merged[id]=p}
 return build({directorList:[...DIRECTORS,...extraDirectors],engineProjects:merged}).views;
}
// Validate a proposed Director's opt-in surfaces without registering or activating it.
export function deriveChatViews({directors:extraDirectors=[],engineProjects:extraProjects={}}={}){
 const merged={...ENGINE_PROJECTS};
 for(const [id,p] of Object.entries(extraProjects)){if(Object.hasOwn(merged,id))fail('registry_project_exists:'+id);merged[id]=p}
 return build({directorList:[...DIRECTORS,...extraDirectors],engineProjects:merged}).chatViews;
}
// A1.R4: the browser views a proposed Director would yield, without registering or activating it.
export function deriveBrowserViews({directors:extraDirectors=[],engineProjects:extraProjects={}}={}){
 const merged={...ENGINE_PROJECTS};
 for(const [id,p] of Object.entries(extraProjects)){if(Object.hasOwn(merged,id))fail('registry_project_exists:'+id);merged[id]=p}
 return buildAll({directorList:[...DIRECTORS,...extraDirectors],engineProjects:merged}).browserViews;
}
// A1.R5: the per-table memberships a proposed Director would yield, without registering it.
export function deriveTableMembers({directors:extraDirectors=[],engineProjects:extraProjects={}}={}){
 const merged={...ENGINE_PROJECTS};
 for(const [id,p] of Object.entries(extraProjects)){if(Object.hasOwn(merged,id))fail('registry_project_exists:'+id);merged[id]=p}
 return buildAll({directorList:[...DIRECTORS,...extraDirectors],engineProjects:merged}).tableMembers;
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
