'use strict';
/* Luna 2.0, L3 — judging what the Production Inspector OBSERVED (pure; no AI, no I/O).
 * Statuses (the L3 vocabulary of the shared contract, luna-report-contract.cjs):
 *   pass             checked, fine;
 *   fail             a real failure, seen in TWO independent fresh browser runs;
 *   not_tested       could not be checked read-only (unreachable, needs login or a
 *                    device, behind onboarding, a failure not confirmed on re-check);
 *   blocked          what it needed was stopped by the network policy;
 *   inspector_error  the Inspector itself failed (never counted against the app).
 * Evidence is a strict allowlist of fields (fail-closed): counts, booleans, fixed
 * codes, view and viewport names, commit SHAs. Never a screenshot, page text,
 * button label, URL with data, or raw console output. */
const {stateOf}=require('./luna-report-contract.cjs');
const REPORT_SCHEMA='paperworld-listening-inspection-v1';
const STATUSES=Object.freeze(['pass','fail','not_tested','blocked','inspector_error']);
const VIEWPORTS=Object.freeze(['mobile','desktop']);
const isCount=v=>Number.isSafeInteger(v)&&v>=0,isBool=v=>typeof v==='boolean';
const nullable=f=>v=>v===null||f(v),oneOf=l=>v=>l.includes(v);
const SHA=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const BLOCK_KEYS=Object.freeze(['blockedAuth','blockedMethod','blockedWebsocket','blockedServiceWorker','blockedHost','blockedPath','blockedType','blockedRedirect','blockedOther']);
const EVIDENCE=Object.freeze({
 viewport:oneOf(VIEWPORTS),view:v=>typeof v==='string'&&/^[a-z]{2,20}$/.test(v),attempts:isCount,firstAttempt:oneOf(['fail']),
 documentStatus:isCount,loadMs:isCount,panelVisible:isBool,panelEmpty:isBool,loadingStuck:isBool,reachable:isBool,overflowPx:isCount,
 brokenImages:isCount,imagesBlocked:isCount,imagesLoaded:isCount,buttons:isCount,unnamedButtons:isCount,
 pageErrors:isCount,consoleErrors:isCount,consoleErrorsFromBlocked:isCount,popupsClosed:isCount,allowedRequests:isCount,undecidedRequests:isCount,
 ...Object.fromEntries(BLOCK_KEYS.map(k=>[k,isCount])),
 opened:isBool,closed:isBool,closedBy:nullable(oneOf(['escape','close_button'])),returned:isBool,distinguishable:isBool,
 latestMainSha:nullable(SHA),deployedSha:nullable(SHA),deployedSource:oneOf(['deployments_api','none']),deployedMatchesMain:nullable(isBool),
 contentMatchesMain:nullable(isBool),filesCompared:isCount,
 why:oneOf(['site_unreachable','navigation_timeout','needs_login','needs_device','writes_data','view_not_reachable','no_settings_button',
  'views_not_distinguishable','failure_not_confirmed','browser_unavailable','inspector_exception','deployments_unreadable','no_successful_deployment',
  'content_not_compared','checkout_unproven','policy_bypass_detected'])
});
function safeEvidence(e){
 const out={};
 for(const [k,v] of Object.entries(e||{})){
  if(!Object.hasOwn(EVIDENCE,k))throw Error('unsafe_evidence_key:'+k);
  if(!EVIDENCE[k](v))throw Error('unsafe_evidence_value:'+k);
  out[k]=v;
 }
 return out;
}
const check=(id,area,repo,status,reason,evidence)=>{
 if(!STATUSES.includes(status))throw Error('bad_status');if(!/^[a-z][a-z0-9_]{0,60}$/.test(reason))throw Error('bad_reason');
 return {id,area,repo,status,state:stateOf('app_inspection',status),reason,evidence:safeEvidence(evidence)};
};
const BLOCK_MAP=Object.freeze({auth_endpoint:'blockedAuth',method_not_allowed:'blockedMethod',websocket:'blockedWebsocket',service_worker:'blockedServiceWorker',
 host_not_allowed:'blockedHost',path_not_allowed:'blockedPath',type_not_allowed:'blockedType',redirect_not_allowed:'blockedRedirect'});
