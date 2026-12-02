'use strict';
/* Luna 2.0, L7 — Sandbox Inspector: classification, coverage and the report (pure; no AI, no I/O).
 * A scenario is a list of steps of four kinds:
 *   fixture  proves the sandbox gave the app what the scenario needs (fixtures loaded, seeded state);
 *   probe    asks whether the app HAS the feature at all (absent = unsupported, not a failure);
 *   act      does something a person does (click, type, reload, go back);
 *   check    asserts what the app must show or store afterwards.
 * classifyAttempt() decides ONE attempt, in this order (the first that applies):
 *   harness_error    the sandbox itself failed (crash, timeout outside a step, a request the
 *                    policy did not decide = a possible bypass);
 *   unsupported      a probe found the feature absent in this version of the app;
 *   fixture_failure  a fixture step failed, OR a failing step ran while the app asked for a
 *                    data file the fixtures do not provide (the gap is ours, not the app's);
 *   blocked          a failing step ran while the default-deny policy stopped a request the app
 *                    needed (script, data, document...): the sandbox's doing, not the app's;
 *   app_failure?     otherwise an act/check failed: a CANDIDATE app failure;
 *   pass             every step passed.
 * confirmScenario(): a candidate counts as app_failure only when a second attempt, in a fresh
 * browser context with fresh fixtures and a fresh fake repository, fails the SAME step with the
 * SAME code; otherwise it is not_confirmed (reported, never hidden). */
const STATUSES=Object.freeze(['pass','app_failure','fixture_failure','unsupported','blocked','harness_error','not_confirmed']);
const STEP_KINDS=Object.freeze(['fixture','probe','act','check']);
const AREAS=Object.freeze(['load','navigation','filters','decisions','calendar','settings','persistence','isolation']);
const APPS=Object.freeze(['concerts','friends']);
const VIEWPORTS=Object.freeze(['mobile','desktop']);
const REPORT_SCHEMA='paperworld-luna-sandbox-v1';
const CODE=/^[a-z][a-z0-9_]{1,60}(:[a-z0-9_.-]{1,60})?$/;
const DEPENDENCY_TYPES=Object.freeze(['document','script','stylesheet','fetch','xhr','eventsource','websocket','other']);

/* attempt: {steps:[{id,kind,status:'pass'|'fail'|'absent'|'skipped',code?}], harnessError?:code,
 *  undecided:n, fixtureMissing:n, deniedDependencies:n} */
function classifyAttempt(a){
 if(a.harnessError)return {status:'harness_error',code:a.harnessError};
 if((a.undecided|0)>0)return {status:'harness_error',code:'policy_bypass_detected'};
 const steps=a.steps||[];
 const absent=steps.find(s=>s.kind==='probe'&&s.status==='absent');
 if(absent)return {status:'unsupported',step:absent.id,code:absent.code||'feature_absent'};
 const failed=steps.find(s=>s.status==='fail');
 if(!failed)return {status:'pass'};
 if(failed.kind==='fixture')return {status:'fixture_failure',step:failed.id,code:failed.code};
 if(failed.kind==='probe')return {status:'harness_error',step:failed.id,code:failed.code};
 if((a.fixtureMissing|0)>0)return {status:'fixture_failure',step:failed.id,code:'fixture_missing',appCode:failed.code};
 if((a.deniedDependencies|0)>0)return {status:'blocked',step:failed.id,code:'dependency_denied',appCode:failed.code};
 return {status:'app_failure',step:failed.id,code:failed.code,candidate:true};
}
// first, second: classifyAttempt() results. Returns the scenario verdict.
function confirmScenario(first,second){
 if(first.status!=='app_failure')return {...first,attempts:1};
 if(!second)return {status:'not_confirmed',step:first.step,code:first.code,attempts:1,why:'no_second_attempt'};
 if(second.status==='app_failure'&&second.step===first.step&&second.code===first.code)
  return {status:'app_failure',step:first.step,code:first.code,attempts:2,confirmed:true};
 // Whatever the second attempt found about the SANDBOX itself is shown, never hidden.
 if(['harness_error','fixture_failure','blocked'].includes(second.status))return {...second,attempts:2,firstStep:first.step,firstCode:first.code};
 return {status:'not_confirmed',step:first.step,code:first.code,attempts:2,
  why:second.status==='pass'?'passed_on_second_attempt':'different_failure',secondStep:second.step||null,secondCode:second.code||null};
}

