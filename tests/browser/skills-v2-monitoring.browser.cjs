'use strict';
/* Skills Engine V2 PR 8 — REAL browser integration (phone viewport, offline).
 * The real index.html and scripts, all network blocked except local files, only
 * the cloud client replaced by a synthetic one.
 *  Town Hall: off -> nothing; on -> «Προτάσεις skills (0) · ⚠ 1 πρόβλημα», the
 *  monitor observes again only after 10 minutes, a stale proposal expires, the rollback card shows the evidence
 *  (comparable data, possible cause), approving needs two taps and only RECORDS
 *  the decision (a person opens a Git revert PR); nothing is reverted here.
 *  Passport: the monitoring section (new vs previous, minimum sample) and the
 *  deployment / rollback history labels. No horizontal overflow, no network.
 * Run: node tests/browser/skills-v2-monitoring.browser.cjs (Playwright + Chromium). */
const path=require('node:path'),assert=require('node:assert/strict');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const SHOTS=process.env.PW_SHOTS||'';
const NEW='a'.repeat(64),OLD='0'.repeat(64);
const side=(version,sha,rated,needsWork,reasonAttributed,independentRequests=24)=>({version,contentSha256:sha,independentRequests,rated,needsWork,reasonAttributed,enough:true});
const EVIDENCE={state:'regression',complete:true,deployedSeq:4,model:'model-a',surface:'chat',reason:'weak_lyrics',delta:{needsWorkShare:0.3,reasonShare:0.3},
 rules:{regressionNeedsWorkPoints:0.15,materialWorseningPoints:0.05},current:side('1.1',NEW,20,8,8),previous:side('1.0',OLD,20,2,2),causality:'possible_cause_not_proven'};
const ROLLBACK={id:'e0000000-0000-4000-8000-000000000001',proposal_id:'d0000000-0000-4000-8000-000000000123',skill_name:'songwriting',
 from_version:'1.1',from_content_sha256:NEW,to_version:'1.0',to_content_sha256:OLD,evidence:EVIDENCE,status:'proposed',created_at:'2026-11-30T10:00:00Z'};
const PASSPORT={directorId:'studio-director',window:'7d',enabled:true,truncated:false,rules:{noScores:true,unknownIsNull:true},layers:[],
 director:{runs:1,technical:{succeeded:1},verified:{verified:0,notVerified:0,notChecked:1},feedback:{useful:0,needsWork:0},fallbacks:0,usage:{}},
 skills:[{name:'songwriting',currentVersion:'1.1',currentSha256:NEW,surfaces:['chat'],loaded:true,runs:1,technical:{succeeded:1},verified:{},feedback:{},sharedRunUsage:{},versions:[]}]};
const P=(have,need)=>({have,need});
const group=o=>({skill_version:'1.1',content_sha256:NEW,model:'model-a',surface:'chat',active:true,activeSinceKnown:true,dataComplete:true,why:[],candidateReasons:[],
 outcome:'no_change_needed',runs:24,independentRequests:24,useful:12,needsWork:8,
 progress:{independentRequests:P(24,20),rated:P(20,10),ratedShare:{have:0.83,rated:20,of:24,need:0.5},weeks:P(3,2)},missing:[],...o});
