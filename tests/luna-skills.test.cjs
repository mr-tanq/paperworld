'use strict';
// Luna Intelligence Stage 1 (L14) — Luna Skills through the EXISTING Skills Engine. Synthetic, offline, no AI.
// Proves: OFF by default and under the global engine-off; selection by code from an explicit surface/task context
// (no model call), ambiguous cases select nothing; Luna only; missing, malformed or unauthorised skills fail closed
// with no fallback; skills are working methods only (no project facts, evidence, owner preferences, permission or
// action markers); the composer places them in the `skills` layer for Luna only; L8 tasks stay planned-only.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const L=require('../server/luna/luna-skills.cjs');
const {createRegistry,REGISTRY,DIRECTORS,skillsActive,ACTIVATION}=require('../server/skills/skill-registry.cjs');
const {staticSkills}=require('../server/skills/skill-passport.cjs');
const C=require('../server/director-context/composer.cjs');
const R=require('../server/director-context/recipes.cjs');
const planner=require('../server/v5-task-planner.cjs');
const ROOT=path.join(__dirname,'..','.github','skills');
const ON={PAPERWORLD_LUNA_SKILLS:'on'};
const quiet=()=>{};
const make=(env,o={})=>L.createLunaSkills({env,warn:quiet,...o});
const SURFACES=['chat','delegation','idea','task-planning','investigation-review'];

test('Stage 1: Luna Skills are OFF by default, and the global engine-off disables them even with the flag on',()=>{
 for(const env of [{},{PAPERWORLD_LUNA_SKILLS:'off'},{PAPERWORLD_LUNA_SKILLS:'yes'},{PAPERWORLD_LUNA_SKILLS:'1'},
  {PAPERWORLD_LUNA_SKILLS:'on',PAPERWORLD_SKILLS_ENGINE:'off'},{PAPERWORLD_LUNA_SKILLS:'ON',PAPERWORLD_SKILLS_ENGINE:'OFF'}]){
  const f=make(env);
  for(const s of SURFACES)for(const task of [undefined,'investigate','build','improve']){
   const r=f(s,{task});
   assert.equal(r.text,'',JSON.stringify(env)+' '+s);assert.equal(r.manifest.status,'disabled');
   assert.match(r.manifest.reason,/^(luna_skills_off|engine_off)$/);assert.deepEqual(r.manifest.selected,[]);
  }
 }
 assert.equal(make({PAPERWORLD_LUNA_SKILLS:'on',PAPERWORLD_SKILLS_ENGINE:'off'})('idea').manifest.reason,'engine_off');
 // the registry's gate is the single rule (also used by the Skill Passport)
 assert.deepEqual({...ACTIVATION},{'listening-director':'PAPERWORLD_LUNA_SKILLS'});
 assert.equal(skillsActive('listening-director',{}),false);assert.equal(skillsActive('listening-director',ON),true);
 assert.equal(skillsActive('listening-director',{...ON,PAPERWORLD_SKILLS_ENGINE:'off'}),false);
 assert.equal(skillsActive('studio-director',{}),true,'Crow has no gate (unchanged)');
 assert.deepEqual(staticSkills({registry:REGISTRY,root:ROOT,directorId:'listening-director',env:{}}),[],'Passport: none while OFF');
 assert.deepEqual(staticSkills({registry:REGISTRY,root:ROOT,directorId:'listening-director',env:ON}).map(s=>[s.name,s.loaded]),
  [['investigation-diagnosis',true],['developer-task-planning',true],['product-improvement',true]]);
 // the production default (process.env) in this test run: OFF
 if(!process.env.PAPERWORLD_LUNA_SKILLS)assert.equal(L.lunaSkills('idea').text,'');
});

