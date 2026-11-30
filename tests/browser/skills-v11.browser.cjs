'use strict';
/* Skills Engine V1.1 — REAL browser integration (mobile viewport, offline).
 * Loads the real index.html with every real script, blocks all network except
 * the local files, swaps only the cloud client for a synthetic one, then:
 *  1. Settings -> «Skill Passport» -> the page renders (regression: it was empty
 *     because renderPassport() used an undeclared `ui`);
 *  2. owner feedback: parallel hydrate never makes two controls, and a Messenger
 *     repaint keeps the note being typed.
 * Run: node tests/browser/skills-v11.browser.cjs  (needs Playwright + Chromium). */
const path=require('node:path'),assert=require('node:assert/strict');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
const SHOTS=process.env.PW_SHOTS||'';
const PASSPORT={directorId:'studio-director',window:'7d',enabled:true,truncated:false,rules:{noScores:true,unknownIsNull:true},
 layers:[{layer:'owner:crow',lines:26}],
 director:{runs:3,technical:{succeeded:3,failed:0,stale:0,running:0},verified:{verified:1,notVerified:0,notChecked:2},
  feedback:{useful:1,needsWork:1,none:1,linkedResults:3},fallbacks:0,usage:{modelCalls:3,runsWithUnknownCalls:0,nanoAiu:9000,status:'complete'}},
 skills:[{name:'songwriting',description:'Synthetic description.',currentVersion:'1.1',currentSha256:'ad589ca9c835',surfaces:['chat'],loaded:true,runs:3,
  technical:{succeeded:3},verified:{verified:1,notVerified:0,notChecked:2},feedback:{useful:1,needsWork:1,kind:'associated_run_feedback'},
  sharedRunUsage:{modelCalls:3,runsWithUnknownCalls:0,nanoAiu:9000,status:'complete',shared:true,runsSharedWithOtherSkills:3},versions:[]}]};
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({...devices['Pixel 7']});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
 await page.goto('file://'+path.join(ROOT,'index.html'));
 await page.waitForFunction(()=>window.PaperworldWorkspace&&window.PaperworldCloudUI&&window.PaperworldSkillFeedback,null,{timeout:20000});
 const fakeSetup=PASSPORT=>{
  const orig=window.PaperworldCloudUI;
  window.__calls={passport:[],runs:0,feedback:[]};
  window.PaperworldCloudUI={...orig,signedIn:()=>true,
   skillPassport:async(id,w)=>{window.__calls.passport.push(id+':'+w);return id==='studio-director'?{...PASSPORT,window:w}:{directorId:id,enabled:false,rules:PASSPORT.rules}},
   skillRunsForMessages:async ids=>{window.__calls.runs++;await new Promise(r=>setTimeout(r,30));
    return ids.includes('11111111-1111-4111-8111-111111111111')?[{run_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
     result_message_id:'11111111-1111-4111-8111-111111111111',latest_verdict:null,latest_reasons:[],feedback_changes:0}]:[]},
   skillRunFeedback:async p=>{window.__calls.feedback.push(p);return {state:p.verdict,changes:window.__calls.feedback.length}}};
 };
 await page.evaluate(fakeSetup,PASSPORT);
 // ---- 1. Settings -> Skill Passport ----
 await page.evaluate(()=>window.PaperworldWorkspace.open('settings'));
 const row=page.locator('.pw-workspace').getByText('Skill Passport',{exact:true}).first();
 await row.waitFor({timeout:10000});
 await row.locator('xpath=ancestor::*[.//button][1]').getByRole('button').first().click();
 await page.getByText('Σύνολο του Director').waitFor({timeout:10000});
 assert.equal(await page.locator('.pw-pp-card:not(.pw-pp-evo)').count(),2,'summary + one skill card (the V2 evolution section is separate)');
 assert.ok(await page.getByText('3 από 3 (100%)').first().isVisible());
 assert.ok(await page.getByText('Κλήσεις μοντέλου (κοινές του run)').isVisible());
 assert.equal(await page.evaluate(()=>window.__calls.passport[0]),'studio-director:7d');
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'passport-mobile.png')});
 await page.getByRole('tab',{name:'Dave'}).click();
 await page.getByText('Δεν έχει ακόμα skills').waitFor();
 await page.getByRole('tab',{name:'30 ημέρες'}).click();
 await page.waitForFunction(()=>window.__calls.passport.includes('wellbeing-director:30d'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'no horizontal overflow');
 await page.evaluate(()=>window.PaperworldWorkspace.close?.());
 // ---- 2. Feedback: parallel hydrate + repaint keeps the note ----
 await page.evaluate(()=>{
  const host=document.createElement('div');host.className='pw-messenger';host.id='fbhost';
  host.style.cssText='position:fixed;inset:auto 0 0 0;z-index:99;max-height:none;padding:12px';
  const msgs=document.createElement('div');msgs.id='fbmsgs';host.append(msgs);document.body.append(host);
  window.__paint=()=>{msgs.replaceChildren(...['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'].map(id=>{
   const a=document.createElement('article');a.className='world-chat-message world-dialogue-agent';a.dataset.messageId=id;
   a.append(Object.assign(document.createElement('p'),{textContent:'Synthetic Crow reply '+id.slice(0,4)}));return a}))};
  window.__paint();
 });
 await page.evaluate(async()=>{const c=window.PaperworldCloudUI,m=document.getElementById('fbmsgs');
  await Promise.all([1,2,3].map(()=>window.PaperworldSkillFeedback.hydrate(m,c,{retryMs:0})))});
 assert.equal(await page.locator('#fbmsgs .pw-fb').count(),1,'parallel hydrate: exactly one control, only on the linked message');
 await page.locator('#fbmsgs').getByText('Θέλει δουλειά').click();
 await page.locator('#fbmsgs').getByText('Αδύναμοι στίχοι').click();
 await page.locator('#fbmsgs .pw-fb-note').fill('Πιο σκοτεινό ρεφρέν');
 // The Messenger repaints (new bubbles, same ids) and hydrates again.
 await page.evaluate(async()=>{window.__paint();await window.PaperworldSkillFeedback.hydrate(document.getElementById('fbmsgs'),window.PaperworldCloudUI,{retryMs:0})});
 assert.equal(await page.locator('#fbmsgs .pw-fb').count(),1);
 assert.equal(await page.locator('#fbmsgs .pw-fb-note').inputValue(),'Πιο σκοτεινό ρεφρέν','the typed note survives the repaint');
 assert.equal(await page.locator('#fbmsgs .pw-fb-reason[aria-pressed=true]').count(),1,'chosen reason kept');
 if(SHOTS)await page.locator('#fbhost').screenshot({path:path.join(SHOTS,'feedback-mobile.png')});
 await page.locator('#fbmsgs').getByText('Αποθήκευση').click();
 await page.locator('#fbmsgs .pw-fb-saved').waitFor();
 const sent=await page.evaluate(()=>window.__calls.feedback);
 assert.deepEqual(sent,[{runId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',verdict:'needs_work',reasons:['weak_lyrics'],note:'Πιο σκοτεινό ρεφρέν'}]);
 await page.evaluate(async()=>{window.__paint();await window.PaperworldSkillFeedback.hydrate(document.getElementById('fbmsgs'),window.PaperworldCloudUI,{retryMs:0})});
 assert.equal(await page.locator('#fbmsgs .pw-fb-note').count(),0,'after saving, the draft is cleared');
 // ---- 3. Town Hall table: the week's skills line (portrait phone, then landscape) ----
 await page.evaluate(()=>{document.getElementById('fbhost')?.remove();
  const P=window.PaperworldCloudUI;window.PaperworldCloudUI={...P,skillPassport:async(id,w)=>id!=='studio-director'?{enabled:false}:
   w==='7d'?{enabled:true,director:{runs:2,technical:{succeeded:2,failed:0},verified:{verified:1,notVerified:0},feedback:{useful:1,needsWork:0},fallbacks:0}}:
   {enabled:true,skills:[{name:'songwriting',versions:[{version:'1.1',firstUsed:new Date().toISOString()}]}]}};
  window.__room=window.PaperworldTownHallInterior.create(document.querySelector('#view'),{statuses:()=>({}),profiles:window.PaperworldProfiles,
   skills:()=>window.PaperworldSkillWeek.load(window.PaperworldCloudUI)});
  window.__room.open();});
 const line=page.locator('.th-room .th-skills');
 await line.waitFor({state:'visible',timeout:10000});
 assert.match(await line.textContent(),/^Skills της εβδομάδας · Crow: 2 εκτελέσεις \(2 πέτυχαν τεχνικά\), 1 από 1 επαληθευμένα, αξιολογήσεις σου: 1 χρήσιμη, 0 θέλουν δουλειά, νέα έκδοση: songwriting 1\.1\.$/);
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'townhall-portrait.png')});
 await page.setViewportSize({width:915,height:412});// the same phone, landscape
 await page.evaluate(()=>{window.__room.close();window.__room.open()});
 await line.waitFor({state:'visible'});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
 if(SHOTS)await page.screenshot({path:path.join(SHOTS,'townhall-landscape.png')});
 const ours=errors.filter(e=>/skill|passport|feedback|workspace|\bui\b/i.test(e));
 assert.deepEqual(ours,[],'no page errors from the V1.1 code');
 await browser.close();
 console.log('skills v1.1 browser integration: ok ('+errors.length+' unrelated page errors offline)');
})().catch(e=>{console.error(e);process.exit(1)});
