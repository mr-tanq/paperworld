'use strict';
// L12 — Director Context Architecture. Synthetic inputs only (no owner data, no network, no AI).
// Proves the shared composer is a behaviour-preserving refactor:
//  1. byte-identical prompts: the 24 golden cases (fixture NOT refreshed) and, beyond them, a matrix of
//     inputs compared with a verbatim copy of the pre-L12 builders (tests/golden/pre-l12-prompts.cjs);
//  2. Crow's skill selection, rollback switch (engine off), manifests and Outcome Ledger input unchanged;
//  3+4. no cross-Director / cross-project part is accepted; Dave's and Mike's private context stays in
//     their own chat; 5. the trusted-evidence layer holds only the pre-existing owner-authenticated reads;
//  6. no network, AI, filesystem or clock in the composer; 7. a deterministic manifest with no private
//     content; 8. every surface exercised, with the engine on and off.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const C=require('../server/director-context/composer.cjs');
const R=require('../server/director-context/recipes.cjs');
const OLD=require('./golden/pre-l12-prompts.cjs');
const {crowContext}=require('../server/crow/crow-context.cjs');
const {DIRECTORS:PROFILES}=require('../server/director-direct-chat.cjs');
const {CAPABILITIES}=require('../server/matt-delegation.cjs');
const {DIRECTORS:IDEA_DIRECTORS,promptFor,songPrompt,jamesPrompt}=require('../server/initiative-proposals.cjs');
const {buildReferenceDossier,ERAS}=require('../server/crow-reference-dossier.cjs');
const {formatDirectorMemory,formatConsultMemory}=require('../server/approved-director-memory.cjs');
const {formatDaveCalendar}=require('../server/dave-training-store.cjs');
const research=require('../server/james-research.cjs');
const {runBaselineChecks}=require('./golden/baseline-check.cjs');
const {SYN}=require('./golden/prompt-capture.cjs');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const withEngine=(v,fn)=>{const old=process.env.PAPERWORLD_SKILLS_ENGINE;
 if(v===undefined)delete process.env.PAPERWORLD_SKILLS_ENGINE;else process.env.PAPERWORLD_SKILLS_ENGINE=v;
 try{return fn()}finally{if(old===undefined)delete process.env.PAPERWORLD_SKILLS_ENGINE;else process.env.PAPERWORLD_SKILLS_ENGINE=old}};
const ENGINES=[undefined,'off'];
const PRIVATE='PRIVATE-MARKER-7f3a';// appears only inside private inputs
const mem=(text=SYN.memory+' '+PRIVATE,extra={})=>({untrustedContent:true,text,included:1,capabilitiesGranted:[],...extra});
const portfolio={holdings:[{name:'Synthetic Co '+PRIVATE,symbol:'SYN',quantity:3,avg_price:10,currency:'EUR'}],days:[{day:'2026-11-25',total_eur:30,change_pct:1.5,lines:[]}]};
const CAL=[{state:'not_configured'},{state:'unavailable'},
 {state:'configured',status:{timezone:'Europe/Amsterdam',today:{date:'2026-11-26',cycleDay:2,training:true},next:{date:'2026-11-27'}},reminder:null,history:[],strength:[]},
 {state:'paused',status:{timezone:'Europe/Amsterdam',today:{date:'2026-11-26'},next:null},reminder:{enabled:true},history:[],strength:[]}];

// ---------- 1. byte-identical ----------
test('L12: the 24 golden prompts are byte-identical, the fixture is the post-L11 one (not refreshed), engine on and off',async()=>{
 assert.equal(sha(fs.readFileSync(path.join(root,'tests','fixtures','skills-golden-prompts.json'))),
  '688309421e8ed928c56a17f2e11a5056a2169327f0b1e5ce414dd52ccd8cf13f','golden fixture bytes = post-L11 baseline');
 const fixture=JSON.parse(read('tests/fixtures/skills-golden-prompts.json'));
 assert.equal(Object.keys(fixture.cases).length,24);
 for(const v of ENGINES){
  const problems=await (async()=>{const old=process.env.PAPERWORLD_SKILLS_ENGINE;
   if(v===undefined)delete process.env.PAPERWORLD_SKILLS_ENGINE;else process.env.PAPERWORLD_SKILLS_ENGINE=v;
   try{return await runBaselineChecks()}finally{if(old===undefined)delete process.env.PAPERWORLD_SKILLS_ENGINE;else process.env.PAPERWORLD_SKILLS_ENGINE=old}})();
  assert.deepEqual(problems,[],'engine '+(v||'on'));
 }
});

