#!/usr/bin/env node
'use strict';
/* Luna 2.0, L3 — Production Application Inspector (read-only; no AI).
 *   node scripts/luna-inspector.cjs --concerts <checkout> --friends <checkout> --out <report.json> [--summary <file>]
 * Opens the LIVE Listening Mirror and Friends Edition in a clean Chromium context
 * (no credentials, no storage, no permissions; service workers blocked) on a
 * Pixel 7 and a 1280x800 desktop, and checks: load, every tab/view (by each app's OWN
 * navigation conventions, inspector-conventions.cjs), Settings (open and close only,
 * never save), Back, loading states, overflow, broken images, console and page errors,
 * and an inventory of visible buttons (counts).
 * Network safety, before anything leaves the browser:
 *  - EVERY request is decided by the network policy (inspector-policy.cjs: exact host +
 *    path + method + resource type); a denied request is aborted before it is sent; each
 *    redirect hop is decided again (the browser never receives a 3xx);
 *  - request-level proof: every Request object the browser issues must be one the route
 *    handler saw (marked FIRST, before any early return); any other is a policy bypass,
 *    reported as an Inspector error;
 *  - egress outside Playwright routing is closed at the browser level: all browser traffic
 *    is sent to a closed local proxy port (nothing reaches the internet except through the
 *    route, whose fetch runs in Node), the browser resolves no host names itself (DNS
 *    prefetch, preconnect), WebRTC may not use direct UDP and RTCPeerConnection is refused;
 *  - WebSockets are answered locally and closed; service worker registration is refused;
 *    popups are closed; dialogs dismissed;
 *  - the only clicks are the listed read-only ones (tab buttons, the Settings button,
 *    Escape or the Settings close button); nothing is typed or saved.
 *  Known limits (stated, not hidden): requests made by the browser process itself
 *  outside any page (component updates, safe-browsing) are not page requests and are
 *  not seen by Playwright; they go to the same closed proxy port. Preconnect sockets
 *  are not page requests either; with the closed proxy they cannot leave the machine.
 * Output: a JSON report of the shared Luna contract (counts and codes only; no
 * screenshot, no page text, no console text). A failure counts only when a second
 * fresh run confirms it (same reason, comparable evidence). Anything that may have been
 * caused by a request the Inspector blocked is `blocked`, never an app failure.
 * The deployed commit is proven only by a successful GitHub Pages deployment record,
 * read before AND after the browser runs; otherwise the inspected version is unknown. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {decide,TARGETS}=require('../server/project-knowledge/inspector-policy.cjs');
const {APPS}=require('../server/project-knowledge/inspector-conventions.cjs');
const {judgeRun,confirm,judgeDeployment,buildReport,VIEWPORTS}=require('../server/project-knowledge/inspector-checks.cjs');
const {validateReport}=require('../server/project-knowledge/luna-report-contract.cjs');
const {buildInventory}=require('../server/project-knowledge/listening-inventory.cjs');
const {verifyCheckout,gitRunner}=require('./listening-inventory.cjs');
const STORED=path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json');
const API='https://api.github.com';
const LOADING='.sk,.skeleton,.loading,[aria-busy="true"]';
const DEFAULT_TIMEOUTS=Object.freeze({navigation:30000,settle:1500,view:8000,click:4000});
// Requests whose loss can break what the app shows (a blocked one makes an empty view or an
// error the Inspector's doing, not the app's).
const DEPENDENCY_TYPES=Object.freeze(['document','script','stylesheet','fetch','xhr','eventsource','websocket','other']);
/* Browser-level egress guards (Chromium switches). The proxy is a closed local port: a
 * request that escaped the route could not reach the internet. Tests pass a local sink
 * port instead, to prove that nothing arrives there. */
