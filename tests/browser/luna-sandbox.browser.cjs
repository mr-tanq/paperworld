'use strict';
/* Luna 2.0, L7 — the Sandbox Inspector in a REAL browser against SYNTHETIC stub apps.
 * No network: the stub apps are written to a temp folder and served by the sandbox itself.
 * What this proves:
 *  - default deny: every outside request a page tries (unknown hosts, auth services, plain
 *    http, POST to the app, WebSocket, a raw file of another repository) is aborted and
 *    counted; nothing reaches a local sink port standing in for the internet, and the
 *    request-level detector sees no request the route did not decide;
 *  - only the synthetic fixtures are served as data (the checkout's data/ is never read);
 *  - Listening Mirror-style commits land in the in-memory fake GitHub only;
 *  - storage is isolated per attempt and seeded only with synthetic state;
 *  - every verdict path: pass, confirmed app_failure (twice, same step and code),
 *    not_confirmed (fails once), blocked (a needed dependency was denied), fixture_failure
 *    (the app asked for a data file the fixtures do not have), unsupported (probe),
 *    harness_error (a bug in a scenario), and a report that passes the strict contract.
 * Run: node tests/browser/luna-sandbox.browser.cjs (Playwright + Chromium). */
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {execFileSync}=require('node:child_process');
const {chromium,devices}=require('playwright');
const {runSandbox}=require('../../scripts/luna-sandbox.cjs');
const R=require('../../server/project-knowledge/sandbox-report.cjs');
const F=require('../../server/project-knowledge/sandbox-fixtures.cjs');

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'luna-sandbox-stub-'));
fs.mkdirSync(path.join(dir,'js'));fs.mkdirSync(path.join(dir,'data'));
// A real data file in the "checkout": it must NEVER be served (fixtures only).
fs.writeFileSync(path.join(dir,'data','planned.json'),JSON.stringify({concerts:[{id:'CHECKOUT-DATA-MUST-NOT-LEAK'}]}));
fs.writeFileSync(path.join(dir,'index.html'),`<!doctype html><html><head><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Synthetic"><link rel="preconnect" href="https://preconnect.example">
<link rel="dns-prefetch" href="https://dns.example"></head><body><h1 id="title">Stub</h1><div id="out"></div><div id="needs"></div>
<button id="plan">Plan</button><button id="bug">Bug</button><img src="https://images.sandbox.invalid/x.png" alt="">
<script src="js/app.js"></script></body></html>`);
const GH=F.SANDBOX_GITHUB;
fs.writeFileSync(path.join(dir,'js','app.js'),`
const out=document.getElementById('out');
const log=k=>{out.dataset[k]='1'};
(async()=>{
 const p=await (await fetch('./data/planned.json')).json();
 out.textContent=p.concerts.map(c=>c.id).join(',');
 localStorage.setItem('stub_seen','1');
 if(localStorage.getItem('lm_github_config')){// only the egress scenario tries forbidden requests
 const tries=[['https://example.com/x',{}],['https://api.spotify.com/v1/me',{}],['https://abc.supabase.co/rest/v1/t',{}],
  ['http://apps.sandbox.invalid/concerts/x',{}],['./js/app.js',{method:'POST',body:'x'}],
  ['https://raw.githubusercontent.com/mr-tanq/other/main/data/x.json',{}],['https://github.com/login',{}],
  ['./js/git.js',{}],['./js/cfg.js',{}],['./.git/config',{}]];
 for(const [u,o] of tries){try{const r=await fetch(u,o);if(r.ok)log('leak')}catch(_){}}
 try{new WebSocket('wss://socket.example/live');log('leak')}catch(_){}
 try{new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${'${SINK}'}'}]});log('leak')}catch(_){}
 try{navigator.sendBeacon('https://beacon.example/b','x')}catch(_){}
 }
 document.body.dataset.ready='1';
})();
document.getElementById('plan').onclick=async()=>{
 const c=JSON.parse(localStorage.getItem('lm_github_config'));const H={authorization:'Bearer '+c.token,'content-type':'application/json'};
 const api='https://api.github.com/repos/'+c.owner+'/'+c.repo;
 const head=(await (await fetch(api+'/git/ref/heads/main',{headers:H})).json()).object.sha;
 const tree=(await (await fetch(api+'/git/commits/'+head,{headers:H})).json()).tree.sha;
 const t=(await (await fetch(api+'/git/trees',{method:'POST',headers:H,body:JSON.stringify({base_tree:tree,tree:[{path:'data/planned.json',mode:'100644',type:'blob',content:JSON.stringify({meta:{},concerts:[]})}]})})).json()).sha;
 const cm=(await (await fetch(api+'/git/commits',{method:'POST',headers:H,body:JSON.stringify({message:'chore: stub plan (app)',tree:t,parents:[head]})})).json()).sha;
 await fetch(api+'/git/refs/heads/main',{method:'PATCH',headers:H,body:JSON.stringify({sha:cm})});
 document.getElementById('title').textContent='Planned';
};
document.getElementById('bug').onclick=()=>{document.getElementById('title').textContent='Wrong'};
if(location.hash==='#needs-cdn'){const s=document.createElement('script');s.src='https://cdn.example/lib.js';
 s.onload=()=>{document.getElementById('needs').textContent='lib'};document.head.appendChild(s)}
if(location.hash==='#needs-data')fetch('./data/not-in-fixtures.json').then(r=>{if(r.ok)document.getElementById('needs').textContent='data'});
`.replace('${SINK}','SINKPORT'));