test('L12: direct chat equals the pre-L12 builder for every Director and input combination (engine on and off)',()=>{
 let n=0;
 for(const v of ENGINES)withEngine(v,()=>{
  for(const agentId of Object.keys(PROFILES))for(const canDelegate of [false,true])for(const lang of [undefined,'en','el','fr'])
   for(const previous of ['',SYN.history])for(const message of ['  How is it going?  ','Something like '+ERAS[1].name+', but new.']){
    const crow=agentId==='studio-director'?crowContext('chat'):null;
    const memory=mem();const context=formatDirectorMemory(memory);
    const dossier=agentId==='studio-director'?buildReferenceDossier(message,{memoryText:memory.text}).text:'';
    const cals=agentId==='wellbeing-director'?CAL.map(formatDaveCalendar):[''];
    const ports=agentId==='markets-director'?[portfolio,{holdings:[],days:[]}]:[null];
    for(const calendarPrompt of cals)for(const p of ports){
     const want=OLD.directChat({agentId,profile:PROFILES[agentId],canDelegate,data:{replyLanguage:lang,message},crow,context,dossier,portfolio:p,calendarPrompt,previous});
     const got=R.directChat({agentId,profile:PROFILES[agentId],canDelegate,replyLanguage:lang,crow,memoryText:context,dossier,portfolio:p,calendarPrompt,previous,message});
     assert.equal(got.text,want,agentId+' delegate='+canDelegate+' lang='+lang);n++;
    }
   }
 });
 assert.ok(n>300,'matrix size '+n);
});

test('L12: Matt delegation (Director analysis and Matt summary) equals the pre-L12 builder, incl. colleague notes',()=>{
 for(const v of ENGINES)withEngine(v,()=>{
  for(const route of Object.keys(CAPABILITIES))for(const lang of [undefined,'en','el'])for(const consult of [null,'studio-director','listening-director'])
   for(const dialogue of ['[]',JSON.stringify([{role:'user',text:'synthetic'}])]){
    const director=CAPABILITIES[route],message=' Ask about '+ERAS[0].name+' ';
    const crow=route==='studio-director'?crowContext('delegation'):null;
    const memory=mem();
    const consultPrompt=consult&&consult!==route&&['listening-director','studio-director','pokemon-director'].includes(route)?formatConsultMemory(mem('Synthetic colleague note.'),CAPABILITIES[consult].name):'';
    const memoryPrompt=formatDirectorMemory(memory)+consultPrompt;
    const want=OLD.delegation({route,director,data:{replyLanguage:lang,message},crow,memoryPrompt,memory,dialogue,buildReferenceDossier});
    const got=R.delegation({route,director,replyLanguage:lang,crow,memoryText:formatDirectorMemory(memory),consultText:consultPrompt,
     dossier:route==='studio-director'?buildReferenceDossier(message,{memoryText:memory.text}).text:'',dialogue,message});
    assert.equal(got.text,want,route+' '+lang+' '+consult);
    for(const snapshotText of ['Current team information is unavailable. Do not guess progress.','{"tasks":[]}']){
     const a=OLD.mattSummary({route,director,data:{replyLanguage:lang,message},dialogue,snapshotText,report:'Synthetic report.'});
     const b=R.mattSummary({route,director,replyLanguage:lang,dialogue,snapshotText,message,report:'Synthetic report.'});
     assert.equal(b.text,a,'matt summary '+route+' '+lang);
    }
   }
 });
});

