'use strict';
// Luna 2.0, L11 — Luna Capability Correction. Offline: no AI, no network, synthetic inputs only.
// Proves:
//  * Luna's project knowledge is DERIVED from the committed L1 inventory (tabs, Settings, Android, data,
//    hosts, workflows, Friends Edition), with a reviewed description for every tab and host (drift fails);
//  * her operational awareness matches what is built (L2–L9) without stating runtime state as fact;
//  * the evidence rule is on every Luna surface, and only Luna's prompts carry her knowledge;
//  * project knowledge, operational capabilities and safety rules are separate; no owner preferences,
//    findings, dates, counts of results or owner data are written into them;
//  * the golden refresh changed ONLY Luna's cases; every other case and every Crow source is byte-identical
//    to the archived pre-L11 baseline.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const K=require('../server/project-knowledge/luna-knowledge.cjs');
const {captureAll,fingerprint,crowSourceLines}=require('./golden/prompt-capture.cjs');
const INV=K._review.INVENTORY;
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const chat=K.lunaKnowledge('chat'),idea=K.lunaKnowledge('idea'),summary=K.lunaKnowledge('matt_summary');

test('L11 project knowledge: every tab, Settings, Android, data file, workflow and Friends Edition comes from the inventory',()=>{
 for(const t of ['Mirror','Realm','Live','Self','Archive'])assert.match(chat,new RegExp('\\b'+t+' — '),t);
 assert.match(chat,/Settings holds/);
 // tab descriptions reviewed against the concerts README and js/realm.js at the inventory commit
 assert.match(chat,/Mirror — what is playing now, from Spotify Web or, through the Android companion, Spotify, YouTube, YouTube Music or ambient radio; with synced lyrics and a remote for ambient song recognition/);
 assert.match(chat,/Realm — a hand-drawn musical atlas: the countries of the artists the owner listens to glow as stars on a world map, with a Europe close-up; tapping a star or choosing "Explore a country" opens that country's journey, the archive nights in its cities by year with the artists actually seen there, plus its artists not yet seen live/);
 assert.match(chat,/Live — three subviews: Deciding \(swipe cards discovered from the owner's listening: right = going, left = pass, Later = skip for now\), Going \(the plan, filtered by Tickets \/ Interested \/ All, as a list or calendar, with a next-night countdown, timetables, warm-up setlists, TicketSwap and work-day badges\) and Set aside \(everything passed on, restorable\); the app opens on Live/);
 assert.match(chat,/Self — who the owner is according to what they play: the listening landscape over time, editorial moments and top artists/);
 assert.match(chat,/Archive — every concert since 2001: overview, milestones, on this day, and search by artist, venue, city or year; each night opens a sheet with the setlist, who was actually seen and notes/);
 assert.ok(!/NOT described|do not guess it/.test(chat),'Realm is described, not unknown');
 assert.match(chat,/Settings holds the GitHub connection \(owner, repository and that token\) plus relay, ticket-watch and photo-fix fields/);
 assert.match(chat,/Android: a companion app that relays what is playing and recognises ambient music for Mirror and a minimal web-wrapper app around the site/);
 // architecture (README "The app"/"Layout")
 assert.match(chat,/Architecture: GitHub Pages serves Listening Mirror \(mr-tanq\/concerts\) as a static, installable PWA with no build step; the JSON files in the repository are its database; GitHub Actions do the backend jobs; the app writes swipes, tickets, notes and "I went" straight to the repository through the GitHub API with a token kept only in that browser; Supabase only relays Android now-playing state to Mirror\./);
 assert.match(idea,/static PWA on GitHub Pages: JSON files in the repository are its database, GitHub Actions do the backend jobs and Supabase only relays Android now-playing state/);
 // the Render host is not called a relay without source evidence; Supabase is the relay
 for(const t of [chat,idea]){
  assert.ok(t.includes('an onrender.com host the client references (its purpose is not verified)'));
  assert.ok(!/Render\b|relay server/.test(t),'no unsupported Render relay claim');
  assert.ok(t.includes('Supabase (only the Android now-playing relay)')&&t.includes('Parse (the TicketSwap refresh)'));
 }
 assert.match(chat,/Discovery is Netherlands-first/);
 assert.match(chat,new RegExp('commit '+INV.concerts.sha.slice(0,12)+' and mr-tanq/listening-mirror-friends at '+INV.friends.sha.slice(0,12)));
 assert.match(chat,new RegExp('Data: '+INV.concerts.dataFiles.length+' JSON files'));
 for(const f of INV.concerts.dataFiles)assert.ok(chat.includes(f.file.replace(/^data\//,'').replace(/\.json$/,'')),f.file);
 for(const w of INV.concerts.workflows)assert.ok(chat.includes(w.name),w.name);
 for(const w of INV.friends.workflows.filter(x=>x.schedules.length))assert.ok(chat.includes(w.name),w.name);
 // a scheduled workflow is listed as scheduled, an on-demand one as on demand
 const [sched,demand]=chat.split('Workflows (GitHub Actions): scheduled')[1].split('On demand or from the app');
 assert.ok(sched.includes('Fetch listening history')&&demand.includes('Smart Ticket Watch')&&!sched.includes('Smart Ticket Watch'));
 assert.match(chat,/Friends Edition is a SEPARATE project \(mr-tanq\/listening-mirror-friends\).*Tonight \(the event listing\) and Archive \(past events\).*no Android app\. It is MONITOR-ONLY/);
 assert.match(chat,/UNVERIFIED: say so instead of assuming it exists or works/);
 assert.match(chat,/not a live check: the deployed app may differ, and structure never proves that a feature works today/);
 // the old, unsupported claim is gone (the app READS listening history from Last.fm; no scrobbling module exists)
 assert.ok(!INV.concerts.modules.some(m=>/scrobbl/i.test(m.file||m.id||'')));
});

test('L11 drift: every inventory tab and host has a reviewed description; an unknown one is never invented',()=>{
 const keys=repo=>[...new Set(INV[repo].views.map(v=>v.id.replace(/^(panel|nav)-/,'')))].sort();
 assert.deepEqual(keys('concerts'),K._review.TABS.map(t=>t.key).sort(),'a new or removed Listening Mirror tab needs a reviewed description');
 assert.deepEqual(keys('friends'),K._review.FRIENDS_TABS.map(t=>t.key).sort(),'a new or removed Friends Edition view needs a reviewed description');
 for(const repo of ['concerts','friends'])for(const h of [...INV[repo].hosts.client,...INV[repo].hosts.scripts])
  assert.ok(Object.hasOwn(K._review.SERVICES,h)||K._review.OFFICIAL.includes(h),'unreviewed host '+h);
 // an unknown host is counted, never named or guessed
 const saved=INV.concerts.hosts.scripts;
 try{INV.concerts.hosts.scripts=[...saved,'new-unknown-host.example'];
  assert.match(K.lunaKnowledge('chat'),/1 other hosts/);assert.ok(!K.lunaKnowledge('chat').includes('new-unknown-host'))}
 finally{INV.concerts.hosts.scripts=saved}
 // an incomplete inventory gives no structure at all, never a guess
 for(const [obj,key] of [[INV,'complete'],[INV.concerts,'complete'],[INV.friends,'complete']]){
  const was=obj[key];
  try{obj[key]=false;const t=K.projectKnowledge();
   assert.match(t,/inventory is unavailable\. Do not describe tabs, data or workflows from memory/);assert.ok(!t.includes('Mirror —'))}
  finally{obj[key]=was}
 }
 assert.equal(K.lunaKnowledge('chat'),chat,'restored');
});

test('L11 operational awareness: built systems, their limits, and runtime state only from evidence',()=>{
 const o=K.OPERATIONS;
 assert.match(o,/Data Health and the Production App Inspector: read-only GitHub workflows/);
 // storage is not trust (L4 stores a report without a verified digest; it can never be trusted evidence)
 assert.match(o,/Report storage: reports from the approved workflows are stored, also when their artifact digest could not be verified/);
 assert.match(o,/Stored is not trusted: only a report with a verified artifact digest can count as trusted evidence, and only where it covers the claim/);
 assert.ok(!/only reports .* are stored/.test(o),'storage is not described as digest-gated');
 assert.match(o,/Sandbox Inspector: .*Its results are NOT ingested and are never production evidence/);
 assert.match(o,/Monitoring: built with a dry-run stage in which nothing is sent; live messages need separate owner approval\. Treat it as dry run unless current evidence shows otherwise/);
 assert.match(o,/Automatic reports: scheduled runs and ingestion are configured; never say a scheduled ingestion succeeded unless a verified report in this context shows it/);
 assert.match(o,/Finding to task: .*preview and an explicit confirmation\. It is created as PLANNED ONLY and never runs\./);
 assert.match(o,/a fix counts only when a NEWER TRUSTED report checked the same problem successfully with enough coverage\. A merged PR, green CI, a completed task or a Developer's success are never proof; a PR the owner links is only a candidate/);
 assert.match(o,/Your own authority: no autonomous execution, no merge, no deployment, no spending/);
 // the existing owner-requested V5 hand-off and its real merge policy, separate from L8 planned-only finding tasks
 assert.match(o,/Owner-requested Developer hand-off \(a separate, existing path, only where it is offered to you above\): the Task Engine runs it under its own limits; a pull request is merged automatically only if the owner has switched on automatic merging of verified changes AND the trusted workflow verified its exact head, otherwise it waits for the owner\. Never promise how such a task ends/);
 assert.ok(!/draft PR/.test(o),'no promise that every hand-off ends as a draft PR');
 const lines=o.split('\n');
 assert.notEqual(lines.findIndex(l=>l.startsWith('- Finding to task')),lines.findIndex(l=>l.startsWith('- Owner-requested Developer hand-off')));
 assert.ok(!lines.find(l=>l.startsWith('- Finding to task')).includes('Task Engine')&&!lines.find(l=>l.startsWith('- Owner-requested')).includes('PLANNED ONLY'));
 assert.match(o,/you do not run any of them yourself/);
});

test('L11 evidence rule: on every Luna surface; never a claim of inspection, report, action or fix without evidence in context',()=>{
 for(const t of [chat]){
  assert.match(t,/EVIDENCE RULE \(overrides everything above\): you have no live access, and you never act yourself\. Each claim needs its OWN evidence, present in THIS context/);
  // evidence per claim
  assert.match(t,/that the app or its data was checked, works or has a problem needs a verified Luna report that covers exactly that/);
  assert.match(t,/that a problem is fixed needs a verification result from a newer trusted report/);
  assert.match(t,/that a task exists or how far it got needs that recorded task/);
  // notes, memory and the team snapshot are never blanket evidence of a production check
  assert.match(t,/Team status shows tasks only, never production health\./);
  assert.match(t,/Owner notes, approved memory, earlier conversation and the project knowledge above are what the owner said or what the code contains, never a check of production/);
  assert.match(t,/Never say you inspected, read a report, performed an action or fixed something\./);
  assert.match(t,/you have no verified report in front of you/);
 }
 assert.match(idea,/Never claim you inspected, checked or fixed anything\./);
 assert.match(idea,/The notes are the owner's notes, not a production check: never present a problem as verified or current because a note mentions it\./);
 assert.match(idea,/An idea creates no task: a Developer task needs the owner's explicit confirmation and starts as planned only/);
 assert.match(summary,/^Luna had no live access and took no action for this report: never present anything from it as inspected, read from a report, acted on or fixed\. The team snapshot shows tasks and their status only, never production health or a fix\. $/);
 assert.ok(!/unless .*team snapshot/.test(summary),'the team snapshot is not blanket evidence');
 assert.throws(()=>K.lunaKnowledge('other'),/luna_knowledge_surface/);
 // the safety rule comes LAST, after the knowledge it overrides
 assert.ok(chat.indexOf('EVIDENCE RULE')>chat.indexOf('OPERATIONAL CAPABILITIES')&&chat.indexOf('OPERATIONAL CAPABILITIES')>chat.indexOf('PROJECT KNOWLEDGE'));
});

test('L11 separation and no hardcoded runtime state: knowledge, capabilities and safety stay apart; no findings, dates, results or owner data',()=>{
 const project=K.projectKnowledge(),ops=K.OPERATIONS,safety=K.SAFETY;
 assert.equal(chat,'\n'+project+ops+safety,'three separate parts, nothing else');
 for(const w of ['no merge','no deployment','no spending','dry run','Sandbox Inspector','Authority:','ingestion','planned only'])assert.ok(!project.toLowerCase().includes(w.toLowerCase()),'project knowledge holds no capability: '+w);
 for(const t of ['Mirror —','Realm','Live —','Tonight','Settings holds','JSON files'])assert.ok(!ops.includes(t)&&!safety.includes(t),'capabilities and safety hold no product facts: '+t);
 for(const t of [chat,idea,summary]){
  assert.ok(!/\b(owner|user) (prefers|likes|loves|wants|enjoys)\b/i.test(t),'owner preferences live only in approved memory');
  assert.ok(!/\b20\d\d-\d\d-\d\d|\b\d{1,2}:\d\d\b/.test(t),'no dates or times');
  assert.ok(!/\b(inspect|freshness|deployment|data|fe|sb)\.[a-z]/.test(t),'no check or finding ids');
  assert.ok(!/\b(is|are) (currently )?(live|on|off|healthy|failing|broken)\b|\bepoch\b|\bstale\b|\bwarning\b/i.test(t),'no runtime state stated as fact');
  assert.ok(!/[0-9a-f]{13,}/.test(t),'no full commit or other long hashes');
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(t)&&!/@[a-z0-9-]+\.[a-z]/i.test(t),'no ids or emails');
  assert.ok(!/\b\d+ (findings?|failures?|errors?|runs?)\b/i.test(t),'no counts of results');
 }
});

test('L11 surfaces: only Luna\'s prompts carry her knowledge; the Developer hand-off text is unchanged',async()=>{
 const all=await captureAll();
 for(const id of ['direct/workshop/general','matt/workshop/turn1'])assert.ok(all[id].includes(chat),id);
 for(const id of ['idea/workshop','idea/workshop/past'])assert.ok(all[id].includes(idea),id);
 assert.ok(all['matt/workshop/turn2'].includes(summary));
 for(const [id,p] of Object.entries(all))if(!/workshop/.test(id))
  assert.ok(!p.includes('EVIDENCE RULE')&&!p.includes('PROJECT KNOWLEDGE (the app')&&!p.includes('Luna had no live access'),id);
 // Matt's routing prompt is shared by every Director: unchanged, so it holds none of Luna's knowledge
 assert.ok(!all['matt/workshop/turn0'].includes('PROJECT KNOWLEDGE'));
 assert.ok(!/scrobbling/.test(all['matt/workshop/turn1']),'the unsupported scrobbling claim is gone');
 assert.match(all['matt/workshop/turn1'],/the separate, monitor-only Friends Edition\. No repository, web or live production access and no execution\./);
 // the idea prompt: knowledge right after who she is, the original instructions unchanged after it
 assert.ok(all['idea/workshop'].startsWith('You are Luna, a Director in PAPERWORLD responsible for Listening Mirror, the owner\'s concert and music-listening app. '+idea+'Propose exactly ONE'));
 // with the Developer hand-off offered (Task Engine available), the knowledge is there and the hand-off text is unchanged
 const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
 const prompts=[];
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:'11111111-1111-4111-8111-111111111111'}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>({actor:a.actor,projectId:'workshop',text:'SYNTHETIC',included:1,capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:'',messageCount:0})},replyPersistence:{save:async()=>false},
  taskIntake:{available:async()=>true,submit:async()=>{throw Error('no_tasks')}},mattThreadLookup:async()=>null,
  fetcher:async()=>({ok:true,status:200,json:async()=>[]}),budgetVerified:()=>true,clock:()=>Date.parse('2026-11-26T08:23:00Z'),
  clientFactory:async()=>({start:async()=>{},stop:async()=>{},
   listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
   createSession:async()=>({sendAndWait:async({prompt})=>{prompts.push(prompt);return {data:{content:'synthetic reply'}}},disconnect:async()=>{}})})});
 const r=await api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'},
  body:JSON.stringify({agentId:'listening-director',threadId:'22222222-2222-4222-8222-222222222222',requestId:'33333333-3333-4333-8333-333333333333',
   message:'Authorize code changes: fix the concert list.',consent:CONSENT})});
 assert.equal(r.status,200);assert.equal(prompts.length,1);
 assert.ok(prompts[0].includes('You CAN hand real code work to your Developer')&&prompts[0].includes(chat));
 assert.ok(prompts[0].indexOf(chat)<prompts[0].indexOf('Current user message: Authorize code changes: fix the concert list.'));
});

test('L11 golden refresh: only Luna\'s cases changed; every other case and every Crow source is byte-identical to the archived baseline',async()=>{
 // The pre-L11 baseline, archived byte for byte before the intentional change. A later approved
 // refresh archives its own baseline and updates this test in the same reviewed PR.
 const ARCHIVE=path.join(__dirname,'fixtures','golden-archive','skills-golden-prompts.pre-l11.json');
 const raw=fs.readFileSync(ARCHIVE,'utf8');
 assert.equal(sha(raw),'93362199ff48203599ed963606042acabb54161569133d1150f90afc6ca0f336','the archive is the exact pre-L11 fixture');
 const before=JSON.parse(raw),now=fingerprint(await captureAll());
 const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures','skills-golden-prompts.json'),'utf8'));
 const ALLOWED=['direct/workshop/general','idea/workshop','idea/workshop/past','matt/workshop/turn0','matt/workshop/turn1','matt/workshop/turn2'];
 assert.deepEqual(Object.keys(now),Object.keys(before.cases),'same 24 cases');
 const changed=Object.keys(now).filter(k=>JSON.stringify(now[k])!==JSON.stringify(before.cases[k]));
 assert.deepEqual(changed,['direct/workshop/general','idea/workshop','idea/workshop/past','matt/workshop/turn1','matt/workshop/turn2']);
 assert.ok(changed.every(k=>ALLOWED.includes(k)));
 for(const k of Object.keys(now).filter(k=>!ALLOWED.includes(k)))assert.deepEqual(now[k],before.cases[k],'byte-identical: '+k);
 assert.equal(Object.keys(now).filter(k=>!ALLOWED.includes(k)).length,18);
 assert.deepEqual(now['matt/workshop/turn0'],before.cases['matt/workshop/turn0'],'the shared router is unchanged');
 assert.deepEqual(crowSourceLines(),before.crowSources,'every Crow source hash is unchanged');
 assert.deepEqual(fixture.crowSources,before.crowSources);
 assert.deepEqual(fixture.cases,now,'the committed fixture is the current capture');
});

test('L11 module: pure (no network, process, AI or file writes); reads only the committed inventory',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','server','project-knowledge','luna-knowledge.cjs'),'utf8');
 const code=src.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/.*$/gm,'');
 assert.deepEqual([...code.matchAll(/require\(([^)]+)\)/g)].map(m=>m[1]),["'./listening-mirror.inventory.json'"]);
 assert.ok(!/fetch|process\.|child_process|writeFile|copilot|anthropic|openai|Date\.now|new Date/i.test(code));
});
