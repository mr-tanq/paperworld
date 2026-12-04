'use strict';
// Skills Engine V1, step 3: Crow migration (parity only, offline, no AI).
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const layout=require('../server/crow/prompt-layout.cjs');
const {crowContext,createCrowContext,legacyText,skillSegments,contentSha,NEEDED,SKILLS_ROOT}=require('../server/crow/crow-context.cjs');
const knowledge=require('../server/project-knowledge/lost-wanderer.cjs');
const owner=require('../server/owner-defaults/crow.cjs');
const safety=require('../server/crow/safety-rules.cjs');
const fallback=require('../server/crow/craft-fallback.cjs');
const {loadCatalog}=require('../server/skills/skill-loader.cjs');
const {createRegistry,REGISTRY}=require('../server/skills/skill-registry.cjs');
const legacyGuide=require('../server/crow-songwriting-guide.cjs'),legacyBible=require('../server/crow-project-bible.cjs');
const FIXTURE=JSON.parse(fs.readFileSync('tests/fixtures/skills-golden-prompts.json','utf8'));
const sha=t=>crypto.createHash('sha256').update(t).digest('hex');
const quiet=()=>{};
const LEGACY=legacyBible.forCrow()+legacyGuide.forCrow();
const SOURCES={'knowledge:lost-wanderer':knowledge.SEGMENTS,'owner:crow':owner.SEGMENTS,'safety:crow':safety.SEGMENTS,
 'skill:songwriting':fallback.SEGMENTS.songwriting,'skill:suno-prompting':fallback.SEGMENTS['suno-prompting'],'frame':layout.FRAME};
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'pw-crow-'));
function copySkills(){const root=tmp();for(const n of ['songwriting','suno-prompting']){fs.mkdirSync(path.join(root,n));
 fs.copyFileSync(path.join(SKILLS_ROOT,n,'SKILL.md'),path.join(root,n,'SKILL.md'))}return root}
const skillLines=t=>[...new Set(Object.values(fallback.SEGMENTS).flatMap(o=>Object.values(o)).flat())].filter(l=>l&&t.includes(l));