(async()=>{
 // A local sink stands in for the internet: the closed-proxy launch args point the browser at it.
 let hits=0;const sink=net.createServer(s=>{hits++;s.destroy()});await new Promise(r=>sink.listen(0,'127.0.0.1',r));
 const port=sink.address().port;
 const js=fs.readFileSync(path.join(dir,'js','app.js'),'utf8').replace('SINKPORT',String(port));fs.writeFileSync(path.join(dir,'js','app.js'),js);
 // Confinement inside the checkout: symlinks from js/ to .git and to a config folder (committed).
 fs.mkdirSync(path.join(dir,'config'));fs.writeFileSync(path.join(dir,'config','settings.js'),'window.CONFIG_MUST_NOT_LEAK=1');
 fs.symlinkSync('../.git/config',path.join(dir,'js','git.js'));fs.symlinkSync('../config/settings.js',path.join(dir,'js','cfg.js'));
 // A REAL, clean git checkout of the app's repository: the only kind the sandbox accepts.
 const git=(...a)=>execFileSync('git',['-C',dir,'-c','user.name=sandbox','-c','user.email=stub@sandbox.invalid','-c','commit.gpgsign=false',...a],{stdio:'pipe'});
 git('init','-q');git('remote','add','origin','https://github.com/mr-tanq/concerts.git');git('add','-A');git('commit','-qm','synthetic stub');
 const head=execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 const evDir=fs.mkdtempSync(path.join(os.tmpdir(),'luna-sandbox-ev-'));
 const cfg={lm_github_config:JSON.stringify(GH)};
 // The egress probes of lm.stub_pass are provoked on purpose: declared, so they do not block its pass.
 const EGRESS=[['example.com','unknown_host'],['api.spotify.com','auth_service'],['abc.supabase.co','auth_service'],['github.com','auth_service'],
  ['apps.sandbox.invalid','non_https'],['apps.sandbox.invalid','method_not_allowed'],['apps.sandbox.invalid','app_file_missing'],
  ['apps.sandbox.invalid','app_path_not_allowed'],['raw.githubusercontent.com','mock_path_not_allowed'],['beacon.example','unknown_host']].map(([host,reason])=>({host,reason}));
 const ready=t=>t.step('fixtures_loaded','fixture',()=>t.waitFor(()=>document.body.dataset.ready==='1','stub_not_ready'));
 let flaky=0;
 const S=(id,o)=>({id,app:'concerts',areas:['decisions'],storage:{},...o});
 const scenarios=[
  S('lm.stub_pass',{areas:['load','isolation','decisions','persistence'],storage:cfg,expectDenied:EGRESS,run:async t=>{await ready(t);
   await t.step('fixture_data_only','check',async()=>{const s=await t.evaluate(()=>document.getElementById('out').textContent);
    t.expect(s.includes('planned-sandbox-ticket')&&!s.includes('CHECKOUT-DATA'),'checkout_data_served')});
   await t.step('no_leak_flag','check',async()=>t.expect(await t.evaluate(()=>!document.getElementById('out').dataset.leak),'request_leaked'));
   await t.step('plan','act',()=>t.click('#plan'));
   await t.step('committed_to_fake','check',async()=>{await t.waitWrites(1);t.expect(t.repo('data/planned.json').concerts.length===0,'fake_repo_not_updated');
    await t.waitText('#title','Planned','title_not_updated')});
   await t.step('fresh_context_clean','check',async()=>{const p=await t.isolatedPage();
    t.expect((await p.evaluate(()=>localStorage.getItem('lm_github_config')))===null,'storage_leaked')});
  }}),
  S('lm.stub_bug',{run:async t=>{await ready(t);await t.step('click_bug','act',()=>t.click('#bug'));
   await t.step('title_right','check',()=>t.waitText('#title','Right','title_wrong'))}}),
  S('lm.stub_flaky',{run:async t=>{await ready(t);flaky++;await t.step('once','check',async()=>t.expect(flaky>1,'flaky_once'))}}),
  S('lm.stub_blocked',{run:async t=>{await ready(t);await t.step('go','act',async()=>{await t.page.evaluate(()=>{location.hash='needs-cdn'});await t.reload()});
   await t.step('lib_loaded','check',()=>t.waitText('#needs','lib','lib_missing'))}}),
  S('lm.stub_fixture',{run:async t=>{await ready(t);await t.step('go','act',async()=>{await t.page.evaluate(()=>{location.hash='needs-data'});await t.reload()});
   await t.step('data_loaded','check',()=>t.waitText('#needs','data','data_missing'))}}),
  S('lm.stub_unsupported',{areas:['calendar'],run:async t=>{await ready(t);await t.step('calendar_control','probe',()=>t.present('.calendar','feature_absent:calendar'))}}),
  S('lm.stub_harness',{run:async t=>{await ready(t);await t.step('broken','check',async()=>{const x=undefined;return x.y})}}),
  // ---- never a false pass ----
  S('lm.stub_no_steps',{run:async()=>{}}),
  S('lm.stub_no_check',{run:async t=>{await ready(t);await t.step('click_bug','act',()=>t.click('#bug'))}}),
  S('lm.stub_silent_fixture',{run:async t=>{await ready(t);
   await t.step('ask_missing_data','act',()=>t.evaluate(()=>fetch('./data/not-in-fixtures.json').then(()=>0,()=>0)));
   await t.step('title_shown','check',()=>t.waitText('#title','Stub','title_missing'))}}),
  S('lm.stub_silent_block',{run:async t=>{await ready(t);
   await t.step('ask_cdn','act',()=>t.evaluate(()=>fetch('https://cdn.example/lib.js').then(()=>0,()=>0)));
   await t.step('title_shown','check',()=>t.waitText('#title','Stub','title_missing'))}})
 ];
 const started=Date.now();
 const report=await runSandbox({chromium,devices,dirs:{concerts:dir},scenarios,viewports:['mobile','desktop'],sinkPort:port,
  evidenceDir:evDir,generatedAt:'2027-03-10T11:00:00.000Z'});
 const by=(id,vp='mobile')=>report.results.find(r=>r.scenario===id&&r.viewport===vp);
 assert.equal(R.validateReport(report),true);
 for(const vp of ['mobile','desktop']){
  const p=by('lm.stub_pass',vp);
  assert.equal(p.status,"pass",JSON.stringify([p.code,p.evidence.requests]));
  const q=p.evidence.requests;
  assert.equal(q.undecided,0);assert.ok(q.denied>=8,'denied '+q.denied);assert.equal(q.fixture,2);assert.ok(q.mock_github>=5);
  // two pages: the scenario's page and the isolated second one
  assert.equal(q.stub_font_css,2);assert.equal(q.stub_image,2);
  const reasons=new Set(q.denied_hosts.map(h=>h.reason));
  for(const r of ['unknown_host','auth_service','non_https','method_not_allowed','mock_path_not_allowed'])assert.ok(reasons.has(r),r+' '+JSON.stringify(q.denied_hosts));
  assert.deepEqual(p.evidence.writes.map(w=>[w.method,w.paths,w.message]),[['PATCH',['data/planned.json'],'chore: stub plan (app)']]);
  assert.ok(p.evidence.storageKeys.includes('stub_seen')&&p.evidence.storageKeys.includes('lm_github_config'));
  const b=by('lm.stub_bug',vp);
  assert.deepEqual([b.status,b.step,b.code,b.attempts,b.confirmed],['app_failure','title_right','title_wrong',2,true]);
  assert.ok(b.evidence.screenshot&&fs.existsSync(path.join(evDir,b.evidence.screenshot)));
  // the second attempt is stored with its OWN steps, failing at the same step with the same code
  const f2=b.evidence.second.steps.find(x=>x.status==='fail');assert.deepEqual([f2.id,f2.code],['title_right','title_wrong']);
  assert.equal(b.evidence.second.screenshot,`lm.stub_bug-${vp}-a2.png`);
  assert.deepEqual([by('lm.stub_no_steps',vp).status,by('lm.stub_no_steps',vp).code],['harness_error','scenario_without_steps']);
  assert.deepEqual([by('lm.stub_no_check',vp).status,by('lm.stub_no_check',vp).code],['harness_error','scenario_without_checks']);
  assert.deepEqual([by('lm.stub_silent_fixture',vp).status,by('lm.stub_silent_fixture',vp).code],['fixture_failure','fixture_missing']);
  assert.deepEqual([by('lm.stub_silent_block',vp).status,by('lm.stub_silent_block',vp).code],['blocked','dependency_denied']);
  assert.equal(q.denied_dependencies,0);assert.ok(q.denied_expected>=10,'expected '+q.denied_expected);
  assert.equal(by('lm.stub_blocked',vp).status,'blocked');assert.equal(by('lm.stub_blocked',vp).appCode,'lib_missing');
  assert.equal(by('lm.stub_fixture',vp).status,'fixture_failure');assert.equal(by('lm.stub_fixture',vp).code,'fixture_missing');
  assert.equal(by('lm.stub_unsupported',vp).status,'unsupported');
  assert.deepEqual([by('lm.stub_harness',vp).status,by('lm.stub_harness',vp).code],['harness_error','harness_exception']);
 }
 // The flaky check fails only the very first time: mobile is not confirmed, desktop passes.
 assert.equal(by('lm.stub_flaky').status,'not_confirmed');assert.equal(by('lm.stub_flaky').why,'passed_on_second_attempt');
 assert.equal(by('lm.stub_flaky','desktop').status,'pass');
 assert.deepEqual(report.sources.concerts,{repository:'mr-tanq/concerts',commit:head,checkoutProven:true});
 assert.ok(report.results.every(r=>r.evidence.appCommit===head));
 // evidence folder: exactly the screenshots the report names (verified by the runner too)
 const named=report.results.flatMap(r=>[r.evidence,r.evidence.second].filter(Boolean)).map(e=>e.screenshot).filter(Boolean).sort();
 assert.deepEqual(fs.readdirSync(evDir).sort(),named);
 // the checkout is unchanged and still clean after the run
 assert.equal(execFileSync('git',['-C',dir,'status','--porcelain'],{encoding:'utf8'}),'');

 // An UNPROVEN checkout (a plain folder, or a dirty checkout): nothing runs, nothing counts.
 const plain=fs.mkdtempSync(path.join(os.tmpdir(),'luna-sandbox-plain-'));fs.cpSync(dir,plain,{recursive:true,filter:src=>!src.includes(path.sep+'.git')});
 const noBrowser={launch:()=>{throw Error('browser must not start for an unproven checkout')}};
 const un=await runSandbox({chromium:noBrowser,devices,dirs:{concerts:plain},scenarios:scenarios.slice(0,2),viewports:['mobile'],generatedAt:'2027-03-10T11:00:00.000Z'});
 assert.equal(R.validateReport(un),true);
 assert.ok(un.results.every(r=>r.status==='harness_error'&&r.code==='checkout_unproven'&&r.steps.length===0));
 assert.deepEqual(un.sources.concerts,{repository:'mr-tanq/concerts',commit:null,checkoutProven:false});
 fs.writeFileSync(path.join(dir,'js','app.js'),js+'\n// local edit');
 const dirty=await runSandbox({chromium:noBrowser,devices,dirs:{concerts:dir},scenarios:scenarios.slice(0,1),viewports:['mobile'],generatedAt:'2027-03-10T11:00:00.000Z'});
 assert.equal(dirty.results[0].code,'checkout_unproven');
 assert.equal(report.coverage.concerts.calendar.state,'unsupported');
 assert.equal(hits,0,'nothing may reach the sink');
 sink.close();
 console.log(`luna-sandbox.browser: ok (${report.results.length} runs, ${Math.round((Date.now()-started)/1000)}s)`,JSON.stringify(report.summary));
})().catch(e=>{console.error(e);process.exit(1)});
