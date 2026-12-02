#!/usr/bin/env node
'use strict';
/* Luna 2.0, L7 — Sandbox Inspector (runner + CLI). No AI, no cost, no production access.
 * Runs the REAL code of Listening Mirror (mr-tanq/concerts) and Friends Edition
 * (mr-tanq/listening-mirror-friends), from local checkouts, against SYNTHETIC fixtures, in
 * isolated Playwright browser contexts on mobile (Pixel 7) and desktop (1280x800).
 *  - Network: DEFAULT DENY. Every request is decided by sandbox-policy.cjs and answered here
 *    (route.fulfill) or aborted. Nothing is ever forwarded: this file never calls
 *    route.continue or route.fetch. As a second wall the browser is launched with a closed
 *    proxy and no DNS (luna-inspector launchArgs), and a request the route never saw makes the
 *    attempt a harness_error (policy_bypass_detected).
 *  - Data: data/*.json comes from fixtures only (the checkout's data/ is never read).
 *    Listening Mirror's GitHub writes go to an in-memory fake repository (sandbox-github.cjs);
 *    the only token the browser ever holds is the synthetic one in the fixtures.
 *  - Storage: every attempt gets a fresh browser context (fresh localStorage), seeded only with
 *    synthetic state; nothing is shared with any real profile.
 *  - Clock: fixed (sandbox-fixtures SANDBOX_NOW), timezone Europe/Amsterdam, locale en-GB.
 *  - Verdicts (sandbox-report.cjs): app_failure only when a second fresh attempt fails the same
 *    step with the same code; fixture_failure / blocked / unsupported / harness_error are kept
 *    apart from it. It never fixes, files or assigns anything.
 * Usage:
 *  node scripts/luna-sandbox.cjs --out <report.json> [--concerts <checkout>] [--friends <checkout>]
 *    [--evidence-dir <dir>] [--summary <file.md>] [--scenario <id>] [--viewport mobile|desktop] */
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const crypto=require('node:crypto');
const F=require('../server/project-knowledge/sandbox-fixtures.cjs');
const P=require('../server/project-knowledge/sandbox-policy.cjs');
const R=require('../server/project-knowledge/sandbox-report.cjs');
const {createFakeGithub}=require('../server/project-knowledge/sandbox-github.cjs');
const {SCENARIOS}=require('./luna-sandbox-scenarios.cjs');
const {launchArgs}=require('./luna-inspector.cjs');
const {verifyCheckout}=require('./listening-inventory.cjs');

const STEP_TIMEOUT=8000,SCENARIO_TIMEOUT=120000;
const PNG_1X1=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml',
 '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2','.txt':'text/plain'};
const CORS={'access-control-allow-origin':P.SANDBOX_ORIGIN,'access-control-allow-headers':'authorization, content-type, accept, x-github-api-version',
 'access-control-allow-methods':'GET, POST, PATCH, PUT, OPTIONS','access-control-expose-headers':'etag'};

/* Request-level proof that the route decided everything (as L3 trackRequests): each Request the
 * route receives is marked; any other http(s) Request the browser issued is undecided (a possible
 * bypass) — EXCEPT one Chromium itself refused before sending (mixed content: plain http from the
 * https sandbox page). Those never left the browser; they are counted as denied non_https. */
function trackRequests(ctx){
 const marked=new WeakSet(),refused=new WeakSet(),issued=[];
 ctx.on('request',r=>{issued.push(r)});
 ctx.on('requestfailed',r=>{if((r.failure()||{}).errorText==='mixed-content')refused.add(r)});
 const open=()=>issued.filter(r=>/^https?:/i.test(r.url())&&!marked.has(r));
 return {mark:r=>{marked.add(r)},undecided:()=>open().filter(r=>!refused.has(r)).length,refusedByBrowser:()=>open().filter(r=>refused.has(r))};
}

