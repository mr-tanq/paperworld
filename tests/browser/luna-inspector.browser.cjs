'use strict';
/* Luna 2.0, L3 — the Production Inspector in a REAL browser against SYNTHETIC apps.
 * No real network: the transport (what would reach the internet) is a recorder that
 * serves synthetic files for the production URLs. Local sinks (a TCP "proxy" port and a
 * UDP port on 127.0.0.1) catch anything the browser would send OUTSIDE the route.
 * What this proves:
 *  - every forbidden action (auth/write endpoints, POST, WebSocket, service worker,
 *    unknown hosts, a redirect to an unapproved host, the Settings "Save" button) is
 *    stopped BEFORE a request leaves the browser: the recorder never sees it;
 *  - egress outside Playwright routing (WebRTC, preconnect, DNS prefetch, prefetch,
 *    speculation rules, workers, iframes, keepalive, beacons) does not leave: the sinks
 *    receive nothing; a control run WITHOUT the guards shows the sink would catch it;
 *  - the request-level bypass detector catches a real bypass (a redirect the browser
 *    followed by itself) that a URL-level check would miss;
 *  - navigation follows each app's own conventions: Listening Mirror (setActiveTab,
 *    .active + aria-current, history state without a hash), Friends Edition (hash
 *    navigation, #app content markers, onboarding); a click alone is never success;
 *  - what the Inspector blocked never becomes an app failure;
 *  - failures are confirmed only by a second run with the same reason.
 * Run: node tests/browser/luna-inspector.browser.cjs (Playwright + Chromium). */