test('L12: initiative prompts (daily idea, Thursday song, weekly shop, daily research) equal the pre-L12 builders',()=>{
 for(const v of ENGINES)withEngine(v,()=>{
  for(const d of IDEA_DIRECTORS)for(const notes of ['',SYN.notes,'x'.repeat(5000)])for(const past of ['',SYN.past,'p'.repeat(2000)])
   assert.equal(promptFor(d,notes,past),OLD.promptFor(d,notes,past),d.id);
  for(const notes of [undefined,null,'',SYN.notes,'n'.repeat(4000)])for(const titles of [undefined,'',SYN.titles,'t'.repeat(2000)])
   assert.equal(songPrompt(notes,titles),OLD.songPrompt(notes,titles));
  for(const past of [undefined,'',SYN.past])for(const journal of [undefined,'',SYN.notes,'j'.repeat(4000)])
   assert.equal(jamesPrompt(past,journal),OLD.jamesPrompt(past,journal));
 });
 const signals={searches:[{q:'synthetic',titles:['a']}],talk:[]};
 for(const journal of ['',SYN.notes])for(const past of ['',SYN.past]){
  const request=research.researchPrompt({signals,journal,past});
  assert.equal(R.dailyResearch({request}).text,OLD.dailyResearch({signals,journal,past}));
 }
 const src=read('server/initiative-proposals.cjs');
 assert.match(src,/directorContext\.dailyResearch\(\{request:research\.researchPrompt\(\{signals,journal,past\}\)\}\)\.text/);
});

// ---------- 2. Crow: skills, rollback, manifests, Outcome Ledger ----------
test('L12: Crow keeps the same skill selection, rollback switch and manifest; the Outcome Ledger gets the same crow and prompt',async()=>{
 const on=crowContext('chat');
 assert.equal(on.engine,'on');assert.deepEqual(on.manifest.map(m=>[m.name,m.source]),[['songwriting','skill'],['suno-prompting','skill']]);
 const off=withEngine('off',()=>crowContext('chat'));
 assert.equal(off.engine,'off');assert.ok(off.manifest.every(m=>m.source==='legacy-off'));
 assert.equal(off.text,on.text,'rollback serves the same bytes');
 for(const surface of ['chat','delegation','thursday-song'])assert.equal(crowContext(surface,{directorId:'listening-director'}).text,'');
 // the composer records Crow's own manifest, never changes it
 const c=R.directChat({agentId:'studio-director',profile:PROFILES['studio-director'],canDelegate:false,crow:on,memoryText:formatDirectorMemory(mem()),message:'hi'});
 assert.deepEqual(c.manifest.skills.selected,on.manifest.map(m=>({name:m.name,version:m.version,contentSha256:m.contentSha256,source:m.source})));
 assert.equal(c.manifest.skills.engine,'on');
 assert.equal(withEngine('off',()=>R.thursdaySong({crow:crowContext('thursday-song'),notes:SYN.notes})).manifest.skills.engine,'off');
 // Outcome Ledger: the live direct-chat path passes the SAME crow object and the composed prompt
 const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
 const starts=[],prompts=[];
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:'11111111-1111-4111-8111-111111111111'}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>({actor:a.actor,projectId:'studio',text:SYN.memory,included:1,capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:'',messageCount:0})},replyPersistence:{save:async()=>false},
  taskIntake:{available:async()=>false,submit:async()=>{throw Error('no')}},mattThreadLookup:async()=>null,
  fetcher:async()=>{throw Error('no_network_in_test')},budgetVerified:()=>true,clock:()=>Date.parse('2026-11-26T08:23:00Z'),
  outcomeLedger:{start:a=>{starts.push(a);return {watch(){},settle:async()=>{},finish(){},link(){}}}},
  clientFactory:async()=>({start:async()=>{},stop:async()=>{},
   listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
   createSession:async()=>({sendAndWait:async({prompt})=>{prompts.push(prompt);return {data:{content:'ok'}}},disconnect:async()=>{}})})});
 const r=await api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'},
  body:JSON.stringify({agentId:'studio-director',threadId:'22222222-2222-4222-8222-222222222222',requestId:'33333333-3333-4333-8333-333333333333',message:'A song.',consent:CONSENT})});
 assert.equal(r.status,200);assert.equal(starts.length,1);
 assert.equal(starts[0].prompt,prompts[0]);assert.equal(starts[0].surface,'chat');
 assert.deepEqual(starts[0].crow,crowContext('chat'));
 // the composer does not use the Skills Engine (selection stays in crow-context.cjs only)
 for(const f of ['server/director-context/composer.cjs','server/director-context/recipes.cjs'])
  assert.ok(!/skills\/skill-|skills\/outcome-ledger|skills\/frontmatter|\.github\/skills/.test(read(f)),f);
});

