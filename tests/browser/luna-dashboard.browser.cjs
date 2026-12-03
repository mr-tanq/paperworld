'use strict';
// L5 Luna dashboard in a real browser: phone (Pixel 7) and desktop viewports.
// SYNTHETIC fixtures only (tests/fixtures/luna-dashboard) — no network, no Supabase, no AI.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const {populated,empty}=require('../fixtures/luna-dashboard/synthetic.cjs');
const SHOTS=process.env.LUNA_SHOTS||'';
const knownCanvasError=e=>e.message==="Failed to execute 'getImageData' on 'CanvasRenderingContext2D': The canvas has been tainted by cross-origin data."&&!/luna-dashboard\.js/.test(e.stack);
async function open(browser,context,data,{sync,monitor,pipeline,l8,l9}={}){
 const page=await browser.newPage(context);
 const errors=[];page.on('pageerror',e=>errors.push({message:e.message,stack:e.stack||''}));
 const outside=[];
 await page.route('**/*',r=>{const u=r.request().url();if(u.startsWith('file:'))return r.continue();outside.push(u);return r.abort()});
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldWorkspace&&window.PaperworldLunaDashboard&&window.PaperworldCloudUI);
 await page.evaluate(({data,sync,monitor,pipeline,l8,l9})=>{
  try{localStorage.removeItem('paperworld-luna-sync-at-v1')}catch(_){}
  window.__calls={health:0,sync:0,triage:[],control:[],pipeline:[],preview:[],create:[],tasks:0};
  const previews=l8?l8.previews.slice():[],creates=l8?l8.creates.slice():[];
  const old=window.PaperworldCloudUI;
  const answers=sync.slice();
  window.PaperworldCloudUI={...old,signedIn:()=>true,ownerId:()=>'synthetic-owner',
   loadHumanWork:async()=>({tasks:[],jobs:[],proposals:[]}),listAutonomousMissions:async()=>[],listDismissed:async()=>[],listProposals:async()=>[],
   lunaHealth:async()=>{window.__calls.health++;return JSON.parse(JSON.stringify(data))},
   lunaSync:async owner=>{window.__calls.sync++;window.__calls.syncOwner=owner;return answers.shift()||{state:'done',results:[]}},
   lunaSetFindingStatus:async(owner,id,status)=>{window.__calls.triage.push([owner,id,status]);return status},
   ...(monitor?{lunaMonitor:async()=>JSON.parse(JSON.stringify(monitor)),lunaMonitorControl:async(owner,action)=>{window.__calls.control.push([owner,action]);return {}}}:{}),
   lunaPipeline:pipeline?async()=>JSON.parse(JSON.stringify(pipeline)):undefined,
   lunaPipelineControl:async(owner,action)=>{window.__calls.pipeline.push([owner,action]);return {}},
   ...(l8?{lunaFindingTasks:async()=>{window.__calls.tasks++;
     if(l8.tasksSeq){const v=l8.tasksSeq.length>1?l8.tasksSeq.shift():l8.tasksSeq[0];if(v===null)throw Error('read failed');return JSON.parse(JSON.stringify(v))}
     return JSON.parse(JSON.stringify(window.__calls.create.length&&l8.after?l8.after:l8.links))},
    ...(l8.exactSeq?{lunaFindingTaskFor:async id=>{(window.__calls.exact=window.__calls.exact||[]).push(id);
     const v=l8.exactSeq.length>1?l8.exactSeq.shift():l8.exactSeq[0];if(v===null)throw Error('read failed');
     return v==='none'?{state:'none'}:{state:'found',task:{findingId:id,missionId:v,status:'planned'}}}}:{}),
    lunaTaskPreview:async(owner,id)=>{window.__calls.preview.push([owner,id]);return previews.shift()||{state:'error',code:'unavailable'}},
    lunaCreateTask:async(owner,id,digest)=>{window.__calls.create.push([owner,id,digest]);return creates.shift()||{state:'error',code:'unavailable'}}}:{}),
   ...(l9?{lunaFindingChain:async(owner,id)=>{(window.__calls.chain=window.__calls.chain||[]).push([owner,id]);
     const v=l9.chains.length>1?l9.chains.shift():l9.chains[0];if(v===null)throw Error('read failed');return JSON.parse(JSON.stringify(v))},
    lunaVerifyFix:async(owner,id,pr)=>{(window.__calls.verify=window.__calls.verify||[]).push([owner,id,pr]);return l9.verifies.shift()||{state:'unavailable'}}}:{})};
  window.PaperworldWorkspace.open('work',{project:'workshop'});
 },{data,sync:sync||[],monitor:monitor||null,pipeline:pipeline||null,l8:l8||null,l9:l9||null});
 const center=page.locator('.pw-luna-center');await center.waitFor();
 return {page,center,errors,outside};
}
async function noOverflow(page,center,label){
 assert.equal(await center.evaluate(x=>x.scrollWidth<=x.clientWidth+2),true,label+': no horizontal overflow in the dashboard');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),true,label+': no horizontal page scroll');
}
async function finish(page,errors,outside,label){
 const unexpected=errors.filter(e=>!knownCanvasError(e));
 assert.deepEqual(unexpected,[],label+': no unexpected page errors');
 assert.ok(!outside.some(u=>/supabase|functions\/v1|rest\/v1/.test(u)),label+': no real cloud request');
 await page.close();
}
(async()=>{
 const browser=await chromium.launch();
 try{
  const viewports=[['mobile',{...devices['Pixel 7']}],['desktop',{viewport:{width:1366,height:900}}]];
  for(const [label,context] of viewports){
   // 1. Before the first real report: explicit empty state, no statuses at all.
   {
    const {page,center,errors,outside}=await open(browser,context,empty());
    await center.getByText('Δεν υπάρχουν ακόμη reports',{exact:true}).waitFor();
    assert.equal(await center.locator('.pw-luna-chip').count(),0,label+': empty state shows no status chips');
    assert.equal(await center.getByRole('button',{name:'Συγχρονισμός αποτελεσμάτων'}).isEnabled(),true);
    await noOverflow(page,center,label+' empty');
    if(SHOTS)await page.screenshot({path:path.join(SHOTS,'luna-'+label+'-empty.png'),fullPage:false});
    await finish(page,errors,outside,label+' empty');
   }
   // 2. Populated synthetic data + a rate-limited manual sync.
   {
    const {page,center,errors,outside}=await open(browser,context,populated(),{sync:[{state:'rate_limited'}]});
    await center.locator('.pw-luna-app[data-app="concerts"]').waitFor();
    assert.equal(await center.locator('.pw-luna-app[data-app="concerts"]').getAttribute('data-verdict'),'fail');
    assert.equal(await center.locator('.pw-luna-app[data-app="friends"]').getAttribute('data-verdict'),'ok');
    await center.getByText('Τελευταία επαληθευμένη έκδοση: aaaaaaa',{exact:false}).first().waitFor();
    // Tabs grid: mobile + desktop cells for every tab, limits drawn as limits.
    const tabs=center.locator('.pw-luna-tabs[data-app="concerts"]');
    assert.equal(await tabs.locator(':scope > .pw-luna-row:not(.pw-luna-row-head) .pw-luna-chip').count(),10,label+': 5 concerts tabs × 2 viewports');
    assert.equal(await tabs.locator('.pw-luna-chip[data-tone="blocked"]').count(),1);
    assert.equal(await tabs.locator('.pw-luna-chip[data-tone="inspector"]').count(),1);
    assert.equal(await tabs.locator('.pw-luna-chip[data-tone="not_tested"]').count(),1);
    assert.equal(await tabs.locator(':scope > .pw-luna-row .pw-luna-chip[data-tone="fail"]').count(),1,label+': only the confirmed failure is a failure');
    // Findings: each status separately, with evidence.
    for(const s of ['regressed','acknowledged','in_progress'])assert.equal(await center.locator('.pw-luna-group[data-status="'+s+'"] .pw-luna-finding').count(),1,label+': '+s);
    assert.equal(await center.locator('.pw-luna-group[data-status="resolved"] .pw-luna-finding').count(),1);
    const regressed=center.locator('.pw-luna-group[data-status="regressed"] .pw-luna-finding');
    await regressed.getByText('Τεκμήρια',{exact:true}).click();
    await regressed.locator('dd',{hasText:'42'}).waitFor();
    // Limits are a separate section and never appear among the problems.
    const limits=center.locator('.pw-luna-limits');
    assert.equal(await limits.locator('.pw-luna-line').count(),5);
    assert.equal(await center.locator('.pw-luna-finding',{hasText:'Καρτέλα Mirror'}).count(),0);
    // Data health areas + Friends coverage + history.
    assert.equal(await center.locator('.pw-luna-area[data-area="tickets"] .pw-luna-chip').first().getAttribute('data-tone'),'fail');
    assert.equal(await center.locator('.pw-luna-area[data-area="lastfm"] .pw-luna-chip').first().getAttribute('data-tone'),'unknown');
    assert.equal(await center.locator('.pw-luna-bar').count(),3);
    await center.getByText('Μεταβάσεις προβλημάτων · 3',{exact:true}).waitFor();
    // Triage via the owner RPC only.
    await regressed.getByRole('button',{name:'Το είδα'}).click();
    await page.waitForFunction(()=>window.__calls.triage.length===1&&window.__calls.health>=2);
    assert.deepEqual(await page.evaluate(()=>[window.__calls.triage[0][0],window.__calls.triage[0][2]]),['synthetic-owner','acknowledged'],label+': triage bound to the owner');
    // Manual sync: server says rate limited -> message, button cools down, no second call.
    const sync=center.getByRole('button',{name:'Συγχρονισμός αποτελεσμάτων'});
    await sync.click();
    await center.getByText(/Πολλές προσπάθειες/).waitFor();
    const cooling=center.locator('[data-luna-sync]');
    assert.equal(await cooling.isDisabled(),true,label+': sync button cools down');
    assert.match(await cooling.textContent(),/Συγχρονισμός σε \d+″/);
    await cooling.click({force:true}).catch(()=>{});
    assert.equal(await page.evaluate(()=>window.__calls.sync),1,label+': one sync call only');
    assert.equal(await page.evaluate(()=>window.__calls.syncOwner),'synthetic-owner');
    await noOverflow(page,center,label+' populated');
    if(SHOTS){await page.evaluate(()=>document.querySelector('.pw-luna-center').scrollIntoView());await page.screenshot({path:path.join(SHOTS,'luna-'+label+'-populated.png'),fullPage:false})}
    await page.evaluate(()=>window.PaperworldWorkspace.close());
    assert.equal(await page.locator('.pw-luna-center').count(),0,label+': private panel removed on close');
    await finish(page,errors,outside,label+' populated');
   }
   // 3. A successful sync reloads the data; a load failure shows no status.
   {
    const {page,center,errors,outside}=await open(browser,context,empty(),{sync:[{state:'done',results:[{workflow:'luna-data-health.yml',runId:1,state:'applied',error:null}]}]});
    await center.getByRole('button',{name:'Συγχρονισμός αποτελεσμάτων'}).click();
    await center.getByText('Συγχρονισμός: Εφαρμόστηκαν 1.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__calls.health),2,label+': reloaded after a successful sync');
    await page.evaluate(()=>{window.PaperworldCloudUI.lunaHealth=async()=>{throw Error('synthetic failure')}});
    await center.getByRole('button',{name:'Ανανέωση προβολής'}).click();
    await center.getByText(/Τα δεδομένα της Luna δεν φορτώθηκαν/).waitFor();
    assert.equal(await center.locator('.pw-luna-body .pw-luna-chip').count(),0,label+': failed load shows no status');
    await finish(page,errors,outside,label+' sync');
   }
  }
  // 4. Sync diagnostics: each rejected / deferred run with its id and reason code.
  {
   const results=[{workflow:'luna-data-health.yml',runId:21,state:'applied',error:null},{workflow:'luna-app-inspector.yml',runId:22,state:'deferred',error:'time_budget_exhausted'},
    {workflow:'luna-app-inspector.yml',runId:23,state:'rejected',error:'artifact_digest_mismatch'}];
   const {page,center,errors,outside}=await open(browser,{...devices['Pixel 7']},empty(),{sync:[{state:'done',results}]});
   await center.getByRole('button',{name:'Συγχρονισμός αποτελεσμάτων'}).click();
   const log=center.locator('.pw-luna-sync');
   await log.locator('[data-sync-state="rejected"]').waitFor();
   assert.match(await log.locator('[data-sync-state="rejected"]').textContent(),/run 23 · artifact_digest_mismatch/);
   assert.match(await log.locator('[data-sync-state="deferred"]').textContent(),/run 22 · time_budget_exhausted/);
   assert.equal(await log.locator('.pw-luna-line').first().getAttribute('data-sync-state'),'rejected','problems listed first');
   await noOverflow(page,center,'sync diagnostics');
   await finish(page,errors,outside,'sync diagnostics');
  }
  {
   const {page,center,errors,outside}=await open(browser,{...devices['Pixel 7']},empty(),{sync:[{state:'unavailable',error:'owner_not_configured'}]});
   await center.getByRole('button',{name:'Συγχρονισμός αποτελεσμάτων'}).click();
   await center.getByText(/PAPERWORLD_OWNER_ID/).waitFor();
   await finish(page,errors,outside,'owner not configured');
  }
  // 5. A slower, older load never overwrites a newer one.
  {
   const {page,center,errors,outside}=await open(browser,{...devices['Pixel 7']},populated());
   await center.locator('.pw-luna-app').first().waitFor();
   await page.evaluate(()=>{
    let n=0;const ui=window.PaperworldCloudUI;
    ui.lunaHealth=()=>{n++;const first=n===1;return new Promise(r=>setTimeout(()=>r(first?{inspections:[],watermarks:[],current:[],findings:[],checks:[],transitions:[],causes:[],snapshots:[],derived:[],complete:{},failed:[]}:window.__newer),first?600:20))};
   });
   await page.evaluate(d=>{window.__newer=d},populated());
   const reload=center.getByRole('button',{name:'Ανανέωση προβολής'});
   await reload.click();            // older request, resolves last with "no reports"
   // While it is pending, start a newer one (the button is disabled during a load, so press it directly).
   await page.evaluate(()=>{const b=[...document.querySelectorAll('.pw-luna-center button')].find(x=>x.textContent==='Ανανέωση προβολής');b.disabled=false;b.click()});
   await page.waitForTimeout(900);
   assert.equal(await center.locator('.pw-luna-empty').count(),0,'stale empty result did not replace the newer data');
   assert.equal(await center.locator('.pw-luna-app[data-app="concerts"]').count(),1);
   await finish(page,errors,outside,'generation guard');
  }
  // 6. Watermark present but its report missing: shown as unavailable, no older report in its place.
  {
   const d=populated();d.current=d.current.filter(i=>i.kind!=='app_inspection');d.inspections=d.inspections.filter(i=>i.id!=='00000000-0000-4000-8000-000000000001');
   const {page,center,errors,outside}=await open(browser,{...devices['Pixel 7']},d);
   await center.locator('.pw-luna-app').first().waitFor();
   assert.notEqual(await center.locator('.pw-luna-app[data-app="friends"]').getAttribute('data-verdict'),'ok');
   await center.locator('.pw-luna-app[data-app="friends"] [data-gap="app_report_unavailable"]').waitFor();
   assert.equal(await center.getByText(/Η τρέχουσα επιθεώρηση δεν είναι διαθέσιμη/).count(),2);
   assert.equal(await center.locator('.pw-luna-tabs .pw-luna-row:not(.pw-luna-row-head) .pw-luna-chip:not([data-tone="none"])').count(),0,'no tab result from an older report');
   await noOverflow(page,center,'unavailable');
   await finish(page,errors,outside,'unavailable watermark');
  }
  // 7. L6 monitoring card: dry-run status, what WOULD be sent, safety controls only (no approvals).
  for(const [label,context] of viewports){
   const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam'}).format(new Date());
   const approved=new Date(Date.now()-4*864e5),gen=d=>new Date(approved.getTime()+d*864e5+36e5).toISOString();
   const monitor={settings:{mode:'dry_run',paused:false,killed:false,epoch:2,dry_run_approved_at:approved.toISOString(),dry_run_until:new Date(Date.now()+3*864e5).toISOString()},
    evaluations:[1,2,3].map(d=>({epoch:2,kind:'data_health',inspection_id:'dh'+d,generated_at:gen(d),evaluated_at:gen(d)}))
     .concat([{epoch:2,kind:'app_inspection',inspection_id:'ai1',generated_at:gen(1),evaluated_at:gen(1)},
      {epoch:1,kind:'app_inspection',inspection_id:'old',generated_at:gen(2),evaluated_at:gen(2)}]),
    notifications:[{id:'n1',mode:'dry_run',day:today,created_at:new Date().toISOString(),event_count:1,
     text:'Luna · Listening Health — αλλαγές από επαληθευμένα reports:\n• Νέο πρόβλημα · Listening Mirror · Καρτέλα Live · Υπολογιστής · βλάβη · αιτία: horizontal_overflow · τεκμήρια: overflowPx=42 · run 777\nΚαμία εργασία δεν ανατέθηκε. Λεπτομέρειες στον πίνακα της Luna.'}],
    pending:[{id:'p1',epoch:2,evidence_status:'complete'},{id:'p2',epoch:2,evidence_status:'unavailable'},{id:'p0',epoch:1,evidence_status:'complete'}],runs:[{outcome:'delivered',mode:'dry_run',detected:1,delivered:1,held:0,started_at:new Date().toISOString()}]};
   const {page,center,errors,outside}=await open(browser,context,populated(),{monitor});
   const card=center.locator('.pw-luna-monitor');await card.waitFor();
   assert.equal(await card.getAttribute('data-mode'),'dry_run');
   await card.getByText(/Καταγράφεται τι θα στελνόταν· κανένα μήνυμα στον Matt/).waitFor();
   assert.equal(await card.locator('.pw-dave-stat strong').first().textContent(),'1/3');
   // Honest scope: not an autonomous inspection; L2/L3 are manual; chat message, not push.
   assert.match(await card.locator('[data-luna-monitor-scope]').textContent(),/Δεν είναι αυτόνομη επιθεώρηση.*χειροκίνητα.*48 ώρες/);
   assert.match(await card.locator('.pw-section-hint').first().textContent(),/συνομιλία του Matt \(όχι push στο κινητό\)/);
   // Dry-run validity: new verified reports per kind (old epoch never counts).
   assert.match(await card.locator('[data-luna-monitor-reports] [data-kind="data_health"]').textContent(),/OK.*3 reports σε 3\/3 ημέρες/);
   assert.match(await card.locator('[data-luna-monitor-reports] [data-kind="app_inspection"]').textContent(),/Λείπουν.*1 reports σε 1\/3 ημέρες/);
   assert.equal(await card.locator('.pw-dave-stat strong').nth(1).textContent(),'2','pending of the current epoch only');
   assert.match(await card.locator('[data-luna-monitor-unproven]').textContent(),/^1 σε αναμονή χωρίς πλήρη τεκμήρια/);
   assert.equal(await card.locator('[data-luna-monitor-stale]').count(),0);
   await card.getByText(/Πρόσφατες ειδοποιήσεις/).click();
   await card.getByText('Θα στελνόταν (dry run)',{exact:true}).waitFor();
   assert.match(await card.locator('.pw-luna-note-text').textContent(),/overflowPx=42 · run 777/);
   assert.equal(await card.getByRole('button',{name:/έγκριση|Ενεργοποίηση|approve/i}).count(),0,label+': no activation control in the app');
   await card.locator('[data-luna-monitor="pause"]').click();
   await page.waitForFunction(()=>window.__calls.control.length===1);
   assert.deepEqual(await page.evaluate(()=>window.__calls.control[0]),['synthetic-owner','pause']);
   const kill=center.locator('.pw-luna-monitor [data-luna-monitor="kill"]');
   await kill.click();
   assert.equal(await page.evaluate(()=>window.__calls.control.length),1,label+': kill needs a second press');
   await kill.click();
   await page.waitForFunction(()=>window.__calls.control.length===2);
   assert.deepEqual(await page.evaluate(()=>window.__calls.control[1]),['synthetic-owner','kill']);
   await noOverflow(page,center,label+' monitor');
   if(SHOTS){await card.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(SHOTS,'luna-'+label+'-monitor.png')})}
   await finish(page,errors,outside,label+' monitor');
  }
  // 7b. The last run found old/unverified reports: the card says nothing was judged.
  {
   const [label,context]=viewports[0];
   const monitor={settings:{mode:'dry_run',paused:false,killed:false,epoch:1,dry_run_approved_at:new Date(Date.now()-864e5).toISOString(),
    dry_run_until:new Date(Date.now()+6*864e5).toISOString()},notifications:[],pending:[],evaluations:[],
    runs:[{outcome:'stale_reports',mode:'dry_run',detected:0,delivered:0,held:0,started_at:new Date().toISOString()}]};
   const {page,center,errors,outside}=await open(browser,context,populated(),{monitor});
   const card=center.locator('.pw-luna-monitor');await card.waitFor();
   assert.match(await card.locator('[data-luna-monitor-stale]').textContent(),/παλιά ή ανεπιβεβαίωτα — καμία κρίση/);
   await card.getByText(/Εκτελέσεις/).click();
   await card.getByText(/Παλιά reports \(>48 ώρες\) · χωρίς κρίση/).waitFor();
   await noOverflow(page,center,label+' monitor stale');
   await finish(page,errors,outside,label+' monitor stale');
  }
  // 7c. L6.1 automatic checks: OFF (default) shows no next run and offers no activation; ON shows the
  //     last automatic success, the next scheduled run and delays; the kill switch needs two presses.
  for(const [label,context] of viewports){
   const off={settings:null,days:[],scheduled:[]};
   let {page,center,errors,outside}=await open(browser,context,populated(),{pipeline:off});
   let card=center.locator('.pw-luna-pipeline');await card.waitFor();
   assert.equal(await card.getAttribute('data-mode'),'off');
   assert.match(await card.locator('[data-luna-pipeline-next]').textContent(),/— \(ανενεργό\).*ξεχωριστή έγκριση/);
   assert.match(await card.locator('[data-luna-pipeline-last] [data-kind="data_health"]').textContent(),/κανένας ακόμη/);
   assert.equal(await card.locator('[data-delay]').count(),0);
   assert.equal(await card.getByRole('button',{name:/έγκριση|Ενεργοποίηση|enable|approve/i}).count(),0,label+': no activation control in the app');
   await noOverflow(page,center,label+' pipeline off');
   await finish(page,errors,outside,label+' pipeline off');
   const now=Date.now(),today=new Date(now).toISOString().slice(0,10);
   const on={settings:{mode:'on',killed:false,enabled_at:new Date(now-10*864e5).toISOString()},
    days:[{day:today,state:'failed',attempts:2,data_health:'stored',app_inspection:'failed',data_health_usable:false,last_error:null}],
    scheduled:[{kind:'data_health',run_id:321,generated_at:new Date(now-3*36e5).toISOString(),applied:true,artifact_digest_verified:true},
     {kind:'app_inspection',run_id:300,generated_at:new Date(now-3*864e5).toISOString(),applied:true,artifact_digest_verified:true}]};
   ({page,center,errors,outside}=await open(browser,context,populated(),{pipeline:on}));
   card=center.locator('.pw-luna-pipeline');await card.waitFor();
   assert.equal(await card.getAttribute('data-mode'),'on');
   assert.match(await card.locator('[data-luna-pipeline-last] [data-kind="data_health"]').textContent(),/Τελευταίος επιτυχημένος αυτόματος έλεγχος · Data health \(L2\): \d\d\/\d\d\/\d{4} \d\d:\d\d · run 321/);
   assert.match(await card.locator('[data-luna-pipeline-next]').textContent(),/Επόμενη προγραμματισμένη εκτέλεση: Data health \(L2\) \d\d\/.*καθυστέρηση/);
   await card.locator('[data-delay="app_inspection_failed"]').waitFor();
   await card.locator('[data-delay="app_inspection_stale"]').waitFor();
   assert.equal(await card.locator('[data-delay="data_health_stale"]').count(),0);
   await card.locator('[data-delay="data_health_not_usable"]').waitFor();
   // L9: the pipeline's stop is called what it is, with a plain warning BEFORE it is pressed
   const kill=card.locator('[data-luna-pipeline="kill"]');
   assert.equal((await kill.textContent()).trim(),'Διακοπή έκτακτης ανάγκης');
   assert.match(await card.locator('[data-luna-pipeline-warning]').textContent(),/^Προειδοποίηση: σταματά αμέσως ΜΟΝΟ τον προγραμματισμένο αυτόματο συγχρονισμό.*ΔΕΝ σταματά: τους προγραμματισμένους ελέγχους στο GitHub.*«Συγχρονισμό αποτελεσμάτων».*dry run παρακολούθησης.*ξεχωριστή έγκριση.*έκτακτη ανάγκη/);
   assert.doesNotMatch(await card.textContent(),/ΟΛΟΥΣ τους αυτόματους ελέγχους/,'the inaccurate claim is gone');
   assert.equal(await card.getByText(/kill switch/i).count(),0,label+': no unexplained "kill switch" wording');
   await kill.click();
   assert.equal(await page.evaluate(()=>window.__calls.pipeline.length),0,label+': the emergency stop needs a second press');
   assert.equal((await kill.textContent()).trim(),'Πάτα ξανά για οριστική διακοπή');
   assert.match(await card.locator('[data-luna-pipeline-warning]').textContent(),/Είσαι σίγουρος; Το δεύτερο πάτημα σταματά οριστικά τον αυτόματο συγχρονισμό/);
   await kill.click();
   await page.waitForFunction(()=>window.__calls.pipeline.length===1);
   assert.deepEqual(await page.evaluate(()=>window.__calls.pipeline[0]),['synthetic-owner','kill']);
   await noOverflow(page,center,label+' pipeline on');
   if(SHOTS){await card.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(SHOTS,'luna-'+label+'-pipeline.png')})}
   await finish(page,errors,outside,label+' pipeline on');
  }
  // 9. L8: finding -> Developer task. Preview, explicit confirmation, stale refusal, dedupe, Friends monitor-only.
  for(const [label,context] of [['mobile',{...devices['Pixel 7']}],['desktop',{viewport:{width:1366,height:900}}]]){
   const data=populated();
   const ack=data.findings.find(f=>f.status==='acknowledged'),reg=data.findings.find(f=>f.status==='regressed');
   data.findings.push({...data.findings.find(f=>f.repo==='friends'),id:'00000000-0000-4000-8000-000000000099',status:'open',resolved_at:null,is_current_cause:true,check_id:'friends.catalogue'});
   const spec={projectId:'listening',directorId:'listening-director',repository:'mr-tanq/concerts',title:'Luna: synthetic.check — synthetic_reason',
    summary:'Verified Luna finding (regressed). Evidence: synthetic.\nScope: mr-tanq/concerts only.\nReproduce: 1) run the Luna workflow by hand.',
    acceptance:['a1','a2','a3','a4','a5'],requiredTests:['festival_revisit'],allowedPaths:['js/','tests/'],maxFiles:6,noAutoMerge:true,noAutoDeploy:true};
   const D1='1'.repeat(64),D2='2'.repeat(64);
   const l8={links:[{findingId:ack.id,missionId:'m-ack',status:'planned'}],
    after:[{findingId:ack.id,missionId:'m-ack',status:'planned'},{findingId:reg.id,missionId:'m-reg',status:'planned'}],
    previews:[{eligible:true,findingId:reg.id,mode:'fix',spec,digest:D1},{eligible:true,findingId:reg.id,mode:'fix',spec,digest:D2},{eligible:true,findingId:reg.id,mode:'fix',spec,digest:D2},
     {eligible:true,mode:'fix',spec:{...spec,noAutoMerge:false},digest:D2}],
    creates:[{state:'error',code:'luna_task_preview_stale'},{state:'planned',missionId:'m-reg',digest:D2}]};
   const {page,center,errors,outside}=await open(browser,context,data,{l8});
   const card=s=>center.locator('.pw-luna-group[data-status="'+s+'"] .pw-luna-finding').first();
   await card('regressed').waitFor();
   // An existing active task replaces the button; Friends Edition stays monitor-only.
   await card('acknowledged').locator('.pw-luna-task[data-task="planned"]').waitFor();
   assert.equal(await card('acknowledged').locator('[data-luna-task]').count(),0,label+': no second task for a finding with an active one');
   const friends=center.locator('.pw-luna-finding',{hasText:'Friends Edition: μόνο παρακολούθηση'});
   assert.equal(await friends.count(),1,label+': Friends finding is monitor-only');
   assert.equal(await friends.locator('[data-luna-task]').count(),0,label+': no task button for Friends Edition');
   assert.equal(await center.locator('.pw-luna-group[data-status="resolved"] [data-luna-task]').count(),0,label+': no task for a resolved finding');
   // Preview, then confirmation is impossible until the owner ticks the box.
   await card('regressed').locator('[data-luna-task]').click();
   const panel=card('regressed').locator('.pw-luna-task-preview');
   await panel.locator('.pw-luna-task-title',{hasText:'Luna: synthetic.check'}).waitFor();
   assert.equal(await panel.locator('.pw-luna-task-acceptance li').count(),5);
   await panel.getByText('καμία ανάθεση και καμία κλήση AI',{exact:false}).waitFor();
   await panel.getByText('Διόρθωση κώδικα',{exact:false}).waitFor();
   await panel.getByText('mr-tanq/concerts',{exact:false}).first().waitFor();
   const confirm=panel.locator('[data-luna-task-confirm]');
   assert.equal(await confirm.isDisabled(),true,label+': confirm disabled before the explicit tick');
   await confirm.click({force:true}).catch(()=>{});
   assert.equal(await page.evaluate(()=>window.__calls.create.length),0,label+': nothing created without confirmation');
   // A stale preview is refused and nothing is shown as created.
   await panel.locator('[data-luna-task-check]').check();
   await confirm.click();
   await panel.getByText('άλλαξε μετά την προεπισκόπηση',{exact:false}).waitFor();
   assert.deepEqual(await page.evaluate(()=>window.__calls.create[0]),['synthetic-owner',reg.id,D1],label+': create carries the previewed digest');
   // Cancel creates nothing.
   await card('regressed').locator('[data-luna-task]').click();
   await card('regressed').locator('[data-luna-task-cancel]').click();
   assert.equal(await card('regressed').locator('.pw-luna-task-preview').count(),0);
   assert.equal(await page.evaluate(()=>window.__calls.create.length),1,label+': cancel creates nothing');
   // A fresh preview + explicit confirmation -> planned; the view reloads and shows the task.
   await card('regressed').locator('[data-luna-task]').click();
   await card('regressed').locator('[data-luna-task-check]').check();
   await card('regressed').locator('[data-luna-task-confirm]').click();
   await page.waitForFunction(()=>window.__calls.create.length===2&&window.__calls.tasks>=2);
   await card('regressed').locator('.pw-luna-task[data-task="planned"]').waitFor();
   assert.equal(await card('regressed').locator('[data-luna-task]').count(),0,label+': one active task per finding');
   assert.deepEqual(await page.evaluate(()=>window.__calls.create[1]),['synthetic-owner',reg.id,D2]);
   await center.getByText('Δεν ανατέθηκε σε κανέναν',{exact:false}).first().waitFor();
   // A preview that would allow merge is never offered for confirmation.
   await card('in_progress').locator('[data-luna-task]').click();
   await card('in_progress').locator('.pw-luna-task-preview[data-state="refused"]').waitFor();
   assert.equal(await card('in_progress').locator('[data-luna-task-confirm]').count(),0,label+': invalid spec cannot be confirmed');
   assert.equal(await page.evaluate(()=>window.__calls.preview.every(c=>c[0]==='synthetic-owner')),true);
   await noOverflow(page,center,label+' L8');
   if(SHOTS){await card('regressed').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(SHOTS,'luna-'+label+'-l8.png')})}
   await finish(page,errors,outside,label+' L8');
  }
  // 10. L8 ambiguous failure: a lost answer is never shown as "not created"; only an EXACT per-finding
  //     database lookup decides — the bounded task list (which here never contains the task) is not used.
  for(const [label,context] of [['mobile',{...devices['Pixel 7']}],['desktop',{viewport:{width:1366,height:900}}]]){
   const data=populated();
   const reg=data.findings.find(f=>f.status==='regressed'),prog=data.findings.find(f=>f.status==='in_progress');
   const spec={projectId:'listening',directorId:'listening-director',repository:'mr-tanq/concerts',title:'Luna investigate: freshness.discovery — older_than_expected',
    summary:'Verified.\nScope: INVESTIGATION ONLY.\nReproduce: run.',acceptance:['a1','a2','a3','a4','a5'],requiredTests:['festival_revisit'],
    allowedPaths:['tests/','scripts/'],maxFiles:1,noAutoMerge:true,noAutoDeploy:true};
   const fix={...spec,title:'Luna fix: x',allowedPaths:['js/','tests/'],maxFiles:6};
   const D='3'.repeat(64);
   // The list read always succeeds but is "truncated": it never shows the task.
   // Case A: the exact lookup first fails -> unknown, no new attempt; then it finds the task -> shown.
   // Case B: the exact lookup says none -> the owner may try again.
   const l8={links:[],tasksSeq:[[]],exactSeq:[null,'m-prog','none'],
    previews:[{eligible:true,findingId:prog.id,mode:'investigate',spec,digest:D},{eligible:true,findingId:reg.id,mode:'fix',spec:fix,digest:D}],
    creates:[{state:'uncertain'},{state:'uncertain'}]};
   const {page,center,errors,outside}=await open(browser,context,data,{l8});
   const card=s=>center.locator('.pw-luna-group[data-status="'+s+'"] .pw-luna-finding').first();
   await card('in_progress').locator('[data-luna-task]').waitFor();
   await card('in_progress').locator('[data-luna-task]').click();
   const panel=card('in_progress').locator('.pw-luna-task-preview[data-mode="investigate"]');
   await panel.getByText('Μόνο διερεύνηση',{exact:false}).waitFor();
   await panel.locator('[data-luna-task-check]').check();
   await panel.locator('[data-luna-task-confirm]').click();
   await card('in_progress').locator('.pw-luna-task[data-task="uncertain"]').waitFor();
   assert.equal(await card('in_progress').locator('[data-luna-task]').count(),0,label+': no new attempt while the outcome is unknown, although the list shows no task');
   await center.getByText('Δεν είναι γνωστό αν δημιουργήθηκε',{exact:false}).first().waitFor();
   // the owner reloads; the exact lookup now finds the task the list never showed
   await center.getByRole('button',{name:'Ανανέωση προβολής'}).click();
   await card('in_progress').locator('.pw-luna-task[data-task="planned"]').waitFor();
   assert.equal(await card('in_progress').locator('[data-luna-task]').count(),0,label+': the created task is shown, not a second button');
   assert.deepEqual(await page.evaluate(()=>window.__calls.exact),[prog.id,prog.id],label+': exact lookups for that finding only');
   // Case B
   await card('regressed').locator('[data-luna-task]').click();
   await card('regressed').locator('[data-luna-task-check]').check();
   await card('regressed').locator('[data-luna-task-confirm]').click();
   await center.getByText('Η βάση δείχνει ότι δεν δημιουργήθηκε εργασία',{exact:false}).first().waitFor();
   await card('regressed').locator('[data-luna-task]').waitFor();
   assert.equal(await page.evaluate(()=>window.__calls.exact.at(-1)),reg.id);
   assert.equal(await page.evaluate(()=>window.__calls.create.length),2,label+': exactly one create per confirmation, never retried by itself');
   await noOverflow(page,center,label+' L8 uncertain');
   await finish(page,errors,outside,label+' L8 uncertain');
  }
  // 11. L9: the verification chain of a finding with a Developer task. A merge with green CI is never
  //     shown as fixed; a regression after a verified resolution is called out; the owner verifies a PR.
  for(const [label,context] of [['mobile',{...devices['Pixel 7']}],['desktop',{viewport:{width:1366,height:900}}]]){
   const data=populated();
   const reg=data.findings.find(f=>f.status==='regressed');
   const V=(stage,reason,id,o={})=>({id,missionId:'m-reg',stage,reason,findingStatus:'regressed',prNumber:17,prState:'merged',prHeadSha:'1'.repeat(40),
    mergeCommitSha:'2'.repeat(40),mergedAt:'2030-05-10T10:00:00Z',attribution:'owner_linked',evidenceKind:null,evidenceSha:null,evidenceAt:null,resolutionAt:null,
    recordedAt:'2030-05-10T11:0'+id+':00Z',...o});
   const DEP={evidenceKind:'deployed_commit',evidenceSha:'3'.repeat(40),evidenceAt:'2030-05-10T10:30:00Z'};
   const base={finding:{id:reg.id,kind:reg.kind,repo:'concerts',checkId:reg.check_id,reason:reg.reason,status:'regressed'},
    tasks:[{missionId:'m-reg',status:'planned',createdAt:'2030-05-09T10:00:00Z'}],transitions:[],refusals:[{reason:'report_unverified',createdAt:'2030-05-10T12:00:00Z'}]};
   const chainA={...base,verifications:[V('merged_verified','deploy_not_proven',2),V('resolved_candidate','resolved_by_newer_trusted_report',1,DEP)]};
   const chainB={...base,verifications:[V('deployed_verified','still_failing_after_merge',3,DEP),...chainA.verifications]};
   const {page,center,errors,outside}=await open(browser,context,data,{l8:{links:[{findingId:reg.id,missionId:'m-reg',status:'planned'}],previews:[],creates:[]},
    l9:{chains:[chainA,chainB],verifies:[{state:'recorded',stage:'deployed_verified',reason:'still_failing_after_merge',attribution:'owner_linked',evidenceKind:'deployed_commit'}]}});
   const card=center.locator('.pw-luna-group[data-status="regressed"] .pw-luna-finding').first();await card.waitFor();
   const box=card.locator('[data-luna-chain]');
   await box.locator('summary').click();
   const body=box.locator('.pw-luna-chain-body[data-state="ok"]');await body.waitFor();
   await body.getByText('Ένα πράσινο CI ή μια ολοκληρωμένη εργασία δεν κλείνουν το εύρημα',{exact:false}).waitFor();
   assert.equal(await body.locator('li[data-step="merge"]').getAttribute('data-done'),'true');
   assert.equal(await body.locator('li[data-step="deploy"]').getAttribute('data-done'),'false',label+': a merge is not shown as deployed');
   assert.equal(await body.locator('li[data-step="resolved"]').getAttribute('data-done'),'false',label+': a merge with green CI is not shown as fixed');
   await body.locator('[data-luna-chain-regressed]').waitFor();
   // a hand-linked PR is a candidate, never proof
   assert.equal(await body.locator('li[data-step="pr"]').getAttribute('data-done'),'false',label+': an owner-linked PR is not proven');
   assert.match(await body.locator('li[data-step="pr"]').textContent(),/υποψήφιο: το συνέδεσε ο ιδιοκτήτης/);
   assert.equal(await body.locator('.pw-luna-chain-latest').getAttribute('data-stage'),'merged_verified');
   // the owner verifies a PR: an empty number asks nothing
   await body.locator('[data-luna-verify]').click();
   assert.equal(await page.evaluate(()=>(window.__calls.verify||[]).length),0,label+': no PR number, no request');
   await body.locator('[data-luna-pr]').fill('17');
   await body.locator('[data-luna-verify]').click();
   await page.waitForFunction(()=>(window.__calls.verify||[]).length===1);
   assert.deepEqual(await page.evaluate(()=>window.__calls.verify[0]),['synthetic-owner',reg.id,17]);
   await center.locator('.pw-luna-chain-latest[data-stage="deployed_verified"]').waitFor();
   await center.getByText('Καταγράφηκε: Στην παραγωγή',{exact:false}).first().waitFor();
   assert.equal(await center.locator('.pw-luna-chain li[data-step="deploy"]').first().getAttribute('data-done'),'true');
   assert.equal(await center.locator('.pw-luna-chain li[data-step="resolved"]').first().getAttribute('data-done'),'false',label+': deployed is still not fixed');
   assert.equal(await page.evaluate(()=>window.__calls.triage.length+window.__calls.create.length),0,label+': verifying changes nothing else');
   await noOverflow(page,center,label+' L9 chain');
   if(SHOTS){await card.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(SHOTS,'luna-'+label+'-l9-chain.png')})}
   await finish(page,errors,outside,label+' L9 chain');
  }
  // 8. Signed out: no private panel.
  {
   const page=await browser.newPage({...devices['Pixel 7']});
   await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
   await page.goto('file://'+path.join(ROOT,'index.html'));
   await page.waitForFunction(()=>window.PaperworldWorkspace&&window.PaperworldLunaDashboard);
   await page.evaluate(()=>{window.PaperworldCloudUI={...window.PaperworldCloudUI,signedIn:()=>false,ownerId:()=>null};window.PaperworldWorkspace.open('work',{project:'workshop'})});
   await page.locator('.pw-workspace').first().waitFor();
   assert.equal(await page.locator('.pw-luna-center').count(),0,'no Luna panel without an owner');
   await page.close();
  }
  console.log('Luna dashboard OK on mobile and desktop (synthetic fixtures)');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
