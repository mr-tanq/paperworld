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
// Every reason code an L3 check may carry (the report contract accepts no other).
const REASONS=Object.freeze(['document_loaded','document_http_error','navigation_timeout','site_unreachable','browser_unavailable','inspector_exception',
 'onboarding_rendered','onboarding_empty','dependency_blocked','behind_onboarding',
 'view_not_reachable','view_not_opened','view_not_shown','view_content_missing','loading_stuck','view_empty','horizontal_overflow','broken_images','view_rendered',
 'no_settings_button','settings_not_opened','settings_not_closed','settings_opened_and_closed',
 'back_not_tested','back_did_not_return','back_returned','page_errors','console_errors','no_app_errors',
 'images_not_allowed','no_view_checked','images_loaded','policy_bypass_detected','forbidden_requests_blocked','policy_enforced',
 'full_coverage','partial_coverage','failure_not_confirmed','failure_reason_changed','evidence_not_comparable','passed_on_recheck',
 'deployed_version_unknown','deployment_changed_during_inspection','deployment_in_progress','latest_main_unknown','deployed_differs_from_main',
 'inventory_version_unknown','deployed_differs_from_inventory','content_differs_from_main','deployed_is_latest_main']);
const CODE=v=>REASONS.includes(v);
const BLOCK_KEYS=Object.freeze(['blockedAuth','blockedMethod','blockedWebsocket','blockedServiceWorker','blockedRtc','blockedHost','blockedPath','blockedType','blockedRedirect','blockedOther']);
const WHY=Object.freeze(['site_unreachable','navigation_timeout','needs_login','needs_device','writes_data','view_not_reachable','no_settings_button',
 'views_not_distinguishable','failure_not_confirmed','failure_reason_changed','evidence_not_comparable','browser_unavailable','inspector_exception',
 'deployments_unreadable','no_successful_deployment','deployment_unverified_after','deployment_changed_during_inspection','deployment_in_progress',
 'content_not_compared','checkout_unproven','inventory_unknown','policy_bypass_detected','onboarding_required','dependency_blocked','partial_coverage']);
