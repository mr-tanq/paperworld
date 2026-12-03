'use strict';
// Skills Engine V1, step 2: loader, registry, policy and router (offline, no AI).
// Every skill here is synthetic and written to a temporary directory at runtime.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {parseFrontmatter}=require('../server/skills/frontmatter.cjs');
const {loadSkill,loadCatalog,LIMITS}=require('../server/skills/skill-loader.cjs');
const {createRegistry,REGISTRY,DIRECTORS}=require('../server/skills/skill-registry.cjs');
const {decide}=require('../server/skills/skill-policy.cjs');
const {createRouter}=require('../server/skills/skill-router.cjs');
const {validate,scanText}=require('../scripts/validate-skills.cjs');

const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'pw-skills-'));
const fm=(name,extra='',meta='  version: "1.0"')=>`---\nname: ${name}\ndescription: Synthetic test skill for ${name}.\n${extra}metadata:\n${meta}\n---\n`;
function makeSkill(root,name,{body='# Steps\nDo the synthetic thing.\n',refs={},extra='',meta}={}){
 const dir=path.join(root,name);fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'SKILL.md'),fm(name,extra,meta)+body);
 if(Object.keys(refs).length){fs.mkdirSync(path.join(dir,'references'),{recursive:true});
  for(const [f,t] of Object.entries(refs))fs.writeFileSync(path.join(dir,'references',f),t)}
 return dir;
}
const code=fn=>{try{fn()}catch(e){return e.code||e.message}return 'no_error'};

// ---------- frontmatter parser ----------
test('parser: accepts the spec fields and one level of string metadata',()=>{
 const {data,body}=parseFrontmatter('---\nname: a-b\ndescription: "Says: hi"\nlicense: MIT\ncompatibility: text only\nallowed-tools: Read\nmetadata:\n  version: "1.2"\n  paperworld-data: general\n---\nBody\n');
 assert.equal(data.name,'a-b');assert.equal(data.description,'Says: hi');
 assert.deepEqual({...data.metadata},{version:'1.2','paperworld-data':'general'});
 assert.equal(body,'Body\n');
});
test('parser: refuses every unsupported or ambiguous YAML form (fail closed)',()=>{
 const base=l=>'---\nname: x\ndescription: d\n'+l+'---\nB';
 const bad={
  duplicate_key:base('name: y\n'),
  duplicate_meta_key:base('metadata:\n  version: "1"\n  version: "2"\n'),
  unknown_key:base('owner: someone\n'),
  anchor:base('license: &a MIT\n'),
  alias:base('license: *a\n'),
  tag:base('license: !!str MIT\n'),
  flow_seq:base('license: [a, b]\n'),
  flow_map:base('license: {a: b}\n'),
  block_scalar:base('license: |\n  MIT\n'),
  folded_scalar:base('license: >\n  MIT\n'),
  comment:base('# hidden\n'),
  blank_line:base('\n'),
  tab:base('license:\tMIT\n'),
  bad_indent:base('   license: MIT\n'),
  nested_meta:base('metadata:\n  a:\n    b: c\n'),
  unquoted_colon:base('license: a: b\n'),
  bad_escape:base('license: "a\\nb"\n'),
  bom:'\uFEFF---\nname: x\ndescription: d\n---\nB',
  no_open:'name: x\n---\n',
  no_close:'---\nname: x\ndescription: d\n',
  control_char:base('license: a\u0007b\n'),
  too_long:'---\nname: x\ndescription: '+'d'.repeat(9000)+'\n---\nB'
 };
 for(const [k,t] of Object.entries(bad))assert.notEqual(code(()=>parseFrontmatter(t)),'no_error',k);
});

