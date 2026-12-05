'use strict';
// Shared Autonomy A1.R4 — the browser's Director membership lists read the Capability Registry.
// js/director-registry.js is GENERATED from the registry's BROWSER_VIEWS (scripts/browser-director-registry.cjs) and is
// the only Director list the migrated browser files read: js/cloud.js (direct chat, weekly ideas, Matt targets and the
// wellbeing consent), js/agents.js (Matt's delegation list), js/agent-conversation-store.js, js/matt-history.js,
// js/skill-week.js, js/app.js and js/world-dialogue.js. Behaviour parity is checked against the pre-migration code of
// main 8654843 (tests/fixtures/a1-r4-legacy/ and tests/fixtures/a1-r4-browser-lists.json).
// Offline and deterministic: no network, no database, no AI.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ROOT=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const GEN=require('../scripts/browser-director-registry.cjs');
const BROWSER=require('../js/director-registry.js');
const LISTS=require('./fixtures/a1-r4-browser-lists.json');
const LEGACY=n=>require('./fixtures/a1-r4-legacy/'+n+'.js');
const ALL_IDS=[...R.directors(),'matt','listening-developer','pokemon-developer','paperworld-director','unknown-director',
 '__proto__','constructor','toString','','LISTENING-DIRECTOR',' listening-director'];
const sorted=a=>[...a].sort();

// Load browser files the way index.html does: classic scripts sharing one global, no CommonJS.
function browserGlobal(files,preset={}){
 const g={console,Date,JSON,Error,Promise,URLSearchParams,Object,Array,Set,Map,...preset};
 vm.createContext(g);
 for(const f of files)vm.runInContext(read(f),g,{filename:f});
 return g;
}
const SESSION=JSON.stringify({access_token:'synthetic.access.token',refresh_token:'synthetic-refresh',expires_at:Date.now()+3600e3});
const storage=()=>({getItem:()=>SESSION,setItem(){},removeItem(){}});
const outcome=async fn=>{try{await fn();return 'ok'}catch(e){return e.message}};

async function cloudSurfaces(api){
 const rows=[...R.directors(),'matt','unknown-director'].map((id,i)=>({id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),
  director_id:id,title:'Synthetic idea',why:'Synthetic reason',task:'Synthetic task',created_at:'2026-12-05T00:00:00Z'}));
 const fetcher=async()=>({ok:true,status:200,json:async()=>rows,text:async()=>JSON.stringify(rows)});
 const client=api.createClient({fetcher,storage:storage()});
 const chat={},matt={};
 for(const id of ALL_IDS)chat[id]=await outcome(()=>client.askDirector(id,''));
 for(const target of ['auto',...ALL_IDS])for(const consent of [false,true])
  matt[target+'|'+consent]=await outcome(()=>client.delegateMatt('',{targetDirector:target,wellbeingConsent:consent}));
 return {chat,matt,proposals:(await client.listProposals()).map(p=>p.directorId)};
}
// The behaviour of the pre-migration code, from its verbatim lists.
function legacyCloud(){
 const chats=new Set(LISTS['cloud.DIRECTOR_CHATS']),choices=LISTS['cloud.delegateMatt.choices'];
 const chat={},matt={};
 for(const id of ALL_IDS)chat[id]=chats.has(id)?'Message must be 1–1200 characters':'Unsupported Director';
 for(const target of ['auto',...ALL_IDS])for(const consent of [false,true]){
  const w=target==='wellbeing-director';
  matt[target+'|'+consent]=(!choices.includes(target)||(w&&!consent)||(!w&&consent))?
   'Explicit project selection and wellbeing consent required':'Message must be 1–1200 characters';
 }
 return {chat,matt,proposals:LISTS['cloud.listProposals']};
}