// ---------- 3+4. isolation ----------
// One distinctive line of each Director's own project material, taken from the modules themselves.
const {lunaKnowledge}=require('../server/project-knowledge/luna-knowledge.cjs');
const MARKERS={'listening-director':lunaKnowledge('chat').slice(1,80),'wellbeing-director':'DAVE — EVIDENCE-BASED','shop-director':'JAMES – DIGITAL SHOP GUIDE',
 'markets-director':'MIKE – MARKETS GUIDE','studio-director':'FINAL SONG BRIEF CHECK'};
test('L12: no cross-Director or cross-project part is accepted, in any recipe or directly',()=>{
 const P=C.part;
 const denied=[
  ['studio-director','chat',P('project_knowledge','luna-knowledge','x')],
  ['pokemon-director','chat',P('project_knowledge','luna-knowledge','x')],
  ['listening-director','chat',P('skills','crow-context','x')],
  ['markets-director','chat',P('trusted_evidence','dave-calendar','x')],
  ['wellbeing-director','chat',P('trusted_evidence','mike-portfolio','x')],
  ['wellbeing-director','chat',P('project_knowledge','mike-guide','x')],
  ['shop-director','chat',P('project_knowledge','dave-guide','x')],
  ['markets-director','chat',P('project_knowledge','james-guide','x')],
  ['wellbeing-director','delegation',P('approved_memory','colleague-notes','x')],
  ['markets-director','delegation',P('project_knowledge','mike-guide','x')],
  ['wellbeing-director','delegation',P('trusted_evidence','dave-calendar','x')],
  ['listening-director','idea',P('project_knowledge','james-guide','x')],
  ['studio-director','chat',P('trusted_evidence','team-snapshot','x')],
  ['listening-director','chat',P('identity','matt-identity','x')]];
 for(const [d,s,p] of denied)assert.throws(()=>C.composeContext({directorId:d,surface:s,parts:[p]}),/context_source_denied/,d+' '+p.source);
 // Matt carries Luna's material only when summarising Luna's report
 assert.throws(()=>C.composeContext({directorId:'matt',about:'studio-director',surface:'matt_summary',parts:[P('project_knowledge','luna-knowledge','x')]}),/context_source_denied/);
 assert.throws(()=>C.composeContext({directorId:'matt',surface:'matt_summary',parts:[]}),/context_unknown_subject/);
 for(const bad of [{directorId:'nobody',surface:'chat',parts:[]},{directorId:'studio-director',surface:'nowhere',parts:[]}])
  assert.throws(()=>C.composeContext(bad),/context_unknown/);
 assert.throws(()=>C.composeContext({directorId:'studio-director',surface:'chat',parts:[P('skills','luna-knowledge','x')]}),/context_layer_mismatch/);
 assert.throws(()=>C.composeContext({directorId:'studio-director',surface:'chat',parts:[P('skills','made-up','x')]}),/context_unknown_source/);
 assert.throws(()=>C.composeContext({directorId:'studio-director',surface:'chat',parts:[{layer:'skills',source:'crow-context',text:5}]}),/context_bad_part/);
 // every real prompt carries only its own Director's markers
 for(const agentId of Object.keys(PROFILES)){
  const t=R.directChat({agentId,profile:PROFILES[agentId],canDelegate:false,crow:agentId==='studio-director'?crowContext('chat'):null,
   memoryText:formatDirectorMemory(mem()),portfolio:agentId==='markets-director'?portfolio:null,
   calendarPrompt:agentId==='wellbeing-director'?formatDaveCalendar(CAL[2]):'',message:'hi'}).text;
  for(const [owner,m] of Object.entries(MARKERS))assert.equal(t.includes(m),owner===agentId,agentId+' vs '+owner);
 }
 for(const route of Object.keys(CAPABILITIES)){
  const t=R.delegation({route,director:CAPABILITIES[route],crow:route==='studio-director'?crowContext('delegation'):null,
   memoryText:formatDirectorMemory(mem()),dialogue:'[]',message:'hi'}).text;
  for(const [owner,m] of Object.entries(MARKERS))if(owner!==route)assert.ok(!t.includes(m),route+' vs '+owner);
 }
});