const launchArgs=(sinkPort=9)=>[
 `--proxy-server=http://127.0.0.1:${sinkPort}`,'--proxy-bypass-list=<-loopback>',
 '--host-resolver-rules=MAP * ~NOTFOUND',
 '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'
];
// The views to visit, from the L1 inventory of the app (the nav buttons).
function viewsFor(inv,target){
 const r=inv&&inv[target];const ids=r&&Array.isArray(r.views)?r.views.map(v=>v.id):[];
 const app=APPS[target];if(!app)return [];
 const nav=ids.filter(i=>/^nav-[a-z]{2,20}$/.test(i)).map(i=>i.slice(4));
 // The start view first: the next click is then a real change of view (a history entry).
 nav.sort((a,b)=>(a===app.startView?-1:b===app.startView?1:0));
 return nav.map(id=>({id}));
}
// The real network: ONE request to ONE url the policy already allowed, never following
// redirects itself (the Inspector decides every hop). Returns {status, headers, body}.
async function liveTransport(route,url){
 const r=await route.fetch({url,maxRedirects:0,timeout:20000});
 return {status:r.status(),headers:r.headers(),body:await r.body()};
}
const MAX_HOPS=5;
/* Request-level proof that the policy saw everything: the route handler marks each Request
 * object it receives (before any early return); every Request the browser issues (pages,
 * frames, workers, redirects) must be a marked one. Compared by object, never by URL. */