// ---------- loader ----------
test('loader: a valid skill loads with spec fields, our metadata and an integrity hash',()=>{
 const root=tmp();
 makeSkill(root,'demo-skill',{body:'# Demo\nSee [guide](references/guide.md).\n',refs:{'guide.md':'Synthetic reference.\n'},
  meta:'  version: "1.0"\n  paperworld-data: project\n  paperworld-project: studio\n  paperworld-surfaces: chat, delegation'});
 const s=loadSkill(root,'demo-skill');
 assert.equal(s.version,'1.0');assert.match(s.sha256,/^[0-9a-f]{64}$/);
 assert.deepEqual([...s.files],['SKILL.md','references/guide.md']);
 assert.equal(s.paperworld.project,'studio');assert.deepEqual([...s.paperworld.surfaces],['chat','delegation']);
 assert.ok(Object.isFrozen(s)&&Object.isFrozen(s.references));
 assert.equal(loadSkill(root,'demo-skill').sha256,s.sha256,'deterministic');
});
test('loader: the hash covers every reference file (changing a reference changes the version)',()=>{
 const root=tmp();
 const dir=makeSkill(root,'hashed',{body:'Use [a](references/a.md).\n',refs:{'a.md':'one\n'}});
 const before=loadSkill(root,'hashed').sha256;
 fs.writeFileSync(path.join(dir,'references','a.md'),'two\n');
 assert.notEqual(loadSkill(root,'hashed').sha256,before);
 fs.writeFileSync(path.join(dir,'references','a.md'),'one\n');
 assert.equal(loadSkill(root,'hashed').sha256,before);
});
test('loader: name rules (spec + reserved words + must match its directory)',()=>{
 const root=tmp();
 for(const n of ['Bad','-a','a-','a--b','a_b','../x'])assert.equal(code(()=>loadSkill(root,n)),'bad_skill_name',n);
 assert.equal(code(()=>loadSkill(root,'a'.repeat(LIMITS.name+1))),'bad_skill_name');
 makeSkill(root,'my-claude-helper');assert.equal(code(()=>loadSkill(root,'my-claude-helper')),'reserved_skill_name');
 makeSkill(root,'anthropic-x');assert.equal(code(()=>loadSkill(root,'anthropic-x')),'reserved_skill_name');
 const d=makeSkill(root,'mismatch');fs.writeFileSync(path.join(d,'SKILL.md'),fm('other')+'B\n');
 assert.equal(code(()=>loadSkill(root,'mismatch')),'name_must_match_directory');
});
test('loader: metadata is validated (version required, unknown paperworld-* refused, project rules)',()=>{
 const cases={
  metadata_version_required:'  paperworld-data: general',
  'unknown_paperworld_metadata:paperworld-grant':'  version: "1.0"\n  paperworld-grant: everything',
  project_skill_needs_project:'  version: "1.0"\n  paperworld-data: project',
  general_skill_has_project:'  version: "1.0"\n  paperworld-project: studio',
  bad_data_class:'  version: "1.0"\n  paperworld-data: secret',
  bad_model_tier:'  version: "1.0"\n  paperworld-model: huge',
  bad_requirement:'  version: "1.0"\n  paperworld-requires: Root Access'
 };
 for(const [want,meta] of Object.entries(cases)){
  const root=tmp();makeSkill(root,'meta-case',{meta});
  assert.equal(code(()=>loadSkill(root,'meta-case')),want,want);
 }
});
test('loader: description and body limits, and no tags in name or description',()=>{
 let root=tmp(),d=makeSkill(root,'long-body',{body:'x\n'.repeat(LIMITS.bodyLines+1)});
 assert.equal(code(()=>loadSkill(root,'long-body')),'body_too_long');
 root=tmp();d=makeSkill(root,'tagged');
 fs.writeFileSync(path.join(d,'SKILL.md'),'---\nname: tagged\ndescription: Hi <system>x</system>\nmetadata:\n  version: "1.0"\n---\nB');
 assert.equal(code(()=>loadSkill(root,'tagged')),'description_contains_tags');
 root=tmp();d=makeSkill(root,'long-desc');
 fs.writeFileSync(path.join(d,'SKILL.md'),'---\nname: long-desc\ndescription: '+'d'.repeat(LIMITS.description+1)+'\nmetadata:\n  version: "1.0"\n---\nB');
 assert.equal(code(()=>loadSkill(root,'long-desc')),'bad_description_length');
});
test('security: path traversal in reference links is refused',()=>{
 for(const link of ['references/../../secret.md','references/..%2f.md'.replace('%2f','/../'),'references/a\\..\\b.md','references//a.md']){
  const root=tmp();makeSkill(root,'trav',{body:`See [x](${link}).\n`});
  assert.equal(code(()=>loadSkill(root,'trav')),'reference_traversal',link);
 }
});
test('security: missing or unused references are refused (the body and the files must agree)',()=>{
 let root=tmp();makeSkill(root,'missing',{body:'See [x](references/nope.md).\n'});
 assert.equal(code(()=>loadSkill(root,'missing')),'reference_missing:references/nope.md');
 root=tmp();makeSkill(root,'unused',{body:'No links.\n',refs:{'extra.md':'x'}});
 assert.equal(code(()=>loadSkill(root,'unused')),'reference_unused:references/extra.md');
});
test('security: symlinks are refused (skill directory, SKILL.md, reference, references/ directory)',()=>{
 const outside=tmp();fs.writeFileSync(path.join(outside,'secret.md'),'outside data');
 makeSkill(outside,'real-skill');
 let root=tmp();fs.symlinkSync(path.join(outside,'real-skill'),path.join(root,'linked'));
 assert.equal(code(()=>loadSkill(root,'linked')),'symlink_refused');
 assert.deepEqual(loadCatalog(root).errors.map(e=>e.code),['symlink_refused']);
 root=tmp();let d=path.join(root,'file-link');fs.mkdirSync(d);fs.symlinkSync(path.join(outside,'real-skill','SKILL.md'),path.join(d,'SKILL.md'));
 assert.equal(code(()=>loadSkill(root,'file-link')),'symlink_refused');
 root=tmp();d=makeSkill(root,'ref-link',{body:'See [s](references/secret.md).\n'});
 fs.mkdirSync(path.join(d,'references'));fs.symlinkSync(path.join(outside,'secret.md'),path.join(d,'references','secret.md'));
 assert.equal(code(()=>loadSkill(root,'ref-link')),'symlink_refused');
 root=tmp();d=makeSkill(root,'dir-link',{body:'See [s](references/secret.md).\n'});
 fs.symlinkSync(outside,path.join(d,'references'));
 assert.equal(code(()=>loadSkill(root,'dir-link')),'symlink_refused');
});
test('security: oversized files, too many references and total size are refused',()=>{
 let root=tmp(),d=makeSkill(root,'big');fs.appendFileSync(path.join(d,'SKILL.md'),'x'.repeat(LIMITS.skillFile));
 assert.equal(code(()=>loadSkill(root,'big')),'file_too_large');
 root=tmp();makeSkill(root,'big-ref',{body:'See [r](references/r.md).\n',refs:{'r.md':'x'.repeat(LIMITS.reference+1)}});
 assert.equal(code(()=>loadSkill(root,'big-ref')),'file_too_large');
 const many={};let body='';for(let i=0;i<=LIMITS.references;i++){many['r'+i+'.md']='x';body+=`[r](references/r${i}.md)\n`}
 root=tmp();makeSkill(root,'many',{body,refs:many});
 assert.equal(code(()=>loadSkill(root,'many')),'too_many_references');
 const big={};body='';for(let i=0;i<5;i++){big['b'+i+'.md']='x'.repeat(LIMITS.reference-10);body+=`[b](references/b${i}.md)\n`}
 root=tmp();makeSkill(root,'total',{body,refs:big});
 assert.equal(code(()=>loadSkill(root,'total')),'skill_too_large');
});
test('security: V1 runs no scripts: scripts/, assets/, nested folders and other files are refused',()=>{
 const cases=[['scripts/run.sh','unexpected_directory:scripts'],['assets/x.png','unexpected_directory:assets'],
  ['notes.txt','unexpected_file:notes.txt'],['references/deep/x.md','unexpected_directory:references/deep'],
  ['references/x.js','unexpected_file:references/x.js']];
 for(const [rel,want] of cases){
  const root=tmp(),d=makeSkill(root,'extra');
  fs.mkdirSync(path.dirname(path.join(d,rel)),{recursive:true});fs.writeFileSync(path.join(d,rel),'x');
  assert.equal(code(()=>loadSkill(root,'extra')),want,rel);
 }
});
test('loader: invalid UTF-8 and a missing SKILL.md are refused',()=>{
 let root=tmp(),d=makeSkill(root,'bytes');
 fs.writeFileSync(path.join(d,'SKILL.md'),Buffer.concat([Buffer.from(fm('bytes')),Buffer.from([0xff,0xfe])]));
 assert.equal(code(()=>loadSkill(root,'bytes')),'not_utf8');
 root=tmp();fs.mkdirSync(path.join(root,'empty'));
 assert.equal(code(()=>loadSkill(root,'empty')),'skill_md_missing');
});
test('catalog: broken skills are reported and never partially loaded; loose files in the root are refused',()=>{
 const root=tmp();makeSkill(root,'good');makeSkill(root,'bad',{meta:'  paperworld-data: general'});
 fs.writeFileSync(path.join(root,'README.md'),'x');
 const c=loadCatalog(root);
 assert.deepEqual([...c.skills.keys()],['good']);
 assert.deepEqual(c.errors.map(e=>e.entry+':'+e.code),['README.md:unexpected_file_in_root','bad:metadata_version_required']);
 assert.equal(loadCatalog(path.join(root,'none')).skills.size,0,'no root, no skills');
});
test('validator: same loader plus a supplementary personal-pattern scan; prints codes, never content',()=>{
 assert.deepEqual(scanText('Write to someone@example.com\nIBAN NL91ABNA0417164300\ncall +30 691 234 5678\ncard 4111 1111 1111 1111').map(h=>h.split('@')[0]),
  ['email','iban','phone','card']);
 assert.deepEqual(scanText('Version 1.2, 5 steps, chorus x2.'),[]);
 const root=tmp();makeSkill(root,'leaky',{body:'Contact someone@example.com\n'});
 const r=validate(root);
 assert.equal(r.count,1);assert.deepEqual(r.problems,['leaky: personal_pattern:email@7 (SKILL.md)']);
 assert.ok(!r.problems.join('').includes('example.com'),'no content in the output');
});