test('Stage 1: selection is by code from the explicit surface/task context; ambiguous cases select nothing',()=>{
 const f=make(ON);
 const pick=(s,task)=>{const r=f(s,task===undefined?{}:{task});return [r.manifest.status,r.manifest.selected.map(x=>x.name).join(),r.manifest.reason]};
 assert.deepEqual(pick('idea'),['selected','product-improvement',null]);
 assert.deepEqual(pick('task-planning'),['selected','developer-task-planning',null]);
 assert.deepEqual(pick('investigation-review'),['selected','investigation-diagnosis',null]);
 assert.deepEqual(pick('delegation','investigate'),['selected','investigation-diagnosis',null]);
 assert.deepEqual(pick('delegation','build'),['selected','developer-task-planning',null]);
 assert.deepEqual(pick('chat','investigate'),['selected','investigation-diagnosis',null]);
 // ambiguous: no task, Matt's 'answer', unknown, a conflict with the surface's own task, non-string
 for(const [s,t] of [['chat'],['delegation'],['delegation','answer'],['delegation','improve'],['chat','fix it'],['delegation','team_status'],
  ['idea','build'],['task-planning','investigate'],['investigation-review','improve'],['chat',{}],['delegation',null]]){
  const r=f(s,{task:t});
  assert.equal(r.text,'',s+' '+t);assert.equal(r.manifest.status,'no_skill');assert.equal(r.manifest.reason,'ambiguous_task_context');
 }
 // unsupported surfaces (the strict one-word scope turn, Crow's or James' surfaces)
 for(const s of ['investigation-scope','matt_summary','thursday-song','weekly-shop','daily-research','router',undefined,'__proto__'])
  assert.equal(f(s,{task:'investigate'}).manifest.reason,'unsupported_surface',String(s));
 // deterministic, and the manifest names only skills, versions and hashes
 const a=f('investigation-review'),b=f('investigation-review');
 assert.equal(JSON.stringify(a.manifest),JSON.stringify(b.manifest));assert.equal(a.text,b.text);
 assert.deepEqual(Object.keys(a.manifest.selected[0]).sort(),['contentSha256','name','sha256','version']);
 assert.match(a.manifest.selected[0].contentSha256,/^[0-9a-f]{64}$/);
});

test('Stage 1: Luna only — every other Director gets nothing, in every mode',()=>{
 for(const env of [{},ON]){const f=make(env);
  for(const id of Object.keys(DIRECTORS).filter(x=>x!=='listening-director'))for(const s of SURFACES){
   const r=f(s,{directorId:id,task:'investigate'});assert.equal(r.text,'');assert.equal(r.manifest.reason,'not_luna',id);
  }
  assert.equal(f('idea',{directorId:'ghost'}).manifest.reason,'not_luna');
 }
 // the composer refuses the luna-skills part for anyone else and on the scope turn
 for(const [d,s] of [['studio-director','chat'],['pokemon-director','task-planning'],['wellbeing-director','chat'],['listening-director','investigation-scope'],['listening-director','matt_summary']])
  assert.throws(()=>C.composeContext({directorId:d,surface:s,...(d==='listening-director'&&s==='matt_summary'?{}:{}),parts:[C.part('skills','luna-skills','x')]}),/context_(source_denied|unknown_subject)/);
 assert.throws(()=>C.composeContext({directorId:'matt',about:'listening-director',surface:'matt_summary',parts:[C.part('skills','luna-skills','x')]}),/context_source_denied/);
 assert.throws(()=>planner.buildTaskPrompt({message:'Fix the list',directorId:'pokemon-director',luna:make(ON)('task-planning')}),/luna_skills_luna_only/);
});

// ---------- fail closed ----------
function tempRoot(mutate){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'luna-skills-'));
 fs.cpSync(ROOT,dir,{recursive:true});mutate(dir);return dir;
}
const SK=(dir,n)=>path.join(dir,n,'SKILL.md');
test('Stage 1: missing, malformed or unauthorised skills fail closed (omitted, recorded, no fallback)',()=>{
 const cases=[
  ['missing',d=>fs.rmSync(path.join(d,'investigation-diagnosis'),{recursive:true}),'skill_not_loaded'],
  ['bad frontmatter',d=>fs.writeFileSync(SK(d,'investigation-diagnosis'),fs.readFileSync(SK(d,'investigation-diagnosis'),'utf8').replace('version: "1.0"','version: "one"')),'skill_not_loaded'],
  ['unexpected file',d=>fs.writeFileSync(path.join(d,'investigation-diagnosis','run.sh'),'echo'),'skill_not_loaded'],
  ['segment renamed',d=>fs.writeFileSync(SK(d,'investigation-diagnosis'),fs.readFileSync(SK(d,'investigation-diagnosis'),'utf8').replace('segment: report','segment: summary')),'segments_invalid'],
  ['segment removed',d=>fs.writeFileSync(SK(d,'investigation-diagnosis'),fs.readFileSync(SK(d,'investigation-diagnosis'),'utf8').replace(/<!-- segment: report -->[\s\S]*$/,'')),'segments_invalid'],
  ['action marker',d=>fs.writeFileSync(SK(d,'investigation-diagnosis'),fs.readFileSync(SK(d,'investigation-diagnosis'),'utf8').replace('smallest useful next step.','smallest useful next step. START_DEVELOPER_TASK')),'segments_invalid'],
  ['surface not declared',d=>fs.writeFileSync(SK(d,'investigation-diagnosis'),fs.readFileSync(SK(d,'investigation-diagnosis'),'utf8').replace('paperworld-surfaces: chat, delegation, investigation','paperworld-surfaces: chat, delegation')),'surface_not_supported'],
  ['other project',d=>fs.writeFileSync(SK(d,'investigation-diagnosis'),fs.readFileSync(SK(d,'investigation-diagnosis'),'utf8').replace('paperworld-data: general','paperworld-data: project\n  paperworld-project: studio')),'other_project'],
  ['needs a capability Luna lacks',d=>fs.writeFileSync(SK(d,'investigation-diagnosis'),fs.readFileSync(SK(d,'investigation-diagnosis'),'utf8').replace('paperworld-data: general','paperworld-data: general\n  paperworld-requires: repo-write')),'missing_capability:repo-write']];
 for(const [label,mutate,reason] of cases){
  const root=tempRoot(mutate);
  const r=make(ON,{root})('investigation-review');
  assert.equal(r.text,'',label);assert.equal(r.manifest.status,'denied',label);
  assert.deepEqual(r.manifest.denied.map(x=>x.name+':'+x.reason),['investigation-diagnosis:'+reason],label);
  // other Luna skills are unaffected
  assert.equal(make(ON,{root})('idea').manifest.status,'selected',label);
 }
 // unauthorised by the registry: not assigned to Luna on that surface
 const reg=createRegistry({'studio-director':{surfaces:{chat:['songwriting','suno-prompting']}},
  'listening-director':{surfaces:{'daily-idea':['product-improvement']}}});
 const r=make(ON,{registry:reg})('investigation-review');
 assert.equal(r.text,'');assert.deepEqual(r.manifest.denied.map(x=>x.reason),['not_assigned']);
 // a broken skills root: nothing loads, nothing is invented
 assert.equal(make(ON,{root:path.join(os.tmpdir(),'no-such-luna-root-'+process.pid)})('idea').text,'');
});

