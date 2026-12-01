#!/usr/bin/env node
'use strict';
/* Luna 2.0, L3 — Production Application Inspector (read-only; no AI).
 *   node scripts/luna-inspector.cjs --concerts <checkout> --friends <checkout> --out <report.json> [--summary <file>]
 * Opens the LIVE Listening Mirror and Friends Edition in a clean Chromium context
 * (no credentials, no storage, no permissions; service workers blocked) on a
 * Pixel 7 and a 1280x800 desktop, and checks: load, every tab/view, Settings
 * (open and close only, never save), Back, loading states, overflow, broken
 * images, console and page errors, and an inventory of visible buttons (counts).
 * Safety, before anything leaves the browser:
 *  - EVERY request is decided by the network policy (inspector-policy.cjs:
 *    exact host + path + method + resource type); a denied request is aborted
 *    before it is sent; each redirect hop is decided again;
 *  - WebSockets are answered locally and closed (never connected);
 *  - service worker registration is refused; popups are closed; dialogs dismissed;
 *  - the only clicks are the listed read-only ones (tab buttons, the Settings
 *    button, Escape or the Settings close button); nothing is typed or saved.
 * Output: a JSON report of the shared Luna contract (counts and codes only; no
 * screenshot, no page text, no console text). A failure counts only when a second
 * fresh run confirms it. The deployed commit is proven only by a successful GitHub
 * Pages deployment record; otherwise it is reported as unknown. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {decide,TARGETS}=require('../server/project-knowledge/inspector-policy.cjs');
const {judgeRun,confirm,judgeDeployment,buildReport,VIEWPORTS}=require('../server/project-knowledge/inspector-checks.cjs');
const {validateReport}=require('../server/project-knowledge/luna-report-contract.cjs');
const {buildInventory}=require('../server/project-knowledge/listening-inventory.cjs');
const {verifyCheckout,gitRunner}=require('./listening-inventory.cjs');
const STORED=path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json');
const API='https://api.github.com';
const READ_ONLY_CLOSE=Object.freeze(['#set-close']);// the Settings "Done" button (closes, saves nothing)
const SETTINGS_BUTTONS=Object.freeze(['#btn-settings','#settings-button']);
const LOADING='.sk,.skeleton,.loading,[aria-busy="true"]';
const DEFAULT_TIMEOUTS=Object.freeze({navigation:30000,settle:1500,view:8000,click:4000});
// The views to visit, from the L1 inventory of the app (panels for Listening Mirror, nav for Friends).
function viewsFor(inv,target){
 const r=inv&&inv[target];const ids=r&&Array.isArray(r.views)?r.views.map(v=>v.id):[];
 const nav=ids.filter(i=>/^nav-[a-z]{2,20}$/.test(i)).map(i=>i.slice(4));
 return nav.map(n=>({id:n,nav:'#nav-'+n,panel:ids.includes('panel-'+n)?'#panel-'+n:null}));
}
// The real network: ONE request to ONE url the policy already allowed, never following
// redirects itself (the Inspector decides every hop). Returns {status, headers, body}.
async function liveTransport(route,url){
 const r=await route.fetch({url,maxRedirects:0,timeout:20000});
 return {status:r.status(),headers:r.headers(),body:await r.body()};
}
const MAX_HOPS=5;
async function inspectOnce({chromium,devices,target,viewport,views,transport=liveTransport,timeouts=DEFAULT_TIMEOUTS,url}){
 const t=TARGETS[target];const start=url||t.origin+t.base;
 const obs={target,viewport,views:[],network:{allowed:0,blocked:[]},errors:{page:0,console:0,consoleFromBlocked:0},popupsClosed:0};
 let browser;
 try{browser=await chromium.launch()}catch(_){return {...obs,inspectorError:'browser_unavailable'}}
 try{
  const device=viewport==='mobile'?devices['Pixel 7']:{viewport:{width:1280,height:800},deviceScaleFactor:1,isMobile:false,hasTouch:false};
  const ctx=await browser.newContext({...device,serviceWorkers:'block',acceptDownloads:false,permissions:[],locale:'en-US',timezoneId:'Europe/Amsterdam'});
  const blockedUrls=new Set(),decided=new Set();
  const block=(reason,u)=>{obs.network.blocked.push({reason});if(u){blockedUrls.add(u);decided.add(u)}};
  // 1. Every request: the policy first; a denied request never reaches the transport.
  await ctx.route('**/*',async route=>{
   const req=route.request();
   const d=decide({method:req.method(),url:req.url(),resourceType:req.resourceType(),target,isRedirect:!!req.redirectedFrom()});
   if(!d.allow){block(d.reason,req.url());return route.abort('blockedbyclient')}
   obs.network.allowed++;decided.add(req.url());
   try{
    // Redirects are followed HERE, each hop decided by the policy; the browser only ever
    // receives a final, non-redirect response (a 3xx given to the browser would be
    // followed by it outside this handler).
    let u=req.url();
    for(let hop=0;;hop++){
     const r=await transport(route,u);
     if(r.status>=300&&r.status<400){
      const loc=r.headers&&r.headers.location;const next=loc?new URL(loc,u).toString():'';
      const d2=next?decide({method:'GET',url:next,resourceType:req.resourceType(),target,isRedirect:true}):{allow:false};
      if(!next||!d2.allow||hop>=MAX_HOPS){block('redirect_not_allowed',req.url());return route.abort('blockedbyclient')}
      obs.network.allowed++;u=next;continue;
     }
     const headers={...(r.headers||{})};delete headers.location;
     return route.fulfill({status:r.status,headers,body:r.body});
    }
   }catch(_){try{await route.abort('failed')}catch(__){}}
  });
  // 2. WebSockets: answered here and closed; never connected to any server.
  if(typeof ctx.routeWebSocket==='function')await ctx.routeWebSocket(/.*/,ws=>{block('websocket','');ws.close()});
  // 3. Service workers: blocked by the context, and registration refused in the page.
  await ctx.addInitScript(()=>{try{const sw=navigator.serviceWorker;if(sw)Object.defineProperty(sw,'register',{configurable:false,
   value:()=>{window.__lunaSw=(window.__lunaSw||0)+1;return Promise.reject(new DOMException('blocked by the inspector','SecurityError'))}})}catch(_){}
   try{if(typeof window.WebSocket==='function'){const W=window.WebSocket;window.WebSocket=function(){window.__lunaWs=(window.__lunaWs||0)+1;throw new DOMException('blocked by the inspector','SecurityError')};window.WebSocket.prototype=W.prototype}}catch(_){}});
  // Bypass detector: every http(s) request the browser issues must have been decided
  // by the policy above; anything else is a hole in the Inspector (reported, never hidden).
  const issued=[];
  ctx.on('request',r=>{const u=r.url();if(/^https?:/.test(u))issued.push(u)});
  const page=await ctx.newPage();
  ctx.on('page',p=>{if(p!==page){obs.popupsClosed++;p.close().catch(()=>{})}});
  page.on('dialog',d=>d.dismiss().catch(()=>{}));
  page.on('pageerror',()=>{obs.errors.page++});
  page.on('console',m=>{if(m.type()!=='error')return;
   const loc=(m.location&&m.location().url)||'';
   if(/^Failed to load resource/.test(m.text())&&blockedUrls.has(loc))obs.errors.consoleFromBlocked++;else obs.errors.console++});
  // Load.
  const t0=Date.now();
  try{const r=await page.goto(start,{waitUntil:'domcontentloaded',timeout:timeouts.navigation});obs.load={status:r?r.status():0,ms:Date.now()-t0}}
  catch(e){obs.load={error:/timeout/i.test(String(e&&e.message))?'timeout':'unreachable'};return obs}
  await page.waitForLoadState('load',{timeout:timeouts.navigation}).catch(()=>{});
  await page.waitForTimeout(timeouts.settle);
  const signature=()=>page.evaluate(()=>{const vis=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
   return [...document.querySelectorAll('[id^="panel-"]')].filter(vis).map(e=>e.id).join(',')+'|'+location.hash+'|'+
    [...document.querySelectorAll('[aria-current="page"],[aria-selected="true"],[aria-pressed="true"],.is-active,.active')].filter(vis).map(e=>e.id||e.className).join(',')});
  const measure=panel=>page.evaluate(({panel,loading})=>{
   const vis=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
   const root=panel?document.querySelector(panel):document.body;
   const text=(root&&root.innerText||'').trim(),media=root?root.querySelectorAll('img,canvas,svg,video,picture').length:0;
   const imgs=root?[...root.querySelectorAll('img')].filter(vis):[];
   const btns=[...document.querySelectorAll('button,[role="button"],a[href]')].filter(vis);
   return {panelVisible:vis(root),panelEmpty:vis(root)&&text.length===0&&media===0,
    loading:root?[...root.querySelectorAll(loading)].some(vis):false,
    overflowPx:Math.max(0,document.documentElement.scrollWidth-window.innerWidth),
    images:imgs.map(i=>({src:i.currentSrc||i.src||'',complete:i.complete,w:i.naturalWidth})),
    buttons:btns.length,unnamed:btns.filter(b=>!((b.getAttribute('aria-label')||b.getAttribute('title')||b.innerText||'').trim())).length};
  },{panel,loading:LOADING});
  // Views (tab buttons only).
  const sigs=[];
  for(const v of views){
   const one={id:v.id,hasPanel:!!v.panel,reachable:false};
   try{await page.locator(v.nav).first().click({timeout:timeouts.click});one.reachable=true}catch(_){obs.views.push(one);continue}
   let m=await measure(v.panel);const until=Date.now()+timeouts.view;
   while((m.loading||(v.panel&&!m.panelVisible))&&Date.now()<until){await page.waitForTimeout(250);m=await measure(v.panel)}
   let broken=0,blocked=0,loaded=0;
   for(const i of m.images){if(i.w>0){loaded++;continue}if(blockedUrls.has(i.src)){blocked++;continue}if(i.complete&&/^https:/.test(i.src))broken++}
   Object.assign(one,{panelVisible:m.panelVisible,panelEmpty:m.panelEmpty,loadingStuck:m.loading,overflowPx:m.overflowPx,
    brokenImages:broken,imagesBlocked:blocked,imagesLoaded:loaded,buttons:m.buttons,unnamedButtons:m.unnamed});
   obs.views.push(one);sigs.push(await signature());
  }
  // Settings: open, then close with Escape or the listed close button. Nothing is typed or saved.
  const S={present:false,opened:false,closed:false,closedBy:null};
  const open=()=>page.evaluate(()=>{const vis=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
   return [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open]')].some(vis)||
    ['settings-modal-root','dialog-root'].some(id=>{const r=document.getElementById(id);return !!r&&[...r.children].some(vis)})});
  for(const sel of SETTINGS_BUTTONS){
   const b=page.locator(sel).first();
   if(!(await b.count())||!(await b.isVisible().catch(()=>false)))continue;
   S.present=true;
   try{await b.click({timeout:timeouts.click})}catch(_){break}
   for(let i=0;i<12&&!S.opened;i++){S.opened=await open();if(!S.opened)await page.waitForTimeout(250)}
   if(!S.opened)break;
   await page.keyboard.press('Escape');await page.waitForTimeout(500);
   if(!(await open())){S.closed=true;S.closedBy='escape';break}
   for(const c of READ_ONLY_CLOSE){const x=page.locator(c).first();if(await x.count()&&await x.isVisible().catch(()=>false)){await x.click({timeout:timeouts.click}).catch(()=>{});break}}
   await page.waitForTimeout(500);
   if(!(await open())){S.closed=true;S.closedBy='close_button'}
   break;
  }
  obs.settings=S;
  // Back: after the last view, the browser Back must show the view before it.
  const reached=obs.views.filter(v=>v.reachable);
  if(reached.length<2)obs.back={tested:false};
  else{
   const prev=sigs[sigs.length-2],last=sigs[sigs.length-1];
   if(prev===last)obs.back={tested:true,distinguishable:false};
   else{
    await page.goBack({timeout:timeouts.click}).catch(()=>{});await page.waitForTimeout(800);
    // Leaving the app (e.g. back to a blank page) is not a return to the previous view.
    const now=page.url().startsWith(new URL(start).origin)?await signature().catch(()=>''):'';
    obs.back={tested:true,distinguishable:true,returned:now===prev};
   }
  }
  const counts=await page.evaluate(()=>({sw:window.__lunaSw||0,ws:window.__lunaWs||0})).catch(()=>({sw:0,ws:0}));
  obs.network.undecided=issued.filter(u=>!decided.has(u)).length;
  for(let i=0;i<counts.sw;i++)block('service_worker','');
  for(let i=0;i<counts.ws;i++)block('websocket','');
  return obs;
 }catch(_){return {...obs,inspectorError:'inspector_exception'}}
 finally{try{await browser.close()}catch(_){}}
}
/* Run every target on both viewports; a failing run is repeated once in a fresh
 * context and only a failure seen twice is reported as a failure. */
