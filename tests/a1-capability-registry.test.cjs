'use strict';
// Shared Autonomy A1.1 — Capability Registry. Offline and deterministic: no AI, no network, no production state.
// 1. Parity: the registry equals every existing source it is derived from, so it cannot drift silently.
// 2. Status: implemented vs planned vs unavailable vs restricted; unknown ids fail closed.
// 3. Interfaces for future bounded read-only capabilities (github.actions.*): shaped and bounded, never executable.
// 4. Inert: nothing in production imports the registry, the contract or the intent yet (A1.1, A1.2).
// A1.R1: the engine project lists are now DERIVED from the registry; parity against the pre-migration values is
// tests/a1-r1-registry-consumers.test.cjs (a frozen snapshot, so the comparison is never registry-vs-itself).
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const {REGISTRY:ENGINE}=require('../supabase/functions/paperworld-task-dispatch/projects.mjs');
const {PROJECTS:GITHUB}=require('../supabase/functions/paperworld-task-dispatch/github.mjs');
const {ownerAuthority}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const POLICY=require('../server/v5-autonomous-policy.cjs');
const {REGISTRY:SPEC}=require('../server/v5-task-spec.cjs');
const {AGENTS}=require('../js/agents.js');
const SKILLS=require('../server/skills/skill-registry.cjs');
const ROOT=path.join(__dirname,'..');
const ACTIONS=['github.actions.list_runs','github.actions.read_jobs','github.actions.read_logs'];

test('parity: coding projects equal the dispatcher registry, the task spec registry, github.mjs and plan_task SQL',()=>{
 const sql=fs.readFileSync(path.join(ROOT,'sql/paperworld_v5_task_engine_v1.sql'),'utf8');
 assert.deepEqual(Object.keys(ENGINE).sort(),['listening','pokemon']);
 for(const [id,p] of Object.entries(ENGINE)){
  const d=R.directorForProject(id);
  assert.ok(d,id);
  assert.equal(d.id,p.director);
  assert.deepEqual({...d.project,allowedPaths:[...d.project.allowedPaths],testIds:[...d.project.testIds]},
   {id,repository:p.repository,allowedPaths:[...p.allowedPaths],testIds:[...p.testIds],maxFiles:p.maxFiles});
  // server/v5-task-spec.cjs: same Director, repository, paths and test ids; its test paths lie inside the scope
  assert.equal(SPEC[id].director,d.id);assert.equal(SPEC[id].repo,d.project.repository);
  assert.deepEqual([...SPEC[id].paths],[...d.project.allowedPaths]);
  assert.deepEqual([...SPEC[id].testIds],[...d.project.testIds]);
  assert.ok(SPEC[id].testPaths.every(t=>d.project.allowedPaths.includes(t)));
  // github.mjs: the same repository
  assert.equal(GITHUB[id].repo,d.project.repository);
  // sql paperworld_v5_plan_task: the same repository, director, path roots and test ids are literals there
  assert.ok(sql.includes("'"+d.project.repository+"'"),id+' repository in plan_task');
  assert.ok(sql.includes("'"+d.id+"'"),id+' director in plan_task');
  for(const root of d.project.allowedPaths)assert.ok(sql.includes("p like '"+root+"%'"),id+' path '+root+' in plan_task');
  for(const t of d.project.testIds)assert.ok(sql.includes("'"+t+"'"),id+' test '+t+' in plan_task');
 }
 assert.deepEqual(Object.keys(SPEC).sort(),Object.keys(ENGINE).sort());
 assert.deepEqual(Object.keys(GITHUB).sort(),Object.keys(ENGINE).sort());
});

test('parity: Directors equal js/agents.js, private projects equal the skill registry',()=>{
 const agents=Object.entries(AGENTS).filter(([,a])=>a.role==='director');
 assert.deepEqual(R.directors().sort(),agents.map(([id])=>id).sort());
 for(const [id,a] of agents){
  const d=R.director(id);
  assert.equal(d.uiProject,a.project,id);
  assert.equal(d.private,SKILLS.PRIVATE_PROJECTS.includes(a.project),id);
  assert.equal(SKILLS.DIRECTORS[id],a.project,id);
 }
 // Matt and the Developer workers are not Directors and get no capabilities here
 for(const id of ['matt','listening-developer','pokemon-developer'])assert.equal(R.director(id),null);
});

