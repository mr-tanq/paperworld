'use strict';
/* Luna 2.0, L3 — the Production Inspector in a REAL browser against SYNTHETIC apps.
 * No real network: the transport (what would reach the internet) is a recorder
 * that serves synthetic files for the production URLs. The point of this test:
 * every forbidden action (auth/write endpoints, POST, WebSocket, service worker,
 * unknown hosts, a redirect to an unapproved host, the Settings "Save" button)
 * is stopped BEFORE a request leaves the browser: the recorder never sees it.
 * Run: node tests/browser/luna-inspector.browser.cjs (Playwright + Chromium). */
const assert=require('node:assert/strict');
const {chromium,devices}=require('playwright');
const {inspectOnce,runInspection}=require('../../scripts/luna-inspector.cjs');
const {judgeRun}=require('../../server/project-knowledge/inspector-checks.cjs');
const {validateReport}=require('../../server/project-knowledge/luna-report-contract.cjs');
const BASE='https://mr-tanq.github.io/concerts/',FBASE='https://mr-tanq.github.io/listening-mirror-friends/';
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const HTML=(extra='')=>`<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Synthetic</title></head><body>
<button id="btn-settings" aria-label="Settings">⚙</button><div id="settings-modal-root"></div>
<nav><button id="nav-mirror">Mirror</button><button id="nav-archive">Archive</button></nav>
<section id="panel-mirror" class="tab-panel"><h1>Synthetic mirror</h1><img alt="a" src="https://cdn-images.dzcdn.net/images/artist/synthetic/1.jpg"><img alt="b" src="https://unknown-cdn.example/x.jpg"></section>
<section id="panel-archive" class="tab-panel" hidden>${extra}</section><script src="app.js"></script></body></html>`;
const APP=(archiveThrows=false)=>`
function show(t,push){for(const p of document.querySelectorAll('.tab-panel'))p.hidden=p.id!=='panel-'+t;if(push)history.pushState({t},'','#'+t);${archiveThrows?"if(t==='archive')setTimeout(()=>{throw new Error('synthetic')});":''}}
document.getElementById('nav-mirror').onclick=()=>show('mirror',true);
document.getElementById('nav-archive').onclick=()=>show('archive',true);
addEventListener('popstate',e=>show((e.state&&e.state.t)||'mirror',false));
document.getElementById('btn-settings').onclick=()=>{const r=document.getElementById('settings-modal-root');
 r.innerHTML='<div role="dialog"><label for="in-token">Token</label><input id="in-token"><button id="set-save">Connect</button><button id="set-close">Done</button></div>';
 document.getElementById('set-save').onclick=()=>fetch('./data/saved.json').catch(()=>{});
 document.getElementById('set-close').onclick=()=>{r.innerHTML=''}};
// Forbidden things a page might try on load: none of them may leave the browser.
fetch('https://api.github.com/repos/synthetic/synthetic/contents/data/planned.json',{method:'PUT',body:'{}'}).catch(()=>{});
fetch('https://api.github.com/user').catch(()=>{});
fetch('./data/planned.json',{method:'POST',body:'{}'}).catch(()=>{});
fetch('https://accounts.spotify.com/authorize').catch(()=>{});
fetch('https://synthetic.supabase.co/rest/v1/rpc/x').catch(()=>{});
fetch('./redirect-out').catch(()=>{});
fetch('./redirect-in').then(r=>r.json()).catch(()=>{});
fetch('https://mr-tanq.github.io/other-repo/data.json').catch(()=>{});
navigator.sendBeacon&&navigator.sendBeacon('./beacon','x');
try{new WebSocket('wss://socket.example/live')}catch(_){}
if(navigator.serviceWorker)navigator.serviceWorker.register('./sw.js').catch(()=>{});
fetch('./data/ok.json').then(r=>r.json()).catch(()=>{});
`;
// The recorder: the ONLY thing that would reach the network. It serves synthetic files.
function recorder(files){
 const seen=[];
 // The transport answers ONE url; it never follows redirects (the Inspector decides each hop).
 const transport=async(route,url)=>{
  seen.push(route.request().method()+' '+url);
  if(url===BASE+'redirect-out')return {status:302,headers:{location:'https://evil.example/landing'},body:Buffer.alloc(0)};
  if(url===BASE+'redirect-in')return {status:301,headers:{location:BASE+'data/ok.json'},body:Buffer.alloc(0)};
  const f=files[url];
  if(!f)return {status:404,headers:{'content-type':'text/plain'},body:Buffer.from('missing')};
  const body=typeof f.body==='function'?f.body():f.body;
  return {status:200,headers:{'content-type':f.type},body:Buffer.isBuffer(body)?body:Buffer.from(body)};
 };
 return {transport,seen};
}
const concertsFiles=(o={})=>({
 [BASE]:{type:'text/html',body:HTML(o.archive??'<p>Synthetic archive</p>')},
 [BASE+'app.js']:{type:'text/javascript',body:o.app||APP()},
 [BASE+'data/ok.json']:{type:'application/json',body:'{}'},
 [BASE+'data/saved.json']:{type:'application/json',body:'{}'},
 [BASE+'sw.js']:{type:'text/javascript',body:''},
 ['https://cdn-images.dzcdn.net/images/artist/synthetic/1.jpg']:o.brokenImage?undefined:{type:'image/png',body:PNG}});