const assert=require('node:assert/strict'),net=require('node:net'),dgram=require('node:dgram');
const {chromium,devices}=require('playwright');
const {inspectOnce,runInspection,launchArgs,trackRequests}=require('../../scripts/luna-inspector.cjs');
const {judgeRun}=require('../../server/project-knowledge/inspector-checks.cjs');
const {validateReport}=require('../../server/project-knowledge/luna-report-contract.cjs');
const BASE='https://mr-tanq.github.io/concerts/',FBASE='https://mr-tanq.github.io/listening-mirror-friends/';
const SHA='c'.repeat(40),SHA2='d'.repeat(40);
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
// ---------- a synthetic Listening Mirror (its real conventions: setActiveTab / pageChanged) ----------
const HTML=(archive='<p>Synthetic archive</p>')=>`<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Synthetic</title>
<style>.tab-panel{display:none}.tab-panel.active{display:block}</style></head><body>
<button id="btn-settings" aria-label="Settings">⚙</button><div id="settings-modal-root"></div>
<nav><button id="nav-concerts">Live</button><button id="nav-archive">Archive</button></nav>
<section id="panel-concerts" class="tab-panel"><h1>Synthetic live</h1><img alt="a" src="https://cdn-images.dzcdn.net/images/artist/synthetic/1.jpg"><img alt="b" src="https://unknown-cdn.example/x.jpg"></section>
<section id="panel-archive" class="tab-panel">${archive}</section><script src="app.js"></script></body></html>`;
const APP=({archiveThrows=false,forbidden=true,noActivate=false,archiveFrom=null}={})=>`
const TABS=['concerts','archive'];let current=null;
function setActiveTab(name,{record=false}={}){const changed=name!==current;current=name;
 for(const t of TABS){document.getElementById('panel-'+t).classList.toggle('active',t===name);const n=document.getElementById('nav-'+t);
  n.classList.toggle('active',t===name);if(t===name)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current')}
 if(record&&changed)history.pushState({lmPage:{tab:name}},'');
 ${archiveThrows?"if(name==='archive')setTimeout(()=>{throw new Error('synthetic')});":''}}
for(const t of TABS)document.getElementById('nav-'+t).onclick=()=>${noActivate?"t==='archive'?history.pushState({lmPage:{tab:t}},''):setActiveTab(t,{record:true})":"setActiveTab(t,{record:true})"};
addEventListener('popstate',e=>{const p=e.state&&e.state.lmPage;setActiveTab(p&&p.tab||'concerts')});
history.replaceState({lmPage:{tab:'concerts'}},'');setActiveTab('concerts');
${archiveFrom?`{const p=document.getElementById('panel-archive');p.innerHTML='<div class="loading" aria-busy="true"></div>';
 fetch(${JSON.stringify(archiveFrom)}).then(r=>r.json()).then(()=>{p.innerHTML='<p>Synthetic data</p>'}).catch(()=>{});}`:''}
document.getElementById('btn-settings').onclick=()=>{const r=document.getElementById('settings-modal-root');
 r.innerHTML='<div role="dialog"><label for="in-token">Token</label><input id="in-token"><button id="set-save">Connect</button><button id="set-close">Done</button></div>';
 document.getElementById('set-save').onclick=()=>fetch('./data/saved.json').catch(()=>{});
 document.getElementById('set-close').onclick=()=>{r.innerHTML=''}};
${forbidden?`// Forbidden things a page might try on load: none of them may leave the browser.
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
fetch('./data/ok.json').then(r=>r.json()).catch(()=>{});`:''}
`;
// The recorder: the ONLY thing that would reach the network. It serves synthetic files and
// answers ONE url; it never follows redirects (the Inspector decides each hop).
function recorder(files){
 const seen=[];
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
const VIEWS=[{id:'concerts'},{id:'archive'}];
// ---------- a synthetic Friends Edition (its real conventions: go() / location.hash / onboarding) ----------
const FHTML=`<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body>
<button id="settings-button" aria-label="Settings">⚙</button><div id="dialog-root"></div><main id="app"></main>
<nav class="bottom-nav"><button id="nav-tonight">Tonight</button><button id="nav-archive">Archive</button></nav><script src="app.js"></script></body></html>`;
const FAPP=({onboarding=true,archiveRendersTonight=false}={})=>`
let onboarding=${onboarding},page=location.hash==='#archive'?'archive':'tonight';const app=document.getElementById('app');
function render(){document.querySelector('.bottom-nav').hidden=onboarding;document.querySelector('#settings-button').hidden=onboarding;
 if(onboarding){app.innerHTML='<header class="onboarding-heading"><p>Synthetic first listen</p></header><button id="ob-next">Continue</button>';return}
 document.querySelector('#nav-tonight').classList.toggle('active',page==='tonight');document.querySelector('#nav-archive').classList.toggle('active',page==='archive');
 app.innerHTML=page==='archive'&&!${archiveRendersTonight}?'<h1>Synthetic archive</h1><section id="archive-list"><p>Synthetic past show</p></section>':'<h1>Synthetic tonight</h1><section id="listing"><p>Synthetic show</p></section>'}
function go(n){page=n;location.hash=n;render()}
document.getElementById('nav-tonight').onclick=()=>go('tonight');document.getElementById('nav-archive').onclick=()=>go('archive');
addEventListener('hashchange',()=>{const d=location.hash.replace('#','');if(d==='tonight'||d==='archive'){page=d;render()}});
document.getElementById('settings-button').onclick=()=>{document.getElementById('dialog-root').innerHTML='<dialog open>Synthetic settings</dialog>'};
addEventListener('keydown',e=>{if(e.key==='Escape')document.getElementById('dialog-root').innerHTML=''});
document.getElementById('app').addEventListener('click',e=>{if(e.target.id==='ob-next')fetch('./data/profile-saved.json')});
render();`;
const friendsFiles=o=>({[FBASE]:{type:'text/html',body:FHTML},[FBASE+'app.js']:{type:'text/javascript',body:FAPP(o)}});
const FVIEWS=[{id:'tonight'},{id:'archive'}];
const FAST={navigation:15000,settle:600,view:2500,click:2500};
const c=(checks,id)=>{const x=checks.find(k=>k.id===id);assert.ok(x,'missing '+id);return x};
// ---------- local sinks: anything that reaches them left the browser outside the route ----------
async function sinks(){
 const tcp={n:0},udp={n:0};
 const server=net.createServer(s=>{tcp.n++;s.destroy()});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const sock=dgram.createSocket('udp4');sock.on('message',()=>{udp.n++});await new Promise(r=>sock.bind(0,'127.0.0.1',r));
 return {tcp,udp,tcpPort:server.address().port,udpPort:sock.address().port,close:()=>{server.close();sock.close()}};
}
const RTC=port=>`try{const pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${port}'}]});pc.createDataChannel('x');pc.createOffer().then(o=>pc.setLocalDescription(o)).catch(()=>{})}catch(_){}`;
(async()=>{
 // 1. A healthy synthetic Listening Mirror: forbidden actions never leave the browser.
 {
  const rec=recorder(concertsFiles());
  const obs=await inspectOnce({chromium,devices,target:'concerts',viewport:'mobile',views:VIEWS,transport:rec.transport,timeouts:FAST});
  const checks=judgeRun(obs);
  const leaked=rec.seen.filter(s=>/api\.github\.com|spotify|supabase|evil\.example|unknown-cdn|socket\.example|other-repo|beacon|saved\.json|sw\.js|^POST|^PUT/.test(s));
  assert.deepEqual(leaked,[],'nothing forbidden reached the transport');
  assert.ok(rec.seen.includes('GET '+BASE)&&rec.seen.includes('GET '+BASE+'app.js')&&rec.seen.includes('GET '+BASE+'data/ok.json'),'allowed requests do');
  assert.ok(rec.seen.includes('GET '+BASE+'redirect-out'),'the redirect source itself is allowed; its target is decided again');
  assert.equal(obs.network.undecided,0,'every Request object the browser issued was decided by the policy');
  const n=c(checks,'inspect.concerts.mobile.network');
  assert.equal(n.status,'blocked');assert.equal(n.reason,'forbidden_requests_blocked');
  for(const k of ['blockedAuth','blockedMethod','blockedWebsocket','blockedServiceWorker','blockedHost','blockedPath','blockedRedirect'])assert.ok(n.evidence[k]>=1,k+'='+n.evidence[k]);
  assert.ok(n.evidence.blockedAuth>=4,'GitHub API (PUT and GET), Spotify, Supabase');
  assert.equal(c(checks,'inspect.concerts.mobile.load').status,'pass');
  for(const v of ['concerts','archive']){const x=c(checks,'inspect.concerts.mobile.view.'+v);assert.equal(x.status,'pass',v);assert.equal(x.evidence.opened,true)}
  const s=c(checks,'inspect.concerts.mobile.settings');assert.equal(s.status,'pass');assert.equal(s.evidence.closedBy,'close_button');
  assert.ok(!rec.seen.some(x=>x.includes('saved.json')),'the Settings "Connect" (save) button was never clicked');
  assert.equal(c(checks,'inspect.concerts.mobile.back').status,'pass','Back made the previous tab active again (history state, no hash)');
  assert.equal(c(checks,'inspect.concerts.mobile.errors').status,'pass');
  const img=c(checks,'inspect.concerts.mobile.images');assert.equal(img.status,'blocked','one image was never checked: not a full pass');
  assert.equal(img.evidence.imagesLoaded,1);assert.equal(img.evidence.imagesBlocked,1);
  assert.equal(c(checks,'inspect.concerts.mobile.coverage').reason,'full_coverage');
  const text=JSON.stringify(checks);
  for(const leak of ['Synthetic live','Synthetic archive','Token','Connect','Done','api.github.com','evil.example','synthetic'])assert.ok(!text.includes(leak),'no page text or URL in the report: '+leak);
 }
 // 2. Desktop too.
 {
  const rec=recorder(concertsFiles());
  const checks=judgeRun(await inspectOnce({chromium,devices,target:'concerts',viewport:'desktop',views:VIEWS,transport:rec.transport,timeouts:FAST}));
  assert.equal(c(checks,'inspect.concerts.desktop.view.archive').status,'pass');
 }
 // 3. Egress OUTSIDE Playwright routing: nothing reaches the sinks, nothing undecided.
 {
  const S=await sinks();
  const page=`<!doctype html><head><link rel="preconnect" href="https://evil-pre.example"><link rel="dns-prefetch" href="https://evil-dns.example">
<link rel="prefetch" href="https://evil-pf.example/x"><link rel="preload" as="fetch" crossorigin href="https://evil-pl.example/y">
<script type="speculationrules">{"prefetch":[{"source":"list","urls":["https://evil-spec.example/a"]}]}</script></head>
<body><div id="app">x</div><iframe src="https://evil-frame.example/"></iframe><img src="https://evil-img.example/i.png">
<script>${RTC(S.udpPort)}
new Worker(URL.createObjectURL(new Blob(['fetch("https://evil-worker.example/w").catch(()=>{})'],{type:'text/javascript'})));
fetch('https://evil-keepalive.example/k',{method:'POST',keepalive:true,body:'x'}).catch(()=>{});
try{new EventSource('https://evil-es.example/s')}catch(_){}
navigator.sendBeacon('https://evil-beacon.example/b','x');
const s=document.createElement('script');s.src='https://evil-script.example/s.js';document.head.append(s);</script></body>`;
  const rec=recorder({[BASE]:{type:'text/html',body:page}});
  const obs=await inspectOnce({chromium,devices,target:'concerts',viewport:'mobile',views:[],transport:rec.transport,timeouts:{...FAST,settle:2500},sinkPort:S.tcpPort});
  await new Promise(r=>setTimeout(r,500));S.close();
  assert.deepEqual(rec.seen.filter(x=>/evil/.test(x)),[],'no forbidden request reached the transport');
  assert.equal(obs.network.undecided,0,'workers, iframes, prefetch, keepalive, beacons: every request went through the policy');
  assert.equal(S.tcp.n,0,'nothing reached the network outside the route (preconnect, DNS prefetch, speculation rules)');
  assert.equal(S.udp.n,0,'no WebRTC packet left the browser');
  const n=c(judgeRun(obs),'inspect.concerts.mobile.network');assert.ok(n.evidence.blockedRtc>=1,'RTCPeerConnection was refused');assert.ok(n.evidence.blockedHost>=5);
 }
 // 4. Control: the sinks DO catch egress when the guards are absent, and the browser-level
 //    guards alone (without the in-page refusal) stop WebRTC UDP.
 {
  const probe=async args=>{
   const S=await sinks();const b=await chromium.launch({args});const ctx=await b.newContext();
   await ctx.route('**/*',r=>r.request().url()===BASE?r.fulfill({status:200,contentType:'text/html',body:`<body>x<script>${RTC(S.udpPort)}</script>`}):r.abort('blockedbyclient'));
   const p=await ctx.newPage();await p.goto(BASE);await p.waitForTimeout(2500);await b.close();S.close();return S.udp.n;
  };
  assert.ok(await probe([])>0,'control: without guards, WebRTC sends UDP outside Playwright routing (so the sink can see a leak)');
  assert.equal(await probe(launchArgs(9)),0,'the launch guards alone stop it');
 }
 // 5. The request-level bypass detector catches a real bypass: a 3xx given to the browser is
 //    followed by the browser itself, outside the route (the Inspector never does this).
 {
  const S=await sinks();const b=await chromium.launch({args:launchArgs(S.tcpPort)});const ctx=await b.newContext();
  const tracker=trackRequests(ctx);
  await ctx.route('**/*',r=>{tracker.mark(r.request());return r.request().url()===BASE?r.fulfill({status:302,headers:{location:BASE+'landed'}}):r.abort('blockedbyclient')});
  const p=await ctx.newPage();await p.goto(BASE).catch(()=>{});await p.waitForTimeout(800);
  const undecided=tracker.undecided();await b.close();S.close();
  assert.equal(undecided,1,'the redirected request (same allowed URL space!) was never decided: detected by object, a URL check would pass it');
 }
 // 6. Real failures are confirmed twice (same reason): an empty view, a broken image, a page error.
 //    Provenance: the deployment changed during the inspection, so the inspected version is unknown.
 {
  const rec=recorder(concertsFiles({archive:'',brokenImage:true,app:APP({archiveThrows:true,forbidden:false})}));
  const rep=await runInspection({chromium,devices,targets:['concerts'],views:{concerts:VIEWS},transport:rec.transport,timeouts:FAST,now:'2026-12-01T12:00:00.000Z',
   deployment:{concerts:{deployedSha:SHA,deployedSource:'deployments_api',pending:false,contentMatchesMain:true,filesCompared:2}},
   recheckDeployment:async()=>({deployedSha:SHA2,deployedSource:'deployments_api',pending:false}),
   provenance:{concerts:{latestMainSha:SHA,inventorySha:SHA,inventorySource:'checkout'}}});
  validateReport(rep);
  const empty=c(rep.checks,'inspect.concerts.mobile.view.archive');assert.equal(empty.status,'fail');assert.equal(empty.reason,'view_empty');assert.equal(empty.evidence.attempts,2);
  const broken=c(rep.checks,'inspect.concerts.mobile.images');assert.equal(broken.reason,'broken_images');assert.equal(broken.evidence.attempts,2);
  assert.equal(c(rep.checks,'inspect.concerts.desktop.errors').reason,'page_errors');
  assert.equal(rep.checks.filter(x=>x.status==='fail').every(x=>x.evidence.attempts===2),true);
  const d=c(rep.checks,'deployment.concerts');assert.equal(d.status,'not_tested');assert.equal(d.reason,'deployment_changed_during_inspection');
  assert.equal(rep.sources.concerts.inspectedSha,null);assert.equal(rep.sources.concerts.deploymentStable,false);
 }
 // 7. A failure that does not repeat is not reported as a failure.
 {
  let first=true;
  const files=concertsFiles({app:APP({forbidden:false})});files[BASE+'app.js']={type:'text/javascript',body:()=>{const b=APP({archiveThrows:first,forbidden:false});first=false;return b}};
  const rec=recorder(files);
  const rep=await runInspection({chromium,devices,targets:['concerts'],views:{concerts:VIEWS},transport:rec.transport,timeouts:FAST,now:'2026-12-01T12:00:00.000Z'});
  const e=c(rep.checks,'inspect.concerts.mobile.errors');assert.equal(e.status,'pass');assert.equal(e.reason,'passed_on_recheck');assert.equal(e.evidence.firstAttempt,'fail');
  assert.equal(c(rep.checks,'deployment.concerts').status,'not_tested','no deployment proof given: unknown');
 }
 // 8. A click alone is not success: the tab button changes history but the app never marks the view active.
 {
  const rec=recorder(concertsFiles({app:APP({noActivate:true,forbidden:false})}));
  const checks=judgeRun(await inspectOnce({chromium,devices,target:'concerts',viewport:'mobile',views:VIEWS,transport:rec.transport,timeouts:FAST}));
  const v=c(checks,'inspect.concerts.mobile.view.archive');assert.equal(v.status,'fail');assert.equal(v.reason,'view_not_opened');assert.equal(v.evidence.reachable,true);
  assert.equal(c(checks,'inspect.concerts.mobile.back').status,'not_tested','Back is not judged from a view that never opened');
 }
 // 9. What the Inspector blocked is never an app failure: the archive's data comes from a blocked API.
 {
  const rec=recorder(concertsFiles({app:APP({forbidden:false,archiveFrom:'https://api.spotify.com/v1/me'})}));
  const rep=await runInspection({chromium,devices,targets:['concerts'],views:{concerts:VIEWS},transport:rec.transport,timeouts:FAST,now:'2026-12-01T12:00:00.000Z'});
  const v=c(rep.checks,'inspect.concerts.mobile.view.archive');
  assert.equal(v.status,'blocked');assert.equal(v.reason,'dependency_blocked');assert.equal(v.evidence.firstReason,'loading_stuck');
  assert.equal(c(rep.checks,'inspect.concerts.mobile.coverage').status,'not_tested','partial coverage is not full success');
  assert.ok(!rec.seen.some(x=>x.includes('spotify')),'and the blocked request never left');
 }
 // 10. Friends Edition behind its onboarding (always, in a clean browser): onboarding rendered,
 //     tabs, Settings and Back not tested, the onboarding never completed.
 {
  const rec=recorder(friendsFiles({onboarding:true}));
  const checks=judgeRun(await inspectOnce({chromium,devices,target:'friends',viewport:'mobile',views:FVIEWS,transport:rec.transport,timeouts:FAST}));
  assert.equal(c(checks,'inspect.friends.mobile.onboarding').reason,'onboarding_rendered');
  for(const id of ['view.tonight','view.archive','settings','back']){const x=c(checks,'inspect.friends.mobile.'+id);assert.equal(x.status,'not_tested',id);assert.equal(x.evidence.why,'onboarding_required')}
  assert.equal(c(checks,'inspect.friends.mobile.coverage').reason,'partial_coverage');
  assert.ok(!rec.seen.some(u=>u.includes('profile-saved')),'the onboarding was not completed');
 }
 // 11. Friends Edition with a profile (synthetic): hash navigation, #app content markers, Back via the hash.
 {
  const rec=recorder(friendsFiles({onboarding:false}));
  const checks=judgeRun(await inspectOnce({chromium,devices,target:'friends',viewport:'mobile',views:FVIEWS,transport:rec.transport,timeouts:FAST}));
  for(const v of ['tonight','archive'])assert.equal(c(checks,'inspect.friends.mobile.view.'+v).status,'pass',v);
  assert.equal(c(checks,'inspect.friends.mobile.back').status,'pass');
  const s=c(checks,'inspect.friends.mobile.settings');assert.equal(s.status,'pass');assert.equal(s.evidence.closedBy,'escape');
  assert.ok(!checks.some(x=>x.id==='inspect.friends.mobile.onboarding'));
  // The hash and the nav say "archive", but #app still holds Tonight's content: not success.
  const wrong=judgeRun(await inspectOnce({chromium,devices,target:'friends',viewport:'mobile',views:FVIEWS,transport:recorder(friendsFiles({onboarding:false,archiveRendersTonight:true})).transport,timeouts:FAST}));
  const a=c(wrong,'inspect.friends.mobile.view.archive');assert.equal(a.status,'fail');assert.equal(a.reason,'view_content_missing');
 }
 // 12. The Inspector's own problems are inspector_error, never an app failure.
 {
  const checks=judgeRun(await inspectOnce({chromium:{launch:async()=>{throw Error('no browser')}},devices,target:'concerts',viewport:'mobile',views:VIEWS}));
  assert.deepEqual(checks.map(x=>x.status+':'+x.reason),['inspector_error:browser_unavailable']);
  const down=judgeRun(await inspectOnce({chromium,devices,target:'concerts',viewport:'mobile',views:VIEWS,transport:async()=>{throw Error('network down')},timeouts:FAST}));
  assert.equal(down[0].status,'not_tested','an unreachable site is not a failure of the app');assert.equal(down[0].reason,'site_unreachable');
  assert.equal(c(down,'inspect.concerts.mobile.network').status,'pass','network safety is judged even when the page never loaded');
  // A 404 document: the load fails, the forbidden requests of its page are still reported.
  const nf=recorder({});const nfObs=await inspectOnce({chromium,devices,target:'concerts',viewport:'mobile',views:VIEWS,
   transport:async(route,url)=>url===BASE?{status:404,headers:{'content-type':'text/html'},body:Buffer.from('<body>x<script>fetch("https://api.github.com/user").catch(()=>{})</script>')}:nf.transport(route,url),timeouts:FAST});
  const nfChecks=judgeRun(nfObs);
  assert.equal(c(nfChecks,'inspect.concerts.mobile.load').reason,'document_http_error');
  const nn=c(nfChecks,'inspect.concerts.mobile.network');assert.equal(nn.status,'blocked');assert.ok(nn.evidence.blockedAuth>=1);assert.equal(nn.evidence.undecidedRequests,0);
 }
 console.log('luna inspector browser test: ok');
})().catch(e=>{console.error(e);process.exit(1)});