test('parity: legacy per-project capabilities and restricted actions equal server/v5-autonomous-policy.cjs',()=>{
 for(const [project,p] of Object.entries(POLICY.PROJECTS)){
  const d=R.director(p.director);
  assert.ok(d,project);
  assert.equal(d.role,p.role);
  assert.equal(R.legacyProject(d.id),project);
  // the legacy (un-namespaced) capabilities are exactly the policy's allowed list; new ones are namespaced
  assert.deepEqual(d.capabilities.filter(c=>!c.includes('.')),[...p.allowed],project);
  if(p.repository)assert.equal(d.project.repository,p.repository);else assert.equal(d.project,null);
 }
 const restricted=R.capabilities().filter(id=>R.capability(id).effect==='restricted');
 assert.deepEqual(restricted.sort(),[...POLICY.RESTRICTED].sort());
 // the legacy capability() and the registry agree: restricted is never allowed, unknown actions are refused
 for(const id of POLICY.RESTRICTED)assert.equal(R.check('listening-director',id).reason,'capability_restricted');
});

test('parity: routeGrantsWrites equals the A0 decision for a routed conversation',()=>{
 for(const id of R.directors()){
  const d=R.director(id);
  if(!d.project){assert.equal(d.routeGrantsWrites,false);continue}
  const a=ownerAuthority('Make the boss fight a little harder',{directorId:id,routed:true});
  assert.equal(a.writes,d.routeGrantsWrites,id);
 }
});

test('status: implemented engine and diagnostic capabilities; planned GitHub Actions reads are never executable',()=>{
 assert.deepEqual([...R.executableFor('listening-director')],
  ['plan','read_repo','write_branch','run_tests','draft_pr','diagnostics.data_health.read_report','diagnostics.data_health.run','diagnostics.app_inspection.read_report','diagnostics.app_inspection.run']);
 assert.deepEqual([...R.executableFor('pokemon-director')],['plan','read_repo','write_branch','run_tests','draft_pr']);
 assert.deepEqual([...R.executableFor('listening-director',['read'])],
  ['plan','read_repo','diagnostics.data_health.read_report','diagnostics.app_inspection.read_report']);
 // A1.2: retrieving an existing report and starting a new workflow run are separate capabilities with separate effects
 assert.deepEqual([...R.executableFor('listening-director',['trigger'])],
  ['diagnostics.data_health.run','diagnostics.app_inspection.run']);
 assert.equal(R.capability('github.actions.rerun').effect,'trigger');
 assert.equal(R.capability('github.actions.rerun').status,'unavailable');
 for(const d of ['listening-director','pokemon-director'])
  assert.equal(R.check(d,'github.actions.rerun').reason,'capability_unavailable');
 for(const id of R.capabilities())if(R.capability(id).effect==='trigger')
  assert.ok(id.endsWith('.run')||['github.actions.rerun','project.coordinate'].includes(id),id);
 for(const id of ACTIONS){
  assert.equal(R.capability(id).status,'planned');
  assert.equal(R.capability(id).effect,'read');
  assert.equal(R.isExecutable(id),false);
  for(const d of ['listening-director','pokemon-director'])
   assert.deepEqual({...R.check(d,id)},{allowed:false,reason:'capability_planned'});
 }
 // Joey has no Luna diagnostics; a registered capability of another Director is refused
 assert.equal(R.check('pokemon-director','diagnostics.data_health.read_report').reason,'capability_not_registered_for_director');
 // implemented capabilities name the code that enforces them; planned ones name their roadmap phase
 for(const id of R.capabilities()){
  const c=R.capability(id);
  if(c.status==='implemented')assert.ok(c.enforcedBy.length>10,id);
  if(c.status==='planned')assert.equal(c.phase,id==='project.coordinate'?'A3':'A2',id);
  if(c.status==='unavailable'&&c.effect!=='restricted')assert.ok(['F','owner_decision'].includes(c.phase),id);
  if(c.effect==='restricted')assert.notEqual(c.status,'implemented',id);
 }
});

