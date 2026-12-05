'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const direct=require('../server/director-direct-chat.cjs');
const delegation=require('../server/matt-delegation.cjs');
const router=require('../server/matt-semantic-router.cjs');
const team=require('../server/matt-team-snapshot.cjs');
const oldRouter=require('./fixtures/a1-r3-legacy/matt-semantic-router.cjs');
const oldTeam=require('./fixtures/a1-r3-legacy/matt-team-snapshot.cjs');
// Frozen pre-R3 profiles, from main 38e4884.
const DIRECTORS=Object.freeze({
 'listening-director':{name:'Luna',project:'Listening Mirror'},
 'pokemon-director':{name:'Joey',project:'Pokémon Echoes'},
 'studio-director':{name:'Crow',project:'The Lost Wanderer'},
 'wellbeing-director':{name:'Wellbeing Director',project:'Wellbeing'},
 'shop-director':{name:'James',project:'Digital Shop'},
 'markets-director':{name:'Mike',project:'Markets'}
});
const CAPABILITIES=Object.freeze({
 'listening-director':Object.freeze({
  name:'Listening Mirror Director',project:'Listening Mirror',
  domain:'The Listening Mirror app (concert discovery and recommendations, listening data, setlists, '+
   'tickets, its UI and data workflows) and the separate, monitor-only Friends Edition. '+
   'No repository, web or live production access and no execution.',
  reportsTo:'matt'
 }),
 'studio-director':Object.freeze({
  name:'The Lost Wanderer Director',project:'The Lost Wanderer',
  domain:'The Lost Wanderer musical history, album timelines, artistic direction, '+
   'songwriting, visual identity and unreleased concepts. Clearly distinguish '+
   'older drafts from released or approved canon. No catalog or file access.',
  reportsTo:'matt'
 }),
 'pokemon-director':Object.freeze({
  name:'Pokémon Echoes Director',project:'Pokémon Echoes',
  domain:'Godot 4 Android 2D pixel RPG, map, character sprites, narrative, '+
   'battle prototypes and design decisions. No source access or changes.',
  reportsTo:'matt'
 }),
 'wellbeing-director':Object.freeze({
  name:'Wellbeing Director',project:'Wellbeing',
  domain:'Careful discussion of user-approved wellness history and exercise '+
   'preferences; not a medical professional, avoid diagnosis or unsafe '+
   'prescriptions. Treat all personal context as sensitive and never share with '+
   'other projects, Matt routing or Workers.',
  reportsTo:'matt'
 })
});
const V=R.CHAT_VIEWS;
test('R3: direct chat, memory, Matt targets and Worker membership preserve the old surface boundaries',()=>{
 assert.deepEqual(direct.DIRECTORS,DIRECTORS);
 assert.deepEqual(delegation.CAPABILITIES,CAPABILITIES);
 assert.deepEqual(V.memoryProjects,{'listening-director':'workshop','pokemon-director':'pokemon',
  'studio-director':'studio','wellbeing-director':'wellbeing','shop-director':'shop','markets-director':'markets'});
 assert.deepEqual(router.AUTO,oldRouter.AUTO);
 assert.deepEqual(router.WORKERS,oldRouter.WORKERS);
 assert.deepEqual(V.codingDirectorIds,['listening-director','pokemon-director']);
 assert.deepEqual(V.consultDirectorIds,oldRouter.AUTO);
 assert.deepEqual(V.mattTargets,['auto','listening-director','studio-director','pokemon-director','wellbeing-director']);
 assert.deepEqual(V.privateMattIds,['wellbeing-director']);
 assert.deepEqual(Object.keys(V.snapshotByProject),['listening','pokemon','studio','wellbeing']);
 assert.equal(V.snapshotByProject.wellbeing.private,true);
 assert.equal(Object.hasOwn(V.delegationProfiles,'markets-director'),false);
 assert.equal(Object.hasOwn(V.delegationProfiles,'shop-director'),false);
 assert.equal(Object.isFrozen(V),true);
 assert.equal(Object.isFrozen(V.directProfiles['listening-director']),true);
});
test('R3: router prompt byte parity and parser matrix, including private and prototype identifiers',()=>{
 for(const ask of ['Fix the game','Write a song','Πώς πάει η ομάδα;'])
  for(const conversation of [null,{activeDirector:'studio-director',turns:[{role:'human',text:'Hi'}]}])
   assert.equal(router.routePrompt(ask,conversation),oldRouter.routePrompt(ask,conversation));
 for(const id of [...R.directors(),'paperworld-director','constructor','__proto__','toString','unknown']){
  for(const action of ['answer','investigate','build','delete'])for(const consult of [...R.directors(),'__proto__',null]){
   const value=JSON.stringify({director:id,action,consult});
   assert.deepEqual(router.parseIntent(value),oldRouter.parseIntent(value),value);
  }
  for(const value of [id,JSON.stringify({director:id}),JSON.stringify({directorId:id})])
   assert.equal(router.parseRoute(value),oldRouter.parseRoute(value),value);
 }
});
const owner='11111111-1111-4111-8111-111111111111';
const payload={directors:['listening','pokemon','studio','wellbeing'].map(projectId=>({projectId,active:0,attention:0,
 recent:[{status:'completed',goal:projectId==='wellbeing'?'PRIVATE WELLBEING CONTENT':'completed',result:{hasReport:true}}]})),asOf:'2026-12-05'};