function blockCounts(blocked){
 const out=Object.fromEntries(BLOCK_KEYS.map(k=>[k,0]));
 for(const b of blocked||[])out[BLOCK_MAP[b.reason]||'blockedOther']++;
 return out;
}
/* judgeRun(obs) -> checks for ONE fresh browser run of one target and viewport.
 * obs: {target, viewport, inspectorError?, load:{status, ms, error?}, views:[{id, reachable,
 *  hasPanel, panelVisible, panelEmpty, loadingStuck, overflowPx, brokenImages, imagesBlocked,
 *  imagesLoaded, buttons, unnamedButtons}], settings:{present, opened, closed, closedBy},
 *  back:{tested, distinguishable, returned}, errors:{page, console, consoleFromBlocked},
 *  network:{allowed, blocked:[{reason}]}, popupsClosed} */
function judgeRun(o){
 const t=o.target,vp=o.viewport,p=`inspect.${t}.${vp}`,base={viewport:vp},out=[];
 const add=(id,area,status,reason,ev={})=>out.push(check(id,area,t,status,reason,{...base,...ev}));
 if(o.inspectorError){add(p+'.load','load','inspector_error',o.inspectorError==='browser_unavailable'?'browser_unavailable':'inspector_exception',
  {why:o.inspectorError==='browser_unavailable'?'browser_unavailable':'inspector_exception'});return out}
 const L=o.load||{};
 if(L.error)return add(p+'.load','load','not_tested',L.error==='timeout'?'navigation_timeout':'site_unreachable',{why:L.error==='timeout'?'navigation_timeout':'site_unreachable'}),out;
 if(!(L.status>=200&&L.status<300)){add(p+'.load','load','fail','document_http_error',{documentStatus:isCount(L.status)?L.status:0,loadMs:L.ms||0});return out}
 add(p+'.load','load','pass','document_loaded',{documentStatus:L.status,loadMs:L.ms||0});
 for(const v of o.views||[]){
  const id=p+'.view.'+v.id,ev={view:v.id,reachable:!!v.reachable};
  if(!v.reachable){add(id,'views','not_tested','view_not_reachable',{...ev,why:'view_not_reachable'});continue}
  const m={...ev,panelVisible:!!v.panelVisible,panelEmpty:!!v.panelEmpty,loadingStuck:!!v.loadingStuck,overflowPx:v.overflowPx|0,
   brokenImages:v.brokenImages|0,imagesBlocked:v.imagesBlocked|0,imagesLoaded:v.imagesLoaded|0,buttons:v.buttons|0,unnamedButtons:v.unnamedButtons|0};
  if(v.hasPanel&&!v.panelVisible)add(id,'views','fail','view_not_shown',m);
  else if(v.panelEmpty)add(id,'views','fail','view_empty',m);
  else if(v.loadingStuck)add(id,'views','fail','loading_stuck',m);
  else if(m.overflowPx>1)add(id,'views','fail','horizontal_overflow',m);
  else if(m.brokenImages>0)add(id,'views','fail','broken_images',m);
  else add(id,'views','pass','view_rendered',m);
 }
 const S=o.settings||{};
 if(!S.present)add(p+'.settings','settings','not_tested','no_settings_button',{why:'no_settings_button'});
 else if(!S.opened)add(p+'.settings','settings','fail','settings_not_opened',{opened:false,closed:false,closedBy:null});
 else if(!S.closed)add(p+'.settings','settings','fail','settings_not_closed',{opened:true,closed:false,closedBy:null});
 else add(p+'.settings','settings','pass','settings_opened_and_closed',{opened:true,closed:true,closedBy:S.closedBy||null});
 const B=o.back||{};
 if(!B.tested)add(p+'.back','navigation','not_tested','back_not_tested',{why:'view_not_reachable'});
 else if(!B.distinguishable)add(p+'.back','navigation','not_tested','views_not_distinguishable',{why:'views_not_distinguishable',distinguishable:false});
 else if(!B.returned)add(p+'.back','navigation','fail','back_did_not_return',{distinguishable:true,returned:false});
 else add(p+'.back','navigation','pass','back_returned',{distinguishable:true,returned:true});
 const E=o.errors||{};
 const eev={pageErrors:E.page|0,consoleErrors:E.console|0,consoleErrorsFromBlocked:E.consoleFromBlocked|0};
 if(eev.pageErrors>0)add(p+'.errors','errors','fail','page_errors',eev);
 else if(eev.consoleErrors>0)add(p+'.errors','errors','fail','console_errors',eev);
 else add(p+'.errors','errors','pass','no_app_errors',eev);
 const views=(o.views||[]).filter(v=>v.reachable);
 const img={brokenImages:views.reduce((a,v)=>a+(v.brokenImages|0),0),imagesBlocked:views.reduce((a,v)=>a+(v.imagesBlocked|0),0),imagesLoaded:views.reduce((a,v)=>a+(v.imagesLoaded|0),0)};
 if(img.brokenImages>0)add(p+'.images','images','fail','broken_images',img);
 else if(img.imagesBlocked>0&&img.imagesLoaded===0)add(p+'.images','images','blocked','images_not_allowed',img);
 else add(p+'.images','images','pass',img.imagesBlocked>0?'allowed_images_loaded':'images_loaded',img);
 const N=o.network||{},bc=blockCounts(N.blocked);
 const forbidden=bc.blockedAuth+bc.blockedMethod+bc.blockedWebsocket+bc.blockedServiceWorker;
 const nev={allowedRequests:N.allowed|0,undecidedRequests:N.undecided|0,...bc,popupsClosed:o.popupsClosed|0};
 // A request that bypassed the policy is a hole in the INSPECTOR: never hidden, never blamed on the app.
 if(nev.undecidedRequests>0)add(p+'.network','network','inspector_error','policy_bypass_detected',{...nev,why:'policy_bypass_detected'});
 else add(p+'.network','network',forbidden>0?'blocked':'pass',forbidden>0?'forbidden_requests_blocked':'policy_enforced',nev);
 return out;
}
/* Double confirmation: a failure counts only when a second, independent fresh
 * run fails the same check. first and second are judgeRun() outputs. */