test('A1.R4: js/director-registry.js is generated from the registry and current',()=>{
 assert.equal(read('js/director-registry.js'),GEN.generate(),'run node scripts/browser-director-registry.cjs --write');
 assert.deepEqual(JSON.parse(JSON.stringify({...BROWSER,director:undefined,isDirector:undefined,directorIds:undefined,
  privateIds:undefined,publicDirectors:undefined})),JSON.parse(JSON.stringify(R.BROWSER_VIEWS)));
 // every registered Director, in registry order, with its registry role, UI project and private flag
 assert.deepEqual([...BROWSER.directorIds],R.directors());
 for(const id of R.directors()){
  const d=R.director(id);
  assert.deepEqual({...BROWSER.director(id)},{id,name:d.role,uiProject:d.uiProject,private:d.private},id);
 }
 // the lists are the A1.R3 chat surfaces (same source as the server) and the browser.proposals opt-in
 assert.deepEqual([...BROWSER.directChatIds],Object.keys(R.CHAT_VIEWS.directProfiles));
 assert.deepEqual([...BROWSER.mattTargets],[...R.CHAT_VIEWS.mattTargets]);
 assert.deepEqual([...BROWSER.mattConsentIds],[...R.CHAT_VIEWS.privateMattIds]);
 assert.deepEqual([...BROWSER.mattReplyIds],[...R.CHAT_VIEWS.autoDirectorIds]);
 assert.ok(Object.isFrozen(BROWSER)&&Object.isFrozen(BROWSER.directors)&&BROWSER.directors.every(Object.isFrozen));
});

test('A1.R4 parity: every migrated list keeps exactly its pre-migration members',()=>{
 assert.deepEqual([...BROWSER.proposalDirectorIds],LISTS['cloud.listProposals']);
 assert.deepEqual([...BROWSER.directChatIds],LISTS['cloud.DIRECTOR_CHATS']);
 assert.deepEqual([...BROWSER.mattTargets],LISTS['cloud.delegateMatt.choices'],'same members, same order');
 assert.deepEqual([...BROWSER.mattConsentIds],LISTS['cloud.delegateMatt.consent']);
 assert.deepEqual(sorted(BROWSER.mattReplyIds),sorted(LISTS['world-dialogue.mattDelegated']));
 // the verbatim lists really were the code of main 8654843
 const legacy=fs.readFileSync(path.join(__dirname,'fixtures/a1-r4-legacy/agents.js'),'utf8');
 assert.match(legacy,/matt:\{name:'Matt',role:'chief',project:'town',reportsTo:'human',canDelegateTo:\['listening-director','pokemon-director','wellbeing-director','studio-director'\]\}/);
});

test('A1.R4 parity: js/cloud.js direct chat, Matt targets, wellbeing consent and weekly ideas behave exactly as before',async()=>{
 const expected=legacyCloud();
 // Node (CommonJS) path
 assert.deepEqual(await cloudSurfaces(require('../js/cloud.js')),expected);
 // browser path: the generated registry then cloud.js as classic scripts, as index.html loads them
 const g=browserGlobal(['js/director-registry.js','js/cloud.js']);
 assert.deepEqual(await cloudSurfaces(g.PaperworldCloud),expected);
});

