'use strict';
/* Skills Engine V2 PR 6 — REAL browser integration (phone viewport, offline).
 * The real index.html and scripts, all network blocked except local files, only
 * the cloud client replaced by a synthetic one that behaves like the v6 RPCs
 * (revision checks, one decision per step, evaluation gate). In the Town Hall:
 *  - off (the default): no proposals button at all;
 *  - on: «Προτάσεις skills (1)» -> the private card (evidence, diff, evaluation,
 *    expected improvement, risks, rollback);
 *  - every decision needs two taps; approving the PROPOSAL is not approving
 *    its application; the PUBLIC text is approved separately by its sha256;
 *    "changes requested" -> a revised version (v2) -> a new approval;
 *    applying is impossible (no button) until real evaluations are connected;
 *    withdraw is always possible before an application approval;
 *  - a stale screen (someone decided meanwhile) is refused and reloaded;
 *  - reclassify and request A/B; no horizontal overflow; no network.
 * Run: node tests/browser/skills-v2-townhall.browser.cjs (Playwright + Chromium). */
const path=require('node:path'),assert=require('node:assert/strict');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const SHOTS=process.env.PW_SHOTS||'';
const SHA='a'.repeat(64);
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({...devices['Pixel 7']});
 const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=r.request().url();if(u.startsWith('file:'))return r.continue();requests.push(u);return r.abort()});
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldTownHallInterior&&window.PaperworldSkillProposals&&window.PaperworldCloudUI,null,{timeout:20000});
 await page.evaluate(({SHA})=>{
  // A synthetic database: the same rules as the v6 RPCs.
  const db={enabled:false,calls:[],p:null};
  const fresh=()=>({id:'d0000000-0000-4000-8000-000000000123',skill_name:'songwriting',week:'2026-11-30',status:'presented',revision:0,from_version:'1.1',
   from_content_sha256:SHA,to_version:'1.2',to_content_sha256:'f'.repeat(64),evidence:{reason:'weak_lyrics',attributed:6,rated:16,independentRequests:22,distinctWeeks:2},
   paperworld_skill_proposal_details_v1:{diff:'--- songwriting v1.1 (guide-18)\n+++ songwriting v1.2 (guide-18)\n When asked to WRITE, give the usable song.\n+Keep each verse to at most eight sung lines.',
    private_document:'Synthetic private card text',
    evaluation:{complete:false,done:['candidate_static_checks'],pending:['deterministic_reply_comparison','owner_blind_ab']},
    expected:{baseline:{count:6,of:16,share:0.375},targetShareAtMost:0.15},risks:[{risk:'Η αλλαγή βελτιώνει τη μορφή αλλά όχι το τραγούδι.',mitigation:'Τυφλή A/B από εσένα.'}],
    rollback:{toVersion:'1.1',toContentSha256:SHA},ab_requested_at:null,apply_status:'not_approved'},
   paperworld_skill_public_text_versions_v1:[{version:1,public_text:'> ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί.\n# Skill songwriting: v1.1 → v1.2',public_text_sha256:'7'.repeat(64),status:'pending_review'}]});
  db.p=fresh();window.__db=db;window.__fresh=fresh;
  const d=()=>db.p.paperworld_skill_proposal_details_v1;
  const guard=(a)=>{db.calls.push(a);if(!db.enabled)return {state:'disabled'};if(a.revision!==db.p.revision)return {state:'stale',revision:db.p.revision};return null};
  const orig=window.PaperworldCloudUI;
  window.PaperworldCloudUI={...orig,signedIn:()=>true,
   skillProposals:async()=>db.enabled?{enabled:true,proposals:db.p?[JSON.parse(JSON.stringify(db.p))]:[]}:{enabled:false,proposals:[]},
   skillProposalDecide:async a=>{const g=guard({fn:'decide',...a});if(g)return g;
    if(a.decision==='withdraw'){if(!['presented','approved'].includes(db.p.status))return {state:'already_decided'};db.p.status='withdrawn';db.p.revision++;return {state:'withdrawn',revision:db.p.revision}}
    if(db.p.status!=='presented')return {state:'already_decided'};
    if(a.decision==='approve'){db.p.status='approved'}
    else if(a.decision==='reject'){db.p.status='rejected'}
    else if(a.decision==='reclassify'){db.p.status='withdrawn';db.p.owner_category=a.category}
    else if(a.decision==='request_ab'){if(d().ab_requested_at)return {state:'already_requested'};d().ab_requested_at=new Date().toISOString()}
    db.p.revision++;return {state:a.decision==='approve'?'approved':a.decision==='reject'?'rejected':a.decision==='reclassify'?'reclassified':'ab_requested',revision:db.p.revision}},
   skillProposalPublicText:async a=>{const g=guard({fn:'public',...a});if(g)return g;
    const vs=db.p.paperworld_skill_public_text_versions_v1,v=vs[vs.length-1];
    if(db.p.status!=='approved')return {state:'proposal_not_approved'};if(a.sha256!==v.public_text_sha256)return {state:'text_changed'};
    if(v.status!=='pending_review')return {state:'already_decided'};
    v.status=a.decision==='approve'?'approved':'changes_requested';db.p.revision++;
    return {state:a.decision==='approve'?'public_text_approved':'changes_requested',revision:db.p.revision}},
   // As in SQL v6: approval to apply is impossible until real evaluations are connected.
   skillProposalApply:async a=>{const g=guard({fn:'apply',...a});if(g)return g;return {state:'evaluation_not_connected'}}};
  // The server storing a revised public text (privacy-checked there) as a new version.
  window.__revise=text=>{const vs=db.p.paperworld_skill_public_text_versions_v1;
   vs.push({version:vs.length+1,public_text:text,public_text_sha256:String(vs.length+1).repeat(64).slice(0,64),status:'pending_review'});db.p.revision++};
  window.__room=window.PaperworldTownHallInterior.create(document.querySelector('#view'),{statuses:()=>({}),profiles:window.PaperworldProfiles,
   proposals:{load:()=>window.PaperworldCloudUI.skillProposals('studio-director'),decide:a=>window.PaperworldCloudUI.skillProposalDecide(a),
    publicText:a=>window.PaperworldCloudUI.skillProposalPublicText(a),apply:a=>window.PaperworldCloudUI.skillProposalApply(a)}});
 },{SHA});
 const btn=page.locator('.th-room .th-proposals');
 // ---- OFF (the production default): nothing to see ----
 await page.evaluate(()=>window.__room.open());
 await page.waitForTimeout(300);
 assert.equal(await btn.isVisible(),false,'no proposals button while disabled');
 await page.evaluate(()=>window.__room.close());
 // ---- ON (synthetic): the private card ----
 await page.evaluate(()=>{window.__db.enabled=true;window.__room.open()});
 await btn.waitFor({state:'visible'});
 assert.equal((await btn.textContent()).trim(),'Προτάσεις skills (1)');
 await btn.click();
 const sheet=page.locator('.th-sheet');
 await sheet.locator('.pw-sp-card').waitFor();
 for(const t of ['Τεκμηρίωση','Αλλαγή (diff)','Αξιολόγηση (δεν είναι ολοκληρωμένη)','Αναμενόμενη βελτίωση','Κίνδυνοι','Rollback'])
  assert.ok(await sheet.getByRole('heading',{name:t}).isVisible(),t);
 assert.ok(await sheet.getByText(/Πιθανή αιτία, όχι αποδεδειγμένη/).isVisible());
 assert.ok(await sheet.locator('.pw-sp-add').getByText('+Keep each verse to at most eight sung lines.').isVisible());
 assert.ok(await sheet.getByText('Εκκρεμεί: σύγκριση απαντήσεων, τυφλή A/B από εσένα').isVisible());
 assert.ok(await sheet.getByText(/Στόχος: το πολύ 15%/).isVisible());
 assert.ok(await sheet.getByText(/ιδιωτικό, μόνο για σένα/).isVisible());
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'no horizontal overflow');
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'townhall-proposal-mobile.png'),fullPage:true});
 // ---- Request A/B (two taps), recorded only ----
 const ab=sheet.getByRole('button',{name:'Θέλω σύγκριση A/B πρώτα'});
 await ab.click();
 assert.equal(await page.evaluate(()=>window.__db.calls.length),0,'the first tap only asks');
 await sheet.getByRole('button',{name:'Σίγουρα; Θέλω σύγκριση A/B πρώτα'}).click();
 await sheet.getByText(/Η σύγκριση A\/B θέλει ξεχωριστή άδεια κόστους· δεν ξεκίνησε τίποτα\./).waitFor();
 assert.ok(await sheet.getByText('Η σύγκριση A/B έχει ζητηθεί· περιμένει άδεια κόστους.').isVisible());
 // ---- A stale screen: someone decided meanwhile (revision moved) -> refused, reloaded ----
 await page.evaluate(()=>{window.__db.p.revision++});
 await sheet.getByRole('button',{name:'Εγκρίνω την πρόταση'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Εγκρίνω την πρόταση'}).click();
 await sheet.getByText('Η πρόταση άλλαξε στο μεταξύ. Την ξαναφόρτωσα· δες την ξανά.').waitFor();
 assert.equal(await page.evaluate(()=>window.__db.p.status),'presented','a stale decision changes nothing');
 // ---- Step 1: approve the PROPOSAL (not its application) ----
 await sheet.getByRole('button',{name:'Εγκρίνω την πρόταση'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Εγκρίνω την πρόταση'}).click();
 await sheet.getByText('Η πρόταση εγκρίθηκε. Η εφαρμογή θέλει χωριστή έγκριση.').waitFor();
 assert.equal(await page.evaluate(()=>window.__db.p.paperworld_skill_proposal_details_v1.apply_status),'not_approved');
 // ---- Step 2: the exact PUBLIC text, before any PR. Ask for changes first: not a dead end. ----
 await sheet.getByText(/Βήμα 2 από 3 · έλεγχος του ΔΗΜΟΣΙΟΥ κειμένου \(έκδοση 1\), πριν δημιουργηθεί οποιοδήποτε PR\./).waitFor();
 assert.ok(await sheet.locator('.pw-sp-public').getByText(/ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο/).isVisible());
 await sheet.getByRole('button',{name:'Θέλει αλλαγές'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Θέλει αλλαγές'}).click();
 await sheet.getByText('Ζητήθηκαν αλλαγές στο δημόσιο κείμενο.').waitFor();
 assert.ok(await sheet.getByText(/Το αναθεωρημένο κείμενο θα έρθει ως νέα έκδοση για νέα έγκριση, ή μπορείς να αποσύρεις την πρόταση\./).isVisible());
 assert.ok(await sheet.getByRole('button',{name:'Απόσυρση πρότασης'}).isVisible(),'withdraw is available: no dead end');
 // The revised text arrives as version 2 and needs a NEW approval, by its own sha256.
 await page.evaluate(()=>window.__revise('> ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί.\n# Skill songwriting: v1.1 → v1.2 (αναθεωρημένο)'));
 await sheet.getByRole('button',{name:'Κλείσιμο'}).click();await btn.click();
 await sheet.getByText(/έλεγχος του ΔΗΜΟΣΙΟΥ κειμένου \(έκδοση 2\)/).waitFor();
 assert.ok(await sheet.locator('.pw-sp-public').getByText(/αναθεωρημένο/).isVisible());
 await sheet.getByRole('button',{name:'Εγκρίνω αυτό το δημόσιο κείμενο'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Εγκρίνω αυτό το δημόσιο κείμενο'}).click();
 await sheet.getByText('Εγκρίθηκε το δημόσιο κείμενο. Κανένα PR δεν ανοίγει αυτόματα.').waitFor();
 const pub=await page.evaluate(()=>window.__db.calls.filter(c=>c.fn==='public').map(c=>c.decision+':'+c.sha256.slice(0,2)));
 assert.deepEqual(pub,['changes:77','approve:22'],'each version approved by its own sha256');
 // ---- Step 3: applying is impossible until real evaluations are connected (no button at all) ----
 await sheet.getByText(/Βήμα 3 από 3 · έγκριση εφαρμογής\. Ούτε τότε γίνεται merge ή deploy αυτόματα\./).waitFor();
 assert.ok(await sheet.getByText(/Δεν γίνεται ακόμα: η εφαρμογή θέλει ολοκληρωμένη αξιολόγηση με πραγματικά αποτελέσματα/).isVisible());
 assert.equal(await sheet.getByRole('button',{name:/Εγκρίνω την εφαρμογή/}).count(),0,'no apply button');
 // ---- Withdraw (two taps) before any application approval ----
 await sheet.getByRole('button',{name:'Απόσυρση πρότασης'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Απόσυρση πρότασης'}).click();
 await sheet.getByText('Η πρόταση αποσύρθηκε. Τίποτα δεν άλλαξε.').waitFor();
 assert.equal(await page.evaluate(()=>window.__db.p.status),'withdrawn');
 // ---- Reclassify on a new proposal ----
 await page.evaluate(()=>{window.__db.p=window.__fresh()});
 await sheet.getByRole('button',{name:'Κλείσιμο'}).click();await btn.click();
 await sheet.locator('.pw-sp-select').selectOption('owner_preference');
 await sheet.getByRole('button',{name:'Άλλαξε κατηγορία'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Άλλαξε κατηγορία'}).click();
 await sheet.getByText('Άλλαξε κατηγορία· η πρόταση skill αποσύρθηκε.').waitFor();
 assert.equal(await page.evaluate(()=>window.__db.p.owner_category),'owner_preference');
 const calls=await page.evaluate(()=>window.__db.calls.map(c=>c.fn+':'+(c.decision||'')+':'+c.revision));
 assert.deepEqual(calls,['decide:request_ab:0','decide:approve:1','decide:approve:2','public:changes:3','public:approve:5','decide:withdraw:6','decide:reclassify:0']);
 assert.ok(!calls.some(c=>c.startsWith('apply')),'nothing ever asked to apply');
 assert.deepEqual(requests.filter(u=>/github|supabase|onrender|suno/i.test(u)),[],'no network from the mechanism in this test');
 const ours=errors.filter(e=>/skill|proposal|town|sheet/i.test(e));
 assert.deepEqual(ours,[],'no page errors from the V2 code');
 await browser.close();
 console.log('skills v2 town hall browser integration: ok ('+errors.length+' unrelated page errors offline)');
})().catch(e=>{console.error(e);process.exit(1)});