test('status: non-coding Directors hold nothing executable (no autonomous executor yet)',()=>{
 for(const id of ['studio-director','wellbeing-director','shop-director','markets-director']){
  assert.deepEqual([...R.executableFor(id)],[],id);
  assert.equal(R.director(id).project,null);
 }
 // Crow's legacy 'plan' is the coding planner, which needs a Task Engine project
 assert.equal(R.check('studio-director','plan').reason,'capability_unavailable_for_director');
 assert.equal(R.check('studio-director','draft_lyrics').reason,'capability_unavailable');
 assert.equal(R.check('wellbeing-director','draft_plan').reason,'capability_unavailable');
 assert.equal(R.check('shop-director','plan').reason,'capability_not_registered_for_director');
 assert.equal(R.director('wellbeing-director').private,true);
 assert.equal(R.director('markets-director').private,true);
});

test('unknown capabilities, Directors and projects fail closed (including prototype keys)',()=>{
 for(const id of ['nope','github.actions.write_logs','github','',null,undefined,42,'__proto__','constructor','toString',
  'hasOwnProperty','PLAN','plan ','read-repo'])
  assert.deepEqual({...R.check('listening-director',id)},{allowed:false,reason:'capability_unknown'},String(id));
 for(const id of ['nope','matt','__proto__','constructor','',null,'LISTENING-DIRECTOR'])
  assert.equal(R.check(id,'plan').reason,'director_unknown',String(id));
 for(const id of ['studio','workshop','__proto__','constructor','',null])assert.equal(R.directorForProject(id),null);
 assert.equal(R.capability('__proto__'),null);assert.equal(R.director('constructor'),null);
 assert.deepEqual([...R.executableFor('nope')],[]);
});

test('the registry is immutable at runtime',()=>{
 'use strict';
 const d=R.director('listening-director');
 assert.throws(()=>{d.capabilities.push('merge')});
 assert.throws(()=>{d.project.allowedPaths.push('.github/')});
 assert.throws(()=>{R.capability('github.actions.read_logs').status='implemented'});
 assert.throws(()=>{R.READ_ONLY_INTERFACES['github.actions.read_logs'].executor=()=>1});
 assert.equal(R.isExecutable('github.actions.read_logs'),false);
 assert.equal(R.check('listening-director','merge').allowed,false);
});