test('A1.R4 parity: agents, conversation store, Matt history and the skills week behave exactly as before',async()=>{
 // js/agents.js: identical except the order of Matt's delegation list (only ever read with includes())
 const now=require('../js/agents.js'),old=LEGACY('agents');
 assert.deepEqual(sorted(now.AGENTS.matt.canDelegateTo),sorted(old.AGENTS.matt.canDelegateTo));
 assert.deepEqual(JSON.parse(JSON.stringify({...now.AGENTS,matt:{...now.AGENTS.matt,canDelegateTo:null}})),
  JSON.parse(JSON.stringify({...old.AGENTS,matt:{...old.AGENTS.matt,canDelegateTo:null}})));
 assert.deepEqual(now.PROJECTS,old.PROJECTS);assert.deepEqual(now.OPERATIONS,old.OPERATIONS);
 for(const from of ALL_IDS)for(const to of ALL_IDS)assert.deepEqual(now.route(from,to),old.route(from,to),from+'→'+to);
 for(const op of old.OPERATIONS)for(const from of ALL_IDS)for(const to of ALL_IDS){
  const h={from,to,operation:op,request:'Synthetic handoff request'};
  assert.deepEqual(await outcome(()=>now.proposeHandoff(h)),await outcome(()=>old.proposeHandoff(h)),op+':'+from+'→'+to);
 }
 // js/agent-conversation-store.js: the same thread ids are accepted and refused
 const transport=async(p,o)=>({p,o});
 const store=require('../js/agent-conversation-store.js').create({transport}),oldStore=LEGACY('agent-conversation-store').create({transport});
 for(const id of ALL_IDS)assert.equal(await outcome(()=>store.start(id)),await outcome(()=>oldStore.start(id)),id);
 // js/matt-history.js: the same replies and notifications are encoded, decoded and recovered
 const mh=require('../js/matt-history.js'),omh=LEGACY('matt-history');
 for(const director of ALL_IDS){
  assert.equal(await outcome(()=>mh.encode(director,'Synthetic reply')),await outcome(()=>omh.encode(director,'Synthetic reply')),director);
  for(const kind of [undefined,'notification','chat_notice','reply']){
   const v='@paperworld-matt:v1:'+JSON.stringify({director,text:'Synthetic text',...(kind?{kind}:{})});
   assert.deepEqual(mh.decode(v),omh.decode(v),director+':'+kind);
   const rows=[{role:'human',content:'Synthetic question'},{role:'agent',content:v}];
   assert.deepEqual(mh.recover(rows),omh.recover(rows),'recover '+director+':'+kind);
  }
 }
 // js/skill-week.js: the same candidates (id and name, same order) and the same private Directors
 const sw=require('../js/skill-week.js'),osw=LEGACY('skill-week');
 assert.deepEqual(JSON.parse(JSON.stringify(sw.CANDIDATES)),JSON.parse(JSON.stringify(osw.CANDIDATES)));
 assert.deepEqual(sorted(sw.PRIVATE),sorted(osw.PRIVATE));
 const asked=[];
 const cloud={skillPassport:async(id,period)=>{asked.push(id+':'+period);return null}};
 await sw.load(cloud);const mine=asked.splice(0);await osw.load(cloud);
 assert.deepEqual(mine,asked,'the skills week asks about the same Directors');
});

test('A1.R4 privacy: the browser view carries only membership, never server-only authority or private data',()=>{
 const src=read('js/director-registry.js');
 const data=JSON.parse(src.match(/const DATA=(\{.*\});/)[1]);
 assert.deepEqual(Object.keys(data),[...GEN.VIEW_KEYS]);
 for(const d of data.directors)assert.deepEqual(Object.keys(d),[...GEN.DIRECTOR_KEYS],d.id);
 const text=JSON.stringify(data);
 // no capability, project scope, repository, contract, Matt profile, route line, alias, worker or consent wording
 for(const c of R.capabilities())assert.ok(!text.includes('"'+c+'"'),c);
 for(const banned of ['capabilit','routeGrantsWrites','allowedPaths','testIds','maxFiles','repository','mr-tanq/','contract',
  'domain','routeLines','aliases','snapshot','profile','reportsTo','consent"','-developer','Listening Mirror Director',
  'Pokémon','engine','service_role','sb_secret','token','memory','Wellbeing'])
  assert.ok(!text.includes(banned),banned);
 for(const p of R.ENGINE_VIEWS.engineProjectIds)for(const root of R.engineProject(p).allowedPaths)assert.ok(!text.includes('"'+root+'"'),root);
 // no executable code beyond reading its own literal data
 for(const banned of ['fetch(','XMLHttpRequest','localStorage','document.','import(','eval(','Function('])
  assert.ok(!src.includes(banned),banned);
 // the private Directors are exactly the registry's, and stay off every non-consented Matt surface
 assert.deepEqual([...BROWSER.privateIds],R.directors().filter(id=>R.director(id).private));
 assert.deepEqual([...BROWSER.privateIds],['wellbeing-director','markets-director']);
 for(const id of BROWSER.privateIds){
  assert.ok(!BROWSER.mattReplyIds.includes(id),id+' is never relayed as a Matt reply');
  assert.ok(!BROWSER.publicDirectors.some(d=>d.id===id),id);
  assert.ok(!BROWSER.mattTargets.includes(id)||BROWSER.mattConsentIds.includes(id),id+' is a Matt target only with consent');
 }
 assert.ok(!BROWSER.mattTargets.includes('markets-director'),'Matt never routes to Mike');
 const skillWeek=require('../js/skill-week.js');
 for(const id of BROWSER.privateIds)assert.ok(!skillWeek.CANDIDATES.some(([c])=>c===id)&&skillWeek.PRIVATE.has(id),id);
 // the browser view grants nothing: the server-side chat lists (A1.R3) are unchanged and remain the authority
 assert.deepEqual(Object.keys(R.CHAT_VIEWS.directProfiles),[...BROWSER.directChatIds]);
});