// Coverage: per app, per area, per viewport, what was really exercised and how it ended.
function coverage(results){
 const out={};
 for(const app of APPS){
  out[app]={};
  for(const area of AREAS){
   const rows=results.filter(r=>r.app===app&&r.areas.includes(area));
   const byVp={};
   for(const vp of VIEWPORTS){
    const rs=rows.filter(r=>r.viewport===vp);
    byVp[vp]=Object.fromEntries(STATUSES.map(s=>[s,rs.filter(r=>r.status===s).length]));
   }
   const total=rows.length,passed=rows.filter(r=>r.status==='pass').length;
   out[app][area]={scenarios:total,passed,
    state:total===0?'not_covered':rows.every(r=>r.status==='unsupported')?'unsupported':
     rows.some(r=>r.status==='app_failure')?'app_failure':passed===total-rows.filter(r=>r.status==='unsupported').length&&passed>0?'covered':'partial',
    viewports:byVp};
  }
 }
 return out;
}
function summary(results){return Object.fromEntries(STATUSES.map(s=>[s,results.filter(r=>r.status===s).length]))}

/* The report: one entry per scenario run, with reproducible evidence. Codes, counts, booleans,
 * synthetic fixture ids and fixed step ids only; no free page text, no tokens. */
function buildReport({generatedAt,sandbox,sources,results}){
 const sorted=[...results].sort((a,b)=>a.app.localeCompare(b.app)||a.scenario.localeCompare(b.scenario)||a.viewport.localeCompare(b.viewport));
 return {schema:REPORT_SCHEMA,kind:'sandbox_inspection',generatedAt,sandbox,sources,
  summary:summary(sorted),coverage:coverage(sorted),results:sorted};
}