// ---------- registry ----------
test('registry: built from the real Director list; unknown Directors, surfaces, keys and duplicates throw',()=>{
 assert.deepEqual(Object.keys(DIRECTORS).sort(),['listening-director','markets-director','pokemon-director','shop-director','studio-director','wellbeing-director']);
 assert.equal(code(()=>createRegistry({'matt':{}})),'unknown_director:matt');
 assert.equal(code(()=>createRegistry({'studio-director':{surfaces:{email:['a']}}})),'unknown_surface:email');
 assert.equal(code(()=>createRegistry({'studio-director':{tools:['bash']}})),'bad_entry_key:tools');
 assert.equal(code(()=>createRegistry({'studio-director':{surfaces:{chat:['a','a']}}})),'bad_assignment:studio-director/chat');
 assert.equal(code(()=>createRegistry({'studio-director':{capabilities:['x','x']}})),'bad_capabilities:studio-director');
 assert.equal(code(()=>createRegistry([])),'bad_registry');
 const r=createRegistry({'studio-director':{surfaces:{chat:['b','a']}}});
 assert.deepEqual([...r.assigned('studio-director','chat')],['b','a'],'load order kept');
 assert.deepEqual([...r.assigned('studio-director','delegation')],[]);
 assert.equal(r.director('nobody'),null);assert.equal(r.director('markets-director').private,true);
 assert.ok(Object.isFrozen(r.director('studio-director').surfaces.chat));
});

