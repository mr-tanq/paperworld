'use strict';
// Real mobile viewport; synthetic owner data only, no network/AI.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,devices}=require('playwright');
const ROOT=path.resolve(__dirname,'..','..');
(async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({...devices['Pixel 7']});
  const errors=[];page.on('pageerror',e=>errors.push({message:e.message,stack:e.stack||''}));
  await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
  await page.goto('file://'+path.join(ROOT,'index.html'));
  await page.waitForFunction(()=>window.PaperworldWorkspace&&window.PaperworldDaveDashboard&&window.PaperworldDaveLog);
  await page.evaluate(()=>{
   const now=new Date(),date=window.PaperworldDaveLog.today(now),yesterday=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
   let owner='synthetic-owner';window.__writes=[];
   const row={measured_on:yesterday,muscle:'quadriceps',method:'vald_dynamo_isometric_peak',left_n:200,right_n:250,target_left_n:225,notes:'synthetic only',updated_at:'2020-01-01T00:00:00Z'};
   const old=window.PaperworldCloudUI;
   window.PaperworldCloudUI={...old,signedIn:()=>true,ownerId:()=>owner,
    loadHumanWork:async()=>({tasks:[],jobs:[],proposals:[]}),listAutonomousMissions:async()=>[],listDismissed:async()=>[],listProposals:async()=>[],
    daveCalendarDetails:async()=>({plan:{anchor_date:date,anchor_day:2,timezone:'Europe/Amsterdam',paused:false,days:[{label:'fixture A',training:true,time:'12:00'},{label:'fixture B',training:false},{label:'fixture C',training:true}]},reminder:{enabled:true,lead_minutes:30}}),
    listDaveTraining:async()=>[{session_date:yesterday,status:'completed',pain_before:0,pain_after:2,pain_next_day:null,swelling_next_day:null,notes:'',exercises:[{name:'fixture movement',side:'left',sets:3,reps:10,seconds:null,kg:5,rpe:6}],updated_at:'2020-01-01T00:00:00Z'}],
    saveDaveTraining:async()=>{throw Error('not expected')},listDaveStrength:async()=>[row],
    saveDaveStrength:async(entry,options)=>{window.__writes.push({entry,options});return {...entry,updated_at:'2020-01-02T00:00:00Z'}},
    listDirectorMemory:async()=>[{project_id:'wellbeing',status:'approved',sensitivity:'private',source_ref:'fixture:rehab:exercises',title:'Fixture approved plan',body:'approved synthetic text'},{project_id:'wellbeing',status:'proposed',sensitivity:'private',source_ref:'fixture:rehab:exercises',title:'Unapproved fixture',body:'must not appear'}]};
   window.PaperworldWorkspace.open('work',{project:'wellbeing'});
  });
  const center=page.locator('.pw-dave-center');await center.waitFor();
  await center.getByText('LSI 80%',{exact:true}).waitFor();
  await center.getByText('Ημέρα 2/3',{exact:true}).waitFor();
  await center.getByText('Fixture approved plan',{exact:true}).waitFor();
  assert.equal(await center.getByText('Unapproved fixture',{exact:true}).count(),0);
  assert.equal(await center.locator('.pw-dave-stats .pw-dave-stat strong').first().textContent(),'1');
  assert.equal(await center.locator('.pw-dave-meter.before b').first().textContent(),'0');
  await center.getByText('Διόρθωση',{exact:true}).click();
  await center.getByLabel('Αριστερά (N)',{exact:true}).fill('210');
  await center.getByRole('button',{name:'Αποθήκευση μέτρησης'}).click();
  await center.getByText('Η μέτρηση αποθηκεύτηκε.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.__writes.length),1);
  assert.equal(await page.evaluate(()=>window.__writes[0].options.expectedUpdatedAt),'2020-01-01T00:00:00Z');
  assert.equal(await page.evaluate(()=>window.__writes[0].entry.left_n),210);
  assert.equal(await center.evaluate(x=>x.scrollWidth<=x.clientWidth+2),true,'no horizontal overflow');
  await page.evaluate(()=>window.PaperworldWorkspace.close());
  assert.equal(await page.locator('.pw-dave-center').count(),0,'private panel removed on close');
  // Test actual modal + client action in the real mobile page, no network/AI.
  await page.waitForFunction(()=>window.PaperworldDaveDraft&&window.PaperworldDirectorActions);
  await page.evaluate(()=>{
   const entry={mode:'new',session_date:window.PaperworldDaveLog.today(),status:'completed',exercises:[{name:'fixture movement',side:'left',sets:3,reps:10,seconds:null,kg:0,rpe:null}],pain_before:null,pain_after:2,pain_next_day:null,swelling_next_day:null,notes:'synthetic only'};
   window.__draftWrites=[];
   window.__startDaveDraft=()=>{
    window.__draftResult=window.PaperworldDirectorActions.run([{type:'training_draft',entry}],{agentId:'wellbeing-director',
     cloud:{ownerId:()=>'fixture',getDaveTraining:async()=>null,saveDaveTraining:async row=>{window.__draftWrites.push(row);return row}},
     confirmTraining:text=>window.PaperworldDaveDraft.review(document,text)});
   };
   window.__startDaveDraft();
  });
  const review=page.locator('.pw-dave-draft-dialog');
  await review.waitFor();
  assert.match(await review.locator('pre').textContent(),/κιλά: 0/);
  assert.equal(await page.evaluate(()=>window.__draftWrites.length),0);
  await review.getByRole('button',{name:'Ακύρωση / διόρθωση'}).click();
  await page.evaluate(()=>window.__draftResult);
  assert.equal(await page.evaluate(()=>window.__draftWrites.length),0);
  await page.evaluate(()=>window.__startDaveDraft());
  await review.waitFor();
  await review.getByRole('button',{name:'Επιβεβαίωση αποθήκευσης'}).click();
  await page.evaluate(()=>window.__draftResult);
  assert.equal(await page.evaluate(()=>window.__draftWrites.length),1);
  assert.equal(await page.evaluate(()=>window.__draftWrites[0].exercises[0].kg),0);
  assert.equal(await review.count(),0);
  // file:// makes the existing village sprite canvas cross-origin in Chromium.
  // The other offline browser suites already report these startup exceptions.
  // Ignore ONLY that exact canvas exception, and never if Dave code is in its stack.
  const knownCanvasError=e=>e.message==="Failed to execute 'getImageData' on 'CanvasRenderingContext2D': The canvas has been tainted by cross-origin data." &&
   !/dave-dashboard\.js|dave-training-(?:log|calendar|draft)\.js/.test(e.stack);
  const unexpected=errors.filter(e=>!knownCanvasError(e));
  assert.deepEqual(unexpected,[],'no unexpected page errors');
  console.log('Dave mobile dashboard OK ('+errors.filter(knownCanvasError).length+' known offline village canvas errors)');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
