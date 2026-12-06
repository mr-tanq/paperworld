'use strict';
// Shared Autonomy A1.R1 — Registry consumers: engine project lists. Offline and deterministic: no AI, no network, no
// production state.
// 1. Parity: every list that moved to the Capability Registry equals the value it held before the migration
//    (tests/fixtures/a1-r1-engine-lists.json, copied from main 3516478), exactly, including key order.
// 2. Behaviour: the migrated policy and task-spec modules answer every input exactly like the pre-migration modules
//    (kept verbatim in tests/fixtures/a1-r1-legacy/), and github.mjs, the dispatcher sweep, the routine reading and the
//    mission API redo keep the same project boundaries.
// 3. The Director-ID literal ratchet (scripts/director-literal-ratchet.cjs): no new copies of Director ids.
// 4. Alex-lite readiness: a proposed Director and engine project flows into every derived list WITHOUT being registered.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.join(__dirname,'..');
const SNAP=require('./fixtures/a1-r1-engine-lists.json');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const POLICY=require('../server/v5-autonomous-policy.cjs');
const OLD_POLICY=require('./fixtures/a1-r1-legacy/v5-autonomous-policy.cjs');
const SPEC=require('../server/v5-task-spec.cjs');
const OLD_SPEC=require('./fixtures/a1-r1-legacy/v5-task-spec.cjs');
const MISSION=require('../server/v5-autonomous-mission-api.cjs');
const {trustedRoutine}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const GH=require('../supabase/functions/paperworld-task-dispatch/github.mjs');
const RATCHET=require('../scripts/director-literal-ratchet.cjs');
const json=v=>JSON.stringify(v);
// Ids that must stay refused everywhere (prototype keys included); 'paperworld' is Alex-lite's future project.
const PROBES=['listening','pokemon','studio','wellbeing','shop','markets','paperworld','Listening','listening ','',
 '__proto__','constructor','toString','hasOwnProperty',null,undefined,1,{}];

