'use strict';
/* Skills Engine V2 PR 4 — REAL browser integration (phone viewport, offline).
 * The real index.html with every real script, all network blocked except local
 * files, only the cloud client swapped for a synthetic one. Settings ->
 * «Skill Passport» -> the «Εξέλιξη skills» section: progress against the
 * thresholds, missing data, exclusions by reason, the four outcomes, active
 * version provenance, the evolution history, the incomplete-data warning,
 * Dave (private) and Luna (not in the pilot). No horizontal overflow.
 * Run: node tests/browser/skills-v2-evolution.browser.cjs (Playwright + Chromium). */
const path=require('node:path'),assert=require('node:assert/strict');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const SHOTS=process.env.PW_SHOTS||'';
const SHA='a'.repeat(64),OLD='0'.repeat(64);
const PASSPORT={directorId:'studio-director',window:'7d',enabled:true,truncated:false,rules:{noScores:true,unknownIsNull:true},layers:[],
 director:{runs:1,technical:{succeeded:1},verified:{verified:0,notVerified:0,notChecked:1},feedback:{useful:0,needsWork:0},fallbacks:0,usage:{}},
 skills:[{name:'songwriting',currentVersion:'1.1',currentSha256:SHA,surfaces:['chat'],loaded:true,runs:1,technical:{succeeded:1},verified:{},feedback:{},sharedRunUsage:{},versions:[]}]};
const P=(have,need)=>({have,need});
const group=(o)=>({skill_version:'1.1',content_sha256:SHA,model:'claude-sonnet-5.5',surface:'chat',active:true,dataComplete:true,why:[],candidateReasons:[],
 runs:9,independentRequests:8,useful:3,needsWork:0,
 progress:{independentRequests:P(8,20),rated:P(3,10),ratedShare:{have:0.37,rated:3,of:8,need:0.5},weeks:P(2,2)},missing:['independentRequests','rated','ratedShare'],...o});
