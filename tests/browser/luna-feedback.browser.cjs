'use strict';
/* Luna Stage 3 (L17) — optional feedback on Luna's REAL results, in a real browser (mobile viewport, offline).
 * Loads the real index.html with every real script, blocks all network except the local files, swaps only the cloud
 * client for a synthetic one, then checks:
 *  1. Luna's chat reply, daily idea, task plan and investigation get ONE quiet control each, with HER reasons and no
 *     note; the task plan is labelled as Luna's plan (not the Developer's work);
 *  2. Matt's summary of a Luna report, a Crow message and an unlinked row get nothing;
 *  3. saving sends exactly the database payload (Luna reasons, note null); nothing is asked or sent unprompted.
 * Run: node tests/browser/luna-feedback.browser.cjs  (needs Playwright + Chromium). Synthetic ids and text only. */
const path=require('node:path'),assert=require('node:assert/strict');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const ID=Object.freeze({reply:'11111111-1111-4111-8111-111111111111',summary:'22222222-2222-4222-8222-222222222222',
 crow:'33333333-3333-4333-8333-333333333333',idea:'44444444-4444-4444-8444-444444444444',mission:'55555555-5555-4555-8555-555555555555',
 job:'66666666-6666-4666-8666-666666666666',orphan:'77777777-7777-4777-8777-777777777777'});
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({...devices['Pixel 7']});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldCloudUI&&window.PaperworldSkillFeedback,null,{timeout:20000});
 await page.evaluate(ID=>{
  const run=(n,turn,o)=>({run_id:'aaaaaaaa-aaaa-4aaa-8aaa-'+String(n).padStart(12,'0'),turn_kind:turn,owner_satisfaction:'not_given',owner_reasons:null,...o});
  // What the database lookup returns (it already filters result_author='director'): Matt's summary is never in it.
  const LUNA=[run(1,'reply',{result_message_id:ID.reply}),run(2,'idea',{result_ref_kind:'proposal',result_ref_id:ID.idea}),
   run(3,'task_spec',{result_ref_kind:'mission',result_ref_id:ID.mission}),
   run(4,'investigation_review',{result_ref_kind:'agent_job',result_ref_id:ID.job,owner_satisfaction:'useful'})];
  window.__calls={luna:[],crow:0,feedback:[]};
  window.__client={...window.PaperworldCloudUI,signedIn:()=>true,
   skillRunsForMessages:async()=>{window.__calls.crow++;return []},
   lunaRunsForResults:async q=>{window.__calls.luna.push(q);await new Promise(r=>setTimeout(r,20));
    return LUNA.filter(r=>(q.messageIds||[]).includes(r.result_message_id)||(q.refIds||[]).includes(r.result_ref_id))},
   skillRunFeedback:async p=>{window.__calls.feedback.push(p);return {state:p.verdict,changes:1}}};
  const host=document.createElement('div');host.id='lfhost';host.style.cssText='position:fixed;inset:0;z-index:99;overflow:auto;background:#182028;padding:12px';
  const msgs=document.createElement('div');msgs.id='lfmsgs';
  for(const [id,text] of [[ID.reply,'Synthetic Luna reply'],[ID.summary,'Synthetic Matt summary of a Luna report'],[ID.crow,'Synthetic Crow verse']]){
   const a=document.createElement('article');a.className='world-chat-message world-dialogue-agent';a.dataset.messageId=id;
   a.append(Object.assign(document.createElement('p'),{textContent:text}));msgs.append(a)}
  const cards=document.createElement('div');cards.id='lfcards';
  for(const [ref,text] of [['proposal:'+ID.idea,'Synthetic idea'],['mission:'+ID.mission,'Synthetic planned task'],['job:'+ID.job,'Synthetic investigation'],
   ['mission:'+ID.orphan,'Synthetic task Luna did not plan']]){
   const c=document.createElement('article');c.className='pw-item';c.dataset.lunaRef=ref;c.append(Object.assign(document.createElement('p'),{textContent:text}));cards.append(c)}
  host.append(msgs,cards);document.body.append(host);
 },ID);
 // Parallel hydrates (a repaint while the first is in flight) never make two controls.
 await page.evaluate(async()=>{const F=window.PaperworldSkillFeedback,c=window.__client;
  await Promise.all([F.hydrate(document.getElementById('lfmsgs'),c,{retryMs:0}),F.hydrate(document.getElementById('lfmsgs'),c,{retryMs:0}),
   F.hydrateLunaResults(document.getElementById('lfcards'),c),F.hydrateLunaResults(document.getElementById('lfcards'),c)])});
 const controlsOn=async id=>page.locator('[data-message-id="'+id+'"] .pw-fb').count();
 const cardControls=async ref=>page.locator('[data-luna-ref="'+ref+'"] .pw-fb').count();
 assert.equal(await controlsOn(ID.reply),1,'Luna\'s own chat reply');
 assert.equal(await controlsOn(ID.summary),0,'never on Matt\'s summary of her report');
 assert.equal(await controlsOn(ID.crow),0,'no Crow run here: nothing');
 for(const ref of ['proposal:'+ID.idea,'mission:'+ID.mission,'job:'+ID.job])assert.equal(await cardControls(ref),1,ref);
 assert.equal(await cardControls('mission:'+ID.orphan),0,'a task Luna did not plan: nothing');
 assert.equal(await page.locator('.pw-fb[data-director="listening-director"]').count(),4);
 assert.ok(await page.getByText('Το σχέδιο εργασίας της Luna (όχι η δουλειά του Developer) · προαιρετικό').isVisible(),'what is rated is explicit');
 assert.ok(await page.locator('[data-luna-ref="job:'+ID.job+'"] .pw-fb-saved').isVisible(),'an earlier choice is shown, not asked again');
 assert.equal(await page.evaluate(()=>window.__calls.feedback.length),0,'nothing is sent or asked unprompted');
 assert.equal(await page.locator('#lfhost textarea').count(),0,'no forms open by themselves');
 // The owner chooses to rate the plan: Luna's reasons, no note field.
 const plan=page.locator('[data-luna-ref="mission:'+ID.mission+'"] .pw-fb');
 await plan.getByRole('button',{name:/Θέλει δουλειά/}).click();
 assert.equal(await plan.locator('textarea').count(),0,'no free-text note for Luna');
 for(const label of ['Ασαφής εργασία','Λάθος εύρος','Ανεπιβεβαίωτος ισχυρισμός'])assert.ok(await plan.getByRole('button',{name:label}).isVisible(),label);
 assert.equal(await plan.getByRole('button',{name:'Αδύναμοι στίχοι'}).count(),0,'never Crow\'s reasons');
 await plan.getByRole('button',{name:'Λάθος εύρος'}).click();
 await plan.getByRole('button',{name:'Αποθήκευση'}).click();
 await plan.getByText('Αποθηκεύτηκε').waitFor();
 assert.deepEqual(await page.evaluate(()=>window.__calls.feedback),
  [{runId:'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',verdict:'needs_work',reasons:['wrong_scope'],note:null}]);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'no horizontal overflow');
 // file:// pages taint the village canvas (unrelated to feedback; the other browser tests ignore it too)
 assert.deepEqual(errors.filter(e=>!/tainted by cross-origin data/.test(e)),[]);
 await browser.close();
 console.log('luna feedback browser ok');
})().catch(e=>{console.error(e);process.exit(1)});