// ---------- separation ----------
test('Stage 1: the skills are working methods only (no project facts, evidence, owner preferences, permission or action markers)',()=>{
 const projectWords=/Listening Mirror|Friends|concert|TicketSwap|Spotify|setlist|Luna|Matt|Crow|owner prefers|the owner likes|mr-tanq|github\.com|PAPERWORLD|Data Health|Inspector/;
 const authority=/You CAN|you may (run|execute|deploy|merge)|allowed to (run|execute|deploy|merge)|permission is granted|START_DEVELOPER_TASK|CREATE_SUNO_SONG|SAVE_TASK|REMIND_WEEKLY|PAPERWORLD_PROPOSAL/;
 for(const name of Object.keys(L.LAYOUT)){
  const raw=fs.readFileSync(SK(ROOT,name),'utf8');
  assert.doesNotMatch(raw.replace(/paperworld-[a-z]+:/g,''),projectWords,name);assert.doesNotMatch(raw,authority,name);
  const {loadSkill}=require('../server/skills/skill-loader.cjs');
  const s=loadSkill(ROOT,name);
  assert.equal(s.paperworld.data,'general');assert.equal(s.paperworld.project,null);assert.deepEqual([...s.paperworld.requires],[]);
  assert.equal(s.version,'1.0');assert.deepEqual([...s.references],[]);assert.equal(s.allowedToolsDeclared,false);
  assert.deepEqual([...L.lunaSegments(s)].length,L.LAYOUT[name].length);
 }
 // the block that reaches the prompt, exactly
 const r=make(ON)('idea');
 assert.ok(r.text.startsWith('\nLUNA SKILL product-improvement v1.0 (a working method only: not project facts, not evidence, not permission or authority):\n'));
 assert.ok(r.text.endsWith('\nEND LUNA SKILL.\n'));
 // the policy grants no tool to any Luna skill
 const {decide}=require('../server/skills/skill-policy.cjs'),{loadSkill}=require('../server/skills/skill-loader.cjs');
 for(const [n,surface] of [['investigation-diagnosis','investigation'],['developer-task-planning','task-planning'],['product-improvement','daily-idea']])
  assert.deepEqual(decide({registry:REGISTRY,directorId:'listening-director',surface,skill:loadSkill(ROOT,n)}),{allowed:true,reason:null,tools:[]});
});