const EVIDENCE=Object.freeze({
 viewport:oneOf(VIEWPORTS),view:v=>typeof v==='string'&&/^[a-z]{2,20}$/.test(v),attempts:isCount,firstAttempt:oneOf(['fail']),
 firstReason:CODE,recheckReason:CODE,
 documentStatus:isCount,loadMs:isCount,panelVisible:isBool,panelEmpty:isBool,loadingStuck:isBool,reachable:isBool,opened:isBool,markerShown:isBool,overflowPx:isCount,
 brokenImages:isCount,imagesBlocked:isCount,imagesLoaded:isCount,buttons:isCount,unnamedButtons:isCount,
 dependencyBlocked:isCount,loadDependencyBlocked:isCount,
 viewsTotal:isCount,viewsTested:isCount,viewsPassed:isCount,settingsTested:isBool,backTested:isBool,onboardingShown:isBool,
 pageErrors:isCount,consoleErrors:isCount,consoleErrorsFromBlocked:isCount,popupsClosed:isCount,allowedRequests:isCount,undecidedRequests:isCount,
 ...Object.fromEntries(BLOCK_KEYS.map(k=>[k,isCount])),
 closed:isBool,closedBy:nullable(oneOf(['escape','close_button'])),returned:isBool,distinguishable:isBool,
 latestMainSha:nullable(SHA),inventorySha:nullable(SHA),inventorySource:oneOf(['checkout','stored','none']),
 deployedSha:nullable(SHA),deployedShaAfter:nullable(SHA),deployedSource:oneOf(['deployments_api','none']),
 deploymentStable:nullable(isBool),deploymentPending:nullable(isBool),deployedMatchesMain:nullable(isBool),deployedMatchesInventory:nullable(isBool),
 contentMatchesMain:nullable(isBool),filesCompared:isCount,
 why:oneOf(WHY)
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
 if(!STATUSES.includes(status))throw Error('bad_status');if(!REASONS.includes(reason))throw Error('bad_reason');
 return {id,area,repo,status,state:stateOf('app_inspection',status),reason,evidence:safeEvidence(evidence)};
};
const BLOCK_MAP=Object.freeze({auth_endpoint:'blockedAuth',method_not_allowed:'blockedMethod',websocket:'blockedWebsocket',service_worker:'blockedServiceWorker',webrtc:'blockedRtc',
 host_not_allowed:'blockedHost',path_not_allowed:'blockedPath',type_not_allowed:'blockedType',redirect_not_allowed:'blockedRedirect'});
function blockCounts(blocked){
 const out=Object.fromEntries(BLOCK_KEYS.map(k=>[k,0]));
 for(const b of blocked||[])out[BLOCK_MAP[b.reason]||'blockedOther']++;
 return out;
}
/* judgeRun(obs) -> checks for ONE fresh browser run of one target and viewport.
 * obs: {target, viewport, inspectorError?, load:{status, ms, error?},
 *  onboarding: null | {shown, rendered},
 *  views:[{id, reachable, opened, panelVisible, markerShown, panelEmpty, loadingStuck, overflowPx,
 *   brokenImages, imagesBlocked, imagesLoaded, buttons, unnamedButtons, dependencyBlocked}],
 *  settings:{present, opened, closed, closedBy}, back:{tested, returned},
 *  errors:{page, console, consoleFromBlocked},
 *  network:{allowed, undecided, loadDependencyBlocked, dependencyBlocked, blocked:[{reason}]}, popupsClosed}
 * Rules: a click alone is never success (the app's own active markers must say the view is
 * open, and the view's own content must be there); anything that may have been caused by a
 * request the Inspector itself blocked is `blocked`, never an app failure; partial coverage is
 * reported as such (coverage check), never as full success. */
function judgeRun(o){
 const t=o.target,vp=o.viewport,p=`inspect.${t}.${vp}`,base={viewport:vp},out=[];
 const add=(id,area,status,reason,ev={})=>out.push(check(id,area,t,status,reason,{...base,...ev}));
 const N=o.network||{};
 // Network safety is judged in EVERY run that opened a browser, whatever happened to the
 // page: a policy bypass is never hidden behind a load failure or an Inspector problem.
 const network=()=>{
  const bc=blockCounts(N.blocked);
  const forbidden=bc.blockedAuth+bc.blockedMethod+bc.blockedWebsocket+bc.blockedServiceWorker+bc.blockedRtc;
  const nev={allowedRequests:N.allowed|0,undecidedRequests:N.undecided|0,...bc,popupsClosed:o.popupsClosed|0};
  if(nev.undecidedRequests>0)add(p+'.network','network','inspector_error','policy_bypass_detected',{...nev,why:'policy_bypass_detected'});
  else add(p+'.network','network',forbidden>0?'blocked':'pass',forbidden>0?'forbidden_requests_blocked':'policy_enforced',nev);
 };
 if(o.inspectorError){add(p+'.load','load','inspector_error',o.inspectorError==='browser_unavailable'?'browser_unavailable':'inspector_exception',
  {why:o.inspectorError==='browser_unavailable'?'browser_unavailable':'inspector_exception'});
  // An Inspector crash after the browser ran: the requests seen until then are still judged.
  if(N.evaluated===true)network();
  return out}
 const L=o.load||{};
 if(L.error){add(p+'.load','load','not_tested',L.error==='timeout'?'navigation_timeout':'site_unreachable',{why:L.error==='timeout'?'navigation_timeout':'site_unreachable'});network();return out}
 const loadDep=N.loadDependencyBlocked|0,allDep=N.dependencyBlocked|0;
 if(!(L.status>=200&&L.status<300)){add(p+'.load','load','fail','document_http_error',{documentStatus:isCount(L.status)?L.status:0,loadMs:L.ms||0});network();return out}
 add(p+'.load','load','pass','document_loaded',{documentStatus:L.status,loadMs:L.ms||0,loadDependencyBlocked:loadDep});
 // Onboarding (Friends Edition without a saved profile): rendered is checked; finishing it would
 // save a profile, so what lies behind it is not tested.
 const O=o.onboarding;
 if(O&&O.shown){
  const ev={onboardingShown:true,loadDependencyBlocked:loadDep};
  if(O.rendered)add(p+'.onboarding','onboarding','pass','onboarding_rendered',ev);
  else if(loadDep>0)add(p+'.onboarding','onboarding','blocked','dependency_blocked',{...ev,why:'dependency_blocked'});
  else add(p+'.onboarding','onboarding','fail','onboarding_empty',ev);
 }
 const behind=!!(O&&O.shown);
 let tested=0,passed=0;
 for(const v of o.views||[]){
  const id=p+'.view.'+v.id,ev={view:v.id,reachable:!!v.reachable};
  if(behind){add(id,'views','not_tested','behind_onboarding',{...ev,why:'onboarding_required'});continue}
  if(!v.reachable){add(id,'views','not_tested','view_not_reachable',{...ev,why:'view_not_reachable'});continue}
  const dep=(v.dependencyBlocked|0)+loadDep;
  const m={...ev,opened:!!v.opened,panelVisible:!!v.panelVisible,markerShown:v.markerShown!==false,panelEmpty:!!v.panelEmpty,loadingStuck:!!v.loadingStuck,
   overflowPx:v.overflowPx|0,brokenImages:v.brokenImages|0,imagesBlocked:v.imagesBlocked|0,imagesLoaded:v.imagesLoaded|0,
   buttons:v.buttons|0,unnamedButtons:v.unnamedButtons|0,dependencyBlocked:dep};
  // What could come from a request the Inspector blocked (nothing shown, empty, still loading).
  const soft=!m.opened?'view_not_opened':!m.panelVisible?'view_not_shown':!m.markerShown?'view_content_missing':m.loadingStuck?'loading_stuck':m.panelEmpty?'view_empty':null;
  if(soft&&dep>0){add(id,'views','blocked','dependency_blocked',{...m,why:'dependency_blocked',firstReason:soft});continue}
  tested++;
  if(soft)add(id,'views','fail',soft,m);
  else if(m.overflowPx>1)add(id,'views','fail','horizontal_overflow',m);
  else if(m.brokenImages>0)add(id,'views','fail','broken_images',m);
  else{passed++;add(id,'views','pass','view_rendered',m)}
 }
 const S=o.settings||{};let settingsTested=false;
 if(behind)add(p+'.settings','settings','not_tested','behind_onboarding',{why:'onboarding_required'});
 else if(!S.present)add(p+'.settings','settings','not_tested','no_settings_button',{why:'no_settings_button'});
 else if(!S.opened&&allDep>0)add(p+'.settings','settings','blocked','dependency_blocked',{opened:false,closed:false,closedBy:null,why:'dependency_blocked'});
 else if(!S.opened){settingsTested=true;add(p+'.settings','settings','fail','settings_not_opened',{opened:false,closed:false,closedBy:null})}
 else if(!S.closed){settingsTested=true;add(p+'.settings','settings','fail','settings_not_closed',{opened:true,closed:false,closedBy:null})}
 else{settingsTested=true;add(p+'.settings','settings','pass','settings_opened_and_closed',{opened:true,closed:true,closedBy:S.closedBy||null})}
 const B=o.back||{};
 if(behind)add(p+'.back','navigation','not_tested','behind_onboarding',{why:'onboarding_required'});
 else if(!B.tested)add(p+'.back','navigation','not_tested','back_not_tested',{why:'view_not_reachable'});
 else if(!B.returned)add(p+'.back','navigation','fail','back_did_not_return',{returned:false});
 else add(p+'.back','navigation','pass','back_returned',{returned:true});
 const E=o.errors||{};
 const eev={pageErrors:E.page|0,consoleErrors:E.console|0,consoleErrorsFromBlocked:E.consoleFromBlocked|0,dependencyBlocked:allDep};
 // An error after the Inspector blocked something the app asked for may be the Inspector's doing.
 if((eev.pageErrors>0||eev.consoleErrors>0)&&allDep>0)add(p+'.errors','errors','blocked','dependency_blocked',{...eev,why:'dependency_blocked'});
 else if(eev.pageErrors>0)add(p+'.errors','errors','fail','page_errors',eev);
 else if(eev.consoleErrors>0)add(p+'.errors','errors','fail','console_errors',eev);
 else add(p+'.errors','errors','pass','no_app_errors',eev);
 const views=(o.views||[]).filter(v=>v.reachable&&!behind);
 const img={brokenImages:views.reduce((a,v)=>a+(v.brokenImages|0),0),imagesBlocked:views.reduce((a,v)=>a+(v.imagesBlocked|0),0),imagesLoaded:views.reduce((a,v)=>a+(v.imagesLoaded|0),0)};
 if(img.brokenImages>0)add(p+'.images','images','fail','broken_images',img);
 else if(img.imagesBlocked>0)add(p+'.images','images','blocked','images_not_allowed',img);// some images never checked: not a full pass
 else if(behind||views.length===0)add(p+'.images','images','not_tested','no_view_checked',{...img,why:behind?'onboarding_required':'view_not_reachable'});
 else add(p+'.images','images','pass','images_loaded',img);
 // A request that bypassed the policy is a hole in the INSPECTOR: never hidden, never blamed on the app.
 network();
 // Coverage: what was actually tested in this run, so partial coverage never reads as success.
 const total=(o.views||[]).length,backTested=!behind&&!!B.tested;
 const cev={viewsTotal:total,viewsTested:tested,viewsPassed:passed,settingsTested,backTested};
 if(total>0&&tested===total&&settingsTested&&backTested)add(p+'.coverage','coverage','pass','full_coverage',cev);
 else add(p+'.coverage','coverage','not_tested','partial_coverage',{...cev,why:behind?'onboarding_required':'partial_coverage'});
 return out;
}
/* Double confirmation: a failure counts only when a second, independent fresh run fails
 * the same check for the SAME reason with COMPARABLE evidence. A different reason, or
 * evidence that does not match, is not a confirmation. Whatever the re-check found about
 * the Inspector itself (inspector_error, a policy bypass) or the policy (blocked) is shown,
 * never hidden behind the first result. */
const COMPARABLE=Object.freeze({
 document_http_error:['documentStatus'],onboarding_empty:['onboardingShown'],
 view_not_opened:['view','opened'],view_not_shown:['view','panelVisible'],view_content_missing:['view','markerShown'],view_empty:['view','panelEmpty'],
 loading_stuck:['view','loadingStuck'],horizontal_overflow:['view'],broken_images:['view'],
 settings_not_opened:['opened'],settings_not_closed:['opened','closed'],back_did_not_return:['returned'],page_errors:[],console_errors:[]
});
const comparable=(a,b)=>Object.hasOwn(COMPARABLE,a.reason)&&COMPARABLE[a.reason].every(k=>a.evidence[k]===b.evidence[k])&&
 (a.reason!=='horizontal_overflow'||(a.evidence.overflowPx>1&&b.evidence.overflowPx>1))&&(a.reason!=='broken_images'||(a.evidence.brokenImages>0&&b.evidence.brokenImages>0));
function confirm(first,second){
 const again=new Map((second||[]).map(c=>[c.id,c]));
 const unconfirmed=(c,attempts,why,r)=>check(c.id,c.area,c.repo,'not_tested',why==='failure_not_confirmed'?'failure_not_confirmed':why,
  {viewport:c.evidence.viewport,...(c.evidence.view?{view:c.evidence.view}:{}),attempts,firstAttempt:'fail',firstReason:c.reason,...(r?{recheckReason:r.reason}:{}),why});
 const out=first.map(c=>{
  const r=again.get(c.id);
  if(r&&r.status==='inspector_error')return {...r,evidence:{...r.evidence,attempts:2,firstReason:c.reason}};
  if(c.status!=='fail')return {...c,evidence:{...c.evidence,attempts:1}};
  if(!r)return unconfirmed(c,1,'failure_not_confirmed');
  if(r.status==='fail'){
   if(r.reason!==c.reason)return unconfirmed(c,2,'failure_reason_changed',r);
   if(!comparable(c,r))return unconfirmed(c,2,'evidence_not_comparable',r);
   return {...r,evidence:{...r.evidence,attempts:2}};
  }
  if(r.status==='pass')return check(c.id,c.area,c.repo,'pass','passed_on_recheck',{...r.evidence,attempts:2,firstAttempt:'fail',firstReason:c.reason});
  if(r.status==='blocked')return check(c.id,c.area,c.repo,'blocked',r.reason,{...r.evidence,attempts:2,firstAttempt:'fail',firstReason:c.reason});
  return unconfirmed(c,2,'failure_not_confirmed',r);
 });
 // A check the re-check produced that the first run did not have (e.g. the second run
 // stopped early with an Inspector problem) is reported too.
 const ids=new Set(first.map(c=>c.id));
 for(const r of second||[])if(!ids.has(r.id)&&r.status!=='pass')out.push({...r,evidence:{...r.evidence,attempts:2}});
 return out;
}
/* What was DEPLOYED while the apps were inspected, vs the latest main and the inventory
 * the views came from. Proven only by a successful GitHub Pages deployment record, read
 * BEFORE and AFTER the browser runs: if it changed (or a newer deployment was still in
 * progress) the inspected version is uncertain. Matching file content alone is reported
 * but proves no commit. Anything not proven is not_tested (state unknown), never pass. */
function judgeDeployment(target,d){
 const id='deployment.'+target;d=d||{};
 const B=d.before||{},A=d.after||{};
 const proven=x=>x&&x.deployedSource==='deployments_api'&&SHA(x.deployedSha);
 const ev={latestMainSha:SHA(d.latestMainSha)?d.latestMainSha:null,inventorySha:SHA(d.inventorySha)?d.inventorySha:null,
  inventorySource:['checkout','stored'].includes(d.inventorySource)?d.inventorySource:'none',
  deployedSha:proven(B)?B.deployedSha:null,deployedShaAfter:proven(A)?A.deployedSha:null,deployedSource:proven(B)?'deployments_api':'none',
  deploymentPending:isBool(B.pending)||isBool(A.pending)?!!(B.pending||A.pending):null,
  contentMatchesMain:isBool(d.contentMatchesMain)?d.contentMatchesMain:null,filesCompared:isCount(d.filesCompared)?d.filesCompared:0};
 const stable=ev.deployedSha!==null&&ev.deployedShaAfter!==null?ev.deployedSha===ev.deployedShaAfter:null;
 const vsMain=ev.deployedSha!==null&&ev.latestMainSha!==null?ev.deployedSha===ev.latestMainSha:null;
 const vsInv=ev.deployedSha!==null&&ev.inventorySha!==null?ev.deployedSha===ev.inventorySha:null;
 const full={...ev,deploymentStable:stable,deployedMatchesMain:vsMain,deployedMatchesInventory:vsInv};
 const unsure=(reason,why)=>check(id,'deployment',target,'not_tested',reason,{...full,why});
 if(ev.deployedSha===null)return unsure('deployed_version_unknown',EVIDENCE.why(B.why)?B.why:'deployments_unreadable');
 if(ev.deployedShaAfter===null)return unsure('deployed_version_unknown','deployment_unverified_after');
 if(stable===false)return unsure('deployment_changed_during_inspection','deployment_changed_during_inspection');
 if(ev.deploymentPending)return unsure('deployment_in_progress','deployment_in_progress');
 if(vsMain===null)return unsure('latest_main_unknown','checkout_unproven');
 if(vsMain===false)return check(id,'deployment',target,'not_tested','deployed_differs_from_main',full);
 if(vsInv===null)return unsure('inventory_version_unknown','inventory_unknown');
 if(vsInv===false)return check(id,'deployment',target,'not_tested','deployed_differs_from_inventory',full);
 if(ev.contentMatchesMain===false)return check(id,'deployment',target,'not_tested','content_differs_from_main',full);
 return check(id,'deployment',target,'pass','deployed_is_latest_main',full);
}
function buildReport({generatedAt,sources,checks}){
 const sorted=[...checks].sort((a,b)=>a.id.localeCompare(b.id));
 return {schema:REPORT_SCHEMA,kind:'app_inspection',generatedAt,sources,
  summary:Object.fromEntries(STATUSES.map(s=>[s,sorted.filter(c=>c.status===s).length])),checks:sorted};
}
module.exports=Object.freeze({REASONS,judgeRun,confirm,judgeDeployment,buildReport,safeEvidence,blockCounts,EVIDENCE,STATUSES,VIEWPORTS,REPORT_SCHEMA});