// ---------- step outcomes ----------
class Fail extends Error{constructor(code){super(code);this.code=code}}
class Absent extends Error{constructor(code){super(code);this.code=code}}
const PW_ERROR=/^(locator|page|frame|elementHandle|browserContext|keyboard|mouse)\.[a-zA-Z]+:/;
function stepOutcome(e){
 if(e instanceof Absent)return {status:'absent',code:e.code};
 if(e instanceof Fail)return {status:'fail',code:e.code};
 if(e&&e.name==='TimeoutError')return {status:'fail',code:'step_timeout'};
 if(e&&e.name==='Error'&&PW_ERROR.test(String(e.message)))return {status:'fail',code:'step_error'};
 return {harness:'harness_exception'};
}

// ---------- the app's own code, from its checkout ----------
/* Only approved code files are served. BOTH the requested path and the REAL path it resolves to
 * (after every symlink) must be approved: a top-level code file or a file under js/ css/ assets/,
 * no segment starting with "." (.git, .env, .npmrc ...), no credential- or config-looking name,
 * an approved static extension, inside the checkout, outside its data/ folder. A symlink that
 * points anywhere else — even inside the checkout — is refused. */
const SERVE_EXT=new Set(['.html','.js','.mjs','.css','.webmanifest','.svg','.png','.jpg','.jpeg','.webp','.ico','.woff2']);
const SENSITIVE_NAME=/(^|[._-])(env|secrets?|credentials?|tokens?|passwords?|id_rsa|id_ed25519|npmrc|netrc|htpasswd|pem|key|p12|pfx|keystore)([._-]|$)/i;
function approvedRel(rel){
 const parts=rel.split(/[\\/]/);
 if(!parts.length||parts.some(p=>!p||p==='.'||p==='..'||p.startsWith('.')))return false;
 if(parts.length===1){if(!P.CODE_FILES.includes(parts[0]))return false}
 else if(!P.CODE_DIRS.includes(parts[0]+'/'))return false;
 const name=parts[parts.length-1];
 return SERVE_EXT.has(path.extname(name).toLowerCase())&&!SENSITIVE_NAME.test(name.replace(/\.[^.]+$/,''));
}
function appFile(root,rel){
 if(!approvedRel(rel))return null;
 let base,real;
 try{base=fs.realpathSync(root);real=fs.realpathSync(path.resolve(base,rel))}catch{return null}
 const realRel=path.relative(base,real);
 if(realRel.startsWith('..')||path.isAbsolute(realRel)||!approvedRel(realRel))return null;
 let st;try{st=fs.statSync(real)}catch{return null}
 if(!st.isFile()||st.size>8*1024*1024)return null;
 return {body:fs.readFileSync(real),type:TYPES[path.extname(real).toLowerCase()]};
}

function newCounters(){return {app_file:0,fixture:0,fixture_missing:0,mock_github:0,mock_raw:0,stub_font_css:0,stub_image:0,
 denied:0,denied_expected:0,denied_dependencies:0,undecided:0,hosts:new Map()}}
function requestsEvidence(c){
 const denied_hosts=[...c.hosts.values()].sort((a,b)=>b.count-a.count||a.host.localeCompare(b.host)).slice(0,40);
 const {hosts,...rest}=c;return {...rest,denied_hosts};
}