test('Stage 1: in the composer the skill is its own `skills` part (public hash), separate from knowledge, evidence, memory and permissions',()=>{
 const luna=make(ON)('delegation',{task:'investigate'});
 const c=R.delegation({route:'listening-director',director:require('../server/matt-delegation.cjs').CAPABILITIES['listening-director'],
  luna,memoryText:'\nMEM\n',dialogue:'[]',message:'m'});
 const row=c.manifest.parts.find(p=>p.source==='luna-skills');
 assert.equal(row.layer,'skills');assert.equal(row.private,false);assert.match(row.sha256,/^[0-9a-f]{64}$/);
 const order=c.manifest.parts.map(p=>p.source);
 assert.ok(order.indexOf('luna-knowledge')<order.indexOf('luna-skills')&&order.indexOf('luna-skills')<order.indexOf('approved-memory'));
 assert.deepEqual(c.manifest.lunaSkills.selected.map(s=>s.name),['investigation-diagnosis']);
 // OFF: same recipe, no part, the manifest records why
 const off=R.delegation({route:'listening-director',director:require('../server/matt-delegation.cjs').CAPABILITIES['listening-director'],
  luna:make({})('delegation',{task:'investigate'}),memoryText:'\nMEM\n',dialogue:'[]',message:'m'});
 assert.ok(!off.manifest.parts.some(p=>p.source==='luna-skills'));assert.equal(off.manifest.lunaSkills.reason,'luna_skills_off');
 assert.equal(off.text,c.text.replace(luna.text,''));
});

test('Stage 1: no new authority — the planner draft is never execution, L8 tasks stay planned-only, no network or AI in selection',()=>{
 const luna=make(ON)('task-planning');
 const p=planner.buildTaskPrompt({message:'The list is empty, fix it',directorId:'listening-director',luna});
 assert.match(p,/This is a draft of ONE small, testable coding task, not authority to execute\./);
 assert.match(p,/Do not change \.github, \.paperworld, assets, workflows, secrets or deployments\./);
 assert.ok(p.includes(luna.text));
 const plan=planner.prepareTaskPlan({message:'The list is empty, fix it',directorId:'listening-director',projectId:'listening',
  modelOutput:JSON.stringify({title:'Fix',summary:'Check first.',acceptance:['The list shows concerts'],requiredTests:[require('../server/v5-task-spec.cjs').REGISTRY.listening.testIds[0]],
   allowedPaths:[require('../server/v5-task-spec.cjs').REGISTRY.listening.paths[0]],maxFiles:1})});
 assert.equal(plan.autoStart,false);assert.equal(plan.requiresOwnerSession,true);
 // L8 finding tasks: planned-only text unchanged in Luna's knowledge
 assert.match(require('../server/project-knowledge/luna-knowledge.cjs').OPERATIONS,/It is created as PLANNED ONLY and never runs\./);
 // selection makes no network call and reads no clock
 const f=globalThis.fetch,now=Date.now;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('network')};Date.now=()=>{calls++;return now()};
 try{const g=make(ON);for(const s of SURFACES)for(const t of [undefined,'investigate','build'])g(s,{task:t})}finally{globalThis.fetch=f;Date.now=now}
 assert.equal(calls,0);
 const src=fs.readFileSync(path.join(__dirname,'..','server','luna','luna-skills.cjs'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 assert.ok(!/fetch\(|https?:|child_process|sendAndWait|createSession|dispatchVerify|dispatches/.test(src));
});

test('Stage 1: every Luna surface is wired to the selector with the explicit context named above',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
 assert.match(read('server/director-direct-chat.cjs'),/const luna=isLuna\?lunaSkills\(review\?'investigation-review':'chat'\):null;/);
 assert.match(read('server/director-direct-chat.cjs'),/const specLuna=agentId==='listening-director'\?lunaSkills\('task-planning',\{task:'build'\}\):null;/);
 assert.match(read('server/matt-delegation.cjs'),/lunaSkills\(review\?'investigation-review':'delegation',\{task:review\?'investigate':routeAction===null\?undefined:routeAction\}\)/);
 assert.match(read('server/matt-delegation.cjs'),/routeAction=intent\?\.action\|\|null;/);
 assert.match(read('server/matt-delegation.cjs'),/const specLuna=route==='listening-director'\?lunaSkills\('task-planning',\{task:'build'\}\):null;/);
 assert.match(read('server/initiative-proposals.cjs'),/luna:d\.id==='listening-director'\?lunaSkills\('idea',\{task:'improve'\}\):null/);
 assert.match(read('server/matt-worker-delegation.cjs'),/const reviewLuna=lunaSkills\('investigation-review',\{task:'investigate'\}\);/);
 // the scope turn takes no skill (its answer format is one word)
 assert.doesNotMatch(read('server/director-context/recipes.cjs').match(/function investigationScope[\s\S]*?\n\}/)[0],/luna/);
 // render.yaml does not switch Luna Skills on
 assert.doesNotMatch(read('render.yaml'),/PAPERWORLD_LUNA_SKILLS/);
});