// ---------- policy ----------
function world(){
 const root=tmp();
 makeSkill(root,'song-craft');
 makeSkill(root,'canon-check',{meta:'  version: "1.0"\n  paperworld-data: project\n  paperworld-project: studio'});
 makeSkill(root,'needs-approval',{meta:'  version: "1.0"\n  paperworld-requires: owner-approval, budget'});
 makeSkill(root,'needs-cap',{meta:'  version: "1.0"\n  paperworld-requires: publish-music'});
 makeSkill(root,'chat-only',{meta:'  version: "1.0"\n  paperworld-surfaces: chat'});
 makeSkill(root,'wants-tools',{extra:'allowed-tools: Bash Write\n'});
 makeSkill(root,'money-notes',{meta:'  version: "1.0"\n  paperworld-data: project\n  paperworld-project: markets'});
 const catalog=loadCatalog(root);assert.deepEqual(catalog.errors,[]);
 const all=['song-craft','canon-check','needs-approval','needs-cap','chat-only','wants-tools','money-notes'];
 const registry=createRegistry({
  'studio-director':{capabilities:['publish-music'],surfaces:{chat:all,delegation:['chat-only','song-craft']}},
  'markets-director':{surfaces:{chat:['song-craft','canon-check','money-notes']}},
  'pokemon-director':{surfaces:{chat:['needs-cap','money-notes']}}
 });
 return {catalog,registry,get:n=>catalog.skills.get(n)};
}
test('policy: allows only assigned skills on supported surfaces and never grants tools',()=>{
 const {registry,get}=world();
 const d=(directorId,surface,name,context)=>decide({registry,directorId,surface,skill:get(name),context});
 assert.deepEqual({...d('studio-director','chat','song-craft')},{allowed:true,reason:null,tools:[]});
 assert.equal(d('studio-director','daily-idea','song-craft').reason,'not_assigned');
 assert.equal(d('listening-director','chat','song-craft').reason,'not_assigned');
 assert.equal(d('studio-director','delegation','chat-only').reason,'surface_not_supported');
 const t=d('studio-director','chat','wants-tools');
 assert.equal(t.allowed,true);assert.deepEqual([...t.tools],[],'allowed-tools is recorded, never granted');
 assert.equal(get('wants-tools').allowedToolsDeclared,true);
 assert.ok(Object.isFrozen(t)&&Object.isFrozen(t.tools));
});
test('policy: project knowledge stays in its project; private projects take only general or their own skills',()=>{
 const {registry,get}=world();
 const d=(id,name)=>decide({registry,directorId:id,surface:'chat',skill:get(name)}).reason;
 assert.equal(d('studio-director','canon-check'),null);
 assert.equal(d('markets-director','canon-check'),'other_project');
 assert.equal(d('markets-director','money-notes'),null);
 assert.equal(d('markets-director','song-craft'),null);
 assert.equal(d('studio-director','money-notes'),'other_project');
 assert.equal(d('pokemon-director','money-notes'),'other_project');
});
test('policy: requirements are capabilities of the Director or trusted context, never self-granted',()=>{
 const {registry,get}=world();
 const d=(id,name,context)=>decide({registry,directorId:id,surface:'chat',skill:get(name),context}).reason;
 assert.equal(d('studio-director','needs-approval'),'requirement_unmet:owner-approval');
 assert.equal(d('studio-director','needs-approval',{ownerApproved:'yes',budgetOk:true}),'requirement_unmet:owner-approval','only literal true');
 assert.equal(d('studio-director','needs-approval',{ownerApproved:true}),'requirement_unmet:budget');
 assert.equal(d('studio-director','needs-approval',{ownerApproved:true,budgetOk:true}),null);
 assert.equal(d('studio-director','needs-cap'),null);
 assert.equal(d('pokemon-director','needs-cap'),'missing_capability:publish-music');
});
test('policy: fails closed on anything missing, unknown or throwing',()=>{
 const {registry,get}=world();
 assert.equal(decide({}).reason,'no_registry');
 assert.equal(decide().reason,'no_registry');
 assert.equal(decide({registry,directorId:'ghost',surface:'chat',skill:get('song-craft')}).reason,'unknown_director');
 assert.equal(decide({registry,directorId:'studio-director',surface:'chat',skill:{name:'song-craft'}}).reason,'skill_not_loaded');
 const evil={director:()=>{throw Error('boom')},assigned:()=>[]};
 assert.equal(decide({registry:evil,directorId:'studio-director',surface:'chat',skill:get('song-craft')}).reason,'policy_error');
 const weird=new Proxy({},{get(){throw Error('x')}});
 assert.equal(decide({registry,directorId:'studio-director',surface:'chat',skill:get('needs-approval'),context:weird}).reason,'policy_error');
 for(const v of [decide({}),decide({registry,directorId:'ghost'})])assert.equal(v.allowed,false);
});