/* One attempt of one scenario on one viewport, in fresh browser contexts. */
async function runAttempt({browser,devices,scenario,viewport,fixtures,appDir,evidenceDir,attempt}){
 const app=scenario.app;
 const counters=newCounters();
 const fake=createFakeGithub({...fixtures.concerts.github,files:fixtures.concerts.repo,clock:()=>Date.parse(F.SANDBOX_NOW)});
 const data=app==='concerts'?p=>fake.raw(p):p=>Object.hasOwn(fixtures.friends.data,p)?JSON.stringify(fixtures.friends.data[p]):null;
 const errors={page:0,console:0};
 const steps=[];let harnessError=null,stopped=false;
 const contexts=[],trackers=[];
 const device=viewport==='mobile'?devices['Pixel 7']:{viewport:{width:1280,height:800},deviceScaleFactor:1,isMobile:false,hasTouch:false};
 const seeded=scenario.storage==='friends'?{lm_friends_v1:JSON.stringify(fixtures.friends.storage)}:(scenario.storage||{});

 /* A scenario may declare the denials it PROVOKES on purpose (egress probes): {reason, host}.
  * Any other denied request of a dependency type counts against a pass (blocked). */
 const expected=scenario.expectDenied||[];
 function noteDenied(reason,host,type){
  counters.denied++;
  if(expected.some(x=>x.reason===reason&&x.host===host))counters.denied_expected++;
  else if(R.DEPENDENCY_TYPES.includes(type))counters.denied_dependencies++;
  const k=host+'|'+reason;const h=counters.hosts.get(k)||{host:String(host||'').toLowerCase().replace(/[^a-z0-9.-]/g,'').slice(0,120),reason,count:0};
  h.count++;counters.hosts.set(k,h);
 }
 async function handle(route,tracker){
  const req=route.request();tracker.mark(req);
  try{
   const method=req.method();
   const d=P.decide({url:req.url(),method:method==='OPTIONS'&&new URL(req.url()).hostname==='api.github.com'?'GET':method,app});
   const deny=async(reason,host)=>{noteDenied(reason,host,req.resourceType());await route.abort('blockedbyclient')};
   switch(d.action){
    case 'app_file':{const f=appFile(appDir,d.path);if(!f)return deny('app_file_missing',d.host);
     counters.app_file++;return route.fulfill({status:200,headers:{'content-type':f.type,'cache-control':'no-store'},body:f.body})}
    case 'fixture':{const b=data(d.path);if(b===null){counters.fixture_missing++;return route.fulfill({status:404,headers:{'content-type':'text/plain'},body:'not in fixtures'})}
     counters.fixture++;return route.fulfill({status:200,headers:{'content-type':'application/json','cache-control':'no-store'},body:b})}
    case 'mock_github':{counters.mock_github++;
     if(method==='OPTIONS')return route.fulfill({status:204,headers:CORS,body:''});
     const r=fake.handle({method,url:req.url(),headers:await req.allHeaders(),body:req.postData()});
     return route.fulfill({status:r.status,headers:{...r.headers,...CORS},body:r.body})}
    case 'mock_raw':{const b=fake.raw(d.path);if(b===null){counters.fixture_missing++;return route.fulfill({status:404,headers:CORS,body:'404'})}
     counters.mock_raw++;return route.fulfill({status:200,headers:{'content-type':'text/plain; charset=utf-8',...CORS,'access-control-allow-origin':'*'},body:b})}
    case 'stub_font_css':counters.stub_font_css++;return route.fulfill({status:200,headers:{'content-type':'text/css','access-control-allow-origin':'*'},body:''});
    case 'stub_image':counters.stub_image++;return route.fulfill({status:200,headers:{'content-type':'image/png','access-control-allow-origin':'*'},body:PNG_1X1});
    default:return deny(d.reason,d.host);
   }
  }catch(e){
   if(!/Route is already handled|Target .*closed|has been closed/i.test(String(e&&e.message)))harnessError=harnessError||'route_handler_error';
   await route.abort('failed').catch(()=>{});
  }
 }

 async function openContext(storage){
  const ctx=await browser.newContext({...device,serviceWorkers:'block',acceptDownloads:false,permissions:[],
   locale:F.LOCALE,timezoneId:F.TIMEZONE,
   storageState:{cookies:[],origins:Object.keys(storage).length?[{origin:P.SANDBOX_ORIGIN,localStorage:Object.entries(storage).map(([name,value])=>({name,value}))}]:[]}});
  contexts.push(ctx);
  const tracker=trackRequests(ctx);trackers.push(tracker);
  await ctx.route('**/*',route=>handle(route,tracker));
  if(typeof ctx.routeWebSocket==='function')await ctx.routeWebSocket(/.*/,ws=>{noteDenied('websocket',(()=>{try{return new URL(ws.url()).hostname}catch{return ''}})(),'websocket');ws.close().catch(()=>{})});
  await ctx.clock.setFixedTime(new Date(F.SANDBOX_NOW));
  await ctx.addInitScript(()=>{
   const refuse=()=>function(){throw new DOMException('blocked by the sandbox','SecurityError')};
   try{const sw=navigator.serviceWorker;if(sw)Object.defineProperty(sw,'register',{configurable:false,value:()=>Promise.reject(new DOMException('blocked by the sandbox','SecurityError'))})}catch(_){}
   try{if(typeof window.WebSocket==='function'){const W=window.WebSocket,f=refuse();f.prototype=W.prototype;window.WebSocket=f}}catch(_){}
   for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel'])
    try{if(k in window)Object.defineProperty(window,k,{configurable:false,writable:false,value:refuse()})}catch(_){}
  });
  let opened=false;ctx.on('page',p=>{if(opened)p.close().catch(()=>{})});// popups are closed
  const page=await ctx.newPage();opened=true;
  page.on('dialog',d=>d.dismiss().catch(()=>{}));
  page.on('pageerror',()=>{errors.page++});
  page.on('console',m=>{if(m.type()==='error')errors.console++});
  page.setDefaultTimeout(STEP_TIMEOUT);
  await page.goto(P.appUrl(app),{waitUntil:'load',timeout:20000});
  return page;
 }

 // ---------- the scenario API ----------
 let page;
 const poll=async(fn,code)=>{const end=Date.now()+STEP_TIMEOUT;
  for(;;){if(await fn())return;if(Date.now()>end)throw new Fail(code);await page.waitForTimeout(100)}};
 const t={
  get page(){return page},
  async step(id,kind,fn){
   if(stopped){steps.push({id,kind,status:'skipped'});return}
   try{await fn();steps.push({id,kind,status:'pass'})}
   catch(e){const o=stepOutcome(e);stopped=true;
    if(o.harness){harnessError=harnessError||o.harness;steps.push({id,kind,status:'fail',code:o.harness})}
    else steps.push({id,kind,status:o.status,code:o.code})}
  },
  fail:code=>new Fail(code),absent:code=>new Absent(code),
  expect(cond,code){if(!cond)throw new Fail(code)},
  async waitFor(fn,code,arg){try{await page.waitForFunction(fn,arg,{timeout:STEP_TIMEOUT})}catch(e){throw new Fail(code)}},
  waitText:(sel,text,code)=>poll(async()=>(await page.locator(sel).filter({hasText:text}).count())>0,code),
  waitCount:(sel,n,code)=>poll(async()=>(await page.locator(sel).count())===n,code),
  waitWrites:n=>poll(async()=>fake.writes().length>=n,'write_not_committed'),
  async present(sel,code){try{await page.locator(sel).first().waitFor({state:'attached',timeout:3000})}catch{throw new Absent(code)}},
  click:sel=>page.locator(sel+' >> visible=true').first().click(),
  fill:(sel,v)=>page.locator(sel+' >> visible=true').first().fill(v),
  evaluate:(fn,arg)=>page.evaluate(fn,arg),
  reload:()=>page.reload({waitUntil:'load'}),
  repo:p=>fake.read(p),writes:()=>fake.writes(),
  // A second, completely separate browser context (no storage), on the same fake repository.
  async isolatedPage(){const p=await openContext({});return p}
 };

 let shot,shotSha;
 const t0=Date.now();
 try{
  page=await openContext(seeded);
  let timer;
  await Promise.race([scenario.run(t),new Promise((_,rej)=>{timer=setTimeout(()=>rej(Object.assign(Error('scenario_timeout'),{sandbox:'scenario_timeout'})),SCENARIO_TIMEOUT)})])
   .finally(()=>clearTimeout(timer));
 }catch(e){harnessError=harnessError||(e&&e.sandbox)||(steps.length===0?'navigation_failed':'harness_exception')}
 const failed=steps.some(s=>s.status!=='pass'&&s.status!=='skipped')||harnessError;
 let storageKeys=[];
 try{storageKeys=(await page.evaluate(()=>Object.keys(localStorage))).filter(k=>/^[a-z0-9_]{1,60}$/.test(k)).sort().slice(0,30)}catch(_){}
 if(failed&&evidenceDir&&page){
  // Synthetic pages only; still: inputs are masked, and a page whose text or storage looks
  // sensitive (token shapes, e-mail addresses...) is never captured.
  shot=R.screenshotName(scenario.id,viewport,attempt);
  try{
   const text=await page.evaluate(()=>document.body.innerText+' '+JSON.stringify(Object.entries(localStorage).filter(([k])=>k!=='lm_github_config')));
   if(R.SECRETISH.test(text))throw Error('sensitive');
   const buf=await page.screenshot({fullPage:false,mask:[page.locator('input, textarea')],maskColor:'#777'});
   fs.writeFileSync(path.join(evidenceDir,shot),buf);
   shotSha='sha256:'+crypto.createHash('sha256').update(buf).digest('hex');
  }catch(_){shot=undefined;shotSha=undefined}
 }
 // Let late requests reach the route before counting what it never saw.
 try{await page.waitForTimeout(150)}catch(_){}
 counters.undecided=trackers.reduce((n,tr)=>n+tr.undecided(),0);
 for(const tr of trackers)for(const r of tr.refusedByBrowser())noteDenied('non_https',new URL(r.url()).hostname,r.resourceType());
 for(const c of contexts)await c.close().catch(()=>{});
 const writes=fake.writes().slice(0,50).map(w=>({method:w.method,kind:w.kind,paths:w.paths.slice(0,10),
  message:R.safeMessage(w.message)?w.message:R.REDACTED,at:w.at}));
 const ev={harnessError,writes,storageKeys,pageErrors:errors.page,consoleErrors:errors.console,requests:requestsEvidence(counters)};
 if(shot){ev.screenshot=shot;ev.screenshotSha256=shotSha}
 return {attempt:{steps,harnessError,undecided:counters.undecided,fixtureMissing:counters.fixture_missing,deniedDependencies:counters.denied_dependencies},
  evidence:ev,ms:Date.now()-t0};
}