const VIEWS=[{id:'mirror',nav:'#nav-mirror',panel:'#panel-mirror'},{id:'archive',nav:'#nav-archive',panel:'#panel-archive'}];
const FAST={navigation:15000,settle:600,view:2500,click:2500};
const c=(checks,id)=>{const x=checks.find(k=>k.id===id);assert.ok(x,'missing '+id);return x};
(async()=>{
 // 1. A healthy synthetic app: forbidden actions never leave the browser.
 {
  const rec=recorder(concertsFiles());
  const obs=await inspectOnce({chromium,devices,target:'concerts',viewport:'mobile',views:VIEWS,transport:rec.transport,timeouts:FAST});
  const checks=judgeRun(obs);
  const leaked=rec.seen.filter(s=>/api\.github\.com|spotify|supabase|evil\.example|unknown-cdn|socket\.example|other-repo|beacon|saved\.json|sw\.js|^POST|^PUT/.test(s));
  assert.deepEqual(leaked,[],'nothing forbidden reached the transport');
  assert.ok(rec.seen.includes('GET '+BASE)&&rec.seen.includes('GET '+BASE+'app.js')&&rec.seen.includes('GET '+BASE+'data/ok.json'),'allowed requests do');
  assert.ok(rec.seen.includes('GET '+BASE+'redirect-out'),'the redirect source itself is allowed; its target is decided again');
  assert.ok(rec.seen.includes('GET '+BASE+'data/ok.json'),'an allowed redirect hop is followed by the Inspector');
  assert.equal(obs.network.undecided,0,'every request the browser issued was decided by the policy (no bypass, e.g. via a redirect)');
  const n=c(checks,'inspect.concerts.mobile.network');
  assert.equal(n.status,'blocked');assert.equal(n.reason,'forbidden_requests_blocked');
  for(const k of ['blockedAuth','blockedMethod','blockedWebsocket','blockedServiceWorker','blockedHost','blockedPath','blockedRedirect'])assert.ok(n.evidence[k]>=1,k+'='+n.evidence[k]);
  assert.ok(n.evidence.blockedAuth>=4,'GitHub API (PUT and GET), Spotify, Supabase');
  assert.equal(c(checks,'inspect.concerts.mobile.load').status,'pass');
  assert.equal(c(checks,'inspect.concerts.mobile.view.mirror').status,'pass');
  assert.equal(c(checks,'inspect.concerts.mobile.view.archive').status,'pass');
  const s=c(checks,'inspect.concerts.mobile.settings');assert.equal(s.status,'pass');assert.equal(s.evidence.closedBy,'close_button');
  assert.ok(!rec.seen.some(x=>x.includes('saved.json')),'the Settings "Connect" (save) button was never clicked');
  assert.equal(c(checks,'inspect.concerts.mobile.back').status,'pass');
  const e=c(checks,'inspect.concerts.mobile.errors');assert.equal(e.status,'pass');assert.ok(e.evidence.consoleErrorsFromBlocked>=0);
  const img=c(checks,'inspect.concerts.mobile.images');assert.equal(img.status,'pass');assert.equal(img.evidence.imagesLoaded,1);assert.equal(img.evidence.imagesBlocked,1);
  const text=JSON.stringify(checks);
  for(const leak of ['Synthetic mirror','Synthetic archive','Token','Connect','Done','api.github.com','evil.example','synthetic'])assert.ok(!text.includes(leak),'no page text or URL in the report: '+leak);
 }
 // 2. Desktop too.
 {
  const rec=recorder(concertsFiles());
  const checks=judgeRun(await inspectOnce({chromium,devices,target:'concerts',viewport:'desktop',views:VIEWS,transport:rec.transport,timeouts:FAST}));
  assert.equal(c(checks,'inspect.concerts.desktop.view.archive').status,'pass');
 }
 // 3. Real failures are confirmed twice; an empty view, a broken image and a page error.
 {
  const rec=recorder(concertsFiles({archive:'',brokenImage:true,app:APP(true)}));
  const rep=await runInspection({chromium,devices,targets:['concerts'],views:{concerts:VIEWS},transport:rec.transport,timeouts:FAST,now:'2026-12-01T12:00:00.000Z',
   sources:{concerts:{repository:'mr-tanq/concerts'}}});
  validateReport(rep);
  const empty=c(rep.checks,'inspect.concerts.mobile.view.archive');assert.equal(empty.status,'fail');assert.equal(empty.reason,'view_empty');assert.equal(empty.evidence.attempts,2);
  const broken=c(rep.checks,'inspect.concerts.mobile.view.mirror');assert.equal(broken.reason,'broken_images');assert.equal(broken.evidence.attempts,2);
  assert.equal(c(rep.checks,'inspect.concerts.desktop.errors').reason,'page_errors');
  assert.equal(c(rep.checks,'deployment.concerts').status,'not_tested','no deployment proof given: unknown');
  assert.equal(rep.checks.filter(x=>x.status==='fail').every(x=>x.evidence.attempts===2),true);
 }
 // 4. A failure that does not repeat is not reported as a failure.
 {
  let first=true;
  const files=concertsFiles();files[BASE+'app.js']={type:'text/javascript',body:()=>{const b=APP(first);first=false;return b}};
  const rec=recorder(files);
  const rep=await runInspection({chromium,devices,targets:['concerts'],views:{concerts:VIEWS},transport:rec.transport,timeouts:FAST,now:'2026-12-01T12:00:00.000Z',sources:{}});
  const e=c(rep.checks,'inspect.concerts.mobile.errors');assert.equal(e.status,'pass');assert.equal(e.reason,'passed_on_recheck');assert.equal(e.evidence.firstAttempt,'fail');
 }
 // 5. Friends-like app behind onboarding: views not reachable read-only are not_tested, never fail.
 {
  const fhtml=`<!doctype html><body><button id="settings-button" aria-label="Settings">⚙</button><div id="dialog-root"></div>
<div id="app"><nav><button id="nav-tonight">Tonight</button><button id="nav-archive">Archive</button></nav><p>Synthetic events</p></div>
<div style="position:fixed;inset:0;background:#000"><button>Continue →</button></div></body>`;
  const seen=[];const transport=async(route,url)=>{seen.push(url);return url===FBASE?{status:200,headers:{'content-type':'text/html'},body:Buffer.from(fhtml)}:{status:404,headers:{},body:Buffer.alloc(0)}};
  const checks=judgeRun(await inspectOnce({chromium,devices,target:'friends',viewport:'mobile',views:[{id:'tonight',nav:'#nav-tonight',panel:null},{id:'archive',nav:'#nav-archive',panel:null}],transport,timeouts:FAST}));
  assert.equal(c(checks,'inspect.friends.mobile.view.tonight').status,'not_tested');
  assert.equal(c(checks,'inspect.friends.mobile.back').status,'not_tested');
  assert.ok(!seen.some(u=>u.includes('Continue')),'onboarding was not completed');
 }
 // 6. The Inspector's own problems are inspector_error, never an app failure.
 {
  const checks=judgeRun(await inspectOnce({chromium:{launch:async()=>{throw Error('no browser')}},devices,target:'concerts',viewport:'mobile',views:VIEWS}));
  assert.deepEqual(checks.map(x=>x.status+':'+x.reason),['inspector_error:browser_unavailable']);
  const down=judgeRun(await inspectOnce({chromium,devices,target:'concerts',viewport:'mobile',views:VIEWS,transport:async()=>{throw Error('network down')},timeouts:FAST}));
  assert.equal(down[0].status,'not_tested','an unreachable site is not a failure of the app');assert.equal(down[0].reason,'site_unreachable');
 }
 console.log('luna inspector browser test: ok');
})().catch(e=>{console.error(e);process.exit(1)});