// ---------- router ----------
test('router: deterministic, registry order, policy applied, manifest with versions',()=>{
 const {catalog,registry}=world();const router=createRouter({registry,catalog});
 const a=router.select({directorId:'studio-director',surface:'chat'});
 assert.deepEqual(a.skills.map(s=>s.name),['song-craft','canon-check','needs-cap','chat-only','wants-tools']);
 assert.deepEqual(a.denied.map(x=>x.name+':'+x.reason),['needs-approval:requirement_unmet:owner-approval','money-notes:other_project']);
 assert.deepEqual(a.manifest.map(m=>Object.keys(m).join()),Array(5).fill('name,version,sha256'));
 assert.deepEqual(router.select({directorId:'studio-director',surface:'chat'}),a,'same inputs, same output');
 assert.deepEqual(router.select({directorId:'shop-director',surface:'chat'}).skills,[]);
});
test('router: hints can only narrow the assigned list, never add skills',()=>{
 const {catalog,registry}=world();const router=createRouter({registry,catalog});
 const r=router.select({directorId:'studio-director',surface:'delegation',hints:['song-craft','canon-check','made-up',42]});
 assert.deepEqual(r.skills.map(s=>s.name),['song-craft']);
 assert.deepEqual([...r.ignoredHints],['canon-check','made-up']);
 assert.deepEqual(router.select({directorId:'studio-director',surface:'delegation',hints:'song-craft'}).skills,[],'non-array hints select nothing');
 assert.deepEqual(router.select({directorId:'studio-director',surface:'delegation',hints:[]}).skills,[]);
});
test('router: an assigned skill that failed to load is reported, not invented',()=>{
 const {catalog}=world();
 const registry=createRegistry({'studio-director':{surfaces:{chat:['not-there','song-craft']}}});
 const r=createRouter({registry,catalog}).select({directorId:'studio-director',surface:'chat'});
 assert.deepEqual(r.denied.map(x=>x.name+':'+x.reason),['not-there:skill_not_loaded']);
 assert.equal(code(()=>createRouter({registry})),'router_needs_registry_and_catalog');
});