/* One scenario on one viewport: a first attempt and, for a candidate app failure, a second one. */
async function runScenario(o){
 const {scenario,viewport,meta}=o;
 const first=await runAttempt({...o,attempt:1});
 const c1=R.classifyAttempt(first.attempt);
 let second=null,c2=null;
 if(c1.status==='app_failure'){second=await runAttempt({...o,attempt:2});c2=R.classifyAttempt(second.attempt)}
 const {candidate,...verdict}=R.confirmScenario(c1,c2);
 const base=meta.base(scenario,viewport);
 const evidence={...base,...first.evidence};
 // The second attempt keeps its OWN recorded steps: the report contract re-derives the verdict.
 if(second)evidence.second={...base,...second.evidence,steps:second.attempt.steps};
 const out={app:scenario.app,scenario:scenario.id,viewport,areas:[...scenario.areas],steps:first.attempt.steps,evidence,...verdict};
 for(const k of Object.keys(out))if(out[k]===undefined)delete out[k];
 return out;
}

/* A scenario that is not run at all: invalid fixtures (fixture_failure) or an unproven checkout
 * (harness_error checkout_unproven: without a verified commit and a clean checkout no result of
 * that app may count). No browser is used for it. */
function notRun(scenario,viewport,meta,kind,code){
 const steps=kind==='fixture'?[{id:'fixtures_valid',kind:'fixture',status:'fail',code}]:[];
 const verdict=kind==='fixture'?{status:'fixture_failure',step:'fixtures_valid',code}:{status:'harness_error',code};
 return {app:scenario.app,scenario:scenario.id,viewport,areas:[...scenario.areas],...verdict,attempts:1,steps,
  evidence:{...meta.base(scenario,viewport),harnessError:kind==='fixture'?null:code,
   requests:requestsEvidence(newCounters()),writes:[],storageKeys:[],pageErrors:0,consoleErrors:0}};
}