const EVOLUTION={directorId:'studio-director',enabled:true,analyzerVersion:'v2.2',rules:{noScores:true,ownerOnly:true,noProposals:true,readOnly:true},
 thresholds:{minIndependentRequests:20,minRated:10,minRatedShare:0.5,minWeeks:2,minPatternRequests:4,minPatternShare:0.3,minPatternBriefs:3,minActiveDays:7},
 data:{runsRead:48,complete:true,pages:1,historyComplete:true},eligibleRuns:48,excludedRuns:0,excluded:{},
 skills:[{name:'songwriting',active:{version:'1.1',contentSha256:NEW,source:'skill',since:{at:'2026-10-01T00:00:00Z',source:'evolution_history',event:'deployed'}},
  monitoring:{state:'ok',proposalId:ROLLBACK.proposal_id,deployedSeq:4,deployedAt:'2026-10-01T00:00:00Z',reason:'weak_lyrics',rules:EVIDENCE.rules,
   epochs:{current:{from:'2026-10-01T00:00:00Z',to:null},previous:{from:'2026-09-01T00:00:00Z',to:'2026-10-01T00:00:00Z'}},
   current:{version:'1.1',contentSha256:NEW},previous:{version:'1.0',contentSha256:OLD},
   comparisons:[{model:'model-a',surface:'chat',reason:'weak_lyrics',state:'regression',delta:EVIDENCE.delta,current:EVIDENCE.current,previous:EVIDENCE.previous},
    {model:'model-a',surface:'delegation',reason:'weak_lyrics',state:'collecting',delta:null,current:side('1.1',NEW,3,1,1,5),previous:null}]},
  analyses:[group({})],
  history:[{seq:1,event:'baseline',version:'1.0',contentSha256:OLD,at:'2026-09-01T00:00:00Z'},
   {seq:2,event:'apply_approved',version:'1.1',contentSha256:NEW,at:'2026-09-30T00:00:00Z'},
   {seq:3,event:'loaded',version:'1.1',contentSha256:NEW,at:'2026-09-30T12:00:00Z'},
   {seq:4,event:'deployed',version:'1.1',contentSha256:NEW,at:'2026-10-01T00:00:00Z'},
   {seq:5,event:'rollback_proposed',version:'1.0',contentSha256:OLD,at:'2026-11-30T10:00:00Z'}]}]};
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({...devices['Pixel 7']});
 const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=r.request().url();if(u.startsWith('file:'))return r.continue();requests.push(u);return r.abort()});
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldTownHallInterior&&window.PaperworldSkillProposals&&window.PaperworldCloudUI&&window.PaperworldWorkspace,null,{timeout:20000});
 await page.evaluate(({ROLLBACK,PASSPORT,EVOLUTION})=>{
  const db={enabled:false,observed:0,decisions:[],stale:false,rb:JSON.parse(JSON.stringify(ROLLBACK))};window.__db=db;
  const orig=window.PaperworldCloudUI;
  window.PaperworldCloudUI={...orig,signedIn:()=>true,
   skillProposals:async()=>db.enabled?{enabled:true,proposals:[],rollbacks:[JSON.parse(JSON.stringify(db.rb))]}:{enabled:false,proposals:[]},
   skillMonitorObserve:async()=>{db.observed++;return db.enabled?{state:'observed',recorded:[],rollbacks:[]}:{error:'proposals_disabled'}},
   // As in SQL v8: the decision is only recorded; the target comes back with "a person opens a Git revert PR".
   skillRollbackDecide:async a=>{db.decisions.push(a);if(!db.enabled)return {state:'disabled'};if(db.rb.status!=='proposed')return {state:'already_decided'};
    if(db.stale){db.rb.status='superseded';return {state:'rollback_stale'}}
    db.rb.status=a.decision==='approve'?'approved':'rejected';
    return {state:a.decision==='approve'?'rollback_approved':'rollback_rejected',to_version:db.rb.to_version,to_content_sha256:db.rb.to_content_sha256,next:'a_person_opens_a_git_revert_pr'}},
   skillPassport:async(id,w)=>id==='studio-director'?{...PASSPORT,window:w}:{directorId:id,enabled:false,rules:PASSPORT.rules},
   skillEvolution:async id=>id==='studio-director'?EVOLUTION:{directorId:id,enabled:false,reason:'not_in_v2_pilot',rules:EVOLUTION.rules}};
  const C=()=>window.PaperworldCloudUI;
  window.__now=Date.parse('2026-12-01T12:00:00Z');
  window.__room=window.PaperworldTownHallInterior.create(document.querySelector('#view'),{statuses:()=>({}),profiles:window.PaperworldProfiles,now:()=>window.__now,
   proposals:{load:()=>C().skillProposals('studio-director'),decide:async()=>({state:'disabled'}),publicText:async()=>({state:'disabled'}),apply:async()=>({state:'disabled'}),
    observe:()=>C().skillMonitorObserve('studio-director'),rollbackDecide:a=>C().skillRollbackDecide(a)}});
 },{ROLLBACK,PASSPORT,EVOLUTION});
 const btn=page.locator('.th-room .th-proposals');
 // ---- OFF (the production default): nothing to see ----
 await page.evaluate(()=>window.__room.open());
 await page.waitForTimeout(300);
 assert.equal(await btn.isVisible(),false,'no button while disabled');
 assert.equal(await page.evaluate(()=>window.__db.observed),1,'observe asked once (the server answers 404 while off)');
 await page.evaluate(()=>{window.__now+=10*60*1000});
 await page.evaluate(()=>window.__room.close());
 // ---- ON (synthetic): a problem in the Town Hall ----
 await page.evaluate(()=>{window.__db.enabled=true;window.__room.open()});
 await btn.waitFor({state:'visible'});
 assert.equal((await btn.textContent()).trim(),'Προτάσεις skills (0) · ⚠ 1 πρόβλημα');
 assert.equal(await btn.evaluate(b=>b.classList.contains('th-problem')),true);
 assert.equal(await page.evaluate(()=>window.__db.observed),2,'observed again: 10 minutes passed');
 await page.evaluate(()=>{window.__room.close();window.__now+=60*1000;window.__room.open()});
 await page.waitForTimeout(200);
 assert.equal(await page.evaluate(()=>window.__db.observed),2,'one minute later: no new observation');
 await page.evaluate(()=>{window.__room.close();window.__now+=10*60*1000;window.__room.open()});
 await page.waitForFunction(()=>window.__db.observed===3,null,{timeout:5000});
 await btn.click();
 const sheet=page.locator('.th-sheet');
 const card=sheet.locator('.pw-sp-rollback');await card.waitFor();
 assert.ok(await card.getByText('Πιθανή χειροτέρευση: songwriting v1.1 → επιστροφή σε v1.0').isVisible());
 assert.ok(await card.getByText(/Ίδιο μοντέλο \(model-a\) και σημείο \(chat\), κάθε έκδοση μόνο στη δική της περίοδο χρήσης\. Νέα v1\.1: «θέλει δουλειά» 8 από 20 .* προηγούμενη v1\.0: 2 από 20\. Μεταβολή: \+30 μονάδες/).isVisible());
 assert.ok(await card.getByText(/Πιθανή αιτία, όχι απόδειξη\./).isVisible());
 assert.ok(await card.getByText('Στόχος: ακριβώς v1.0 (αποτύπωμα 000000000000).').isVisible());
 assert.ok(await card.getByText(/Καμία αυτόματη επιστροφή\./).isVisible());
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'no horizontal overflow');
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'townhall-rollback-mobile.png'),fullPage:true});
 // A stale proposal (the version changed meanwhile) is refused and expires; then a fresh one is approved.
 await page.evaluate(()=>{window.__db.stale=true});
 await card.getByRole('button',{name:'Εγκρίνω την επιστροφή'}).click();
 await card.getByRole('button',{name:'Σίγουρα; Εγκρίνω την επιστροφή'}).click();
 await sheet.getByText('Η έκδοση άλλαξε στο μεταξύ· η πρόταση επιστροφής έληξε. Τίποτα δεν έγινε.').waitFor();
 assert.ok(await sheet.getByText(/Έληξε: η έκδοση άλλαξε στο μεταξύ/).isVisible());
 assert.equal(await sheet.getByRole('button',{name:'Εγκρίνω την επιστροφή'}).count(),0,'an expired proposal cannot be approved');
 await page.evaluate(()=>{const d=window.__db;d.stale=false;d.decisions=[];d.rb.status='proposed'});
 await sheet.getByRole('button',{name:'Κλείσιμο'}).click();await btn.click();
 await card.waitFor();
 // Two taps; the first only asks.
 await card.getByRole('button',{name:'Εγκρίνω την επιστροφή'}).click();
 assert.equal(await page.evaluate(()=>window.__db.decisions.length),0,'the first tap only asks');
 await card.getByRole('button',{name:'Σίγουρα; Εγκρίνω την επιστροφή'}).click();
 await sheet.getByText('Εγκρίθηκε η επιστροφή. Ένας άνθρωπος ανοίγει Git revert PR· τίποτα δεν γίνεται αυτόματα.').waitFor();
 assert.deepEqual(await page.evaluate(()=>window.__db.decisions),[{id:'e0000000-0000-4000-8000-000000000001',decision:'approve'}]);
 assert.ok(await sheet.getByText(/Εγκρίθηκε η επιστροφή: περιμένει Git revert από άνθρωπο/).isVisible());
 assert.equal(await sheet.getByRole('button',{name:'Εγκρίνω την επιστροφή'}).count(),0,'decided once');
 await sheet.getByRole('button',{name:'Κλείσιμο'}).click();
 await page.waitForFunction(()=>!document.querySelector('.th-room .th-proposals')||document.querySelector('.th-room .th-proposals').hidden||!/⚠/.test(document.querySelector('.th-room .th-proposals').textContent),null,{timeout:5000}).catch(()=>{});
 await page.evaluate(()=>window.__room.close());
 // ---- Passport: monitoring + history ----
 await page.evaluate(()=>window.PaperworldWorkspace.open('settings'));
 const row=page.locator('.pw-workspace').getByText('Skill Passport',{exact:true}).first();
 await row.waitFor({timeout:10000});
 await row.locator('xpath=ancestor::*[.//button][1]').getByRole('button').first().click();
 const mon=page.locator('.pw-pp-monitor');await mon.waitFor({timeout:10000});
 assert.ok(await mon.getByText(/^Παρακολούθηση νέας έκδοσης: v1\.1 έναντι v1\.0 · σε πραγματική χρήση από /).isVisible());
 assert.ok(await mon.getByText(/μόνο από την πρώτη πραγματική χρήση της · προηγούμενη: μόνο στη δική της τελευταία περίοδο/).isVisible());
 assert.ok(await mon.getByText(/^Πιθανή χειροτέρευση · model-a · /).isVisible());
 assert.ok(await mon.getByText(/«Θέλει δουλειά»: νέα 8 από 20 \(40%\) · προηγούμενη 2 από 20 \(10%\) · «Αδύναμοι στίχοι» \(αποδιδόμενο στο skill\): νέα 8 από 20 \(40%\)/).isVisible());
 assert.ok(await mon.getByText(/^Συλλογή συγκρίσιμων στοιχείων · model-a · /).isVisible());
 assert.ok(await mon.getByText(/Νέα: 5 αιτήματα, 3 αξιολογημένα · προηγούμενη: — · χρειάζονται και στις δύο τουλάχιστον 20 αιτήματα και 10 αξιολογήσεις\./).isVisible());
 assert.ok(await mon.getByText(/ποτέ αυτόματη επιστροφή\./).isVisible());
 await page.locator('.pw-pp-evo').getByText('Ιστορικό εξέλιξης (5)').click();
 for(const t of [/Αρχική έκδοση · v1\.0 · 00000000/,/Εγκρίθηκε η εφαρμογή · v1\.1/,/Φορτώθηκε στον server \(όχι ακόμα απόδειξη χρήσης\) · v1\.1/,/Σε πραγματική χρήση \(πρώτη εκτέλεση\) · v1\.1 · aaaaaaaa/,/Πρόταση επιστροφής \(πιθανή χειροτέρευση\) · v1\.0/])
  assert.ok(await page.locator('.pw-pp-evo').getByText(t).first().isVisible(),String(t));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'no horizontal overflow (Passport)');
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'passport-monitoring-mobile.png'),fullPage:true});
 assert.deepEqual(errors.filter(e=>/skill|passport|evolution|workspace|proposal|rollback|monitor|town/i.test(e)),[],'no page errors from the V2 code');
 // Every outside request is blocked; none goes to the database, the server or Suno (the workspace's own GitHub read is unrelated).
 assert.deepEqual(requests.filter(u=>/supabase|onrender|suno/i.test(u)),[],'no V2 network in this test');
 await browser.close();
 console.log('skills v2 monitoring browser integration: ok ('+errors.length+' unrelated page errors offline)');
})().catch(e=>{console.error(e);process.exit(1)});
