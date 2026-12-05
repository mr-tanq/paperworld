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
 // the browser-only surfaces are explicit opt-ins, never the roster
 for(const k of ['proposalDirectorIds','mattNotifyIds','skillsWeekIds'])
  assert.notDeepEqual([...BROWSER[k]],R.directors(),k+' is not "every registered Director"');
 assert.ok(!('publicDirectors' in BROWSER),'no roster-derived surface is exported');
 assert.ok(Object.isFrozen(BROWSER)&&Object.isFrozen(BROWSER.directors)&&BROWSER.directors.every(Object.isFrozen));
});

test('A1.R4 parity: every migrated list keeps exactly its pre-migration members',()=>{
 assert.deepEqual([...BROWSER.proposalDirectorIds],LISTS['cloud.listProposals']);
 assert.deepEqual([...BROWSER.directChatIds],LISTS['cloud.DIRECTOR_CHATS']);
 assert.deepEqual([...BROWSER.mattTargets],LISTS['cloud.delegateMatt.choices'],'same members, same order');
 assert.deepEqual([...BROWSER.mattConsentIds],LISTS['cloud.delegateMatt.consent']);
 assert.deepEqual(sorted(BROWSER.mattReplyIds),sorted(LISTS['world-dialogue.mattDelegated']));
 assert.deepEqual([...BROWSER.mattNotifyIds],LISTS['matt-history.NOTIFY_ONLY']);
 assert.deepEqual([...BROWSER.skillsWeekIds],LISTS['skill-week.CANDIDATES']);
 assert.deepEqual(['matt',...BROWSER.directChatIds],LISTS['app.CHAT_PEERS'],'app chat peers, same order');
 assert.match(fs.readFileSync(path.join(__dirname,'fixtures/a1-r4-legacy/matt-history.js'),'utf8'),
  /const NOTIFY_ONLY=new Set\(\['wellbeing-director','shop-director','markets-director'\]\);/);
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
  assert.ok(!BROWSER.skillsWeekIds.includes(id),id+' never appears in the public skills week');
  assert.ok(!BROWSER.mattTargets.includes(id)||BROWSER.mattConsentIds.includes(id),id+' is a Matt target only with consent');
 }
 assert.ok(!BROWSER.mattTargets.includes('markets-director'),'Matt never routes to Mike');
 const skillWeek=require('../js/skill-week.js');
 for(const id of BROWSER.privateIds)assert.ok(!skillWeek.CANDIDATES.some(([c])=>c===id)&&skillWeek.PRIVATE.has(id),id);
 // the browser view grants nothing: the server-side chat lists (A1.R3) are unchanged and remain the authority
 assert.deepEqual(Object.keys(R.CHAT_VIEWS.directProfiles),[...BROWSER.directChatIds]);
});

// The page-level consumers (js/app.js, js/world-dialogue.js) need a DOM, so their ACTUAL membership statements are
// extracted from the source and run against a given registry, together with the shared check they carry.
function pageLists(registry){
 const app=read('js/app.js'),ui=read('js/world-dialogue.js');
 const stmt=(src,re)=>{const m=src.match(re);assert.ok(m,String(re));return m[0]};
 const code=[GEN.MEMBERS_HELPER,
  stmt(app,/const CHAT_DIRECTORS=directorMembers\(window\.PaperworldDirectorRegistry,'directChatIds'\);/),
  stmt(app,/const CHAT_PEERS=\['matt',\.\.\.CHAT_DIRECTORS\];/),
  stmt(ui,/const DIRECT_CHAT_DIRECTORS=directorMembers\(window\.PaperworldDirectorRegistry,'directChatIds'\);/),
  stmt(ui,/const MATT_REPLY_DIRECTORS=directorMembers\(window\.PaperworldDirectorRegistry,'mattReplyIds'\);/),
  stmt(ui,/const directChatDirector=id=>DIRECT_CHAT_DIRECTORS\.includes\(id\);/),
  'out={chatPeers:CHAT_PEERS,journey:CHAT_DIRECTORS,directChat:ALL.filter(directChatDirector),mattReply:ALL.filter(id=>MATT_REPLY_DIRECTORS.includes(id))};'].join('\n');
 const g={window:{PaperworldDirectorRegistry:registry},ALL:ALL_IDS,out:null,Object,Array,Set};
 vm.runInNewContext(code,g);
 return JSON.parse(JSON.stringify(g.out));
}
// Everything the seven consumers expose, loaded as the page loads them (registry first when given).
async function consumerSurfaces(preset,files=[]){
 const g=browserGlobal([...files,'js/cloud.js','js/agents.js','js/agent-conversation-store.js','js/matt-history.js','js/skill-week.js'],preset);
 const store=g.PaperworldAgentStore.create({transport:async()=>({})});
 const threads={},encode={},notify={};
 for(const id of ALL_IDS){
  threads[id]=await outcome(()=>store.start(id));
  encode[id]=await outcome(()=>g.PaperworldMattHistory.encode(id,'x'));
  notify[id]=g.PaperworldMattHistory.decode('@paperworld-matt:v1:'+JSON.stringify({director:id,kind:'notification',text:'x'}))!==null;
 }
 return {cloud:await cloudSurfaces(g.PaperworldCloud),mattDelegates:[...g.PaperworldAgents.AGENTS.matt.canDelegateTo],threads,encode,notify,
  skillsWeek:JSON.parse(JSON.stringify(g.PaperworldSkillWeek.CANDIDATES)),
  page:pageLists(preset.PaperworldDirectorRegistry)};
}
const registryFrom=views=>{const g={};vm.createContext(g);vm.runInContext(GEN.generate(views),g);return g.PaperworldDirectorRegistry};