test('L12: Dave and Mike private context stays in their own chat (never delegation, Matt, ideas or other Directors)',()=>{
 for(const [owner,sources] of Object.entries(C.PRIVATE_SOURCES))for(const s of sources){
  assert.deepEqual([...C.SOURCES[s].directors],[owner],s);
  assert.ok(!C.SOURCES[s].directors.includes('matt'),s);
 }
 assert.deepEqual([...C.SOURCES['dave-calendar'].surfaces],['chat']);assert.deepEqual([...C.SOURCES['mike-portfolio'].surfaces],['chat']);
 assert.deepEqual([...C.SOURCES['mike-guide'].surfaces],['chat']);
 assert.ok(!C.SOURCES['colleague-notes'].directors.includes('wellbeing-director')&&!C.SOURCES['colleague-notes'].directors.includes('markets-director'));
 // Matt's summary of Dave's report: no Dave guide, calendar or training data in Matt's own prompt
 const m=R.mattSummary({route:'wellbeing-director',director:CAPABILITIES['wellbeing-director'],dialogue:'[]',snapshotText:'{}',message:'hi',report:'r'});
 assert.ok(!m.manifest.parts.some(p=>/dave|mike/.test(p.source)));assert.ok(!m.text.includes(MARKERS['wellbeing-director']));
 // Mike's portfolio and Dave's calendar are marked private: length only in the manifest
 const mike=R.directChat({agentId:'markets-director',profile:PROFILES['markets-director'],canDelegate:false,memoryText:formatDirectorMemory(mem()),portfolio,message:'hi'});
 const row=mike.manifest.parts.find(p=>p.source==='mike-portfolio');
 assert.equal(row.private,true);assert.equal(row.sha256,null);assert.ok(!JSON.stringify(mike.manifest).includes(PRIVATE));
});