test('read-only interfaces: requests are normalised and bounded, the repository is never an input',()=>{
 const L='listening-director',J='pokemon-director';
 const runs=R.describeReadOnlyCall(L,'github.actions.list_runs',{});
 assert.deepEqual({...runs,request:{...runs.request}},{capability:'github.actions.list_runs',director:L,
  repository:'mr-tanq/concerts',method:'GET',host:'api.github.com',request:{limit:10},executable:false});
 assert.deepEqual({...R.describeReadOnlyCall(J,'github.actions.list_runs',{limit:20,status:'failure',workflowId:7}).request},
  {limit:20,status:'failure',workflowId:7});
 assert.equal(R.describeReadOnlyCall(J,'github.actions.read_jobs',{runId:12345}).repository,'mr-tanq/pokemon-echoes');
 assert.deepEqual({...R.describeReadOnlyCall(L,'github.actions.read_logs',{jobId:9}).request},{jobId:9,maxBytes:16384,tailLines:200});
 for(const [cap,request,code] of [
  ['github.actions.list_runs',{limit:21},'capability_request_limit'],
  ['github.actions.list_runs',{limit:0},'capability_request_limit'],
  ['github.actions.list_runs',{status:'deleted'},'capability_request_status'],
  ['github.actions.list_runs',{repository:'mr-tanq/paperworld'},'capability_request_field:repository'],
  ['github.actions.list_runs',{branch:'main'},'capability_request_field:branch'],
  ['github.actions.read_jobs',{runId:'123'},'capability_request_run'],
  ['github.actions.read_jobs',{runId:-1},'capability_request_run'],
  ['github.actions.read_jobs',{runId:1,url:'https://evil.example/'},'capability_request_field:url'],
  ['github.actions.read_logs',{jobId:1,maxBytes:65537},'capability_request_bytes'],
  ['github.actions.read_logs',{jobId:1,tailLines:401},'capability_request_lines'],
  ['github.actions.read_logs',{jobId:1.5},'capability_request_job'],
  ['github.actions.read_logs',[],'capability_request_invalid'],
  ['github.actions.read_logs',null,'capability_request_invalid']
 ])assert.throws(()=>R.describeReadOnlyCall(L,cap,request),{message:code},cap+' '+JSON.stringify(request));
 for(const [director,cap,code] of [
  [L,'github.actions.delete_logs','capability_unknown'],
  [L,'write_branch','capability_not_read_only_interface'],
  [L,'diagnostics.data_health.read_report','capability_not_read_only_interface'],
  [L,'github.actions.rerun','capability_not_read_only_interface'],
  ['studio-director','github.actions.list_runs','capability_not_registered_for_director'],
  ['nope','github.actions.list_runs','director_unknown']
 ])assert.throws(()=>R.describeReadOnlyCall(director,cap,{}),{message:code});
 // every interface is GET on api.github.com, capped, untrusted, and has no executor
 for(const id of ACTIONS){
  const i=R.READ_ONLY_INTERFACES[id];
  assert.equal(i.method,'GET');assert.equal(i.host,'api.github.com');assert.equal(i.executor,null);
  assert.equal(i.result.trust,'untrusted_evidence');
  assert.ok(i.resource.startsWith('/repos/{repository}/actions/'));
 }
 assert.equal(R.READ_ONLY_INTERFACES['github.actions.read_logs'].result.redaction,'required');
 assert.deepEqual(Object.keys(R.READ_ONLY_INTERFACES).sort(),[...ACTIONS,'repository.explore'].sort());
});

test('repository.explore (A2, Reflections benchmark): bounded, inside the project, planned and never executable',()=>{
 const L='listening-director';
 for(const d of [L,'pokemon-director']){
  assert.equal(R.check(d,'repository.explore').reason,'capability_planned');
  assert.equal(R.check(d,'project.coordinate').reason,'capability_planned');
 }
 assert.equal(R.capability('repository.explore').effect,'read');
 assert.equal(R.capability('project.coordinate').effect,'trigger');
 const ok=(request)=>({...R.describeReadOnlyCall(L,'repository.explore',request)});
 assert.deepEqual(ok({mode:'tree'}).request,{mode:'tree'});
 assert.equal(ok({mode:'tree'}).executable,false);
 assert.equal(ok({mode:'tree'}).repository,'mr-tanq/concerts');
 // reads: the write-allowed paths plus the fixed top-level documents (README.md, package.json, index.html, docs/)
 assert.deepEqual([...ok({mode:'read',paths:['js/warmup-setlist-model.js','README.md','docs/data.md','package.json']}).request.paths],
  ['README.md','docs/data.md','js/warmup-setlist-model.js','package.json']);
 assert.deepEqual({...ok({mode:'search',query:' listening history '}).request},{mode:'search',query:'listening history'});
 for(const [request,code] of [
  [{mode:'clone'},'capability_request_mode'],[{},'capability_request_mode'],
  [{mode:'tree',paths:['js/']},'capability_request_shape'],[{mode:'tree',query:'x'},'capability_request_shape'],
  [{mode:'read'},'capability_request_paths'],[{mode:'read',paths:[]},'capability_request_paths'],
  [{mode:'read',paths:Array.from({length:41},(_,i)=>'js/f'+i+'.js')},'capability_request_paths'],
  [{mode:'read',paths:['js/a.js','js/a.js']},'capability_request_paths'],
  [{mode:'read',paths:['../secrets']},'capability_request_path'],[{mode:'read',paths:['/etc/passwd']},'capability_request_path'],
  [{mode:'read',paths:['.github/workflows/deploy.yml']},'capability_request_path'],
  [{mode:'read',paths:['.env']},'capability_request_path'],[{mode:'read',paths:['jsx/a.js']},'capability_request_path'],
  [{mode:'read',paths:['js/../.env']},'capability_request_path'],
  [{mode:'search',query:''},'capability_request_query'],[{mode:'search',query:'x'.repeat(81)},'capability_request_query'],
  [{mode:'search',query:'a\nb'},'capability_request_query'],[{mode:'search',query:'x',paths:['js/']},'capability_request_query'],
  [{mode:'tree',repository:'mr-tanq/other'},'capability_request_field:repository'],
  [{mode:'tree',url:'https://evil.example/'},'capability_request_field:url']
 ])assert.throws(()=>R.describeReadOnlyCall(L,'repository.explore',request),{message:code},JSON.stringify(request));
 // Joey's project bounds Joey's reads
 assert.throws(()=>R.describeReadOnlyCall('pokemon-director','repository.explore',{mode:'read',paths:['js/app.js']}),
  {message:'capability_request_path'});
 assert.throws(()=>R.describeReadOnlyCall('studio-director','repository.explore',{mode:'tree'}),
  {message:'capability_not_registered_for_director'});
 const i=R.READ_ONLY_INTERFACES['repository.explore'];
 assert.equal(i.executor,null);assert.equal(i.method,'GET');assert.equal(i.result.trust,'untrusted_evidence');
 assert.deepEqual({...R.EXPLORE_LIMITS},{maxFiles:40,maxBytesPerFile:20000,maxBytes:200000,maxEntries:2000,maxQueryLength:80});
});