async function runInspection({chromium,devices,targets=['concerts','friends'],views,transport=liveTransport,timeouts=DEFAULT_TIMEOUTS,deployment={},sources={},now=new Date().toISOString(),urls={}}){
 const checks=[];
 for(const target of targets){
  for(const viewport of VIEWPORTS){
   const go=()=>inspectOnce({chromium,devices,target,viewport,views:views[target]||[],transport,timeouts,url:urls[target]});
   const first=judgeRun(await go());
   const second=first.some(c=>c.status==='fail')?judgeRun(await go()):null;
   checks.push(...confirm(first,second));
  }
  checks.push(judgeDeployment(target,deployment[target]));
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
async function deploymentInfo({fetcher,target,token,dir,git=gitRunner,latestMainSha}){
 const t=TARGETS[target];const out={latestMainSha:latestMainSha||null,deployedSha:null,deployedSource:'none',contentMatchesMain:null,filesCompared:0};
 if(!latestMainSha)return {...out,why:'checkout_unproven'};
 // a. Proof: the newest GitHub Pages deployment whose latest status is success.
 try{
  const deps=await getJson(fetcher,`${API}/repos/${t.repository}/deployments?environment=github-pages&per_page=5`,token);
  if(!Array.isArray(deps))throw Error('invalid');
  for(const d of deps.slice(0,5)){
   if(!d||!Number.isSafeInteger(d.id)||!/^[0-9a-f]{40}$/.test(d.sha||''))continue;
   const st=await getJson(fetcher,`${API}/repos/${t.repository}/deployments/${d.id}/statuses?per_page=1`,token);
   if(Array.isArray(st)&&st[0]&&st[0].state==='success'){out.deployedSha=d.sha;out.deployedSource='deployments_api';break}
  }
  if(!out.deployedSha)out.why='no_successful_deployment';
 }catch(_){out.why='deployments_unreadable'}
 // b. Content: the live files compared with the latest main (reported; proves no commit by itself).
 try{
  let same=true,n=0;
  for(const f of ['index.html','js/app.js']){
   const decision=decide({method:'GET',url:t.origin+t.base+f,resourceType:'fetch',target});if(!decision.allow)throw Error('policy');
   const r=await fetcher(t.origin+t.base+f,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});
   if(!r||!r.ok)throw Error('http');
   const live=blobSha(Buffer.from(await r.arrayBuffer()));
   const main=git(dir,['rev-parse','HEAD:'+f]);n++;if(live!==main)same=false;
  }
  out.contentMatchesMain=same;out.filesCompared=n;
 }catch(_){out.contentMatchesMain=null;out.filesCompared=0;if(!out.why&&out.deployedSource==='none')out.why='content_not_compared'}
 return out;
}
function summaryMarkdown(rep){
 const s=rep.summary;
 return ['## Luna app inspection','',`pass ${s.pass} · fail ${s.fail} · not_tested ${s.not_tested} · blocked ${s.blocked} · inspector_error ${s.inspector_error}`,'',
  '| check | status | reason |','| --- | --- | --- |',...rep.checks.map(c=>`| ${c.id} | ${c.status} | ${c.reason} |`),''].join('\n');
}
function args(argv){const o={};for(let i=0;i<argv.length;i+=2){const k=argv[i],v=argv[i+1];if(!/^--[a-z-]+$/.test(k||'')||v===undefined)throw Error('bad_args');o[k.slice(2)]=v}return o}
async function main(argv,{log=console.log,err=console.error,fetcher=globalThis.fetch,token=process.env.GITHUB_TOKEN||'',git=gitRunner,playwright}={}){
 let o;try{o=args(argv)}catch(_){err('usage: luna-inspector.cjs --concerts <dir> --friends <dir> --out <file> [--summary <file>]');return 2}
 if(!o.concerts||!o.friends||!o.out){err('usage: --concerts, --friends and --out are required');return 2}
 const repos={concerts:'mr-tanq/concerts',friends:'mr-tanq/listening-mirror-friends'},dirs={concerts:o.concerts,friends:o.friends},shas={};
 for(const k of Object.keys(dirs)){let sha=null;try{sha=git(dirs[k],['rev-parse','HEAD'])}catch(_){}
  shas[k]=sha&&/^[0-9a-f]{40}$/.test(sha)&&!verifyCheckout({dir:dirs[k],repository:repos[k],sha},git)?sha:null}
 let inv=null;
 if(shas.concerts&&shas.friends){try{const c=buildInventory({concerts:{dir:dirs.concerts,sha:shas.concerts},friends:{dir:dirs.friends,sha:shas.friends}});if(c.complete)inv=c}catch(_){}}
 if(!inv){try{const s=JSON.parse(fs.readFileSync(STORED,'utf8'));if(s.complete)inv=s}catch(_){}}
 const deployment={};
 for(const k of Object.keys(dirs))deployment[k]=await deploymentInfo({fetcher,target:k,token,dir:dirs[k],git,latestMainSha:shas[k]});
 const pw=playwright||require('playwright');
 const rep=await runInspection({chromium:pw.chromium,devices:pw.devices,views:{concerts:viewsFor(inv,'concerts'),friends:viewsFor(inv,'friends')},deployment,
  sources:Object.fromEntries(Object.keys(dirs).map(k=>[k,{repository:repos[k],url:TARGETS[k].origin+TARGETS[k].base,latestMainSha:shas[k],
   deployedSha:deployment[k].deployedSha,deployedProven:deployment[k].deployedSource==='deployments_api'}]))});
 fs.writeFileSync(o.out,JSON.stringify(rep,null,1)+'\n');
 if(o.summary)fs.appendFileSync(o.summary,summaryMarkdown(rep));
 log(`inspection: pass ${rep.summary.pass}, fail ${rep.summary.fail}, not_tested ${rep.summary.not_tested}, blocked ${rep.summary.blocked}, inspector_error ${rep.summary.inspector_error}`);
 return 0;
}
if(require.main===module)main(process.argv.slice(2)).then(c=>{process.exitCode=c},e=>{console.error('inspection_failed: '+String(e&&e.message||'error').replace(/[^a-z0-9_:.-]/gi,'_').slice(0,80));process.exitCode=2});
module.exports={inspectOnce,runInspection,deploymentInfo,viewsFor,liveTransport,summaryMarkdown,blobSha,main};