// ---------- wired in for Crow only (step 3) ----------
test('step 3: the production registry assigns skills to Crow and (gated) Luna only, and only their context modules use the engine',()=>{
 for(const id of REGISTRY.directors()){
  const surfaces=Object.keys(REGISTRY.director(id).surfaces);
  if(id==='studio-director')assert.deepEqual(surfaces,['chat','delegation','thursday-song']);
  // Luna Intelligence Stage 1: Luna's three skills, behind PAPERWORLD_LUNA_SKILLS (OFF by default).
  else if(id==='listening-director')assert.deepEqual(surfaces,['chat','delegation','daily-idea','task-planning','investigation']);
  else assert.deepEqual(surfaces,[],id);
 }
 const offenders=[];
 const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){if(p!==path.join('server','skills'))walk(p);continue}
  // The read-only Skill Passport (V1.1) and Skill Evolution view (V2) may read skills too; they build no prompt.
  if(/\.(c?js|mjs)$/.test(e.name)&&/skills\/skill-(?!passport\.cjs|evolution-view\.cjs)|skills\/frontmatter/.test(fs.readFileSync(p,'utf8')))offenders.push(p)}};
 walk('server');walk('js');
 assert.deepEqual(offenders.sort(),[path.join('server','crow','crow-context.cjs'),path.join('server','luna','luna-skills.cjs')]);
 assert.deepEqual(validate(path.join('.github','skills')),{count:5,problems:[]},'repository skills validate');
});