function confirm(first,second){
 const again=new Map((second||[]).map(c=>[c.id,c]));
 return first.map(c=>{
  if(c.status!=='fail')return {...c,evidence:{...c.evidence,attempts:1}};
  const r=again.get(c.id);
  if(!r)return check(c.id,c.area,c.repo,'not_tested','failure_not_confirmed',{viewport:c.evidence.viewport,attempts:1,firstAttempt:'fail',why:'failure_not_confirmed'});
  if(r.status==='fail')return {...r,evidence:{...r.evidence,attempts:2}};
  if(r.status==='pass')return check(c.id,c.area,c.repo,'pass','passed_on_recheck',{...r.evidence,attempts:2,firstAttempt:'fail'});
  return check(c.id,c.area,c.repo,'not_tested','failure_not_confirmed',{viewport:c.evidence.viewport,attempts:2,firstAttempt:'fail',why:'failure_not_confirmed'});
 });
}
/* What is DEPLOYED vs the latest main. Proven only by a successful GitHub Pages
 * deployment record; matching file content alone is reported, but proves no commit. */
function judgeDeployment(target,d){
 const id='deployment.'+target;
 const ev={latestMainSha:d&&SHA(d.latestMainSha)?d.latestMainSha:null,deployedSha:d&&SHA(d.deployedSha)?d.deployedSha:null,
  deployedSource:d&&d.deployedSource==='deployments_api'&&SHA(d.deployedSha)?'deployments_api':'none',
  contentMatchesMain:d&&isBool(d.contentMatchesMain)?d.contentMatchesMain:null,filesCompared:d&&isCount(d.filesCompared)?d.filesCompared:0};
 if(ev.deployedSource!=='deployments_api')
  return check(id,'deployment',target,'not_tested','deployed_version_unknown',{...ev,deployedMatchesMain:null,why:d&&EVIDENCE.why(d.why)?d.why:'deployments_unreadable'});
 const same=ev.latestMainSha!==null?ev.deployedSha===ev.latestMainSha:null;
 return check(id,'deployment',target,'pass',same===true?'deployed_is_latest_main':same===false?'deployed_differs_from_main':'deployed_proven_main_unknown',{...ev,deployedMatchesMain:same});
}
function buildReport({generatedAt,sources,checks}){
 const sorted=[...checks].sort((a,b)=>a.id.localeCompare(b.id));
 return {schema:REPORT_SCHEMA,kind:'app_inspection',generatedAt,sources,
  summary:Object.fromEntries(STATUSES.map(s=>[s,sorted.filter(c=>c.status===s).length])),checks:sorted};
}
module.exports=Object.freeze({judgeRun,confirm,judgeDeployment,buildReport,safeEvidence,blockCounts,EVIDENCE,STATUSES,VIEWPORTS,REPORT_SCHEMA});