test('A1.R1 parity: every migrated list equals its pre-migration value exactly (key order included)',()=>{
 assert.equal(json(POLICY.PROJECTS),json(SNAP.policyProjects));
 assert.equal(json(POLICY.RESTRICTED),json(SNAP.policyRestricted));
 assert.equal(json(SPEC.REGISTRY),json(SNAP.taskSpecRegistry));
 assert.equal(SPEC.MAX_FILES,SNAP.taskSpecMaxFiles);
 // the file limit is capped at the old literal: a registry change can lower it, never raise it
 assert.match(fs.readFileSync(path.join(ROOT,'server/v5-task-spec.cjs'),'utf8'),/const MAX_FILES=Math\.min\(10,\.\.\.ENGINE_VIEWS\.engineProjectIds\.map\(/);
 assert.equal(json(MISSION.DRAFT_DIRECTORS),json(SNAP.missionDraftDirectors));
 assert.equal(json(MISSION.PRIVATE_DIRECTORS),json(SNAP.missionPrivateDirectors));
 // github.mjs: the same repositories per project. Key order follows the registry now (listening, pokemon); nothing
 // iterates this map (lookups only), so the order is not observable.
 assert.deepEqual(JSON.parse(json(GH.PROJECTS)),SNAP.githubProjects);
 assert.deepEqual(Object.keys(GH.PROJECTS).sort(),Object.keys(SNAP.githubProjects).sort());
 // the three engine-project allowlists (mission API redo, dispatcher sweep, routine reading)
 for(const list of [SNAP.redoAllowlist,SNAP.sweepAllowlist,SNAP.trustedRoutineProjects])
  assert.deepEqual([...R.engineProjectIds()],list);
 // everything is frozen: no consumer can widen a list at run time
 for(const v of [POLICY.PROJECTS,POLICY.RESTRICTED,SPEC.REGISTRY,GH.PROJECTS,MISSION.DRAFT_DIRECTORS,MISSION.PRIVATE_DIRECTORS,
  R.ENGINE_VIEWS,R.engineProjectIds(),...Object.values(POLICY.PROJECTS),...Object.values(SPEC.REGISTRY),
  ...Object.values(SPEC.REGISTRY).flatMap(p=>[p.paths,p.testIds,p.testPaths]),...Object.values(GH.PROJECTS)])
  assert.ok(Object.isFrozen(v));
});

test('A1.R1 parity: the legacy fixtures are the main 3516478 modules, untouched',()=>{
 // The pre-migration modules hold the literal lists; their exports equal the snapshot, so both parity sources agree.
 assert.equal(json(OLD_POLICY.PROJECTS),json(SNAP.policyProjects));
 assert.equal(json(OLD_POLICY.RESTRICTED),json(SNAP.policyRestricted));
 assert.equal(json(OLD_SPEC.REGISTRY),json(SNAP.taskSpecRegistry));
});

test('A1.R1 behaviour: the autonomous policy answers every project and action exactly as before',()=>{
 const actions=[...new Set([...Object.values(SNAP.policyProjects).flatMap(p=>p.allowed),...SNAP.policyRestricted,
  'unknown','write_main','merge ','',null])];
 const call=(f)=>{try{return json(f())}catch(e){return 'throw:'+e.message}};
 const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
 for(const p of PROBES){
  for(const a of actions)for(const opts of [{},{approved:true},{approved:true,verifiedBudget:true}]){
   assert.equal(call(()=>POLICY.capability(p,a,opts)),call(()=>OLD_POLICY.capability(p,a,opts)),json([p,a,opts]));
   assert.equal(call(()=>POLICY.classification(p,a)),call(()=>OLD_POLICY.classification(p,a)),json([p,a]));
  }
  for(const limit of [{},{maxSteps:2,maxAiCalls:1},{maxSteps:99}]){
   const args={id:ids[0],ownerId:ids[1],threadId:ids[2],projectId:p,goal:'Fix the setlist parser',limit};
   assert.equal(call(()=>POLICY.missionSpec(args)),call(()=>OLD_POLICY.missionSpec(args)),json([p,limit]));
  }
 }
});

test('A1.R1 behaviour: the task spec accepts and refuses exactly as before',()=>{
 const call=(f)=>{try{return json(f())}catch(e){return 'throw:'+e.message}};
 const base={title:'Fix it',summary:'A bounded fix',acceptance:['works'],maxFiles:3};
 const cases=[];
 for(const [id,p] of Object.entries(SNAP.taskSpecRegistry)){
  cases.push([id,p.director,{...base,requiredTests:[p.testIds[0]],allowedPaths:[p.paths[0]]}]);
  cases.push([id,p.director,{...base,requiredTests:[...p.testIds],allowedPaths:[...p.paths].slice(0,8)}]);
  cases.push([id,p.director,{...base,requiredTests:[p.testIds[0]],allowedPaths:[p.paths[0]+'deep/file.js'],maxFiles:10}]);
  cases.push([id,p.director,{...base,requiredTests:[p.testIds[0]],allowedPaths:[p.paths[0]],maxFiles:11}]);
  cases.push([id,p.director,{...base,requiredTests:[p.testIds[0]],allowedPaths:[p.paths[0]],maxFiles:0}]);
  cases.push([id,p.director,{...base,requiredTests:['not_a_test'],allowedPaths:[p.paths[0]]}]);
  cases.push([id,p.director,{...base,requiredTests:[p.testIds[0]],allowedPaths:['.github/workflows/']}]);
  cases.push([id,p.director,{...base,requiredTests:[p.testIds[0]],allowedPaths:['docs/']}]);
  cases.push([id,p.director,{...base,requiredTests:[p.testIds[0]],allowedPaths:['../'+p.paths[0]]}]);
  cases.push([id,'studio-director',{...base,requiredTests:[p.testIds[0]],allowedPaths:[p.paths[0]]}]);
  // the other project's scope and tests are refused
  for(const [other,q] of Object.entries(SNAP.taskSpecRegistry))if(other!==id){
   cases.push([id,p.director,{...base,requiredTests:[q.testIds[0]],allowedPaths:[p.paths[0]]}]);
   cases.push([other,p.director,{...base,requiredTests:[q.testIds[0]],allowedPaths:[q.paths[0]]}]);
  }
 }
 for(const p of PROBES)cases.push([p,'listening-director',{...base,requiredTests:['festival_revisit'],allowedPaths:['js/']}]);
 let accepted=0;
 for(const [projectId,directorId,input] of cases){
  const now=call(()=>SPEC.normalizedSpec(input,{projectId,directorId})),then=call(()=>OLD_SPEC.normalizedSpec(input,{projectId,directorId}));
  assert.equal(now,then,json([projectId,directorId,input]));
  if(!now.startsWith('throw:'))accepted++;
 }
 assert.ok(accepted>=6,'the matrix exercises accepted specs too');
 for(const p of ['js/a.js','.github/x','a/../b','node_modules/x','/abs','tests/ok_file.test.js','a//b'])
  assert.equal(SPEC.safePath(p),OLD_SPEC.safePath(p),p);
 assert.deepEqual(SPEC.withTestPaths(['js/','css/'],['tests/']),OLD_SPEC.withTestPaths(['js/','css/'],['tests/']));
});

test('A1.R1 behaviour: github.mjs keeps its repository boundary and linked-issue rule',()=>{
 for(const [id,{repo}] of Object.entries(SNAP.githubProjects))
  assert.equal(GH.repoPath(id,'/pulls/1'),'/repos/'+repo+'/pulls/1');
 for(const p of PROBES.filter(p=>!Object.hasOwn(SNAP.githubProjects,p)))
  assert.throws(()=>GH.repoPath(p,'/pulls/1'),{message:'project_not_allowed'},String(p));
 const re=new RegExp('^'+SNAP.linkedIssueRepositories+'$');
 for(const repo of R.ENGINE_VIEWS.repositories)assert.match(repo,re);
 // The bare '#n' rule already matches any 'owner/repo#n'; the repository rule is kept as it was. Both match exactly as before.
 const cases=[['Fixes #12',12,true],['Fixes #120',12,false],['mr-tanq/concerts#12',12,true],['see mr-tanq/pokemon-echoes#7.',7,true],
  ['mr-tanq/concerts#130',13,false],['mr-tanq/concerts#5x',5,false],['mr-tanq/pokemon-echoes#5',5,true],
  ['mr-tanq/paperworld#5',5,true],['12#12',12,false],['',1,false],['#1',0,false],['#1',1.5,false],[null,1,false]];
 const old=(body,number)=>{if(typeof body!=='string'||!Number.isSafeInteger(number)||number<1)return false;
  return new RegExp('(?:^|[^0-9])#'+number+'\\b').test(body)||
   new RegExp('mr-tanq/(?:pokemon-echoes|concerts)#'+number+'\\b').test(body)};
 for(const [body,n,expected] of cases){
  assert.equal(GH.linkedIssue(body,n),old(body,n),String(body));
  assert.equal(GH.linkedIssue(body,n),expected,String(body));
 }
});

test('A1.R1 behaviour: the sweep, routine and redo boundaries are the engine projects, nothing else',()=>{
 for(const p of PROBES)assert.equal(R.isEngineProject(p),SNAP.redoAllowlist.includes(p),String(p));
 const routine=project=>({project_id:project,policy:{source:'routine',executionMode:'task_v1',
  routineId:'11111111-1111-4111-8111-111111111111',scheduledAt:'2026-12-01T08:00:00Z'}});
 for(const p of PROBES)assert.equal(trustedRoutine(routine(p)),SNAP.trustedRoutineProjects.includes(p),String(p));
 // the call sites read the registry, never a literal list
 const src=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
 assert.match(src('server/v5-autonomous-mission-api.cjs'),/orig\.engine!=='v1'\|\|!isEngineProject\(orig\.project_id\)\|\|/);
 assert.match(src('supabase/functions/paperworld-task-dispatch/index.mjs'),/retryDepth\(m\)>=2\|\|!isEngineProject\(m\.project_id\)\)continue;/);
 assert.match(src('supabase/functions/paperworld-task-dispatch/luna-mode.mjs'),/&&isEngineProject\(project\)\)\)return false;/);
 for(const f of ['server/v5-autonomous-mission-api.cjs','server/v5-autonomous-policy.cjs','server/v5-task-spec.cjs',
  'supabase/functions/paperworld-task-dispatch/github.mjs','supabase/functions/paperworld-task-dispatch/index.mjs',
  'supabase/functions/paperworld-task-dispatch/luna-mode.mjs']){
  const s=src(f).replace(/\/\/.*$/gm,'');
  assert.doesNotMatch(s,/\[\s*['"](?:listening|pokemon)['"]\s*,\s*['"](?:listening|pokemon)['"]\s*\]/,f+' lists engine projects');
  // (the mission API's Copilot pilot reply names its one fixed pilot repository; that is a pilot record, not a list)
  if(f!=='server/v5-autonomous-mission-api.cjs')
   assert.doesNotMatch(s,/['"]mr-tanq\/(?:concerts|pokemon-echoes)['"]|pokemon-echoes\|concerts/,f+' lists a repository');
 }
});

test('A1.R1: the two projects.mjs copies are byte-identical',()=>{
 const a=fs.readFileSync(path.join(ROOT,'supabase/functions/paperworld-task-dispatch/projects.mjs'));
 const b=fs.readFileSync(path.join(ROOT,'supabase/functions/paperworld-watch/projects.mjs'));
 assert.ok(a.equals(b));
});

test('A1.R1 ratchet: no new Director-id literals outside the registry sources',()=>{
 const base=JSON.parse(fs.readFileSync(RATCHET.BASELINE,'utf8'));
 const counts=RATCHET.countLiterals();
 assert.deepEqual(RATCHET.compare(counts,base.files),[],
  'Read Director ids from the Capability Registry. If a copy was removed, lower the baseline: node scripts/director-literal-ratchet.cjs --write');
 assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),base.total);
 // A1.R1 removed every copy from the migrated consumers; they must stay at zero.
 for(const f of ['server/v5-autonomous-mission-api.cjs','server/v5-autonomous-policy.cjs','server/v5-task-spec.cjs',
  'supabase/functions/paperworld-task-dispatch/github.mjs'])
  assert.ok(!Object.hasOwn(base.files,f),f);
 // the ratchet itself is honest: every registered Director is counted, quotes of all three kinds, and the sources are
 // the only exclusions
 assert.deepEqual(RATCHET.SOURCES,['supabase/functions/paperworld-task-dispatch/capability-registry.mjs',
  'supabase/functions/paperworld-task-dispatch/projects.mjs','supabase/functions/paperworld-watch/projects.mjs',
  // A1.R4: the generated browser view, kept identical to the registry by tests/a1-r4-browser-registry.test.cjs
  'js/director-registry.js',
  // A1.R5: generated per-table Director lists, kept identical to the registry by tests/a1-r5-db-registry.test.cjs
  'sql/paperworld_skill_runs_director_registry_v1.sql',
  // A1.R6: the same for the skill analysis snapshots (tests/a1-r6-skill-analysis-registry.test.cjs)
  'sql/paperworld_skill_analysis_director_registry_v1.sql',
  // A1.R7: the skill proposals (tests/a1-r7-skill-proposals-registry.test.cjs)
  'sql/paperworld_skill_proposals_director_registry_v1.sql','sql/paperworld_skill_evolution_director_registry_v1.sql']);
 const re=RATCHET.literalPattern(R.directors());
 for(const id of R.directors())for(const q of ["'",'"','`'])assert.equal((q+id+q).match(re).length,1,q+id);
 assert.equal(("'listening-director\"").match(re),null);
 assert.equal('listening-directors'.match(re),null);
});

test('A1.R1 ratchet: a new literal, a raised count or an unlowered baseline fails',()=>{
 assert.deepEqual(RATCHET.compare({'a.js':2,'b.js':1},{'a.js':2,'b.js':1}),[]);
 assert.deepEqual(RATCHET.compare({'a.js':3},{'a.js':2}),['increase:a.js:2->3']);
 assert.deepEqual(RATCHET.compare({'a.js':2,'c.js':1},{'a.js':2}),['new_file:c.js:1']);
 assert.deepEqual(RATCHET.compare({'a.js':1},{'a.js':2}),['decrease_lower_baseline:a.js:2->1']);
 assert.deepEqual(RATCHET.compare({},{'a.js':2}),['removed_lower_baseline:a.js']);
 // a synthetic tree: the scanner reads only the production folders and skips the registry sources
 const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'a1r1-'));
 try{
  fs.mkdirSync(path.join(tmp,'server'));fs.mkdirSync(path.join(tmp,'docs'));
  fs.mkdirSync(path.join(tmp,'supabase/functions/paperworld-task-dispatch'),{recursive:true});
  fs.writeFileSync(path.join(tmp,'server/x.cjs'),"const a='pokemon-director',b=\"studio-director\",c=`shop-director`;");
  fs.writeFileSync(path.join(tmp,'docs/x.js'),"'pokemon-director'");
  fs.writeFileSync(path.join(tmp,'supabase/functions/paperworld-task-dispatch/projects.mjs'),"'pokemon-director'");
  assert.deepEqual(RATCHET.countLiterals({root:tmp}),{'server/x.cjs':3});
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
});

// Alex-lite (docs/SHARED_AUTONOMY_V1.md, AL): Paperworld as the third engine project. NOT registered here: the proposal is
// only validated and its derived lists inspected. The live registry, and every consumer, still have exactly two.
const ALEX={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:'paperworld',private:false,routeGrantsWrites:false,
 capabilities:['plan','read_repo','write_branch','run_tests','draft_pr']};
const ALEX_PROJECT={repository:'mr-tanq/paperworld',director:'paperworld-director',workflow:'paperworld-verify.yml',
 allowedPaths:['js/','css/','tests/'],testIds:['unit'],testPaths:['tests/'],maxFiles:10};

test('A1.R1 Alex-lite readiness: a proposed engine project reaches every derived list without being registered',()=>{
 const v=R.deriveEngineViews({directors:[ALEX],engineProjects:{paperworld:ALEX_PROJECT}});
 assert.deepEqual([...v.engineProjectIds],['listening','pokemon','paperworld']);
 assert.deepEqual([...v.repositories],['mr-tanq/concerts','mr-tanq/pokemon-echoes','mr-tanq/paperworld']);
 assert.equal(json(v.policyProjects.paperworld),json({director:'paperworld-director',role:'Alex',output:'draft_pr',
  allowed:['plan','read_repo','write_branch','run_tests','draft_pr'],repository:'mr-tanq/paperworld'}));
 assert.equal(json(v.engineProjects.paperworld),json({id:'paperworld',director:'paperworld-director',repository:'mr-tanq/paperworld',
  allowedPaths:['js/','css/','tests/'],testIds:['unit'],testPaths:['tests/'],maxFiles:10}));
 // the existing projects are unchanged in the derived lists
 for(const id of ['listening','pokemon','studio','wellbeing'])
  assert.equal(json(v.policyProjects[id]),json(SNAP.policyProjects[id]),id);
 assert.equal(json(v.restricted),json(SNAP.policyRestricted));
 // nothing was registered: the live registry and every consumer still see two engine projects
 assert.deepEqual([...R.engineProjectIds()],['listening','pokemon']);
 assert.equal(R.director('paperworld-director'),null);assert.equal(R.isEngineProject('paperworld'),false);
 assert.equal(Object.hasOwn(POLICY.PROJECTS,'paperworld'),false);assert.equal(Object.hasOwn(SPEC.REGISTRY,'paperworld'),false);
 assert.equal(Object.hasOwn(GH.PROJECTS,'paperworld'),false);assert.equal(Object.hasOwn(MISSION.DRAFT_DIRECTORS,'paperworld'),false);
 assert.throws(()=>GH.repoPath('paperworld','/pulls/1'),{message:'project_not_allowed'});
 assert.throws(()=>SPEC.normalizedSpec({title:'t',summary:'s',acceptance:['a'],maxFiles:1,requiredTests:['unit'],allowedPaths:['js/']},
  {projectId:'paperworld',directorId:'paperworld-director'}),{message:'project_director_mismatch'});
 assert.equal(trustedRoutine({project_id:'paperworld',policy:{source:'routine',executionMode:'task_v1',
  routineId:'11111111-1111-4111-8111-111111111111',scheduledAt:'2026-12-01T08:00:00Z'}}),false);
});

test('A1.R1 Alex-lite readiness: a malformed proposal fails closed',()=>{
 const derive=(d,p)=>R.deriveEngineViews({directors:[d],engineProjects:p===undefined?{paperworld:ALEX_PROJECT}:p});
 const bad=[
  [{...ALEX},{paperworld:{...ALEX_PROJECT,repository:'not a repo'}},/^registry_project_shape:paperworld$/],
  [{...ALEX},{paperworld:{...ALEX_PROJECT,allowedPaths:[]}},/^registry_project_shape:paperworld$/],
  [{...ALEX},{paperworld:{...ALEX_PROJECT,testIds:[]}},/^registry_project_shape:paperworld$/],
  [{...ALEX},{paperworld:{...ALEX_PROJECT,maxFiles:0}},/^registry_project_shape:paperworld$/],
  [{...ALEX},{paperworld:{...ALEX_PROJECT,maxFiles:1.5}},/^registry_project_shape:paperworld$/],
  [{...ALEX},{paperworld:{...ALEX_PROJECT,testPaths:['scripts/']}},/^registry_project_shape:paperworld$/],
  [{...ALEX},{paperworld:{...ALEX_PROJECT,director:'pokemon-director'}},/^registry_project:paperworld-director$/],
  [{...ALEX,project:'pokemon'},{paperworld:ALEX_PROJECT},/^registry_project:paperworld-director$/],
  [{...ALEX},{listening:ALEX_PROJECT},/^registry_project_exists:listening$/],
  [{...ALEX,id:'listening-director'},undefined,/^registry_director_id:listening-director$/],
  [{...ALEX,capabilities:['merge']},undefined,/^registry_director_restricted:paperworld-director:merge$/],
  [{...ALEX,capabilities:['root_shell']},undefined,/^registry_director_unknown_capability:paperworld-director:root_shell$/],
  // a writing Director without an engine project, and an engine project without a Director, are both refused
  [{...ALEX,project:null},{},/^registry_unbounded_write:paperworld-director$/],
  [{...ALEX,project:null,capabilities:['plan']},{paperworld:ALEX_PROJECT},/^registry_orphan_project:paperworld$/]
 ];
 for(const [d,p,message] of bad)assert.throws(()=>derive(d,p),{message},json([d,p]));
 // and none of the attempts leaked into the live registry
 assert.deepEqual([...R.engineProjectIds()],['listening','pokemon']);
 assert.deepEqual(R.directors(),['listening-director','pokemon-director','studio-director','wellbeing-director','shop-director','markets-director']);
});