const load=(module,data)=>module.makeMattTeamSnapshot({secret:'sb_secret_test',fetcher:async()=>({ok:true,json:async()=>data})}).load(owner);
test('R3: team snapshot and summaries preserve parity and strip private content',async()=>{
 const actual=await load(team,payload),expected=await load(oldTeam,payload);
 assert.deepEqual(actual,expected);
 assert.equal(JSON.stringify(actual).includes('PRIVATE WELLBEING CONTENT'),false);
 for(const q of ['team','Luna','Joey','Crow','Dave','συναυλίες','υγεία','luna joey'])
  assert.equal(team.teamSummary(actual,q),oldTeam.teamSummary(expected,q));
 for(const directors of [payload.directors.slice(1),[...payload.directors.slice(1),payload.directors[1]],
  [...payload.directors.slice(1),{...payload.directors[0],projectId:'markets'}],
  [...payload.directors.slice(1),{...payload.directors[0],projectId:'__proto__'}],
  [...payload.directors.slice(1),null]])
  await assert.rejects(load(team,{...payload,directors}),/invalid_team_snapshot/);
});
const alex={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:'paperworld',private:false,
 routeGrantsWrites:false,capabilities:['plan','read_repo','write_branch','run_tests','draft_pr']};
const engine={paperworld:{repository:'mr-tanq/paperworld',director:alex.id,workflow:'paperworld-verify.yml',
 allowedPaths:['server/','tests/'],testIds:['unit'],testPaths:['tests/'],maxFiles:10}};
const optIn={direct:{name:'Alex',project:'Paperworld'},matt:{order:4,auto:true,consult:true,
 profile:{name:'Paperworld Director',project:'Paperworld',domain:'Paperworld engineering. No execution.',reportsTo:'matt'},
 routeLines:['paperworld-director = Paperworld engineering.'],worker:'paperworld-developer'},
 snapshot:{article:'Ο',aliases:'alex|paperworld'}};
const proposed=d=>R.deriveChatViews({directors:[d],engineProjects:engine});
test('R3: Alex is opt-in and synthetic only; registration is not chat authorization',()=>{
 assert.deepEqual(proposed(alex),V);
 const v=proposed({...alex,chat:optIn});
 assert.deepEqual(v.directProfiles[alex.id],{name:'Alex',project:'Paperworld'});
 assert.equal(v.memoryProjects[alex.id],'paperworld');
 assert.equal(v.workerByDirector[alex.id],'paperworld-developer');
 assert.ok(v.autoDirectorIds.includes(alex.id)&&v.consultDirectorIds.includes(alex.id));
 assert.ok(v.mattTargets.includes(alex.id));
 assert.equal(v.snapshotByProject.paperworld.name,'Alex');
 for(const id of V.autoDirectorIds)assert.deepEqual(v.delegationProfiles[id],V.delegationProfiles[id]);
 assert.equal(R.director(alex.id),null);
 assert.equal(Object.hasOwn(V.directProfiles,alex.id),false);
 assert.equal(router.parseIntent(JSON.stringify({director:alex.id,action:'build'})),null);
});
test('R3: malformed or private chat declarations cannot silently grant access',()=>{
 for(const d of [
  {...alex,private:true,chat:optIn},
  {...alex,chat:{...optIn,matt:{...optIn.matt,order:0}}},
  {...alex,chat:{...optIn,matt:{...optIn.matt,auto:false}}},
  {...alex,chat:{...optIn,matt:{...optIn.matt,profile:{...optIn.matt.profile,reportsTo:'alex'}}}},
  {...alex,chat:{...optIn,matt:{...optIn.matt,routeLines:['unknown = engineering']}}},
  {...alex,chat:{...optIn,matt:{...optIn.matt,worker:'constructor'}}},
  {...alex,capabilities:['plan'],chat:optIn},
  {...alex,chat:{...optIn,direct:null}},
  {...alex,chat:{...optIn,snapshot:{article:'Ο',aliases:'(.*)'}}},
  {...alex,uiProject:'workshop',chat:optIn}
 ])assert.throws(()=>proposed(d),{message:'registry_chat_shape:paperworld-director'});
 assert.deepEqual(R.CHAT_VIEWS.autoDirectorIds,oldRouter.AUTO);
});
