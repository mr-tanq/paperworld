'use strict';
// L5 Luna dashboard in a real browser: phone (Pixel 7) and desktop viewports.
// SYNTHETIC fixtures only (tests/fixtures/luna-dashboard) — no network, no Supabase, no AI.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const {populated,empty}=require('../fixtures/luna-dashboard/synthetic.cjs');
const SHOTS=process.env.LUNA_SHOTS||'';
const knownCanvasError=e=>e.message==="Failed to execute 'getImageData' on 'CanvasRenderingContext2D': The canvas has been tainted by cross-origin data."&&!/luna-dashboard\.js/.test(e.stack);
async function open(browser,context,data,{sync}={}){
 const page=await browser.newPage(context);
 const errors=[];page.on('pageerror',e=>errors.push({message:e.message,stack:e.stack||''}));
 const outside=[];
 await page.route('**/*',r=>{const u=r.request().url();if(u.startsWith('file:'))return r.continue();outside.push(u);return r.abort()});
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldWorkspace&&window.PaperworldLunaDashboard&&window.PaperworldCloudUI);
 await page.evaluate(({data,sync})=>{
  try{localStorage.removeItem('paperworld-luna-sync-at-v1')}catch(_){}
  window.__calls={health:0,sync:0,triage:[]};
  const old=window.PaperworldCloudUI;
  const answers=sync.slice();
  window.PaperworldCloudUI={...old,signedIn:()=>true,ownerId:()=>'synthetic-owner',
   loadHumanWork:async()=>({tasks:[],jobs:[],proposals:[]}),listAutonomousMissions:async()=>[],listDismissed:async()=>[],listProposals:async()=>[],
   lunaHealth:async()=>{window.__calls.health++;return JSON.parse(JSON.stringify(data))},
   lunaSync:async()=>{window.__calls.sync++;return answers.shift()||{state:'done',results:[]}},
   lunaSetFindingStatus:async(id,status)=>{window.__calls.triage.push([id,status]);return status}};
  window.PaperworldWorkspace.open('work',{project:'workshop'});
 },{data,sync:sync||[]});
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
    assert.deepEqual(await page.evaluate(()=>window.__calls.triage[0][1]),'acknowledged');
    // Manual sync: server says rate limited -> message, button cools down, no second call.
    const sync=center.getByRole('button',{name:'Συγχρονισμός αποτελεσμάτων'});
    await sync.click();
    await center.getByText(/Πολλές προσπάθειες/).waitFor();
    const cooling=center.locator('[data-luna-sync]');
    assert.equal(await cooling.isDisabled(),true,label+': sync button cools down');
    assert.match(await cooling.textContent(),/Συγχρονισμός σε \d+″/);
    await cooling.click({force:true}).catch(()=>{});
    assert.equal(await page.evaluate(()=>window.__calls.sync),1,label+': one sync call only');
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
    assert.equal(await center.locator('.pw-luna-chip').count(),0,label+': failed load shows no status');
    await finish(page,errors,outside,label+' sync');
   }
  }
  // 4. Signed out: no private panel.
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