// ---------- 5+6. evidence layer, no network / AI ----------
test('L12: trusted evidence is its own layer with only the pre-existing owner-authenticated reads; no new retrieval',()=>{
 const ev=Object.entries(C.SOURCES).filter(([,s])=>s.layer==='trusted_evidence').map(([k])=>k).sort();
 // + the read-only investigation's allowlisted repository read (pre-existing, Luna Intelligence Stage 1 composes it).
 assert.deepEqual(ev,['dave-calendar','mike-portfolio','repo-evidence','team-snapshot']);
 assert.deepEqual([...C.SOURCES['repo-evidence'].directors],['listening-director']);assert.deepEqual([...C.SOURCES['repo-evidence'].surfaces],['investigation-review']);
 for(const k of ev)assert.equal(C.SOURCES[k].private,true);
 // Luna: no evidence part on chat, delegation or idea (L9 evidence is not wired into prompts)
 const luna=[R.directChat({agentId:'listening-director',profile:PROFILES['listening-director'],canDelegate:true,memoryText:formatDirectorMemory(mem()),previous:SYN.history,message:'hi'}),
  R.delegation({route:'listening-director',director:CAPABILITIES['listening-director'],memoryText:formatDirectorMemory(mem()),dialogue:'[]',message:'hi'}),
  R.idea({d:IDEA_DIRECTORS[0],notes:SYN.notes})];
 for(const c of luna)assert.equal(c.manifest.layers.find(l=>l.layer==='trusted_evidence').bytes,0);
 const both=read('server/director-context/composer.cjs')+read('server/director-context/recipes.cjs');
 assert.ok(!/luna-verify|paperworld_luna|resolution|luna-health|pipeline|task-dispatch|fetch\(|https?:|require\('node:(fs|http|https|net|child_process|dns)/.test(both.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/.*$/gm,'')));
});

test('L12: composing makes no network call, no AI call and reads no clock',()=>{
 const f=globalThis.fetch,now=Date.now;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('network')};Date.now=()=>{calls++;return now()};
 try{
  for(const agentId of Object.keys(PROFILES))R.directChat({agentId,profile:PROFILES[agentId],canDelegate:true,replyLanguage:'en',
   crow:agentId==='studio-director'?crowContext('chat'):null,memoryText:formatDirectorMemory(mem()),portfolio:agentId==='markets-director'?portfolio:null,message:'hi'});
  for(const route of Object.keys(CAPABILITIES)){R.delegation({route,director:CAPABILITIES[route],memoryText:'',dialogue:'[]',message:'hi'});
   R.mattSummary({route,director:CAPABILITIES[route],dialogue:'[]',snapshotText:'{}',message:'hi',report:'r'})}
  for(const d of IDEA_DIRECTORS)R.idea({d,notes:SYN.notes});
  R.thursdaySong({crow:crowContext('thursday-song'),notes:SYN.notes});R.weeklyShop({});R.dailyResearch({request:'r'});
 }finally{globalThis.fetch=f;Date.now=now}
 assert.equal(calls,0);
});

// ---------- 7. manifest ----------
test('L12: the context manifest is deterministic, sums correctly and carries no private prompt content',()=>{
 const build=()=>R.directChat({agentId:'studio-director',profile:PROFILES['studio-director'],canDelegate:false,replyLanguage:'el',crow:crowContext('chat'),
  memoryText:formatDirectorMemory(mem()),dossier:buildReferenceDossier('like '+ERAS[0].name,{memoryText:SYN.memory+' '+PRIVATE}).text,
  previous:SYN.history+' '+PRIVATE,message:'Write a song '+PRIVATE});
 const a=build(),b=build(),m=a.manifest;
 assert.equal(JSON.stringify(m),JSON.stringify(b.manifest));
 assert.equal(m.version,'director-context/v1');assert.equal(m.directorId,'studio-director');assert.equal(m.project,'studio');assert.equal(m.surface,'chat');
 assert.deepEqual(m.layers.map(l=>l.layer),[...C.LAYERS]);
 assert.equal(m.bytes,Buffer.byteLength(a.text));assert.equal(m.parts.reduce((n,p)=>n+p.bytes,0),m.bytes);
 for(const l of m.layers)assert.equal(l.bytes,m.parts.filter(p=>p.layer===l.layer).reduce((n,p)=>n+p.bytes,0));
 const json=JSON.stringify(m);
 assert.ok(!json.includes(PRIVATE)&&!json.includes('SYNTHETIC')&&!json.includes('You are')&&!json.includes('synthetic earlier'));
 for(const p of m.parts){
  assert.equal(p.private,C.SOURCES[p.source].private);
  if(p.private)assert.equal(p.sha256,null,p.source);else assert.match(p.sha256,/^[0-9a-f]{64}$/);
 }
 for(const s of ['approved-memory','thread-history','current-request','crow-reference-dossier'])assert.ok(m.parts.some(p=>p.source===s&&p.private));
 // exactly these sources carry owner / user text and are never hashed; every other source is committed code text
 assert.deepEqual(Object.entries(C.SOURCES).filter(([,x])=>x.private).map(([k])=>k).sort(),
  ['approved-memory','colleague-notes','crow-reference-dossier','current-request','dave-calendar','director-report',
   'investigation-memory','investigation-request','mike-portfolio','own-earlier-work','planner-memory','planner-project-context',
   'planner-request','repo-evidence','research-request','team-snapshot','thread-history','worker-report']);
 assert.ok(Object.isFrozen(m)&&Object.isFrozen(m.parts)&&Object.isFrozen(m.parts[0]));
 // the 7 layers of the L12 brief, in this order
 assert.deepEqual([...C.LAYERS],['identity','project_knowledge','approved_memory','trusted_evidence','skills','permissions','conversation']);
});

// ---------- 8. every surface, both engine modes ----------
test('L12: every composed surface is exercised and present in its manifest (engine on and off)',()=>{
 const seen=new Set();
 for(const v of ENGINES)withEngine(v,()=>{
  for(const agentId of Object.keys(PROFILES))seen.add(R.directChat({agentId,profile:PROFILES[agentId],canDelegate:false,crow:agentId==='studio-director'?crowContext('chat'):null,memoryText:'',message:'m'}).manifest.surface);
  for(const route of Object.keys(CAPABILITIES)){seen.add(R.delegation({route,director:CAPABILITIES[route],crow:route==='studio-director'?crowContext('delegation'):null,memoryText:'',dialogue:'[]',message:'m'}).manifest.surface);
   seen.add(R.mattSummary({route,director:CAPABILITIES[route],dialogue:'[]',snapshotText:'{}',message:'m',report:'r'}).manifest.surface)}
  for(const d of IDEA_DIRECTORS)seen.add(R.idea({d,notes:''}).manifest.surface);
  seen.add(R.thursdaySong({crow:crowContext('thursday-song'),notes:''}).manifest.surface);
  seen.add(R.weeklyShop({}).manifest.surface);seen.add(R.dailyResearch({request:'r'}).manifest.surface);
  // Luna Intelligence Stage 1 surfaces
  const reg={paths:['js/'],testIds:['t'],repo:'r/r'};
  for(const directorId of ['listening-director','pokemon-director'])seen.add(R.taskPlanning({directorId,reg,message:'mmm'}).manifest.surface);
  seen.add(R.investigationScope({memoryPrompt:'',message:'m'}).manifest.surface);
  seen.add(R.investigationReview({memoryPrompt:'',message:'m',files:'f',findings:'x',evidence:'e'}).manifest.surface);
 });
 assert.deepEqual([...seen].sort(),[...C.SURFACES].sort());
 // the builders call the recipes (no second, divergent prompt string left behind)
 assert.match(read('server/director-direct-chat.cjs'),/directorContext\.directChat\(/);
 assert.match(read('server/matt-delegation.cjs'),/directorContext\.delegation\(/);
 assert.match(read('server/matt-delegation.cjs'),/directorContext\.mattSummary\(/);
 for(const f of ['server/director-direct-chat.cjs','server/matt-delegation.cjs','server/initiative-proposals.cjs'])
  assert.ok(!/lunaKnowledge\(|forDave\(|forMike\(|currentBriefPriority\(/.test(read(f)),f+': project knowledge only through the composer');
});

// ---------- 9. untouched systems ----------
test('L12: the composer touches no L8 / L9.1 / Friends / pipeline / dry-run code path',()=>{
 const both=read('server/director-context/composer.cjs')+read('server/director-context/recipes.cjs');
 const code=both.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/.*$/gm,'');
 // Stage 1: the recipes now hold the investigation review, whose parameter is the Worker's `findings`: check
 // the modules they load instead (an allowlist), plus the L8 / L9 / Friends / pipeline names.
 assert.deepEqual([...code.matchAll(/require\('([^']+)'\)/g)].map(m=>m[1]).sort(),['../../js/agents.js','../crow-songwriting-guide.cjs',
  '../dave-coaching-guide.cjs','../director-actions.cjs','../james-shop-guide.cjs','../mike-markets-guide.cjs',
  '../project-knowledge/luna-knowledge.cjs','./composer.cjs','node:crypto']);
 assert.ok(!/luna-finding|finding-task|task-engine|task-dispatch|friends-|dry.?run|supabase|cron|schedule/i.test(code));
 // the Developer task prompt still gets the plain approved memory (unchanged); Luna Skills only for Luna
 assert.match(read('server/director-direct-chat.cjs'),/buildTaskPrompt\(\{message:goal,directorId:agentId,memory:context,/);
 assert.match(read('server/matt-delegation.cjs'),/buildTaskPrompt\(\{\s*message:brief,directorId:route,memory:memoryPrompt,/);
 // A1.4: the brief is the owner's message, or the server-issued proposal the owner confirmed (never "yes" alone).
 assert.match(read('server/matt-delegation.cjs'),/const brief=confirmation\?confirmation\.goal:data\.message;/);
});