test('A1.R4 fail closed: without the registry, or with a malformed one, every Director surface is refused',async()=>{
 const files=['js/cloud.js','js/agents.js','js/agent-conversation-store.js','js/matt-history.js','js/skill-week.js'];
 const malformed={directChatIds:'studio-director',mattTargets:{0:'auto'},mattConsentIds:null,proposalDirectorIds:[1,{}],
  directorIds:7,mattReplyIds:'studio-director',directors:[{id:'studio-director'},null,{id:'x',name:'X'}]};
 for(const [label,preset] of [['missing',{}],['malformed',{PaperworldDirectorRegistry:malformed}]]){
  const g=browserGlobal(files,preset);
  const s=await cloudSurfaces(g.PaperworldCloud);
  for(const [id,r] of Object.entries(s.chat))assert.equal(r,'Unsupported Director',label+' chat '+id);
  for(const [k,r] of Object.entries(s.matt))assert.equal(r,'Explicit project selection and wellbeing consent required',label+' matt '+k);
  assert.deepEqual(s.proposals,[],label+' proposals');
  assert.deepEqual([...g.PaperworldAgents.AGENTS.matt.canDelegateTo],[],label+' Matt delegates to nobody');
  assert.equal(g.PaperworldAgents.route('matt','studio-director'),false,label);
  const store=g.PaperworldAgentStore.create({transport:async()=>({})});
  for(const id of R.directors())assert.equal(await outcome(()=>store.start(id)),'Unknown agent',label+' store '+id);
  assert.equal(await outcome(()=>store.start('matt')),'ok',label+' Matt keeps his thread');
  for(const id of R.directors())assert.equal(await outcome(()=>g.PaperworldMattHistory.encode(id,'x')),'invalid_matt_reply',label+' '+id);
  assert.equal(g.PaperworldMattHistory.decode('@paperworld-matt:v1:'+JSON.stringify({director:'shop-director',kind:'notification',text:'x'})),null);
  assert.deepEqual([...g.PaperworldSkillWeek.CANDIDATES],[],label+' no skills-week candidate');
 }
 // unknown ids are refusals in the registry view itself, never a default
 for(const id of ['unknown-director','__proto__','constructor','',null,undefined,42])
  assert.ok(BROWSER.director(id)===null&&BROWSER.isDirector(id)===false,String(id));
 // the UI files that read the view in the page refuse when it is absent
 assert.match(read('js/app.js'),/const REGISTERED_DIRECTORS=Object\.freeze\(\[\.\.\.\(window\.PaperworldDirectorRegistry\?\.directorIds\|\|\[\]\)\]\);/);
 assert.match(read('js/world-dialogue.js'),/const directChatDirector=id=>\(window\.PaperworldDirectorRegistry\?\.directChatIds\|\|\[\]\)\.includes\(id\);/);
 assert.match(read('js/world-dialogue.js'),/result\.delegated&&\(window\.PaperworldDirectorRegistry\?\.mattReplyIds\|\|\[\]\)\.includes\(result\.directorId\)/);
});

test('A1.R4: a malformed browser opt-in is a registry startup error, and the generator refuses unexpected fields',()=>{
 const base={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:null,private:false,capabilities:['plan']};
 for(const browser of [{proposals:'yes'},{proposals:true,extra:true},{},[],null,{proposals:false}])
  assert.throws(()=>R.deriveBrowserViews({directors:[{...base,browser}]}),/registry_browser_shape:paperworld-director/,JSON.stringify(browser));
 assert.throws(()=>R.deriveBrowserViews({directors:[{...base,role:'<img src=x>'}]}),/registry_browser_director:paperworld-director/);
 assert.throws(()=>GEN.generate({...R.BROWSER_VIEWS,capabilities:[]}),/browser_registry_unexpected_view/);
 assert.throws(()=>GEN.generate({...R.BROWSER_VIEWS,directors:[{...R.BROWSER_VIEWS.directors[0],capabilities:['plan']}]}),
  /browser_registry_unexpected_field/);
 assert.throws(()=>GEN.generate({...R.BROWSER_VIEWS,directChatIds:['ghost-director']}),/browser_registry_unknown_member:directChatIds/);
});

