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
const REPOSITORIES=Object.freeze({concerts:'mr-tanq/concerts',friends:'mr-tanq/listening-mirror-friends'});
const VIEWPORTS=Object.freeze(['mobile','desktop']);
const REPORT_SCHEMA='paperworld-luna-sandbox-v1';
const CODE=/^[a-z][a-z0-9_]{1,60}(:[a-z0-9_.-]{1,60})?$/;
const DEPENDENCY_TYPES=Object.freeze(['document','script','stylesheet','fetch','xhr','eventsource','websocket','other']);

/* A pass is only a COMPLETE pass (steps exist, all ran, a check passed, no missing fixture, no
 * denied dependency); otherwise the attempt is harness_error / fixture_failure / blocked.
 * attempt: {steps:[{id,kind,status:'pass'|'fail'|'absent'|'skipped',code?}], harnessError?:code,
 *  undecided:n, fixtureMissing:n, deniedDependencies:n} */
function classifyAttempt(a){
 if(a.harnessError)return {status:'harness_error',code:a.harnessError};
 if((a.undecided|0)>0)return {status:'harness_error',code:'policy_bypass_detected'};
 const steps=a.steps||[];
 if(!steps.length)return {status:'harness_error',code:'scenario_without_steps'};
 const absent=steps.find(s=>s.kind==='probe'&&s.status==='absent');
 if(absent)return {status:'unsupported',step:absent.id,code:absent.code||'feature_absent'};
 const failed=steps.find(s=>s.status==='fail');
 if(!failed){
  // A pass must be a COMPLETE pass: every step ran, at least one real check passed, the app got
  // every data file it asked for and no request it depended on was denied.
  if(steps.some(s=>s.status!=='pass'))return {status:'harness_error',code:'steps_not_run'};
  if(!steps.some(s=>s.kind==='check'))return {status:'harness_error',code:'scenario_without_checks'};
  if((a.fixtureMissing|0)>0)return {status:'fixture_failure',code:'fixture_missing'};
  if((a.deniedDependencies|0)>0)return {status:'blocked',code:'dependency_denied'};
  return {status:'pass'};
 }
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
/* Privacy: token shapes, auth headers, e-mail addresses, local file paths. */
const SECRETISH=/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|sb_secret_|sb_publishable_|eyJ[A-Za-z0-9_-]{20,}|Bearer\s|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[a-z]{2,}|\/home\/|\/Users\/|\/root\/|[A-Za-z]:\\\\/;
/* Commit messages are kept only in the apps' own fixed "chore: <verb ...> <synthetic id> (app)"
 * form; every token must be a plain word, a small number or a SYNTHETIC fixture id. The runner
 * replaces anything else by REDACTED before it reaches the report. */
const REDACTED='chore: [redacted] (app)';
const MESSAGE_TOKEN=/^(?:[a-z]{1,20}|\d{1,3}|concert\(s\)|(?:rec|planned|archive)-sandbox-[a-z0-9]{1,20}|sandbox-event-\d{1,3})$/;
function safeMessage(m){
 if(m===REDACTED)return true;
 if(typeof m!=='string'||m.length>120||!m.startsWith('chore: ')||!m.endsWith(' (app)'))return false;
 const words=m.slice(7,-6).split(' ');
 return words.length>=1&&words.length<=8&&words.every(w=>MESSAGE_TOKEN.test(w));
}
const reproduceLine=(app,repository,commit,scenario,viewport)=>
 `node scripts/luna-sandbox.cjs --${app} <checkout of ${repository}${commit?'@'+commit.slice(0,12):''}> --scenario ${scenario} --viewport ${viewport} --out sandbox.json`;
const screenshotName=(scenario,viewport,attempt)=>`${scenario}-${viewport}-a${attempt}.png`;
const RESULT_KEYS=['app','scenario','viewport','areas','status','attempts','steps','evidence'];
const VERDICT_KEYS=['status','attempts','step','code','appCode','why','confirmed','firstStep','firstCode','secondStep','secondCode'];
const RESULT_OPT=VERDICT_KEYS.filter(k=>!RESULT_KEYS.includes(k));
const EVIDENCE_KEYS=['appCommit','fixtureDigest','clock','reproduce','harnessError','requests','writes','storageKeys','pageErrors','consoleErrors'];
const EVIDENCE_OPT=['screenshot','screenshotSha256','second'];
const SECOND_KEYS=[...EVIDENCE_KEYS,'steps'];
const REQUEST_KEYS=['app_file','fixture','fixture_missing','mock_github','mock_raw','stub_font_css','stub_image','denied','denied_expected','denied_dependencies','undecided','denied_hosts'];
const STEP_ID=/^[a-z][a-z0-9_]{1,60}$/;
function validateRequests(q,bad){
 if(!exact(q,REQUEST_KEYS))bad('requests_keys');
 for(const k of REQUEST_KEYS.filter(k=>k!=='denied_hosts'))if(!count(q[k]))bad('requests_count');
 if(q.denied_expected+q.denied_dependencies>q.denied)bad('requests_count');
 if(!Array.isArray(q.denied_hosts)||q.denied_hosts.length>40||!q.denied_hosts.every(h=>exact(h,['host','reason','count'])&&
  /^[a-z0-9.-]{0,120}$/.test(h.host)&&CODE.test(h.reason)&&count(h.count)))bad('denied_hosts');
}
function validSteps(steps){
 return Array.isArray(steps)&&steps.length<=60&&steps.every(s=>exact(s,['id','kind','status'],['code'])&&STEP_ID.test(s.id)&&
  STEP_KINDS.includes(s.kind)&&['pass','fail','absent','skipped'].includes(s.status)&&(s.code===undefined||CODE.test(s.code))&&
  (s.status==='pass'||s.status==='skipped')===(s.code===undefined));
}
/* One attempt's evidence. x = the result, attempt = 1 | 2, src = the app's source. */
function validateEvidence(e,x,attempt,src,sandbox,bad){
 if(!exact(e,attempt===1?EVIDENCE_KEYS:SECOND_KEYS,attempt===1?EVIDENCE_OPT:['screenshot','screenshotSha256']))bad('evidence_keys');
 if(e.appCommit!==src.commit||!(e.appCommit===null||SHA(e.appCommit)))bad('evidence_provenance');
 if(e.fixtureDigest!==sandbox.fixtureDigest||!DIGEST(e.fixtureDigest))bad('evidence_provenance');
 if(e.clock!==sandbox.clock||!ISO(e.clock))bad('evidence_provenance');
 if(e.reproduce!==reproduceLine(x.app,src.repository,src.commit,x.scenario,x.viewport))bad('evidence_reproduce');
 if(!(e.harnessError===null||CODE.test(e.harnessError)))bad('evidence_harness');
 validateRequests(e.requests,bad);
 if(!Array.isArray(e.writes)||e.writes.length>50||!e.writes.every(w=>exact(w,['method','kind','paths','message','at'])&&
  ['PATCH','PUT'].includes(w.method)&&w.kind==='commit'&&Array.isArray(w.paths)&&w.paths.length>=1&&w.paths.length<=10&&
  w.paths.every(p=>/^data\/[a-z0-9-]+\.json$/.test(p))&&safeMessage(w.message)&&w.at===sandbox.clock))bad('evidence_writes');
 if(!Array.isArray(e.storageKeys)||e.storageKeys.length>30||!e.storageKeys.every(k=>typeof k==='string'&&/^[a-z0-9_]{1,60}$/.test(k)))bad('evidence_storage');
 if(!count(e.pageErrors)||!count(e.consoleErrors))bad('evidence_errors');
 // A screenshot exists only for a failed attempt, under its fixed name, with its content hash.
 if((e.screenshot===undefined)!==(e.screenshotSha256===undefined))bad('evidence_screenshot');
 if(e.screenshot!==undefined&&(e.screenshot!==screenshotName(x.scenario,x.viewport,attempt)||!/^sha256:[0-9a-f]{64}$/.test(e.screenshotSha256)))bad('evidence_screenshot');
 if(attempt===2&&!validSteps(e.steps))bad('second_steps');
}
const attemptOf=(steps,e)=>({steps,harnessError:e.harnessError,undecided:e.requests.undecided,
 fixtureMissing:e.requests.fixture_missing,deniedDependencies:e.requests.denied_dependencies});
const norm=v=>v===undefined?null:v;
function validateReport(r){
 const bad=why=>{throw Error('bad_sandbox_report:'+why)};
 // Privacy first: nothing secret-like, no e-mail address, no local path anywhere in the report.
 if(SECRETISH.test(JSON.stringify(r)))bad('secret_like_content');
 if(!exact(r,['schema','kind','generatedAt','sandbox','sources','summary','coverage','results']))bad('top_level');
 if(r.schema!==REPORT_SCHEMA||r.kind!=='sandbox_inspection')bad('schema');
 if(!ISO(r.generatedAt))bad('generatedAt');
 if(!exact(r.sandbox,['clock','timezone','fixtureDigest','network','viewports']))bad('sandbox');
 if(r.sandbox.network!=='default_deny_local_only'||!DIGEST(r.sandbox.fixtureDigest)||!ISO(r.sandbox.clock))bad('sandbox');
 if(!Array.isArray(r.sandbox.viewports)||!r.sandbox.viewports.every(v=>VIEWPORTS.includes(v)))bad('sandbox');
 if(!isObj(r.sources)||!Object.keys(r.sources).every(k=>APPS.includes(k)))bad('sources');
 for(const [app,s] of Object.entries(r.sources))
  if(!exact(s,['repository','commit','checkoutProven'])||s.repository!==REPOSITORIES[app]||!(s.commit===null||SHA(s.commit))||s.checkoutProven!==SHA(s.commit))bad('source');
 if(!Array.isArray(r.results)||r.results.length>400)bad('results');
 const ids=new Set();
 for(const x of r.results){
  if(!exact(x,RESULT_KEYS,RESULT_OPT))bad('result_keys');
  if(!APPS.includes(x.app)||!Object.hasOwn(r.sources,x.app)||!r.sandbox.viewports.includes(x.viewport)||!STATUSES.includes(x.status))bad('result_value');
  if(typeof x.scenario!=='string'||!/^(lm|fe)\.[a-z_]{2,40}$/.test(x.scenario)||x.scenario.slice(0,2)!==(x.app==='concerts'?'lm':'fe'))bad('result_scenario');
  const id=x.app+'|'+x.scenario+'|'+x.viewport;if(ids.has(id))bad('result_duplicate');ids.add(id);
  if(!Array.isArray(x.areas)||!x.areas.length||new Set(x.areas).size!==x.areas.length||!x.areas.every(a=>AREAS.includes(a)))bad('result_areas');
  if(![1,2].includes(x.attempts))bad('result_attempts');
  for(const k of ['code','appCode','firstCode','secondCode'])if(x[k]!=null&&!CODE.test(x[k]))bad('result_code');
  for(const k of ['step','firstStep','secondStep'])if(x[k]!=null&&!STEP_ID.test(x[k]))bad('result_step');
  if(x.status==='pass'&&(x.code||x.step))bad('result_pass_with_failure');
  if(x.status!=='pass'&&!x.code)bad('result_failure_without_code');
  if(x.status==='app_failure'&&!(x.attempts===2&&x.confirmed===true))bad('app_failure_unconfirmed');
  if(!validSteps(x.steps))bad('result_steps');
  const src=r.sources[x.app];
  validateEvidence(x.evidence,x,1,src,r.sandbox,bad);
  if(x.evidence.second!==undefined)validateEvidence(x.evidence.second,x,2,src,r.sandbox,bad);
  if((x.attempts===2)!==(x.evidence.second!==undefined))bad('result_attempts');
  // Without a proven, clean checkout of a known commit NO result of that app counts.
  if(!src.checkoutProven&&!(x.status==='harness_error'&&x.code==='checkout_unproven'&&x.steps.length===0))bad('result_without_proven_checkout');
  // The verdict must be exactly what the recorded steps and evidence give.
  const c1=classifyAttempt(attemptOf(x.steps,x.evidence));
  if(x.code==='checkout_unproven'&&src.checkoutProven)bad('verdict_mismatch');
  const c2=x.evidence.second?classifyAttempt(attemptOf(x.evidence.second.steps,x.evidence.second)):null;
  if((c1.status==='app_failure')!==(c2!==null))bad('verdict_mismatch');
  // Screenshots are taken of FAILED attempts only.
  if(x.evidence.screenshot&&c1.status==='pass')bad('evidence_screenshot');
  if(c2&&x.evidence.second.screenshot&&c2.status==='pass')bad('evidence_screenshot');
  const {candidate,...v}=confirmScenario(c1,c2);
  if(!VERDICT_KEYS.every(k=>norm(v[k])===norm(x[k])))bad('verdict_mismatch');
  if(x.status==='app_failure'){
   const f1=x.steps.find(s=>s.status==='fail'),f2=x.evidence.second.steps.find(s=>s.status==='fail');
   if(!f1||!f2||f1.id!==x.step||f2.id!==x.step||f1.code!==x.code||f2.code!==x.code)bad('verdict_mismatch');
  }
 }
 const s=summary(r.results);
 if(!exact(r.summary,STATUSES)||STATUSES.some(k=>r.summary[k]!==s[k]))bad('summary');
 if(JSON.stringify(r.coverage)!==JSON.stringify(coverage([...r.results])))bad('coverage');
 if(JSON.stringify(r).length>2*1024*1024)bad('too_large');
 return true;
}
module.exports=Object.freeze({safeMessage,reproduceLine,screenshotName,REDACTED,SECRETISH,REPOSITORIES,classifyAttempt,confirmScenario,coverage,summary,buildReport,validateReport,
 STATUSES,STEP_KINDS,AREAS,APPS,VIEWPORTS,REPORT_SCHEMA,DEPENDENCY_TYPES});