const EVOLUTION={directorId:'studio-director',enabled:true,analyzerVersion:'v2.1',rules:{noScores:true,ownerOnly:true,noProposals:true,readOnly:true},
 thresholds:{minIndependentRequests:20,minRated:10,minRatedShare:0.5,minWeeks:2,minPatternRequests:4,minPatternShare:0.3,minPatternBriefs:3,minActiveDays:7},
 data:{runsRead:14,complete:true,pages:1,historyComplete:true},eligibleRuns:11,excludedRuns:3,
 excluded:{failed:1,stale:0,resultNotLinked:1,usageMismatch:1,legacyFallback:0},
 skills:[{name:'songwriting',active:{version:'1.1',contentSha256:SHA,source:'skill',since:{at:'2026-10-02T09:00:00Z',source:'evolution_history',event:'baseline'}},
   analyses:[group({}),group({skill_version:'1.0',content_sha256:OLD,active:false,outcome:'unknown_attribution',why:['not_active_version'],missing:[]}),
    group({surface:'delegation',outcome:'no_change_needed',missing:[]}),
    group({surface:'thursday-song',activeSinceKnown:false,outcome:'unknown_attribution',why:['active_since_unknown'],missing:[]})].map(g=>({outcome:'insufficient_evidence',activeSinceKnown:true,...g})),
   history:[{seq:1,event:'baseline',version:'1.1',contentSha256:SHA,at:'2026-10-02T09:00:00Z'}]},
  {name:'suno-prompting',active:{version:'1.0',contentSha256:'b'.repeat(64),source:'skill',since:{at:'2026-10-05T09:00:00Z',source:'first_observed_run',lowerBound:true}},
   analyses:[group({skill_version:'1.0',content_sha256:'b'.repeat(64),outcome:'candidate',candidateReasons:['incomplete_package'],missing:[],runs:24,independentRequests:22,useful:9,needsWork:7,
    progress:{independentRequests:P(22,20),rated:P(16,10),ratedShare:{have:0.72,rated:16,of:22,need:0.5},weeks:P(3,2)}})],history:[]}]};
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({...devices['Pixel 7']});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldWorkspace&&window.PaperworldCloudUI&&window.PaperworldSkillPassport,null,{timeout:20000});
 await page.evaluate(({PASSPORT,EVOLUTION})=>{
  const orig=window.PaperworldCloudUI;window.__calls={passport:[],evolution:[]};window.__evo=EVOLUTION;
  window.PaperworldCloudUI={...orig,signedIn:()=>true,
   skillPassport:async(id,w)=>{window.__calls.passport.push(id+':'+w);return id==='studio-director'?{...PASSPORT,window:w}:{directorId:id,enabled:false,rules:PASSPORT.rules}},
   skillEvolution:async id=>{window.__calls.evolution.push(id);await new Promise(r=>setTimeout(r,20));
    if(id==='studio-director')return window.__evo;
    return {directorId:id,enabled:false,reason:id==='wellbeing-director'||id==='markets-director'?'private_excluded':'not_in_v2_pilot',rules:EVOLUTION.rules}}};
 },{PASSPORT,EVOLUTION});
 // ---- Settings -> Skill Passport -> Εξέλιξη skills ----
 await page.evaluate(()=>window.PaperworldWorkspace.open('settings'));
 const row=page.locator('.pw-workspace').getByText('Skill Passport',{exact:true}).first();
 await row.waitFor({timeout:10000});
 await row.locator('xpath=ancestor::*[.//button][1]').getByRole('button').first().click();
 const evo=page.locator('.pw-pp-evo');
 await evo.getByText('Εξέλιξη skills').waitFor({timeout:10000});
 await evo.locator('.pw-pp-evo-group').first().waitFor();
 assert.equal(await page.evaluate(()=>window.__calls.evolution.join()),'studio-director','loaded once for Crow');
 assert.equal(await evo.locator('.pw-pp-evo-skill').count(),2);
 // Progress against the thresholds, with what is missing.
 const first=evo.locator('.pw-pp-evo-group').first();
 assert.ok(await first.getByText('8 από 20 · λείπει').isVisible());
 assert.ok(await first.getByText('3 από 10 · λείπει').isVisible());
 assert.ok(await first.getByText('3 από 8 (χρειάζεται τουλάχιστον 50%) · λείπει').isVisible());
 assert.ok(await first.getByText('2 από 2',{exact:true}).isVisible());
 // The four states.
 for(const [label,n] of [['Συλλογή στοιχείων: δεν αρκούν ακόμα',1],['Άγνωστη αιτία',2],['Δεν χρειάζεται αλλαγή',1],['Υποψήφιο για μελέτη (όχι πρόταση)',1]])
  assert.equal(await evo.getByText(label,{exact:true}).count(),n,label);
 assert.ok(await evo.getByText(/Γιατί: παλιότερη έκδοση/).isVisible());
 // An active version with an unknown start date is NOT shown as an old one.
 assert.equal(await evo.getByText(/ · παλιότερη$/).count(),1,'only the real old version');
 assert.ok(await evo.getByText(/τραγούδι Πέμπτης · ενεργή, άγνωστο από πότε$/).isVisible());
 assert.ok(await evo.getByText('Γιατί: ενεργή έκδοση, αλλά δεν είναι γνωστό από πότε τρέχει').isVisible());
 assert.ok(await evo.getByText(/Επαναλαμβανόμενος λόγος: «Μη πλήρες πακέτο»\. Μόνο ένδειξη· καμία πρόταση δεν δημιουργείται\./).isVisible());
 // active_since provenance.
 assert.ok(await evo.getByText(/σε χρήση από .*\(από το ιστορικό εξέλιξης\)/).isVisible());
 assert.ok(await evo.getByText(/σε χρήση τουλάχιστον από .*\(τουλάχιστον από την πρώτη καταγεγραμμένη εκτέλεσή της\)/).isVisible());
 // History, exclusions, thresholds (collapsed details open on tap).
 await evo.getByText('Ιστορικό εξέλιξης (1)').click();
 assert.ok(await evo.getByText(/Αρχική έκδοση · v1\.1 · aaaaaaaa/).isVisible());
 await evo.getByText('Ιστορικό εξέλιξης (0)').click();
 assert.ok(await evo.getByText('Κανένα γεγονός ακόμα: δεν έχει γίνει καμία πρόταση ή αλλαγή.').isVisible());
 await evo.getByText('Τι δεν μετράει (3 από 14 εκτελέσεις)').click();
 for(const t of ['απέτυχαν: 1','χωρίς συνδεδεμένο αποτέλεσμα: 1','ασυμφωνία κόστους: 1'])assert.ok(await evo.getByText(t,{exact:true}).isVisible(),t);
 assert.equal(await evo.getByText('κόλλησαν: 0').count(),0,'zero reasons are not listed');
 await evo.getByText('Τι χρειάζεται για μελέτη αλλαγής').click();
 assert.ok(await evo.getByText(/4 αιτήματα και 30% των αξιολογημένων/).isVisible());
 assert.ok(await evo.getByText(/καμία πρόταση, καμία AI κλήση, καμία αυτόματη αλλαγή/).isVisible());
 assert.equal(await page.locator('.pw-pp-evo button').count(),0,'read-only: no buttons in the evolution section');
 assert.doesNotMatch(await evo.textContent(),/score|XP|πόντ|επίπεδο/i);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'no horizontal overflow on the phone');
 if(SHOTS){await evo.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(SHOTS,'evolution-mobile.png'),fullPage:true})}
 // Changing the period does not reload the all-time evolution.
 await page.getByRole('tab',{name:'30 ημέρες'}).click();
 await page.waitForFunction(()=>window.__calls.passport.includes('studio-director:30d'));
 await evo.getByText('Εξέλιξη skills').waitFor();
 assert.equal(await page.evaluate(()=>window.__calls.evolution.length),1);
 // ---- Dave (private) and Luna (not in the pilot) ----
 await page.getByRole('tab',{name:'Dave'}).click();
 await page.getByText('Ιδιωτικός Director: μένει εκτός της εξέλιξης skills.').waitFor();
 await page.getByRole('tab',{name:'Luna'}).click();
 await page.getByText('Δεν συμμετέχει ακόμα. Ο Crow είναι ο μόνος pilot.').waitFor();
 // ---- Incomplete data is stated, never hidden ----
 await page.evaluate(()=>{const g={skill_version:'1.1',content_sha256:'a'.repeat(64),model:'claude-sonnet-5.5',surface:'chat',active:true,activeSinceKnown:true,
   dataComplete:false,outcome:'undetermined',why:['data_incomplete'],candidateReasons:[],missing:[],undetermined:['ratedShare'],runs:20000,independentRequests:19000,useful:9000,needsWork:100,
   progress:{independentRequests:{have:19000,need:20,lowerBound:true,met:true},rated:{have:9100,need:10,lowerBound:true,met:true},
    ratedShare:{have:null,rated:null,of:null,need:0.5,unknown:true},weeks:{have:30,need:2,lowerBound:true,met:true}}};
  window.__evo={...window.__evo,data:{...window.__evo.data,complete:false,runsRead:20000},skills:[{...window.__evo.skills[0],analyses:[g]}]}});
 await page.getByRole('tab',{name:'Crow'}).click();
 await page.getByText(/Ελλιπή δεδομένα: διαβάστηκαν 20\.000 εκτελέσεις\. Οι αριθμοί είναι κατώτατοι \(«τουλάχιστον»\), τα ποσοστά άγνωστα και δεν βγαίνει κανένα συμπέρασμα\./).waitFor();
 const part=page.locator('.pw-pp-evo-group').first();
 assert.ok(await part.getByText('Χωρίς συμπέρασμα: ελλιπή δεδομένα',{exact:true}).isVisible());
 assert.ok(await part.getByText('τουλάχιστον 19.000 από 20',{exact:true}).isVisible());
 assert.ok(await part.getByText('άγνωστο (ελλιπή δεδομένα)',{exact:true}).isVisible());
 assert.doesNotMatch(await part.textContent(),/%|λείπει|Δεν χρειάζεται αλλαγή/,'no share, nothing "missing", no conclusion');
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'evolution-incomplete-mobile.png'),fullPage:true});
 // ---- A failing evolution read does not break the Passport ----
 await page.evaluate(()=>{const c=window.PaperworldCloudUI;window.PaperworldCloudUI={...c,skillEvolution:async()=>{throw Error('down')}}});
 await page.evaluate(()=>window.PaperworldWorkspace.close?.());
 await page.evaluate(()=>window.PaperworldWorkspace.open('settings'));
 await page.locator('.pw-workspace').getByText('Skill Passport',{exact:true}).first().locator('xpath=ancestor::*[.//button][1]').getByRole('button').first().click();
 await page.getByText('Δεν μπόρεσα να φορτώσω την εξέλιξη. Δοκίμασε ξανά σε λίγο.').waitFor();
 assert.ok(await page.getByText('Σύνολο του Director').isVisible(),'the rest of the Passport still shows');
 const ours=errors.filter(e=>/skill|passport|evolution|workspace/i.test(e));
 assert.deepEqual(ours,[],'no page errors from the V2 code');
 await browser.close();
 console.log('skills v2 evolution browser integration: ok ('+errors.length+' unrelated page errors offline)');
})().catch(e=>{console.error(e);process.exit(1)});