test('classification: every line of the old guide and bible is in exactly one layer, in the original order',()=>{
 const multiset=a=>a.slice().sort();
 const body=l=>l.flatMap(([id,layer])=>SOURCES[layer][id]);
 assert.deepEqual(multiset(body(layout.GUIDE_BODY).map(sha)),multiset(FIXTURE.crowSources.guide),'guide: same lines (multiset)');
 assert.deepEqual(multiset(body(layout.BIBLE_BODY).map(sha)),multiset(FIXTURE.crowSources.bible),'bible: same lines (multiset)');
 assert.deepEqual(body(layout.GUIDE_BODY).map(sha),FIXTURE.crowSources.guide,'guide: same order');
 assert.deepEqual(body(layout.BIBLE_BODY).map(sha),FIXTURE.crowSources.bible,'bible: same order');
 // Each segment is defined in exactly one module and every defined segment is used once.
 const used=[...layout.GUIDE_BLOCK,...layout.BIBLE_BLOCK];
 assert.equal(new Set(used.map(([id])=>id)).size,used.length,'no segment used twice');
 for(const [layer,src] of Object.entries(SOURCES))
  assert.deepEqual(Object.keys(src).sort(),used.filter(([,l])=>l===layer).map(([id])=>id).sort(),layer);
 for(const [,layer] of used)assert.ok(layout.LAYERS.includes(layer));
});
test('parity: the legacy exports are byte-identical to the frozen baseline',()=>{
 const lines=t=>t.split('\n').map(sha);
 assert.deepEqual(lines(legacyGuide.GUIDE),FIXTURE.crowSources.guide);
 assert.deepEqual(lines(legacyBible.BIBLE),FIXTURE.crowSources.bible);
 assert.equal(sha(legacyGuide.forCrow()),FIXTURE.crowSources.guideBlock);
 assert.equal(sha(legacyBible.forCrow()),FIXTURE.crowSources.bibleBlock);
 assert.equal(sha(legacyGuide.currentBriefPriority()),FIXTURE.crowSources.briefCheck);
 assert.equal(legacyText(),LEGACY);
});
test('parity: the skills engine recomposes exactly the same text on every Crow surface, from the real skills',()=>{
 for(const s of ['chat','delegation','thursday-song']){
  const r=crowContext(s);
  assert.equal(r.text,LEGACY,s);assert.equal(r.engine,'on');
  assert.deepEqual(r.fallbacks,[],s+': no fallback needed');assert.deepEqual(r.denied,[]);
  assert.deepEqual(r.manifest.map(m=>m.name+':'+m.source),['songwriting:skill','suno-prompting:skill']);
  assert.deepEqual(r.manifest.map(m=>m.version),['1.1','1.0']);
  for(const m of r.manifest){assert.match(m.sha256,/^[0-9a-f]{64}$/);assert.match(m.contentSha256,/^[0-9a-f]{64}$/)}
 }
});
test('rollback: PAPERWORLD_SKILLS_ENGINE=off serves the pre-step-3 composition, same bytes',()=>{
 for(const v of ['off','OFF','Off']){
  const r=createCrowContext({env:{PAPERWORLD_SKILLS_ENGINE:v},warn:quiet})('chat');
  assert.equal(r.engine,'off');assert.equal(r.text,LEGACY);
 }
 assert.equal(createCrowContext({env:{PAPERWORLD_SKILLS_ENGINE:'on'},warn:quiet})('chat').engine,'on');
});
test('legacy fallback: a missing skills folder (technical failure) still gives the same text, and is reported',()=>{
 const warns=[];
 const r=createCrowContext({root:path.join(tmp(),'none'),env:{},warn:(...a)=>warns.push(a.join(' '))})('delegation');
 assert.equal(r.text,LEGACY);
 assert.deepEqual(r.fallbacks.map(f=>f.name+':'+f.why),['songwriting:not_loaded','suno-prompting:not_loaded']);
 // Each fallback carries the real fingerprint of the text that reached the model, never null...
 for(const m of r.manifest){assert.equal(m.source,'legacy-fallback');assert.match(m.sha256,/^[0-9a-f]{64}$/);assert.equal(m.contentSha256,m.sha256)}
 // ...equal to the content fingerprint of the real skill when the texts are the same.
 const real=crowContext('delegation').manifest;
 assert.deepEqual(r.manifest.map(m=>m.contentSha256),real.map(m=>m.contentSha256));
 assert.deepEqual(r.manifest.map(m=>m.contentSha256),['songwriting','suno-prompting'].map(n=>contentSha(fallback.SEGMENTS[n])));
 assert.ok(warns.some(w=>/crow legacy fallback/.test(w)));
});
test('legacy fallback: an invalid SKILL.md or broken segments fall back, the valid skill is still used',()=>{
 let root=copySkills();
 fs.appendFileSync(path.join(root,'songwriting','SKILL.md'),'\n'+'x\n'.repeat(600));// body too long: loader refuses
 let r=createCrowContext({root,env:{},warn:quiet})('chat');
 assert.equal(r.text,LEGACY);assert.deepEqual(r.manifest.map(m=>m.name+':'+m.source),['suno-prompting:skill','songwriting:legacy-fallback']);
 root=copySkills();
 const f=path.join(root,'suno-prompting','SKILL.md');
 fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('<!-- segment: guide-27-36 -->','<!-- segment: guide-27-99 -->'));
 r=createCrowContext({root,env:{},warn:quiet})('chat');
 assert.equal(r.text,LEGACY);assert.deepEqual(r.fallbacks.map(f=>f.name+':'+f.why),['suno-prompting:segments_mismatch']);
});
test('a fallback can NEVER bypass a policy denial',()=>{
 const noSkillLines=(t,why)=>assert.deepEqual(skillLines(t),[],why);
 const safetyLines=Object.values(safety.SEGMENTS).flat();
 // 1. Crow is not assigned the skills on this surface: omitted, even with the skills missing (fallback available).
 let registry=createRegistry({'studio-director':{surfaces:{chat:['songwriting','suno-prompting']}}});
 for(const root of [SKILLS_ROOT,path.join(tmp(),'none')]){
  const r=createCrowContext({root,registry,env:{},warn:quiet})('delegation');
  noSkillLines(r.text,'not assigned');assert.deepEqual(r.fallbacks,[]);
  for(const l of safetyLines)assert.ok(r.text.includes(l),'safety rules stay');
 }
 // 2. Assigned on a surface the skills do not support, skills missing: the
 //    pinned descriptor is judged by the same policy and refused.
 registry=createRegistry({'studio-director':{surfaces:{'daily-idea':['songwriting','suno-prompting']}}});
 let r=createCrowContext({root:path.join(tmp(),'none'),registry,env:{},warn:quiet})('daily-idea');
 noSkillLines(r.text,'surface');assert.deepEqual(r.fallbacks,[]);
 assert.deepEqual(r.denied.map(d=>d.name+':'+d.reason),['songwriting:surface_not_supported','suno-prompting:surface_not_supported']);
 // 3. Same with the real skills present: the policy denies, nothing falls back.
 r=createCrowContext({registry,env:{},warn:quiet})('daily-idea');
 noSkillLines(r.text,'surface, real skills');assert.deepEqual(r.fallbacks,[]);
 // 4. The allowed case (assigned, supported surface, skills missing) does fall back.
 registry=createRegistry({'studio-director':{surfaces:{chat:['songwriting']}}});
 r=createCrowContext({root:path.join(tmp(),'none'),registry,env:{},warn:quiet})('chat');
 assert.deepEqual(r.fallbacks.map(f=>f.name),['songwriting']);
 assert.ok(!r.text.includes(Object.values(fallback.SEGMENTS['suno-prompting'])[0][0]),'unassigned suno-prompting stays out');
 // 5. Unknown surfaces: nothing.
 for(const s of ['constructor','email',undefined])noSkillLines(crowContext(s).text,String(s));
});
test('Crow\'s context goes to Crow only, with the engine ON and with the rollback OFF (identity checked first)',()=>{
 const {DIRECTORS}=require('../server/skills/skill-registry.cjs');
 const others=[...Object.keys(DIRECTORS).filter(id=>id!=='studio-director'),'matt','ghost','',null,'constructor','__proto__'];
 assert.equal(others.length,11);
 for(const env of [{},{PAPERWORLD_SKILLS_ENGINE:'off'},{PAPERWORLD_SKILLS_ENGINE:'OFF'},{PAPERWORLD_SKILLS_ENGINE:'on'}]){
  const ctx=createCrowContext({env,warn:quiet});
  for(const id of others)for(const s of ['chat','delegation','thursday-song','daily-idea','weekly-shop']){
   const r=ctx(s,{directorId:id});
   assert.equal(r.text,'',JSON.stringify(env)+' '+id+' '+s);
   assert.deepEqual(r.manifest,[]);assert.deepEqual(r.denied.map(d=>d.reason),['not_crow']);
  }
  assert.equal(ctx('chat').text,LEGACY,'Crow still gets it: '+JSON.stringify(env));
 }
 // A registry that (wrongly) puts another Director in the studio project changes nothing.
 const fake={director:id=>({project:'studio',private:false,capabilities:[],surfaces:{}}),assigned:()=>['songwriting','suno-prompting']};
 for(const env of [{},{PAPERWORLD_SKILLS_ENGINE:'off'}])
  assert.equal(createCrowContext({registry:fake,env,warn:quiet})('chat',{directorId:'listening-director'}).text,'');
});
test('rollback OFF records the exact legacy text fingerprints for the ledger',()=>{
 const r=createCrowContext({env:{PAPERWORLD_SKILLS_ENGINE:'off'},warn:quiet})('chat');
 assert.deepEqual(r.manifest.map(m=>m.name+':'+m.source),['songwriting:legacy-off','suno-prompting:legacy-off']);
 assert.deepEqual(r.manifest.map(m=>m.contentSha256),crowContext('chat').manifest.map(m=>m.contentSha256));
});
test('Render build includes .github/skills (whole repo, no root dir or ignore rules) and the code finds it',()=>{
 const yaml=fs.readFileSync('render.yaml','utf8');
 assert.doesNotMatch(yaml,/rootDir|buildFilter|ignoredPaths/,'Render builds from the repository root');
 assert.match(yaml,/startCommand: node server\/render-matt\.cjs/);
 assert.ok(!fs.existsSync('.renderignore'),'no Render ignore file');
 const ignored=fs.readFileSync('.gitignore','utf8').split('\n').map(s=>s.trim());
 assert.ok(!ignored.some(l=>/^\/?\.github|skills/.test(l)),'.github/skills is tracked');
 assert.equal(SKILLS_ROOT,path.join(__dirname,'..','.github','skills'));
 const tracked=require('node:child_process').execSync('git ls-files .github/skills',{encoding:'utf8'}).trim().split('\n').sort();
 assert.deepEqual(tracked,['.github/skills/developer-task-planning/SKILL.md','.github/skills/investigation-diagnosis/SKILL.md',
  '.github/skills/product-improvement/SKILL.md','.github/skills/songwriting/SKILL.md','.github/skills/suno-prompting/SKILL.md']);
});
test('the fallback copy and descriptors are identical to the real skills (no silent drift)',()=>{
 const cat=loadCatalog(SKILLS_ROOT);
 // Crow's skills have a legacy fallback; Luna's skills (Stage 1) deliberately have none (they fail closed).
 assert.deepEqual(cat.errors,[]);assert.deepEqual([...cat.skills.keys()].filter(n=>Object.hasOwn(fallback.SEGMENTS,n)),['songwriting','suno-prompting']);
 assert.deepEqual([...cat.skills.keys()].filter(n=>!Object.hasOwn(fallback.SEGMENTS,n)),['developer-task-planning','investigation-diagnosis','product-improvement']);
 for(const [name,skill] of [...cat.skills].filter(([n])=>Object.hasOwn(fallback.SEGMENTS,n))){
  assert.deepEqual(JSON.parse(JSON.stringify(skillSegments(skill))),JSON.parse(JSON.stringify(fallback.SEGMENTS[name])),name+' text');
  assert.deepEqual(JSON.parse(JSON.stringify(skill.paperworld)),JSON.parse(JSON.stringify(fallback.DESCRIPTORS[name].paperworld)),name+' metadata');
  assert.deepEqual(Object.keys(skillSegments(skill)),[...NEEDED[name]]);
 }
 assert.deepEqual(REGISTRY.assigned('studio-director','chat'),['songwriting','suno-prompting']);
});
test('separation: the skills hold general know-how only (no canon, no owner preferences)',()=>{
 const markers=/Wanderer|Xibalba|Aftermath|DistroKid|nylon|trumpet|bolero|baritone|Syros|Rezart|Bon Iver|64 BPM/i;
 for(const n of ['songwriting','suno-prompting']){
  const raw=fs.readFileSync(path.join(SKILLS_ROOT,n,'SKILL.md'),'utf8');
  assert.doesNotMatch(raw,markers,n);
  for(const l of Object.values(fallback.SEGMENTS[n]).flat())assert.doesNotMatch(l,markers,n+' fallback');
 }
 // Owner decisions (review of #337): these lines are owner defaults / project knowledge.
 const sw=fs.readFileSync(path.join(SKILLS_ROOT,'songwriting','SKILL.md'),'utf8');
 assert.doesNotMatch(sw,/acoustic folk|English lyrics by default/);
 assert.deepEqual(Object.keys(fallback.SEGMENTS.songwriting),['guide-02-03','guide-18','guide-56']);
 assert.ok(owner.SEGMENTS['guide-12-13']&&owner.SEGMENTS['guide-53-54']);
 assert.equal(safety.SEGMENTS['bible-79-83'].length,5);assert.equal(knowledge.SEGMENTS['bible-84-85'].length,2);
 assert.match(knowledge.SEGMENTS['bible-84-85'].join(' '),/back catalog/);
 // Canon lives in project knowledge, preferences in owner defaults.
 assert.equal(knowledge.PROJECT,'studio');
 assert.ok(Object.values(knowledge.SEGMENTS).flat().some(l=>/Xibalba Records/.test(l)));
 assert.ok(Object.values(owner.SEGMENTS).flat().some(l=>/fingerpicked nylon/.test(l)));
 assert.ok(Object.values(safety.SEGMENTS).flat().some(l=>/does not grant external actions/.test(l)));
});
test('privacy: no new text: every line in the new modules and skills was already in the old guide or bible',()=>{
 const known=new Set([...FIXTURE.crowSources.guide,...FIXTURE.crowSources.bible]);
 const legacyBlocks=new Set([...legacyGuide.forCrow().split('\n'),...legacyBible.forCrow().split('\n')].map(sha));
 for(const [layer,src] of Object.entries(SOURCES))for(const l of Object.values(src).flat())
  assert.ok(known.has(sha(l))||legacyBlocks.has(sha(l)),layer+': a line that was not in the old texts');
 for(const n of ['songwriting','suno-prompting']){
  const segs=skillSegments(loadCatalog(SKILLS_ROOT).skills.get(n));
  for(const l of Object.values(segs).flat())assert.ok(legacyBlocks.has(sha(l)),n);
 }
});
test('no other Director prompt path uses the Crow layers',()=>{
 const users=[];
 const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue}
  if(/\.c?js$/.test(e.name)&&/require\([^)]*crow\/crow-context\.cjs/.test(fs.readFileSync(p,'utf8')))users.push(p)}};
 walk('server');walk('js');
 // server/skills/evals/version-eval.cjs is offline tooling (V2 PR 3): it composes Crow's
 // prompt only to compare a candidate with today's, never sends it, and no request path uses it.
 assert.deepEqual(users.sort(),['server/crow-project-bible.cjs','server/crow-songwriting-guide.cjs','server/director-direct-chat.cjs',
  'server/initiative-proposals.cjs',
  // L17: Luna's candidate check composes Crow's prompt only to prove a Luna skill change leaves it byte-identical; it sends nothing.
  'server/luna/luna-eval.cjs','server/matt-delegation.cjs',
  // V2 PR 7: the blind A/B runner composes Crow's prompt for both versions (behind both switches + the owner's cost approval).
  'server/skills/evals/ab-runner.cjs','server/skills/evals/version-eval.cjs',
  // V2 PR 8: the monitor reads only the active manifest (skill name, version, content hash); it composes and sends nothing.
  'server/skills/monitoring/monitor-observe.cjs',
  // V2 PR 5: offline proposal engine (closed by default); reads the skill's segments to show the diff, never composes or sends.
  'server/skills/proposals/proposal-engine.cjs',
  // V2 PR 6: the submit route uses only SKILLS_ROOT (to copy the skills for the candidate); it composes nothing.
  'server/skills/proposals/proposal-submit.cjs',
  // V2 PR 4: reads only the manifest (active version + content sha) for the Passport; the text is never used or sent.
  'server/skills/skill-evolution-view.cjs']);
 const src=f=>fs.readFileSync(f,'utf8');
 assert.match(src('server/director-direct-chat.cjs'),/const crow=agentId==='studio-director'\?crowContext\('chat'\):null;/);
 assert.match(src('server/matt-delegation.cjs'),/const crow=route==='studio-director'\?crowContext\('delegation'\):null;/);
 // L12: the builders hand Crow's context to the shared composer recipes, which place its text once per prompt.
 assert.match(src('server/director-direct-chat.cjs'),/directorContext\.directChat\(\{[^}]*\bcrow,/);
 assert.match(src('server/matt-delegation.cjs'),/directorContext\.delegation\(\{[^}]*\bcrow,/);
 assert.equal(src('server/director-context/recipes.cjs').match(/P\('skills','crow-context',crow\?crow\.text:''\)/g).length,2);
 assert.match(src('server/initiative-proposals.cjs'),/function songPrompt[\s\S]{0,400}directorContext\.thursdaySong\(\{crow:crowContext\('thursday-song'\)/);
 assert.match(src('server/director-context/recipes.cjs'),/function thursdaySong[\s\S]{0,600}P\('skills','crow-context',crow\.text\)/);
});
test('golden: all 24 prompts are unchanged with the engine on AND with the rollback switch off',async()=>{
 const {captureAll,fingerprint}=require('./golden/prompt-capture.cjs');
 const prev=process.env.PAPERWORLD_SKILLS_ENGINE;
 try{
  for(const v of [undefined,'off']){
   if(v===undefined)delete process.env.PAPERWORLD_SKILLS_ENGINE;else process.env.PAPERWORLD_SKILLS_ENGINE=v;
   const now=fingerprint(await captureAll());
   const changed=Object.keys(FIXTURE.cases).filter(k=>now[k]?.sha256!==FIXTURE.cases[k].sha256);
   assert.deepEqual(changed,[],'engine '+(v||'on'));
  }
 }finally{if(prev===undefined)delete process.env.PAPERWORLD_SKILLS_ENGINE;else process.env.PAPERWORLD_SKILLS_ENGINE=prev}
});