function trackRequests(ctx){
 const marked=new WeakSet(),issued=[];
 ctx.on('request',r=>{issued.push(r)});
 return {mark:r=>{marked.add(r)},undecided:()=>issued.filter(r=>/^https?:/i.test(r.url())&&!marked.has(r)).length};
}
// In the page: are ALL of the app's active markers of this view true?
const IS_ACTIVE=spec=>{
 const vis=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 if(spec.hash!==null&&location.hash!==spec.hash)return false;
 for(const [sel,cls] of spec.classes){const e=document.querySelector(sel);if(!e||!e.classList.contains(cls)||!vis(e))return false}
 for(const [sel,name,value] of spec.attrs){const e=document.querySelector(sel);if(!e||e.getAttribute(name)!==value)return false}
 return true;
};
async function inspectOnce({chromium,devices,target,viewport,views,transport=liveTransport,timeouts=DEFAULT_TIMEOUTS,url,sinkPort=9}){
 const t=TARGETS[target],app=APPS[target];const start=url||t.origin+t.base;
 const obs={target,viewport,views:[],onboarding:null,network:{allowed:0,blocked:[],undecided:0,dependencyBlocked:0,loadDependencyBlocked:0},
  errors:{page:0,console:0,consoleFromBlocked:0},popupsClosed:0};
 let browser,tracker=null;
 try{browser=await chromium.launch({args:launchArgs(sinkPort)})}catch(_){return {...obs,inspectorError:'browser_unavailable'}}
 try{
  const device=viewport==='mobile'?devices['Pixel 7']:{viewport:{width:1280,height:800},deviceScaleFactor:1,isMobile:false,hasTouch:false};
  const ctx=await browser.newContext({...device,serviceWorkers:'block',acceptDownloads:false,permissions:[],locale:'en-US',timezoneId:'Europe/Amsterdam'});
  tracker=trackRequests(ctx);const blockedUrls=new Set();
  let dep=0;
  const block=(reason,u,type)=>{obs.network.blocked.push({reason});if(DEPENDENCY_TYPES.includes(type))dep++;if(u)blockedUrls.add(u)};
  // 1. Every request: marked as seen FIRST (whatever path it takes below), then the policy;
  //    a denied request never reaches the transport.
  await ctx.route('**/*',async route=>{
   const req=route.request();tracker.mark(req);
   let type='other';
   try{
    type=req.resourceType();
    const d=decide({method:req.method(),url:req.url(),resourceType:type,target,isRedirect:!!req.redirectedFrom()});
    if(!d.allow){block(d.reason,req.url(),type);return await route.abort('blockedbyclient')}
    obs.network.allowed++;
    // Redirects are followed HERE, each hop decided by the policy; the browser only ever
    // receives a final, non-redirect response (a 3xx given to the browser would be
    // followed by it, and the redirected request would not come back to this handler).
    let u=req.url();
    for(let hop=0;;hop++){
     const r=await transport(route,u);
     if(r.status>=300&&r.status<400){
      const loc=r.headers&&r.headers.location;let next='';try{next=loc?new URL(loc,u).toString():''}catch(_){next=''}
      const d2=next?decide({method:'GET',url:next,resourceType:type,target,isRedirect:true}):{allow:false};
      if(!next||!d2.allow||hop>=MAX_HOPS){block('redirect_not_allowed',req.url(),type);return await route.abort('blockedbyclient')}
      obs.network.allowed++;u=next;continue;
     }
     const headers={...(r.headers||{})};delete headers.location;
     return await route.fulfill({status:r.status,headers,body:r.body});
    }
   }catch(_){try{await route.abort('failed')}catch(__){}}
  });
  // 2. WebSockets: answered here and closed; never connected to any server.
  if(typeof ctx.routeWebSocket==='function')await ctx.routeWebSocket(/.*/,ws=>{block('websocket','','websocket');ws.close()});
  // 3. In every frame, before the app's code: no service worker, no WebSocket, no WebRTC.
  await ctx.addInitScript(()=>{
   const refuse=k=>function(){window[k]=(window[k]||0)+1;throw new DOMException('blocked by the inspector','SecurityError')};
   try{const sw=navigator.serviceWorker;if(sw)Object.defineProperty(sw,'register',{configurable:false,
    value:()=>{window.__lunaSw=(window.__lunaSw||0)+1;return Promise.reject(new DOMException('blocked by the inspector','SecurityError'))}})}catch(_){}
   try{if(typeof window.WebSocket==='function'){const W=window.WebSocket,f=refuse('__lunaWs');f.prototype=W.prototype;window.WebSocket=f}}catch(_){}
   for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCIceTransport','RTCSctpTransport'])
    try{if(k in window)Object.defineProperty(window,k,{configurable:false,writable:false,value:refuse('__lunaRtc')})}catch(_){}
  });
  const page=await ctx.newPage();
  ctx.on('page',p=>{if(p!==page){obs.popupsClosed++;p.close().catch(()=>{})}});
  page.on('dialog',d=>d.dismiss().catch(()=>{}));
  page.on('pageerror',()=>{obs.errors.page++});
  page.on('console',m=>{if(m.type()!=='error')return;
   const loc=(m.location&&m.location().url)||'';
   if(/^Failed to load resource/.test(m.text())&&blockedUrls.has(loc))obs.errors.consoleFromBlocked++;else obs.errors.console++});
  const finish=async()=>{
   await page.waitForTimeout(300).catch(()=>{});
   const counts=await page.evaluate(()=>({sw:window.__lunaSw||0,ws:window.__lunaWs||0,rtc:window.__lunaRtc||0})).catch(()=>({sw:0,ws:0,rtc:0}));
   for(let i=0;i<counts.sw;i++)block('service_worker','','');
   for(let i=0;i<counts.ws;i++)block('websocket','','');
   for(let i=0;i<counts.rtc;i++)block('webrtc','','');
   obs.network.undecided=tracker.undecided();obs.network.evaluated=true;
   obs.network.dependencyBlocked=dep;
   return obs;
  };
  // Load.
  const t0=Date.now();
  try{const r=await page.goto(start,{waitUntil:'domcontentloaded',timeout:timeouts.navigation});obs.load={status:r?r.status():0,ms:Date.now()-t0}}
  catch(e){obs.load={error:/timeout/i.test(String(e&&e.message))?'timeout':'unreachable'};return await finish()}
  await page.waitForLoadState('load',{timeout:timeouts.navigation}).catch(()=>{});
  await page.waitForTimeout(timeouts.settle);
  obs.network.loadDependencyBlocked=dep;
  const vis=sel=>page.evaluate(s=>{const e=document.querySelector(s);return !!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'&&!e.hidden},sel).catch(()=>false);
  // Onboarding (an app that shows it to a new visitor): finishing it would save data.
  if(app.onboarding){
   const shown=!(await vis(app.onboarding.hiddenSelector));
   const rendered=shown&&await page.evaluate(c=>{const e=document.querySelector(c);if(!e||e.getClientRects().length===0)return false;
    return (e.innerText||'').trim().length>0||e.querySelectorAll('input,button,img,svg').length>0},app.onboarding.container).catch(()=>false);
   obs.onboarding={shown,rendered:!!rendered};
  }
  const behind=!!(obs.onboarding&&obs.onboarding.shown);
  const isActive=id=>page.evaluate(IS_ACTIVE,app.active(id)).catch(()=>false);
  // The view's OWN container (never the whole document) and, where the app renders every
  // view into one container, the view's own content marker inside it.
  const measure=(container,marker)=>page.evaluate(({container,marker,loading})=>{
   const vis=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
   const root=document.querySelector(container);
   const text=(root&&root.innerText||'').trim(),media=root?root.querySelectorAll('img,canvas,svg,video,picture').length:0;
   const imgs=root?[...root.querySelectorAll('img')].filter(vis):[];
   const btns=[...document.querySelectorAll('button,[role="button"],a[href]')].filter(vis);
   return {panelVisible:vis(root),markerShown:marker?!!(root&&vis(root.querySelector(marker))):true,
    panelEmpty:vis(root)&&text.length===0&&media===0,
    loading:root?[...root.querySelectorAll(loading)].some(vis):false,
    overflowPx:Math.max(0,document.documentElement.scrollWidth-window.innerWidth),
    images:imgs.map(i=>({src:i.currentSrc||i.src||'',complete:i.complete,w:i.naturalWidth})),
    buttons:btns.length,unnamed:btns.filter(b=>!((b.getAttribute('aria-label')||b.getAttribute('title')||b.innerText||'').trim())).length};
  },{container,marker,loading:LOADING});
  // Views: a tab button click, then the app's own markers must say the view is open.
  const opened=[];
  for(const v of behind?[]:views){
   const one={id:v.id,reachable:false};const dep0=dep;
   const btn=page.locator(app.navButton(v.id)).first();
   if(!(await btn.count().catch(()=>0))||!(await btn.isVisible().catch(()=>false))){obs.views.push(one);continue}
   try{await btn.click({timeout:timeouts.click});one.reachable=true}catch(_){obs.views.push(one);continue}
   const container=app.container(v.id),marker=app.marker(v.id);
   let active=await isActive(v.id),m=await measure(container,marker);const until=Date.now()+timeouts.view;
   while((!active||m.loading||!m.panelVisible||!m.markerShown||m.panelEmpty)&&Date.now()<until){
    await page.waitForTimeout(250);active=await isActive(v.id);m=await measure(container,marker);
   }
   let broken=0,blocked=0,loaded=0;
   for(const i of m.images){if(i.w>0){loaded++;continue}if(blockedUrls.has(i.src)){blocked++;continue}if(i.complete&&/^https:/.test(i.src))broken++}
   Object.assign(one,{opened:active,panelVisible:m.panelVisible,markerShown:m.markerShown,panelEmpty:m.panelEmpty,loadingStuck:m.loading,overflowPx:m.overflowPx,
    brokenImages:broken,imagesBlocked:blocked,imagesLoaded:loaded,buttons:m.buttons,unnamedButtons:m.unnamed,dependencyBlocked:dep-dep0});
   obs.views.push(one);if(active)opened.push(v.id);
  }
  if(behind)obs.views=views.map(v=>({id:v.id,reachable:false}));
  // Settings: open, then close with Escape or the app's listed close button. Nothing is typed or saved.
  const S={present:false,opened:false,closed:false,closedBy:null};
  const settingsOpen=()=>page.evaluate(root=>{const vis=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
   if([...document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open]')].some(vis))return true;
   const r=document.querySelector(root);return !!r&&[...r.children].some(vis)},app.settingsRoot).catch(()=>false);
  const sb=page.locator(app.settingsButton).first();
  if(!behind&&await sb.count().catch(()=>0)&&await sb.isVisible().catch(()=>false)){
   S.present=true;
   let clicked=true;try{await sb.click({timeout:timeouts.click})}catch(_){clicked=false}
   for(let i=0;clicked&&i<12&&!S.opened;i++){S.opened=await settingsOpen();if(!S.opened)await page.waitForTimeout(250)}
   if(S.opened){
    await page.keyboard.press('Escape');await page.waitForTimeout(500);
    if(!(await settingsOpen())){S.closed=true;S.closedBy='escape'}
    else if(app.settingsClose){
     const x=page.locator(app.settingsClose).first();
     if(await x.count()&&await x.isVisible().catch(()=>false))await x.click({timeout:timeouts.click}).catch(()=>{});
     await page.waitForTimeout(500);
     if(!(await settingsOpen())){S.closed=true;S.closedBy='close_button'}
    }
   }
  }
  obs.settings=S;
  // Back: after the last view, the browser Back must make the view before it active again
  // (by the app's own markers; Listening Mirror: history state, Friends: the hash).
  const last=obs.views.filter(v=>v.reachable);
  if(behind||last.length<2||!last[last.length-1].opened||!last[last.length-2].opened)obs.back={tested:false};
  else{
   const prev=last[last.length-2].id;
   await page.goBack({timeout:timeouts.click}).catch(()=>{});
   let back=false;const until=Date.now()+timeouts.click;
   while(Date.now()<until){
    // Leaving the app (e.g. back to a blank page) is not a return to the previous view.
    back=page.url().startsWith(new URL(start).origin)&&await isActive(prev);
    if(back)break;await page.waitForTimeout(200);
   }
   obs.back={tested:true,returned:back};
  }
  return await finish();
 }catch(_){
  // The requests issued before the crash are still checked against the policy.
  if(tracker){try{obs.network.undecided=tracker.undecided();obs.network.evaluated=true}catch(__){}}
  return {...obs,inspectorError:'inspector_exception'};
 }
 finally{try{await browser.close()}catch(_){}}
}
/* Run every target on both viewports; a failing run is repeated once in a fresh context
 * and only a failure seen twice, for the same reason, is reported as a failure. The
 * deployed version is read before (given) and after (recheck) the target's browser runs;
 * the report's sources record what was proven about the inspected version. */
async function runInspection({chromium,devices,targets=['concerts','friends'],views,transport=liveTransport,timeouts=DEFAULT_TIMEOUTS,
 deployment={},recheckDeployment=null,provenance={},now=new Date().toISOString(),urls={},sinkPort}){
 const checks=[],sources={};
 for(const target of targets){
  for(const viewport of VIEWPORTS){
   const go=()=>inspectOnce({chromium,devices,target,viewport,views:views[target]||[],transport,timeouts,url:urls[target],sinkPort});
   const first=judgeRun(await go());
   const second=first.some(c=>c.status==='fail')?judgeRun(await go()):null;
   checks.push(...confirm(first,second));
  }
  const before=deployment[target]||{};
  let after=null;if(recheckDeployment){try{after=await recheckDeployment(target)}catch(_){after=null}}
  const P=provenance[target]||{};
  const d={...before,before,after,latestMainSha:P.latestMainSha||null,inventorySha:P.inventorySha||null,inventorySource:P.inventorySource||'none'};
  const c=judgeDeployment(target,d);checks.push(c);
  const e=c.evidence,proven=e.deployedSha!==null&&e.deployedShaAfter!==null;
  sources[target]={repository:TARGETS[target].repository,url:TARGETS[target].origin+TARGETS[target].base,
   latestMainSha:e.latestMainSha,checkoutProven:e.latestMainSha!==null,inventorySha:e.inventorySha,inventorySource:e.inventorySha===null?'none':e.inventorySource,
   deployedSha:e.deployedSha,deployedShaAfter:e.deployedShaAfter,deployedProven:proven,
   deploymentStable:proven?e.deployedSha===e.deployedShaAfter:null,deploymentPending:e.deploymentPending,contentMatchesMain:e.contentMatchesMain,
   // The inspected version is known only if the deployment was proven, did not change, had no
   // newer deployment in progress, and the live content did not contradict it.
   inspectedSha:proven&&e.deployedSha===e.deployedShaAfter&&e.deploymentPending===false&&e.contentMatchesMain!==false?e.deployedSha:null};
 }
 const report=buildReport({generatedAt:new Date(Date.parse(now)).toISOString(),sources,checks});
 validateReport(report);
 return report;
}
// ---------- the deployed version (proof) vs the latest main ----------
const blobSha=buf=>crypto.createHash('sha1').update(Buffer.concat([Buffer.from('blob '+buf.length+'\0'),buf])).digest('hex');
async function getJson(fetcher,url,token){
 const r=await fetcher(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),
  headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'paperworld-luna-inspector',...(token?{Authorization:'Bearer '+token}:{})}});
 if(!r||!r.ok)throw Error('http_'+(r&&r.status));
 return r.json();
}
const SETTLED=new Set(['success','failure','error','inactive']);
/* The deployed version, proven only by GitHub: the newest github-pages deployment whose
 * latest status is success. A NEWER deployment that has not settled yet (queued, pending,
 * in progress) means the version may change under the Inspector: reported as pending. */