test('A1.R4 Alex-lite readiness: a proposed Director joins only the surfaces it opts into, without being registered',()=>{
 const alex={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:'paperworld',private:false,routeGrantsWrites:false,
  capabilities:['plan','read_repo','write_branch','run_tests','draft_pr']};
 const engineProjects={paperworld:{repository:'mr-tanq/paperworld',director:'paperworld-director',allowedPaths:['js/','css/','tests/'],
  testIds:['unit'],testPaths:['tests/'],maxFiles:10}};
 // registration alone: listed as a Director (public), on no surface
 const bare=R.deriveBrowserViews({directors:[alex],engineProjects});
 assert.deepEqual(bare.directors.at(-1),{id:'paperworld-director',name:'Alex',uiProject:'paperworld',private:false});
 for(const k of ['directChatIds','mattTargets','mattConsentIds','mattReplyIds','proposalDirectorIds'])
  assert.deepEqual([...bare[k]],[...R.BROWSER_VIEWS[k]],k);
 // with explicit opt-ins: direct chat and weekly ideas only (no Matt route, which needs its own reviewed profile)
 const opted=R.deriveBrowserViews({directors:[{...alex,chat:{direct:{name:'Alex',project:'PAPERWORLD'}},browser:{proposals:true}}],engineProjects});
 assert.deepEqual([...opted.directChatIds],[...R.BROWSER_VIEWS.directChatIds,'paperworld-director']);
 assert.deepEqual([...opted.proposalDirectorIds],[...R.BROWSER_VIEWS.proposalDirectorIds,'paperworld-director']);
 assert.deepEqual([...opted.mattTargets],[...R.BROWSER_VIEWS.mattTargets]);
 // the generated browser file would carry it, while the committed file and the live registry are unchanged
 const generated=GEN.generate(opted);
 assert.ok(generated.includes('{"id":"paperworld-director","name":"Alex","uiProject":"paperworld","private":false}'));
 assert.ok(!generated.includes('mr-tanq/paperworld')&&!generated.includes('write_branch'));
 assert.ok(!read('js/director-registry.js').includes('paperworld-director'));
 assert.ok(!R.directors().includes('paperworld-director'));
 assert.equal(BROWSER.isDirector('paperworld-director'),false);
});

test('A1.R4: character, artwork and workshop configuration stay separate and optional',()=>{
 // the registry view has no portrait, sprite, position, colour or room data
 const text=read('js/director-registry.js');
 for(const banned of ['portrait','sheet','.png','.webp','position','colour','color','interior','door','sprite'])
  assert.ok(!text.includes(banned),banned);
 // the character and art files keep their own maps; a registered Director without artwork still loads its profile fallback
 const profiles=require('../js/agent-profiles.js');
 for(const id of R.directors())assert.ok(profiles.get(id),id);
 assert.equal(typeof profiles.get('paperworld-director'),typeof profiles.get('unknown-director'));
 for(const f of ['js/agent-profiles.js','js/town-hall-interior.js','js/workspace-interior.js','js/village-board.js'])
  assert.ok(!read(f).includes('PaperworldDirectorRegistry'),f+' is character/artwork configuration, not membership');
});

test('A1.R4: index.html loads the registry view before every consumer, and CI runs this test',()=>{
 const html=read('index.html');
 const at=f=>{const i=html.indexOf('src="./js/'+f+'.js');assert.ok(i>0,f);return i};
 const reg=at('director-registry');
 for(const f of ['cloud','agent-conversation-store','agents','matt-history','skill-week','app','world-dialogue'])
  assert.ok(reg<at(f),'director-registry.js loads before '+f+'.js');
 assert.match(html,/<script src="\.\/js\/director-registry\.js\?v=a1-r4" defer><\/script>/);
 const wf=read('.github/workflows/private-agent-chat-tests.yml');
 for(const f of ['js/director-registry.js','scripts/browser-director-registry.cjs','tests/a1-r4-browser-registry.test.cjs',
  'tests/fixtures/a1-r4-browser-lists.json'])assert.ok(wf.includes("'"+f+"'"),'paths: '+f);
 assert.ok(wf.includes('tests/a1-r4-browser-registry.test.cjs \\'),'unit list');
});