test('A1.R4: every consumer carries the same membership check and reads only explicit surfaces',()=>{
 const consumers=['js/cloud.js','js/agents.js','js/agent-conversation-store.js','js/matt-history.js','js/skill-week.js','js/app.js','js/world-dialogue.js'];
 assert.match(read('js/cloud.js'),/const roster=new Map\(registry\.directors\.map\(d=>\[d\.id,d\]\)\);/);
 assert.doesNotMatch(read('js/cloud.js').replace(GEN.MEMBERS_HELPER,''),/registry\.directors\.(?!map\(d=>\[d\.id,d\]\)\);)/);
 assert.match(read('js/skill-week.js'),/const out=directorMembers\(registry,'skillsWeekIds'\)\.map\(id=>\{const d=registry\.directors\.find\(x=>x\.id===id\);/);
 for(const f of consumers){
  const full=read(f);
  assert.equal(full.split(GEN.MEMBERS_HELPER).length,2,f+' carries the shared check once, verbatim');
  const src=full.replace(GEN.MEMBERS_HELPER,'');
  // no consumer derives a surface from the roster or reads a registry list without the check
  assert.doesNotMatch(src,/directorIds|publicDirectors|PaperworldDirectorRegistry\?\./,f);
  // the roster is read only by the skills week (privacy guard, names of opted-in candidates) and by js/cloud.js (the
  // private flags that tie Matt's targets to the consent rule)
  if(!['js/skill-week.js','js/cloud.js'].includes(f))assert.doesNotMatch(src,/registry\??\.directors/,f);
  const reads=[...src.matchAll(/directorMembers\((?:registry|window\.PaperworldDirectorRegistry),'([A-Za-z]+)'/g)].map(m=>m[1]);
  assert.ok(reads.length>0&&reads.every(k=>GEN.VIEW_KEYS.includes(k)&&k!=='directors'),f+': '+reads);
 }
});

test('A1.R4 fail closed: a missing, malformed or adversarial registry refuses every Director surface in every consumer',async()=>{
 const good=JSON.parse(JSON.stringify(R.BROWSER_VIEWS));
 const thrower={};for(const k of GEN.VIEW_KEYS)Object.defineProperty(thrower,k,{get(){throw Error('boom')},enumerable:true});
 const cases=[
  ['missing',undefined],['null',null],['string','studio-director'],['number',7],
  ['malformed',{directChatIds:'studio-director',mattTargets:{0:'auto'},mattConsentIds:null,proposalDirectorIds:[1,{}],
   mattReplyIds:'studio-director',mattNotifyIds:'shop-director',skillsWeekIds:'listening-director',
   directors:[{id:'studio-director'},null,{id:'x',name:'X'}]}],
  ['strings instead of lists',Object.fromEntries(GEN.VIEW_KEYS.map(k=>[k,k==='directors'?good.directors:good[k].join(',')]))],
  ['throwing getters',thrower],
  ['no roster',{...good,directors:undefined}],
  ['roster not a list',{...good,directors:{0:good.directors[0]}}],
  ['bad roster id',{...good,directors:[...good.directors,{id:'Bad Director',name:'X',uiProject:'x',private:false}]}],
  ['duplicate roster id',{...good,directors:[...good.directors,good.directors[0]]}],
  ['proto roster entry',{...good,directors:[...good.directors,{id:'__proto__'}]}]];
 // every list, one at a time: unknown id, non-string, duplicate, nested list, string, object
 for(const k of GEN.VIEW_KEYS.filter(k=>k!=='directors'))for(const [label,bad] of [['unknown',[...good[k],'ghost-director']],
  ['non-string',[...good[k],42]],['duplicate',[...good[k],...good[k].slice(-1)]],['nested',[good[k]]],['string',good[k].join('|')],
  ['object',{...good[k]}],['substring',good[k][1]||good[k][0]]])cases.push([k+' '+label,{...good,[k]:bad},k]);
 const none=await consumerSurfaces({});
 for(const [label,registry,only] of cases){
  const s=await consumerSurfaces({PaperworldDirectorRegistry:registry});
  if(!only){assert.deepEqual(s,none,label);continue}
  // a malformed list empties only that list; the others keep their members
  const ok=await consumerSurfaces({PaperworldDirectorRegistry:good});
  const emptied=await consumerSurfaces({PaperworldDirectorRegistry:{...good,[only]:[]}});
  assert.deepEqual(s,emptied,label);
  assert.notDeepEqual(emptied,ok,label+' (the list is used somewhere)');
 }
 // with no registry every Director is refused everywhere; Matt keeps his own thread
 for(const r of Object.values(none.cloud.chat))assert.equal(r,'Unsupported Director');
 for(const r of Object.values(none.cloud.matt))assert.equal(r,'Explicit project selection and wellbeing consent required');
 assert.deepEqual(none.cloud.proposals,[]);assert.deepEqual(none.mattDelegates,[]);assert.deepEqual(none.skillsWeek,[]);
 for(const id of R.directors()){
  assert.equal(none.threads[id],'Unknown agent',id);assert.equal(none.encode[id],'invalid_matt_reply',id);assert.equal(none.notify[id],false,id);
 }
 assert.equal(none.threads.matt,'ok');
 assert.deepEqual(none.page,{chatPeers:['matt'],journey:[],directChat:[],mattReply:[]});
 // the valid registry reproduces the pre-migration page lists
 const page=pageLists(BROWSER);
 assert.deepEqual(page.chatPeers,LISTS['app.CHAT_PEERS']);
 assert.deepEqual(page.directChat,LISTS['cloud.DIRECTOR_CHATS']);
 assert.deepEqual(sorted(page.mattReply),sorted(LISTS['world-dialogue.mattDelegated']));
 // unknown ids are refusals in the registry view itself, never a default
 for(const id of ['unknown-director','__proto__','constructor','',null,undefined,42])
  assert.ok(BROWSER.director(id)===null&&BROWSER.isDirector(id)===false,String(id));
});

test('A1.R4: a malformed browser opt-in is a registry startup error, and the generator refuses unexpected fields',()=>{
 const base={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:null,private:false,capabilities:['plan']};
 for(const browser of [{proposals:'yes'},{proposals:true,extra:true},{},[],null,{proposals:false},{skillsWeek:1},
  {mattNotifications:'true'},{directChat:true},{directorIds:true}])
  assert.throws(()=>R.deriveBrowserViews({directors:[{...base,browser}]}),/registry_browser_shape:paperworld-director/,JSON.stringify(browser));
 assert.throws(()=>R.deriveBrowserViews({directors:[{...base,role:'<img src=x>'}]}),/registry_browser_director:paperworld-director/);
 // a private Director never joins the public skills week; Matt relays a Director's replies or its notifications, not both
 assert.throws(()=>R.deriveBrowserViews({directors:[{...base,private:true,browser:{skillsWeek:true}}]}),/registry_browser_shape:paperworld-director/);
 const autoAlex={...base,chat:{direct:{name:'Alex',project:'PAPERWORLD'},matt:{order:9,auto:true,consult:false,
  profile:{name:'Alex',project:'PAPERWORLD',domain:'Synthetic',reportsTo:'matt'},routeLines:['paperworld-director = synthetic']}}};
 assert.ok(R.deriveBrowserViews({directors:[autoAlex]}).mattReplyIds.includes('paperworld-director'));
 assert.throws(()=>R.deriveBrowserViews({directors:[{...autoAlex,browser:{mattNotifications:true}}]}),/registry_browser_shape:paperworld-director/);
 assert.throws(()=>GEN.generate({...R.BROWSER_VIEWS,capabilities:[]}),/browser_registry_unexpected_view/);
 assert.throws(()=>GEN.generate({...R.BROWSER_VIEWS,directors:[{...R.BROWSER_VIEWS.directors[0],capabilities:['plan']}]}),
  /browser_registry_unexpected_field/);
 assert.throws(()=>GEN.generate({...R.BROWSER_VIEWS,directChatIds:['ghost-director']}),/browser_registry_unknown_member:directChatIds/);
});

test('A1.R4 Alex-lite readiness: a proposed Director joins only the surfaces it opts into, without being registered',async()=>{
 const alex={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:'paperworld',private:false,routeGrantsWrites:false,
  capabilities:['plan','read_repo','write_branch','run_tests','draft_pr']};
 const engineProjects={paperworld:{repository:'mr-tanq/paperworld',director:'paperworld-director',allowedPaths:['js/','css/','tests/'],
  testIds:['unit'],testPaths:['tests/'],maxFiles:10}};
 // registration alone: listed in the display roster (public), on no surface
 const bare=R.deriveBrowserViews({directors:[alex],engineProjects});
 assert.deepEqual(bare.directors.at(-1),{id:'paperworld-director',name:'Alex',uiProject:'paperworld',private:false});
 for(const k of GEN.VIEW_KEYS.filter(k=>k!=='directors'))assert.deepEqual([...bare[k]],[...R.BROWSER_VIEWS[k]],k);

 // the ACTUAL consumers, loaded with a browser view generated from that proposal, behave exactly as with the live view:
 // Alex gets no thread, no chat, no Matt route, reply or notification, no weekly ideas, no skills week, no chat pose
 const live=await consumerSurfaces({PaperworldDirectorRegistry:BROWSER},['js/director-registry.js']);
 const withBareAlex=await consumerSurfaces({PaperworldDirectorRegistry:registryFrom(bare)});
 assert.deepEqual(withBareAlex,live);
 assert.equal(withBareAlex.threads['paperworld-director'],'Unknown agent');
 assert.equal(withBareAlex.cloud.chat['paperworld-director'],'Unsupported Director');
 assert.equal(withBareAlex.notify['paperworld-director'],false);
 assert.ok(!withBareAlex.page.chatPeers.includes('paperworld-director')&&!withBareAlex.skillsWeek.some(([id])=>id==='paperworld-director'));
 // with explicit opt-ins: direct chat and weekly ideas only (no Matt route, which needs its own reviewed profile)
 const opted=R.deriveBrowserViews({directors:[{...alex,chat:{direct:{name:'Alex',project:'PAPERWORLD'}},browser:{proposals:true}}],engineProjects});
 assert.deepEqual([...opted.directChatIds],[...R.BROWSER_VIEWS.directChatIds,'paperworld-director']);
 assert.deepEqual([...opted.proposalDirectorIds],[...R.BROWSER_VIEWS.proposalDirectorIds,'paperworld-director']);
 assert.deepEqual([...opted.mattTargets],[...R.BROWSER_VIEWS.mattTargets]);
 const withOptedAlex=await consumerSurfaces({PaperworldDirectorRegistry:registryFrom(opted)});
 assert.equal(withOptedAlex.threads['paperworld-director'],'ok','direct chat opens a thread');
 assert.equal(withOptedAlex.cloud.chat['paperworld-director'],'Message must be 1–1200 characters');
 assert.ok(withOptedAlex.cloud.proposals.length===live.cloud.proposals.length);// no synthetic idea row for Alex in the fixture
 assert.ok(withOptedAlex.page.chatPeers.includes('paperworld-director'));
 assert.equal(withOptedAlex.notify['paperworld-director'],false,'no Matt notification without its own opt-in');
 assert.ok(!withOptedAlex.skillsWeek.some(([id])=>id==='paperworld-director'),'no skills week without its own opt-in');
 assert.equal(withOptedAlex.encode['paperworld-director'],'invalid_matt_reply');
 assert.deepEqual(withOptedAlex.mattDelegates,live.mattDelegates);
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
 assert.match(html,/<script src="\.\/js\/director-registry\.js\?v=a1-r4-2" defer><\/script>/);
 // every migrated consumer has a new cache-busting version, so no browser mixes a cached old copy with the new view
 for(const f of ['cloud','agent-conversation-store','agents','matt-history','skill-week','app','world-dialogue'])
  assert.match(html,new RegExp('<script src="\\./js/'+f+'\\.js\\?v=[^"]*-a1r4" defer></script>'),f);
 const wf=read('.github/workflows/private-agent-chat-tests.yml');
 for(const f of ['js/director-registry.js','scripts/browser-director-registry.cjs','tests/a1-r4-browser-registry.test.cjs',
  'tests/fixtures/a1-r4-browser-lists.json'])assert.ok(wf.includes("'"+f+"'"),'paths: '+f);
 assert.ok(wf.includes('tests/a1-r4-browser-registry.test.cjs \\'),'unit list');
});

test('A1.R4 fail closed: Matt delegation is refused when the consent rule cannot be established, while targets stay valid',async()=>{
 const good=JSON.parse(JSON.stringify(R.BROWSER_VIEWS));
 const expected=legacyCloud();
 // the valid view keeps exactly the pre-migration behaviour (targets and the wellbeing consent rule)
 assert.deepEqual(await cloudSurfaces(browserGlobal(['js/cloud.js'],{PaperworldDirectorRegistry:good}).PaperworldCloud),expected);
 const roster=(id,patch)=>good.directors.map(d=>d.id===id?{...d,...patch}:d);
 const thrower={...good};Object.defineProperty(thrower,'mattConsentIds',{get(){throw Error('boom')},enumerable:true});
 const cases=[
  ['missing',{...good,mattConsentIds:undefined}],
  ['null',{...good,mattConsentIds:null}],
  ['string',{...good,mattConsentIds:'wellbeing-director'}],
  ['object',{...good,mattConsentIds:{0:'wellbeing-director'}}],
  ['number',{...good,mattConsentIds:1}],
  ['nested',{...good,mattConsentIds:[['wellbeing-director']]}],
  ['non-string entry',{...good,mattConsentIds:['wellbeing-director',42]}],
  ['unknown entry',{...good,mattConsentIds:['wellbeing-director','ghost-director']}],
  ['duplicate',{...good,mattConsentIds:['wellbeing-director','wellbeing-director']}],
  ['throwing getter',thrower],
  // empty while a private target exists: the private Director would need no consent
  ['empty',{...good,mattConsentIds:[]}],
  // inconsistent with the targets or the private flags
  ['consent on a public target',{...good,mattConsentIds:['wellbeing-director','studio-director']}],
  ['consent only on a public target',{...good,mattConsentIds:['studio-director']}],
  ['consent on a non-target',{...good,mattConsentIds:['wellbeing-director','markets-director']}],
  ['consent on a public non-target',{...good,mattConsentIds:['wellbeing-director','shop-director']}],
  ['private flag missing',{...good,directors:roster('wellbeing-director',{private:undefined})}],
  ['private flag not boolean',{...good,directors:roster('wellbeing-director',{private:'true'})}],
  ['private target flagged public',{...good,directors:roster('wellbeing-director',{private:false})}],
  ['public target flagged private',{...good,directors:roster('studio-director',{private:true})}],
  ['private Director added as a target without consent',{...good,mattTargets:[...good.mattTargets,'markets-director']}]];
 const refused='Explicit project selection and wellbeing consent required';
 for(const [label,registry] of cases){
  // the target list on its own is still valid in every case
  assert.ok(Array.isArray(registry.mattTargets)&&registry.mattTargets.length>1,label);
  for(const files of [['js/cloud.js']]){
   const s=await cloudSurfaces(browserGlobal(files,{PaperworldDirectorRegistry:registry}).PaperworldCloud);
   for(const [k,r] of Object.entries(s.matt))assert.equal(r,refused,label+': '+k);
   // only Matt delegation is withdrawn; direct chat keeps its own surface (or is refused by its own check)
   if(!/flag|private target|public target/.test(label))assert.deepEqual(s.chat,expected.chat,label+' direct chat');
  }
 }
 // a consistent view with no private target needs no consent list entries
 const noPrivate={...good,mattTargets:good.mattTargets.filter(id=>id!=='wellbeing-director'),mattConsentIds:[]};
 const s=await cloudSurfaces(browserGlobal(['js/cloud.js'],{PaperworldDirectorRegistry:noPrivate}).PaperworldCloud);
 assert.equal(s.matt['studio-director|false'],'Message must be 1–1200 characters');
 assert.equal(s.matt['studio-director|true'],refused,'consent for a public target is still refused');
 assert.equal(s.matt['wellbeing-director|true'],refused,'not a target');
 // and the live view: wellbeing only with consent, every other target only without it
 const live=await cloudSurfaces(require('../js/cloud.js'));
 assert.equal(live.matt['wellbeing-director|false'],refused);assert.equal(live.matt['wellbeing-director|true'],'Message must be 1–1200 characters');
 assert.equal(live.matt['studio-director|true'],refused);assert.equal(live.matt['auto|true'],refused);
});