function checkoutSource(app,dir,verify=verifyCheckout){
 const repository=P.APPS[app].repository;
 let sha=null;
 try{sha=execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()}catch(_){}
 const proven=!!sha&&/^[0-9a-f]{40}$/.test(sha)&&verify({dir,repository,sha})===null;
 return {repository,commit:proven?sha:null,checkoutProven:proven};
}

/* The evidence folder may hold exactly the screenshots the report names, each a PNG with the
 * recorded hash: nothing else is uploaded as an artifact. */
function verifyEvidenceDir(report,dir){
 const want=new Map();
 for(const x of report.results)for(const e of [x.evidence,x.evidence.second].filter(Boolean))if(e.screenshot)want.set(e.screenshot,e.screenshotSha256);
 const have=fs.readdirSync(dir);
 if(have.length!==want.size||have.some(f=>!want.has(f)))throw Error('evidence_dir_mismatch');
 for(const [f,sha] of want){
  const p=path.join(dir,f),st=fs.lstatSync(p);
  if(!st.isFile()||st.size>4*1024*1024)throw Error('evidence_file_invalid');
  const b=fs.readFileSync(p);
  if(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('evidence_not_png');
  if('sha256:'+crypto.createHash('sha256').update(b).digest('hex')!==sha)throw Error('evidence_hash_mismatch');
 }
 return true;
}

/* Run the sandbox. Returns the validated report. */
async function runSandbox({chromium,devices,dirs,scenarios=SCENARIOS,viewports=R.VIEWPORTS,evidenceDir=null,fixtures=F.buildFixtures(),
 sinkPort=9,generatedAt=new Date().toISOString(),log=()=>{},verify}){
 const digest=F.fixtureDigest(fixtures);
 const problems=F.validateFixtures(fixtures);
 const apps=Object.keys(dirs).filter(a=>dirs[a]);
 const sources={};for(const a of apps)sources[a]=checkoutSource(a,dirs[a],verify);
 if(evidenceDir){fs.mkdirSync(evidenceDir,{recursive:true});if(fs.readdirSync(evidenceDir).length)throw Error('evidence_dir_not_empty')}
 const results=[];
 const runnable=scenarios.filter(s=>apps.includes(s.app));
 const needBrowser=!problems.length&&runnable.some(s=>sources[s.app].checkoutProven);
 const browser=needBrowser?await chromium.launch({args:launchArgs(sinkPort)}):null;
 try{
  for(const scenario of runnable)for(const viewport of viewports){
   const src=sources[scenario.app];
   const meta={base:(s,v)=>({appCommit:src.commit,fixtureDigest:digest,clock:F.SANDBOX_NOW,reproduce:R.reproduceLine(s.app,src.repository,src.commit,s.id,v)})};
   const r=!src.checkoutProven?notRun(scenario,viewport,meta,'checkout','checkout_unproven')
    :problems.length?notRun(scenario,viewport,meta,'fixture','fixture_invalid:'+String(problems[0]).replace(/[^a-z0-9_.-]/g,'_').slice(0,60))
    :await runScenario({browser,devices,scenario,viewport,fixtures,appDir:dirs[scenario.app],evidenceDir,meta});
   log(`${r.status.padEnd(15)} ${scenario.id} ${viewport}${r.code?' '+(r.step||'-')+' '+r.code:''}`);
   results.push(r);
  }
 }finally{if(browser)await browser.close().catch(()=>{})}
 // The checkouts must still be the same clean commits after the run.
 for(const a of apps)if(sources[a].checkoutProven){const again=checkoutSource(a,dirs[a],verify);
  if(again.commit!==sources[a].commit)throw Error('checkout_changed_during_run:'+a)}
 const report=R.buildReport({generatedAt,sources,results,
  sandbox:{clock:F.SANDBOX_NOW,timezone:F.TIMEZONE,fixtureDigest:digest,network:'default_deny_local_only',viewports:[...viewports]}});
 R.validateReport(report);
 if(evidenceDir)verifyEvidenceDir(report,evidenceDir);
 return report;
}

function summaryMarkdown(r){
 const L=['# Luna L7 — Sandbox Inspector','',`Generated ${r.generatedAt} · clock ${r.sandbox.clock} (${r.sandbox.timezone}) · network ${r.sandbox.network}`,''];
 for(const [a,s] of Object.entries(r.sources))L.push(`- ${a}: ${s.repository} @ ${s.commit?s.commit.slice(0,12):'unproven checkout'}`);
 L.push('','| status | count |','|---|---|',...R.STATUSES.map(s=>`| ${s} | ${r.summary[s]} |`),'');
 L.push('| app | scenario | mobile | desktop |','|---|---|---|---|');
 const ids=[...new Set(r.results.map(x=>x.app+'|'+x.scenario))];
 for(const id of ids){const [app,sc]=id.split('|');const cell=vp=>{const x=r.results.find(y=>y.app===app&&y.scenario===sc&&y.viewport===vp);
  return x?x.status+(x.code?` (${x.step||'-'}: ${x.code})`:''):'—'};L.push(`| ${app} | ${sc} | ${cell('mobile')} | ${cell('desktop')} |`)}
 L.push('','| app | area | state | passed / scenarios |','|---|---|---|---|');
 for(const [app,areas] of Object.entries(r.coverage))for(const [area,c] of Object.entries(areas))
  if(r.sources[app])L.push(`| ${app} | ${area} | ${c.state} | ${c.passed} / ${c.scenarios} |`);
 return L.join('\n')+'\n';
}

function parseArgs(argv){
 const o={};
 for(let i=0;i<argv.length;i+=2){const k=argv[i],v=argv[i+1];
  if(!/^--(concerts|friends|out|evidence-dir|summary|scenario|viewport)$/.test(k||'')||v===undefined)throw Error('bad_args');o[k.slice(2)]=v}
 if(!o.out||(!o.concerts&&!o.friends))throw Error('bad_args');
 if(o.viewport&&!R.VIEWPORTS.includes(o.viewport))throw Error('bad_args');
 if(o.scenario&&!SCENARIOS.some(s=>s.id===o.scenario))throw Error('bad_args');
 return o;
}
const USAGE='usage: luna-sandbox.cjs --out <report.json> [--concerts <checkout>] [--friends <checkout>] [--evidence-dir <dir>] [--summary <md>] [--scenario <id>] [--viewport mobile|desktop]';
async function main(argv=process.argv.slice(2),{log=console.log,err=console.error}={}){
 let o;try{o=parseArgs(argv)}catch(_){err(USAGE);return 2}
 const {chromium,devices}=require('playwright');
 const report=await runSandbox({chromium,devices,dirs:{concerts:o.concerts,friends:o.friends},
  scenarios:SCENARIOS.filter(s=>!o.scenario||s.id===o.scenario),viewports:o.viewport?[o.viewport]:R.VIEWPORTS,
  evidenceDir:o['evidence-dir']||null,log});
 fs.writeFileSync(o.out,JSON.stringify(report,null,2)+'\n');
 if(o.summary)fs.writeFileSync(o.summary,summaryMarkdown(report));
 log(JSON.stringify(report.summary));
 return report.summary.harness_error>0?3:0;
}
if(require.main===module)main().then(c=>{process.exitCode=c},e=>{console.error('sandbox_failed:',e&&e.message);process.exitCode=1});
module.exports={verifyEvidenceDir,approvedRel,notRun,trackRequests,runSandbox,runScenario,runAttempt,summaryMarkdown,parseArgs,main,appFile,stepOutcome,checkoutSource,Fail,Absent};