test('A1.4: only the A1.4 authority modules import the registry, the contract and the intent, and those do no IO',()=>{
 const sources=['supabase/functions/paperworld-task-dispatch/capability-registry.mjs',
  'supabase/functions/paperworld-task-dispatch/authority-contract.mjs',
  'supabase/functions/paperworld-task-dispatch/intent.mjs'];
 for(const file of sources){
  const s=fs.readFileSync(path.join(ROOT,file),'utf8').replace(/\/\/.*$/gm,'');
  for(const banned of ['fetch(','Deno.','process.env','Date.now','new Date(','Math.random','require(','XMLHttpRequest'])
   assert.ok(!s.includes(banned),file+' uses '+banned);
 }
 const callers=[];
 const walk=dir=>{for(const e of fs.readdirSync(path.join(ROOT,dir),{withFileTypes:true})){
  const rel=path.join(dir,e.name);
  if(e.isDirectory()){if(!['node_modules','.git'].includes(e.name))walk(rel)}
  else if(/\.(c?js|mjs|ts)$/.test(e.name)&&!sources.includes(rel)&&
   /capability-registry\.mjs|authority-contract\.mjs|\/intent\.mjs/.test(fs.readFileSync(path.join(ROOT,rel),'utf8')))callers.push(rel);
 }};
 for(const dir of ['server','supabase','js','scripts'])walk(dir);
 // A1.3: the offline generator of the SQL registry seed is a build tool (no IO beyond its own SQL file), not a caller.
 // A1.4: the owner-message writers reach the contract only through server/authority/ (dual-write, binding,
 // attestation and server-issued proposals); no other production file imports these modules.
 // A1.5: the retry writer (dispatcher) and the owner redo (mission API) import ONLY inheritPolicy, sameMissionRow and resumableMission:
 // they carry the parent's authorization verbatim and never build one.
 // A1.7: the CI watcher builds only its ci_initiative contract (buildInitiativeContract) and the mission API only the
 // non-executable owner_draft contract (buildDraftContract); neither can build an owner or writing-draft contract.
 // A1.8: the one execution-authority reader (execution-authority.mjs) reads stored contracts (validate, authorize, the v1
 // view) and never builds one; the mission API also builds the non-executable PRIVATE draft contract (Studio, Wellbeing).
 // A1.R1: the Director-id literal ratchet (an offline test tool) reads only directors(), the registered ids it counts.
 // A1.R4: the offline generator of js/director-registry.js reads only BROWSER_VIEWS (membership, no authority).
 assert.deepEqual(callers.sort(),['scripts/browser-director-registry.cjs','scripts/capability-registry-sql.cjs','scripts/director-literal-ratchet.cjs','server/authority/a1-contracts.cjs',
  'server/authority/owner-proposals.cjs','server/director-direct-chat.cjs','server/matt-delegation.cjs',
  'server/matt-semantic-router.cjs','server/matt-team-snapshot.cjs','server/v5-autonomous-mission-api.cjs',
  'server/v5-autonomous-policy.cjs','server/v5-task-spec.cjs','supabase/functions/paperworld-task-dispatch/execution-authority.mjs',
  'supabase/functions/paperworld-task-dispatch/github.mjs','supabase/functions/paperworld-task-dispatch/index.mjs',
  'supabase/functions/paperworld-task-dispatch/luna-mode.mjs','supabase/functions/paperworld-watch/index.mjs']);
 assert.match(fs.readFileSync(path.join(ROOT,'scripts/director-literal-ratchet.cjs'),'utf8'),
  /return require\('\.\.\/supabase\/functions\/paperworld-task-dispatch\/capability-registry\.mjs'\)\.directors\(\);/);
 // A1.R1: the engine-list consumers read ONLY the derived views (ENGINE_VIEWS, isEngineProject) from the registry: never
 // check(), executableFor() or a capability, so the migration cannot grant or widen any authority.
 for(const [f,names] of [['scripts/browser-director-registry.cjs','BROWSER_VIEWS'],['server/director-direct-chat.cjs','CHAT_VIEWS'],['server/matt-delegation.cjs','CHAT_VIEWS'],
  ['server/matt-semantic-router.cjs','CHAT_VIEWS'],['server/matt-team-snapshot.cjs','CHAT_VIEWS'],
  ['server/v5-autonomous-policy.cjs','ENGINE_VIEWS'],['server/v5-task-spec.cjs','ENGINE_VIEWS'],
  ['server/v5-autonomous-mission-api.cjs','ENGINE_VIEWS,isEngineProject'],
  ['supabase/functions/paperworld-task-dispatch/github.mjs','ENGINE_VIEWS'],
  ['supabase/functions/paperworld-task-dispatch/index.mjs','isEngineProject'],
  ['supabase/functions/paperworld-task-dispatch/luna-mode.mjs','isEngineProject']]){
  const s=fs.readFileSync(path.join(ROOT,f),'utf8');
  const imports=[...s.matchAll(/(?:import|const)\s*\{([^}]*)\}\s*(?:from|=\s*require\()\s*'[^']*capability-registry\.mjs'/g)].map(m=>m[1].replace(/\s/g,''));
  assert.deepEqual(imports,[names],f);
  assert.equal(s.match(/capability-registry\.mjs/g).length,1,f+' names the registry once');
 }
 const reader=fs.readFileSync(path.join(ROOT,'supabase/functions/paperworld-task-dispatch/execution-authority.mjs'),'utf8').replace(/\/\/.*$/gm,'');
 for(const banned of ['fetch(','Deno.','process.env','Date.now','new Date(','Math.random','require(','XMLHttpRequest'])
  assert.ok(!reader.includes(banned),'execution-authority.mjs uses '+banned);
 for(const [f,names] of [['server/v5-autonomous-mission-api.cjs','inheritPolicy,sameMissionRow,resumableMission,buildDraftContract,buildPrivateContract'],
  ['supabase/functions/paperworld-task-dispatch/execution-authority.mjs','authorize,toV1,sameContract,validateContract'],
  ['supabase/functions/paperworld-task-dispatch/index.mjs','inheritPolicy,sameMissionRow,resumableMission'],
  ['supabase/functions/paperworld-watch/index.mjs','buildInitiativeContract,verifyBinding,sameMissionRow,resumableMission']]){
  const s=fs.readFileSync(path.join(ROOT,f),'utf8');
  const imports=[...s.matchAll(/(?:import|const)\s*\{([^}]*)\}\s*(?:from|=\s*require\()\s*'[^']*authority-contract\.mjs'/g)].map(m=>m[1].replace(/\s/g,''));
  assert.deepEqual(imports,[names],f);
  assert.doesNotMatch(s,/\/intent\.mjs/,f);
 }
});