// ---------- step 2 review hardening (regressions) ----------
test('hardening: private Directors (Dave, Mike) get no skill through delegation, whatever the registry says',()=>{
 const {get}=world();
 for(const id of ['wellbeing-director','markets-director']){
  // The real registry refuses such an assignment...
  assert.equal(code(()=>createRegistry({[id]:{surfaces:{delegation:['song-craft']}}})),'private_no_delegation:'+id);
  // ...and the policy refuses it even from a (buggy or hand-made) registry that allows it.
  const loose={director:()=>({project:DIRECTORS[id],private:true,capabilities:[],surfaces:{}}),assigned:()=>['song-craft','money-notes']};
  for(const n of ['song-craft','money-notes'])
   assert.equal(decide({registry:loose,directorId:id,surface:'delegation',skill:get(n)}).reason,'private_no_delegation',id+' '+n);
  const r=createRouter({registry:loose,catalog:world().catalog}).select({directorId:id,surface:'delegation'});
  assert.deepEqual(r.skills,[]);
 }
 const {registry}=world();
 assert.equal(decide({registry,directorId:'markets-director',surface:'chat',skill:get('money-notes')}).allowed,true,'their own chat still works');
});
test('hardening: the privacy scan covers the whole SKILL.md (description, frontmatter, metadata), not only the body',()=>{
 const cases={
  description:'---\nname: leak\ndescription: Ask someone@example.com first.\nmetadata:\n  version: "1.0"\n---\nB\n',
  metadata:'---\nname: leak\ndescription: d\nmetadata:\n  version: "1.0"\n  owner-note: "+30 691 234 5678"\n---\nB\n',
  license:'---\nname: leak\ndescription: d\nlicense: NL91ABNA0417164300\nmetadata:\n  version: "1.0"\n---\nB\n',
  compatibility:'---\nname: leak\ndescription: d\ncompatibility: card 4111 1111 1111 1111\nmetadata:\n  version: "1.0"\n---\nB\n'
 };
 for(const [k,t] of Object.entries(cases)){
  const root=tmp();fs.mkdirSync(path.join(root,'leak'));fs.writeFileSync(path.join(root,'leak','SKILL.md'),t);
  const r=validate(root);
  assert.equal(r.count,1,k+' loads');assert.equal(r.problems.length,1,k);
  assert.match(r.problems[0],/^leak: personal_pattern:(email|phone|iban|card)@\d+ \(SKILL\.md\)$/,k);
 }
});
test('hardening: reference files get the same UTF-8 check as SKILL.md',()=>{
 const root=tmp(),d=makeSkill(root,'bad-ref',{body:'See [r](references/r.md).\n',refs:{'r.md':'ok'}});
 fs.writeFileSync(path.join(d,'references','r.md'),Buffer.from([0x61,0xff,0xfe,0x62]));
 assert.equal(code(()=>loadSkill(root,'bad-ref')),'not_utf8');
 assert.deepEqual(loadCatalog(root).errors.map(e=>e.code),['not_utf8']);
});
test('hardening: loadSkill() checks the root like loadCatalog() (symlinked or missing root refused)',()=>{
 const real=tmp();makeSkill(real,'inside');
 const holder=tmp(),link=path.join(holder,'skills');fs.symlinkSync(real,link);
 assert.equal(code(()=>loadSkill(link,'inside')),'bad_skills_root');
 assert.equal(code(()=>loadCatalog(link)),'bad_skills_root');
 assert.equal(code(()=>loadSkill(path.join(holder,'none'),'inside')),'bad_skills_root');
 const file=path.join(holder,'f');fs.writeFileSync(file,'x');
 assert.equal(code(()=>loadSkill(file,'inside')),'bad_skills_root');
 assert.equal(loadSkill(real,'inside').name,'inside');
});
test('hardening: the policy refuses unknown or malformed metadata categories (even on hand-made skill objects)',()=>{
 const {registry,get}=world();
 const base=get('song-craft');
 const forged=pw=>({...base,paperworld:{...base.paperworld,...pw}});
 const d=s=>decide({registry,directorId:'studio-director',surface:'chat',skill:s}).reason;
 assert.equal(d(forged({data:'secret'})),'unknown_data_class');
 assert.equal(d(forged({data:undefined})),'unknown_data_class');
 assert.equal(d(forged({model:'huge'})),'unknown_model_tier');
 assert.equal(d(forged({requires:'owner-approval'})),'bad_skill_metadata');
 assert.equal(d(forged({surfaces:null})),'bad_skill_metadata');
 assert.equal(d(forged({data:'project',project:null})),'bad_skill_metadata');
 assert.equal(d(forged({project:'studio'})),'bad_skill_metadata');
 assert.equal(d(base),null);
});
test('hardening: invalid surface identifiers are handled safely by registry, policy and router',()=>{
 const {catalog,registry,get}=world();const router=createRouter({registry,catalog});
 for(const s of ['constructor','__proto__','toString','hasOwnProperty','CHAT','',undefined,null,42,['chat'],{}]){
  const a=registry.assigned('studio-director',s);
  assert.ok(Array.isArray(a)&&a.length===0,String(s));
  assert.equal(decide({registry,directorId:'studio-director',surface:s,skill:get('song-craft')}).reason,'unknown_surface',String(s));
  const r=router.select({directorId:'studio-director',surface:s});
  assert.deepEqual([r.skills.length,r.denied.length],[0,0],String(s));
 }
 for(const id of ['constructor','__proto__','toString'])assert.deepEqual([...registry.assigned(id,'chat')],[],id);
 assert.equal(code(()=>createRegistry({'studio-director':{surfaces:{constructor:['a']}}})),'unknown_surface:constructor');
 assert.equal(code(()=>createRouter({registry:{assigned:()=>'x',director:()=>null},catalog}).select({directorId:'x',surface:'chat'})),'registry_assigned_not_array');
});
