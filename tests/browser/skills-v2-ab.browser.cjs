'use strict';
/* Skills Engine V2 PR 7 — REAL browser integration of the blind A/B (phone viewport, offline).
 * The real index.html and scripts; all network blocked except local files; only
 * the cloud client replaced by a synthetic one that behaves like the v7 RPCs and
 * the server runner (a FAKE model: no AI, no charge). In the Town Hall card:
 *  prepare -> the cost (8 calls) is shown and needs its own two-tap approval ->
 *  calls run one per request -> the owner reads A and B without knowing which is
 *  new, and chooses A / B / tie / both insufficient -> finish -> reveal -> only
 *  then the apply approval appears. A failed call is never retried.
 * Run: node tests/browser/skills-v2-ab.browser.cjs (Playwright + Chromium). */
const path=require('node:path'),assert=require('node:assert/strict');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const SHOTS=process.env.PW_SHOTS||'';
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({...devices['Pixel 7']});
 const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=r.request().url();if(u.startsWith('file:'))return r.continue();requests.push(u);return r.abort()});
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldTownHallInterior&&window.PaperworldSkillProposals&&window.PaperworldCloudUI,null,{timeout:20000});
 await page.evaluate(()=>{
  const A='a'.repeat(64),F='f'.repeat(64);
  const db={calls:[],modelCalls:0,failAt:0,p:null,ev:null};window.__db=db;
  db.p={id:'d0000000-0000-4000-8000-000000000777',skill_name:'songwriting',week:'2026-11-30',status:'approved',revision:3,from_version:'1.1',from_content_sha256:A,
   to_version:'1.2',to_content_sha256:F,evidence:{reason:'weak_lyrics',attributed:6,rated:16,independentRequests:22,distinctWeeks:2},
   paperworld_skill_proposal_details_v1:{diff:'--- songwriting v1.1 (guide-18)\n+++ songwriting v1.2 (guide-18)\n When asked to WRITE, give the usable song.\n+Keep each verse short.',
    private_document:'Synthetic private card',evaluation:{done:['candidate_static_checks'],pending:['owner_blind_ab']},expected:{baseline:{count:6,of:16,share:0.375},targetShareAtMost:0.15},
    risks:[],rollback:{toVersion:'1.1',toContentSha256:A},ab_requested_at:'2026-12-04T10:00:00Z',apply_status:'not_approved'},
   paperworld_skill_public_text_versions_v1:[{version:1,public_text:'> ΠΡΟΣΧΕΔΙΟ',public_text_sha256:'7'.repeat(64),status:'approved'}],
   paperworld_skill_evaluations_v1:[]};
  const order=[true,false,true,false];// a_is_new per case: hidden from the card
  const briefs=['Write a new song about a night ferry.','Γράψε ένα τραγούδι για τη βροχή.','A fast, heavy song about a sandstorm.','Revise this chorus to feel warmer.'];
  const ev=()=>db.p.paperworld_skill_evaluations_v1[0];
  const orig=window.PaperworldCloudUI;
  window.PaperworldCloudUI={...orig,signedIn:()=>true,
   skillProposals:async()=>({enabled:true,proposals:[JSON.parse(JSON.stringify(db.p))]}),
   skillAbPrepare:async id=>{db.calls.push('prepare');
    db.p.paperworld_skill_evaluations_v1.unshift({id:'e0000000-0000-4000-8000-00000000000'+(db.p.paperworld_skill_evaluations_v1.length+1),status:'planned',model:'model-a',cost_max_calls:8,
     calls_started:0,calls_succeeded:0,calls_failed:0,result:null,accepted:null,usage_known_calls:0,usage_nano_aiu:0,usage_unknown_calls:0,
     created_at:new Date(Date.now()+db.calls.length).toISOString(),
     paperworld_skill_evaluation_items_v1:briefs.map((b,i)=>({id:'i'+i,case_ref:'synthetic:c'+i,brief:b,owner_choice:null,paperworld_skill_eval_outputs_v1:[]}))});
    return {state:'planned'}},
   skillAbApproveCost:async id=>{db.calls.push('cost');const v=ev();if(v.status!=='planned')return {state:'already_decided'};v.status='running';v.cost_approved_at='now';return {state:'cost_approved'}},
   // The server runner: one model call per request; a failure is never retried (the evaluation is cancelled).
   skillAbNext:async id=>{db.calls.push('next');const v=ev();if(v.status!=='running')return {state:'not_running'};
    db.modelCalls++;
    if(db.failAt&&db.modelCalls===db.failAt){v.status='cancelled';v.calls_failed=1;return {state:'call_failed_not_retried'}}
    const k=v.calls_succeeded,item=v.paperworld_skill_evaluation_items_v1[Math.floor(k/2)],side=k%2?'new':'old';
    const ab=(side==='new')===order[Math.floor(k/2)]?'a':'b';
    item.paperworld_skill_eval_outputs_v1.push({side:ab,reply:'Synthetic '+(ab.toUpperCase())+' reply for case '+Math.floor(k/2)});
    v.calls_succeeded++;if(k===5){v.usage_unknown_calls++}else{v.usage_known_calls++;v.usage_nano_aiu+=1500}
    if(v.calls_succeeded===8)v.status='awaiting_owner';return {state:'recorded',done:v.calls_succeeded,of:8}},
   skillAbChoose:async (itemId,choice)=>{db.calls.push('choose:'+choice);const it=ev().paperworld_skill_evaluation_items_v1.find(i=>i.id===itemId);
    if(it.owner_choice)return {state:'not_open'};it.owner_choice=choice;return {state:'recorded'}},
   skillAbFinalize:async id=>{db.calls.push('finalize');const v=ev();const its=v.paperworld_skill_evaluation_items_v1;
    if(its.some(i=>!i.owner_choice))return {state:'choices_missing'};
    const isNew=(c,i)=>(c==='a'&&order[i])||(c==='b'&&!order[i]),isOld=(c,i)=>(c==='a'&&!order[i])||(c==='b'&&order[i]);
    v.result={newWins:its.filter((x,i)=>isNew(x.owner_choice,i)).length,oldWins:its.filter((x,i)=>isOld(x.owner_choice,i)).length,
     ties:its.filter(x=>x.owner_choice==='tie').length,bothInsufficient:its.filter(x=>x.owner_choice==='both_insufficient').length,
     items:its.map((x,i)=>({caseRef:x.case_ref,choice:x.owner_choice,newWasSide:order[i]?'a':'b'})),deterministic:{newRequiredFailures:0,regressions:0,oldRequiredFailures:0}};
    // The agreed conservative rule, as in SQL v7.
    const r=v.result;r.accepted=r.newWins>=3&&r.oldWins===0&&r.bothInsufficient===0&&r.ties<=1;v.accepted=r.accepted;v.status='done';return {state:'done'}},
   skillAbCancel:async id=>{db.calls.push('cancel');ev().status='cancelled';return {state:'cancelled'}},
   skillProposalApply:async a=>{db.calls.push('apply:'+a.revision+':'+a.evaluationId);if(ev()?.status!=='done')return {state:'evaluation_incomplete'};
    if(a.evaluationId!==ev().id)return {state:'evaluation_incomplete'};if(!ev().accepted)return {state:'evaluation_not_accepted'};
    db.p.paperworld_skill_proposal_details_v1.apply_status='approved';db.p.revision++;return {state:'apply_approved'}}};
  const C=window.PaperworldCloudUI;
  window.__room=window.PaperworldTownHallInterior.create(document.querySelector('#view'),{statuses:()=>({}),profiles:window.PaperworldProfiles,
   proposals:{load:()=>C.skillProposals('studio-director'),decide:async()=>({state:'stale'}),publicText:async()=>({state:'stale'}),apply:a=>C.skillProposalApply(a),
    ab:{prepare:id=>C.skillAbPrepare(id),next:id=>C.skillAbNext(id),approveCost:id=>C.skillAbApproveCost(id),choose:(i,c)=>C.skillAbChoose(i,c),
     finalize:id=>C.skillAbFinalize(id),cancel:id=>C.skillAbCancel(id)}}});
  window.__room.open();
 });
 const btn=page.locator('.th-room .th-proposals');
 await btn.waitFor({state:'visible'});await btn.click();
 const sheet=page.locator('.th-sheet');
 await sheet.getByRole('heading',{name:'Τυφλή σύγκριση A/B'}).waitFor();
 assert.ok(await sheet.getByText('Δεν γίνεται ακόμα: θέλει ολοκληρωμένη τυφλή σύγκριση A/B.').isVisible(),'no apply before the A/B');
 assert.equal(await sheet.getByRole('button',{name:/Εγκρίνω την εφαρμογή/}).count(),0);
 // ---- prepare: no call yet; the cost is shown and needs its own approval ----
 await sheet.getByRole('button',{name:'Ετοίμασε τη σύγκριση'}).click();
 await sheet.getByText(/Κόστος: έως 8 κλήσεις μοντέλου \(model-a\): 4 παραδείγματα × παλιά και νέα έκδοση\. Καμία κλήση πριν την έγκρισή σου\. Καμία αυτόματη επανάληψη\./).waitFor();
 assert.equal(await page.evaluate(()=>window.__db.modelCalls),0,'no model call before the cost approval');
 await sheet.getByRole('button',{name:'Εγκρίνω το κόστος (8 κλήσεις)'}).click();
 assert.deepEqual(await page.evaluate(()=>window.__db.calls),['prepare'],'the first tap only asks');
 await sheet.getByRole('button',{name:'Σίγουρα; Εγκρίνω το κόστος (8 κλήσεις)'}).click();
 await sheet.getByText('Εγκρίθηκε το κόστος (έως 8 κλήσεις).').waitFor();
 // ---- the calls: one request each, 8 in total ----
 await sheet.getByRole('button',{name:'Ξεκίνα τις κλήσεις'}).click();
 await sheet.getByText(/Διάβασε τις δύο απαντήσεις χωρίς να ξέρεις ποια είναι η νέα/).waitFor({timeout:10000});
 assert.equal(await page.evaluate(()=>window.__db.modelCalls),8,'exactly 8 calls');
 // ---- blind: sides only ----
 const items=sheet.locator('.pw-sp-ab-item');
 assert.equal(await items.count(),4);
 assert.ok(await items.first().getByText('Synthetic A reply for case 0').isVisible());assert.ok(await items.first().getByText('Synthetic B reply for case 0').isVisible());
 assert.doesNotMatch(await sheet.locator('.pw-sp-ab').textContent(),/νέα ήταν|παλιά ήταν|old version|new version/i,'nothing tells which side is new');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'no horizontal overflow');
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'ab-blind-mobile.png'),fullPage:true});
 assert.ok(await sheet.getByText('Η ολοκλήρωση γίνεται όταν διαλέξεις και στα 4.').isVisible());
 for(const [n,label] of [[0,'A'],[1,'B'],[2,'Ισοπαλία'],[3,'Και τα δύο ανεπαρκή']]){
  await sheet.locator('.pw-sp-ab-item').nth(n).getByRole('button',{name:label,exact:true}).click();
  await sheet.locator('.pw-sp-ab-item').nth(n).locator('[aria-pressed=true]').waitFor();
 }
 assert.equal(await sheet.locator('.pw-sp-ab-item').first().getByRole('button',{name:'B',exact:true}).isDisabled(),true,'one choice per case');
 // ---- finish -> reveal: 2 wins + 1 tie + 1 "both insufficient" is NOT accepted ----
 await sheet.getByRole('button',{name:'Ολοκλήρωση σύγκρισης'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Ολοκλήρωση σύγκρισης'}).click();
 await sheet.getByText('Η νέα έκδοση προτιμήθηκε σε 2 από 4 · η παλιά σε 0 · ισοπαλίες 1 · και τα δύο ανεπαρκή 1.').waitFor();
 assert.ok(await sheet.getByText('Η νέα ήταν η A · η επιλογή σου: A').isVisible(),'revealed only now');
 assert.ok(await sheet.getByText('Δεν πληροί τον κανόνα αποδοχής· η εφαρμογή δεν επιτρέπεται.').isVisible());
 assert.ok(await sheet.getByText('Ντετερμινιστικοί έλεγχοι της νέας έκδοσης: όλοι πέρασαν · regressions: 0.').isVisible());
 assert.ok(await sheet.getByText(/Χρήση: 7 κλήσεις με γνωστό κόστος: 10500 nano-AIU · 1 κλήση με άγνωστη χρήση \(όχι μηδέν\)\./).isVisible(),'real usage; unknown is not 0');
 assert.equal(await sheet.getByRole('button',{name:/Εγκρίνω την εφαρμογή/}).count(),0,'no apply after a not-accepted A/B');
 // ---- a new attempt (new random mapping, new cost approval): 3 wins + 1 tie is accepted ----
 await sheet.getByRole('button',{name:'Νέα σύγκριση'}).click();
 await sheet.getByRole('button',{name:'Εγκρίνω το κόστος (8 κλήσεις)'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Εγκρίνω το κόστος (8 κλήσεις)'}).click();
 await sheet.getByRole('button',{name:'Ξεκίνα τις κλήσεις'}).click();
 await sheet.locator('.pw-sp-ab-item').first().waitFor({timeout:10000});
 for(const [n,label] of [[0,'A'],[1,'B'],[2,'A'],[3,'Ισοπαλία']]){
  await sheet.locator('.pw-sp-ab-item').nth(n).getByRole('button',{name:label,exact:true}).click();
  await sheet.locator('.pw-sp-ab-item').nth(n).locator('[aria-pressed=true]').waitFor();
 }
 await sheet.getByRole('button',{name:'Ολοκλήρωση σύγκρισης'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Ολοκλήρωση σύγκρισης'}).click();
 await sheet.getByText('Η νέα έκδοση προτιμήθηκε σε 3 από 4 · η παλιά σε 0 · ισοπαλίες 1 · και τα δύο ανεπαρκή 0.').waitFor();
 assert.ok(await sheet.getByText(/^Πληροί τον κανόνα αποδοχής/).isVisible());
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'ab-accepted-mobile.png'),fullPage:true});
 // ---- only now: the apply approval, naming THIS evaluation (the database re-verifies its frozen records) ----
 await sheet.getByRole('button',{name:'Εγκρίνω την εφαρμογή'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Εγκρίνω την εφαρμογή'}).click();
 await sheet.getByText(/Εγκρίθηκε η εφαρμογή\. Ένας άνθρωπος ανοίγει draft PR· τίποτα δεν γίνεται merge ή deploy αυτόματα\./).waitFor();
 const calls=await page.evaluate(()=>window.__db.calls);
 assert.deepEqual(calls.slice(0,15),['prepare','cost',...Array(8).fill('next'),'choose:a','choose:b','choose:tie','choose:both_insufficient','finalize']);
 assert.equal(calls.at(-1),'apply:3:e0000000-0000-4000-8000-000000000002','apply names the accepted (latest) evaluation');
 // ---- a failed call is never retried ----
 await page.evaluate(()=>{const d=window.__db;d.p.paperworld_skill_proposal_details_v1.apply_status='not_approved';d.p.paperworld_skill_evaluations_v1=[];d.modelCalls=0;d.failAt=3;d.calls=[]});
 await sheet.getByRole('button',{name:'Κλείσιμο'}).click();await btn.click();
 await sheet.getByRole('button',{name:'Ετοίμασε τη σύγκριση'}).click();
 await sheet.getByRole('button',{name:'Εγκρίνω το κόστος (8 κλήσεις)'}).click();
 await sheet.getByRole('button',{name:'Σίγουρα; Εγκρίνω το κόστος (8 κλήσεις)'}).click();
 await sheet.getByRole('button',{name:'Ξεκίνα τις κλήσεις'}).click();
 await sheet.getByText(/Η σύγκριση ακυρώθηκε \(μια κλήση απέτυχε ή την ακύρωσες\)\. Καμία αυτόματη επανάληψη· νέα σύγκριση θέλει νέα έγκριση κόστους\./).waitFor();
 assert.equal(await page.evaluate(()=>window.__db.modelCalls),3,'stopped at the failed call; nothing retried');
 assert.ok(await sheet.getByRole('button',{name:'Νέα σύγκριση'}).isVisible());
 assert.deepEqual(requests.filter(u=>/github|supabase|onrender|suno/i.test(u)),[],'no network in this test');
 const ours=errors.filter(e=>/skill|proposal|town|sheet|ab/i.test(e));
 assert.deepEqual(ours,[],'no page errors from the V2 code');
 await browser.close();
 console.log('skills v2 blind A/B browser integration: ok ('+errors.length+' unrelated page errors offline)');
})().catch(e=>{console.error(e);process.exit(1)});