async function deployedVersion({fetcher,target,token}){
 const t=TARGETS[target];const out={deployedSha:null,deployedSource:'none',pending:null};
 try{
  const deps=await getJson(fetcher,`${API}/repos/${t.repository}/deployments?environment=github-pages&per_page=5`,token);
  if(!Array.isArray(deps))throw Error('invalid');
  let pending=false;
  for(const d of deps.slice(0,5)){
   if(!d||!Number.isSafeInteger(d.id)||!/^[0-9a-f]{40}$/.test(d.sha||''))continue;
   const st=await getJson(fetcher,`${API}/repos/${t.repository}/deployments/${d.id}/statuses?per_page=1`,token);
   const state=Array.isArray(st)&&st[0]&&typeof st[0].state==='string'?st[0].state:'pending';
   if(state==='success'){out.deployedSha=d.sha;out.deployedSource='deployments_api';out.pending=pending;break}
   if(!SETTLED.has(state))pending=true;
  }
  if(!out.deployedSha)out.why='no_successful_deployment';
 }catch(_){out.why='deployments_unreadable'}
 return out;
}
/* The live files compared with the latest main checkout (reported; proves no commit by itself). */
async function liveContent({fetcher,target,dir,git=gitRunner}){
 const t=TARGETS[target];
 try{
  let same=true,n=0;
  for(const f of ['index.html','js/app.js']){
   const decision=decide({method:'GET',url:t.origin+t.base+f,resourceType:'fetch',target});if(!decision.allow)throw Error('policy');
   const r=await fetcher(t.origin+t.base+f,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});
   if(!r||!r.ok)throw Error('http');
   const live=blobSha(Buffer.from(await r.arrayBuffer()));
   const main=git(dir,['rev-parse','HEAD:'+f]);n++;if(live!==main)same=false;
  }
  return {contentMatchesMain:same,filesCompared:n};
 }catch(_){return {contentMatchesMain:null,filesCompared:0}}
}
// Before the browser runs: the deployed version and the live content.
async function deploymentInfo({fetcher,target,token,dir,git=gitRunner,latestMainSha}){
 const v=await deployedVersion({fetcher,target,token});
 const c=latestMainSha?await liveContent({fetcher,target,dir,git}):{contentMatchesMain:null,filesCompared:0};
 const out={latestMainSha:latestMainSha||null,...v,...c};
 if(!out.why&&!latestMainSha)out.why='checkout_unproven';
 return out;
}
function summaryMarkdown(rep){
 const s=rep.summary;
 return ['## Luna app inspection','',`pass ${s.pass} · fail ${s.fail} · not_tested ${s.not_tested} · blocked ${s.blocked} · inspector_error ${s.inspector_error}`,'',
  ...Object.entries(rep.sources).map(([k,x])=>`- ${k}: inspected version ${x.inspectedSha?x.inspectedSha.slice(0,12):'unknown (not proven, or changed during the inspection)'}`),'',
  '| check | status | reason |','| --- | --- | --- |',...rep.checks.map(c=>`| ${c.id} | ${c.status} | ${c.reason} |`),''].join('\n');
}
function args(argv){const o={};for(let i=0;i<argv.length;i+=2){const k=argv[i],v=argv[i+1];if(!/^--[a-z-]+$/.test(k||'')||v===undefined)throw Error('bad_args');o[k.slice(2)]=v}return o}
async function main(argv,{log=console.log,err=console.error,fetcher=globalThis.fetch,token=process.env.GITHUB_TOKEN||'',git=gitRunner,playwright}={}){
 let o;try{o=args(argv)}catch(_){err('usage: luna-inspector.cjs --concerts <dir> --friends <dir> --out <file> [--summary <file>]');return 2}
 if(!o.concerts||!o.friends||!o.out){err('usage: --concerts, --friends and --out are required');return 2}
 const repos={concerts:TARGETS.concerts.repository,friends:TARGETS.friends.repository},dirs={concerts:o.concerts,friends:o.friends},shas={};
 for(const k of Object.keys(dirs)){let sha=null;try{sha=git(dirs[k],['rev-parse','HEAD'])}catch(_){}
  shas[k]=sha&&/^[0-9a-f]{40}$/.test(sha)&&!verifyCheckout({dir:dirs[k],repository:repos[k],sha},git)?sha:null}
 // The views come from an inventory: of these proven checkouts if possible, else the stored one.
 let inv=null,invSource='none';
 if(shas.concerts&&shas.friends){try{const c=buildInventory({concerts:{dir:dirs.concerts,sha:shas.concerts},friends:{dir:dirs.friends,sha:shas.friends}});if(c.complete){inv=c;invSource='checkout'}}catch(_){}}
 if(!inv){try{const s=JSON.parse(fs.readFileSync(STORED,'utf8'));if(s.complete){inv=s;invSource='stored'}}catch(_){}}
 const provenance={};
 for(const k of Object.keys(dirs)){const sha=inv&&inv[k]&&/^[0-9a-f]{40}$/.test(inv[k].sha||'')?inv[k].sha:null;
  provenance[k]={latestMainSha:shas[k],inventorySha:sha,inventorySource:sha?invSource:'none'}}
 const deployment={};
 for(const k of Object.keys(dirs))deployment[k]=await deploymentInfo({fetcher,target:k,token,dir:dirs[k],git,latestMainSha:shas[k]});
 const pw=playwright||require('playwright');
 const rep=await runInspection({chromium:pw.chromium,devices:pw.devices,views:{concerts:viewsFor(inv,'concerts'),friends:viewsFor(inv,'friends')},
  deployment,recheckDeployment:target=>deployedVersion({fetcher,target,token}),provenance});
 fs.writeFileSync(o.out,JSON.stringify(rep,null,1)+'\n');
 if(o.summary)fs.appendFileSync(o.summary,summaryMarkdown(rep));
 log(`inspection: pass ${rep.summary.pass}, fail ${rep.summary.fail}, not_tested ${rep.summary.not_tested}, blocked ${rep.summary.blocked}, inspector_error ${rep.summary.inspector_error}`);
 return 0;
}
if(require.main===module)main(process.argv.slice(2)).then(c=>{process.exitCode=c},e=>{console.error('inspection_failed: '+String(e&&e.message||'error').replace(/[^a-z0-9_:.-]/gi,'_').slice(0,80));process.exitCode=2});
module.exports={inspectOnce,runInspection,deploymentInfo,deployedVersion,liveContent,viewsFor,liveTransport,launchArgs,trackRequests,summaryMarkdown,blobSha,main,DEPENDENCY_TYPES};