// ---------- strict validation (fail-closed) ----------
const isObj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(o,keys,optional=[])=>isObj(o)&&keys.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>keys.includes(k)||optional.includes(k));
const SHA=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const DIGEST=v=>typeof v==='string'&&/^sha256:[0-9a-f]{64}$/.test(v);
const ISO=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v);
const count=v=>Number.isSafeInteger(v)&&v>=0;
const SECRETISH=/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|sb_secret_|eyJ[A-Za-z0-9_-]{20,}|Bearer\s/;
const RESULT_KEYS=['app','scenario','viewport','areas','status','attempts','steps','evidence'];
const RESULT_OPT=['step','code','appCode','why','confirmed','firstStep','firstCode','secondStep','secondCode'];
const EVIDENCE_KEYS=['appCommit','fixtureDigest','clock','reproduce','requests','writes','storageKeys','pageErrors','consoleErrors'];
const EVIDENCE_OPT=['screenshot','second'];
const REQUEST_KEYS=['app_file','fixture','fixture_missing','mock_github','mock_raw','stub_font_css','stub_image','denied','denied_dependencies','undecided','denied_hosts'];
function validateRequests(q,bad){
 if(!exact(q,REQUEST_KEYS))bad('requests_keys');
 for(const k of REQUEST_KEYS.filter(k=>k!=='denied_hosts'))if(!count(q[k]))bad('requests_count');
 if(!Array.isArray(q.denied_hosts)||q.denied_hosts.length>40||!q.denied_hosts.every(h=>exact(h,['host','reason','count'])&&
  /^[a-z0-9.-]{0,120}$/.test(h.host)&&CODE.test(h.reason)&&count(h.count)))bad('denied_hosts');
}
function validateEvidence(e,bad){
 if(!exact(e,EVIDENCE_KEYS,EVIDENCE_OPT))bad('evidence_keys');
 if(!(e.appCommit===null||SHA(e.appCommit)))bad('evidence_commit');
 if(!DIGEST(e.fixtureDigest))bad('evidence_fixture_digest');
 if(!ISO(e.clock))bad('evidence_clock');
 if(typeof e.reproduce!=='string'||e.reproduce.length>400||!e.reproduce.startsWith('node scripts/luna-sandbox.cjs '))bad('evidence_reproduce');
 validateRequests(e.requests,bad);
 if(!Array.isArray(e.writes)||e.writes.length>50||!e.writes.every(w=>exact(w,['method','kind','paths','message','at'])&&
  ['PATCH','PUT'].includes(w.method)&&w.kind==='commit'&&Array.isArray(w.paths)&&w.paths.every(p=>/^data\/[a-z0-9-]+\.json$/.test(p))&&
  typeof w.message==='string'&&w.message.length<=200&&ISO(w.at)))bad('evidence_writes');
 if(!Array.isArray(e.storageKeys)||e.storageKeys.length>30||!e.storageKeys.every(k=>typeof k==='string'&&/^[a-z0-9_]{1,60}$/.test(k)))bad('evidence_storage');
 if(!count(e.pageErrors)||!count(e.consoleErrors))bad('evidence_errors');
 if(e.screenshot!==undefined&&!(typeof e.screenshot==='string'&&/^[a-z0-9._-]{1,120}\.png$/.test(e.screenshot)))bad('evidence_screenshot');
 if(e.second!==undefined)validateEvidence({...e.second,second:undefined,screenshot:e.second.screenshot},bad);
}
function validateReport(r){
 const bad=why=>{throw Error('bad_sandbox_report:'+why)};
 if(!exact(r,['schema','kind','generatedAt','sandbox','sources','summary','coverage','results']))bad('top_level');
 if(r.schema!==REPORT_SCHEMA||r.kind!=='sandbox_inspection')bad('schema');
 if(!ISO(r.generatedAt))bad('generatedAt');
 if(!exact(r.sandbox,['clock','timezone','fixtureDigest','network','viewports']))bad('sandbox');
 if(r.sandbox.network!=='default_deny_local_only'||!DIGEST(r.sandbox.fixtureDigest)||!ISO(r.sandbox.clock))bad('sandbox');
 if(!Array.isArray(r.sandbox.viewports)||!r.sandbox.viewports.every(v=>VIEWPORTS.includes(v)))bad('sandbox');
 if(!isObj(r.sources)||!Object.keys(r.sources).every(k=>APPS.includes(k)))bad('sources');
 for(const s of Object.values(r.sources))if(!exact(s,['repository','commit','checkoutProven'])||!(s.commit===null||SHA(s.commit))||s.checkoutProven!==SHA(s.commit))bad('source');
 if(!Array.isArray(r.results)||r.results.length>400)bad('results');
 const ids=new Set();
 for(const x of r.results){
  if(!exact(x,RESULT_KEYS,RESULT_OPT))bad('result_keys');
  if(!APPS.includes(x.app)||!Object.hasOwn(r.sources,x.app)||!VIEWPORTS.includes(x.viewport)||!STATUSES.includes(x.status))bad('result_value');
  if(typeof x.scenario!=='string'||!/^(lm|fe)\.[a-z_]{2,40}$/.test(x.scenario))bad('result_scenario');
  const id=x.app+'|'+x.scenario+'|'+x.viewport;if(ids.has(id))bad('result_duplicate');ids.add(id);
  if(!Array.isArray(x.areas)||!x.areas.length||!x.areas.every(a=>AREAS.includes(a)))bad('result_areas');
  if(![1,2].includes(x.attempts))bad('result_attempts');
  for(const k of ['code','appCode','firstCode','secondCode'])if(x[k]!=null&&!CODE.test(x[k]))bad('result_code');
  for(const k of ['step','firstStep','secondStep'])if(x[k]!=null&&!/^[a-z][a-z0-9_]{1,60}$/.test(x[k]))bad('result_step');
  if(x.status==='pass'&&(x.code||x.step))bad('result_pass_with_failure');
  if(x.status!=='pass'&&!x.code)bad('result_failure_without_code');
  if(x.status==='app_failure'&&!(x.attempts===2&&x.confirmed===true))bad('app_failure_unconfirmed');
  if(!Array.isArray(x.steps)||x.steps.length>60||!x.steps.every(s=>exact(s,['id','kind','status'],['code'])&&/^[a-z][a-z0-9_]{1,60}$/.test(s.id)&&
   STEP_KINDS.includes(s.kind)&&['pass','fail','absent','skipped'].includes(s.status)&&(s.code===undefined||CODE.test(s.code))))bad('result_steps');
  validateEvidence(x.evidence,bad);
  if(x.evidence.fixtureDigest!==r.sandbox.fixtureDigest||x.evidence.appCommit!==r.sources[x.app].commit)bad('evidence_provenance');
 }
 const s=summary(r.results);
 if(!exact(r.summary,STATUSES)||STATUSES.some(k=>r.summary[k]!==s[k]))bad('summary');
 if(JSON.stringify(r.coverage)!==JSON.stringify(coverage([...r.results])))bad('coverage');
 if(SECRETISH.test(JSON.stringify(r)))bad('secret_like_content');
 if(JSON.stringify(r).length>2*1024*1024)bad('too_large');
 return true;
}
module.exports=Object.freeze({classifyAttempt,confirmScenario,coverage,summary,buildReport,validateReport,
 STATUSES,STEP_KINDS,AREAS,APPS,VIEWPORTS,REPORT_SCHEMA,DEPENDENCY_TYPES});
