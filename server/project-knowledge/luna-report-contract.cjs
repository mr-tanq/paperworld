'use strict';
/* Luna 2.0 — one report contract for every Luna check (L2 data health, L3 app
 * inspection), so that L4 stores and shows them the same way.
 * Envelope: {schema, kind, generatedAt, sources, summary, checks[]} (+ the kind's own
 * listed top-level fields, nothing else).
 * Each check: exactly {id, area, repo, status, state, reason, evidence}:
 *   status  the kind's own vocabulary (L2: ok/warning/fail/stale/unknown;
 *           L3: pass/fail/not_tested/blocked/inspector_error);
 *   state   the SHARED vocabulary (ok/warning/fail/stale/unknown), derived from
 *           status by a fixed table: anything that was not verified is `unknown`.
 * validateReport() is STRICT and fail-closed, per kind:
 *  - evidence: only the kind's allowlisted keys, each with its own validator (the same
 *    allowlists the producers use), within size limits;
 *  - reasons, areas, ids and repos from fixed lists per kind (the producers' own lists);
 *  - sources: an exact schema per kind (repository and URL fixed per app; SHAs as
 *    40-hex or null) with provenance rules (nothing is "proven" without its SHA; the
 *    inspected version exists only if the deployment was proven and did not change
 *    during the inspection) and consistency with the deployment checks;
 *  - limits on the number of checks, evidence keys, string and array sizes, total size. */
const {TARGETS}=require('./inspector-policy.cjs');
const STATES=Object.freeze(['ok','warning','fail','stale','unknown']);
const LIMITS=Object.freeze({checks:400,evidenceKeys:40,string:120,array:20,bytes:512*1024});
const SHA=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const isBool=v=>typeof v==='boolean';
const REPOSITORY=Object.freeze({concerts:TARGETS.concerts.repository,friends:TARGETS.friends.repository});
const URL_OF=Object.freeze({concerts:TARGETS.concerts.origin+TARGETS.concerts.base,friends:TARGETS.friends.origin+TARGETS.friends.base});
const isObj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exactKeys=(o,keys)=>isObj(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));

// data_health sources: {concerts|friends: {repository, sha, proven}}; proven needs its SHA.
function healthSources(s,_checks,bad){
 if(!exactKeys(s,['concerts','friends']))bad('sources_keys');
 for(const k of ['concerts','friends']){
  const x=s[k];
  if(!exactKeys(x,['repository','sha','proven']))bad('source_keys');
  if(x.repository!==REPOSITORY[k])bad('source_repository');
  if(!(x.sha===null||SHA(x.sha)))bad('source_sha');
  if(!isBool(x.proven)||(x.proven&&!SHA(x.sha)))bad('source_provenance');
 }
}
// app_inspection sources: one per inspected app; provenance of what was inspected.
const INSPECTION_SOURCE=Object.freeze(['repository','url','latestMainSha','checkoutProven','inventorySha','inventorySource',
 'deployedSha','deployedShaAfter','deployedProven','deploymentStable','deploymentPending','contentMatchesMain','inspectedSha']);
function inspectionSources(s,checks,bad){
 if(!isObj(s))bad('sources');
 const keys=Object.keys(s);
 if(keys.length===0||!keys.every(k=>k==='concerts'||k==='friends'))bad('sources_keys');
 for(const k of keys){
  const x=s[k];
  if(!exactKeys(x,INSPECTION_SOURCE))bad('source_keys');
  if(x.repository!==REPOSITORY[k]||x.url!==URL_OF[k])bad('source_target');
  for(const f of ['latestMainSha','inventorySha','deployedSha','deployedShaAfter','inspectedSha'])if(!(x[f]===null||SHA(x[f])))bad('source_sha');
  for(const f of ['checkoutProven','deployedProven'])if(!isBool(x[f]))bad('source_flag');
  for(const f of ['deploymentStable','deploymentPending','contentMatchesMain'])if(!(x[f]===null||isBool(x[f])))bad('source_flag');
  if(!['checkout','stored','none'].includes(x.inventorySource))bad('source_inventory');
  // Provenance: nothing is proven without its SHA, and nothing is inspected "at" a SHA
  // unless the deployment was proven before AND after and did not change.
  if(x.checkoutProven!==SHA(x.latestMainSha))bad('source_provenance');
  if(x.inventorySource==='none'?x.inventorySha!==null:!SHA(x.inventorySha))bad('source_provenance');
  if(x.inventorySource==='checkout'&&x.inventorySha!==x.latestMainSha)bad('source_provenance');
  if(x.deployedProven!==(SHA(x.deployedSha)&&SHA(x.deployedShaAfter)))bad('source_provenance');
  if(x.deploymentStable!==(x.deployedProven?x.deployedSha===x.deployedShaAfter:null))bad('source_provenance');
  // ...and not while a newer deployment is in progress or the live content contradicts it.
  if(x.inspectedSha!==(x.deploymentStable===true&&x.deploymentPending===false&&x.contentMatchesMain!==false?x.deployedSha:null))bad('source_provenance');
 }
 for(const c of checks){
  if(!Object.hasOwn(s,c.repo))bad('check_without_source');
  if(c.id==='deployment.'+c.repo){
   const x=s[c.repo];
   if(c.evidence.deployedSha!==x.deployedSha||c.evidence.deployedShaAfter!==x.deployedShaAfter||
      c.evidence.latestMainSha!==x.latestMainSha||c.evidence.inventorySha!==x.inventorySha||
      c.evidence.deploymentPending!==x.deploymentPending||c.evidence.contentMatchesMain!==x.contentMatchesMain)bad('deployment_provenance');
   if(c.status==='pass'&&!(x.inspectedSha!==null&&x.inspectedSha===x.latestMainSha&&x.inspectedSha===x.inventorySha))bad('deployment_provenance');
  }
 }
}
const KINDS=Object.freeze({
 data_health:Object.freeze({schemas:['paperworld-listening-health-v2'],
  status:Object.freeze({ok:'ok',warning:'warning',fail:'fail',stale:'stale',unknown:'unknown'}),
  areas:['actions','data','discovery','friends','knowledge','lastfm','setlists','tickets'],repos:['concerts','friends','*'],
  id:/^[a-z][a-z0-9_]{1,30}\.[a-z0-9_.]{2,80}$/,idRepo:null,
  top:{scheduleSource:v=>['checkouts','stored_inventory','none'].includes(v)},
  evidence:()=>require('./listening-health.cjs').EVIDENCE,reasons:()=>require('./listening-health.cjs').REASONS,sources:healthSources}),
 app_inspection:Object.freeze({schemas:['paperworld-listening-inspection-v1'],
  status:Object.freeze({pass:'ok',fail:'fail',not_tested:'unknown',blocked:'unknown',inspector_error:'unknown'}),
  areas:['load','onboarding','views','settings','navigation','errors','images','network','coverage','deployment'],repos:['concerts','friends'],
  id:/^(inspect\.(concerts|friends)\.(mobile|desktop)\.(load|onboarding|settings|back|errors|images|network|coverage|view\.[a-z]{2,20})|deployment\.(concerts|friends))$/,
  idRepo:id=>id.split('.')[1],
  top:{},
  evidence:()=>require('./inspector-checks.cjs').EVIDENCE,reasons:()=>require('./inspector-checks.cjs').REASONS,sources:inspectionSources})
});
const stateOf=(kind,status)=>KINDS[kind]&&Object.hasOwn(KINDS[kind].status,status)?KINDS[kind].status[status]:null;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CHECK_KEYS=Object.freeze(['id','area','repo','status','state','reason','evidence']);
function validateReport(r){
 const bad=why=>{throw Error('bad_report:'+why)};
 if(!isObj(r))bad('not_an_object');
 const k=Object.hasOwn(KINDS,r.kind)?KINDS[r.kind]:null;if(!k)bad('kind');if(!k.schemas.includes(r.schema))bad('schema');
 let size=0;try{size=JSON.stringify(r).length}catch(_){bad('not_serializable')}
 if(size>LIMITS.bytes)bad('too_large');
 const top=['schema','kind','generatedAt','sources','summary','checks',...Object.keys(k.top)];
 for(const key of Object.keys(r))if(!top.includes(key))bad('top_level_key');
 for(const [key,ok] of Object.entries(k.top))if(Object.hasOwn(r,key)&&!ok(r[key]))bad('top_level_value');
 if(!ISO.test(r.generatedAt||'')||!Number.isFinite(Date.parse(r.generatedAt)))bad('generatedAt');
 if(!Array.isArray(r.checks))bad('checks');
 if(r.checks.length>LIMITS.checks)bad('too_many_checks');
 const allowed=k.evidence(),reasons=k.reasons(),ids=new Set();
 for(const c of r.checks){
  if(!exactKeys(c,CHECK_KEYS))bad('check_keys');
  if(typeof c.id!=='string'||!k.id.test(c.id)||ids.has(c.id))bad('check_id');ids.add(c.id);
  if(!k.areas.includes(c.area))bad('area');
  if(!k.repos.includes(c.repo))bad('repo');
  if(k.idRepo&&k.idRepo(c.id)!==c.repo)bad('repo');
  if(stateOf(r.kind,c.status)===null)bad('status');
  if(c.state!==stateOf(r.kind,c.status))bad('state');
  if(typeof c.reason!=='string'||!reasons.includes(c.reason))bad('reason');
  if(!isObj(c.evidence))bad('evidence');
  const ev=Object.entries(c.evidence);
  if(ev.length>LIMITS.evidenceKeys)bad('evidence_size');
  for(const [key,v] of ev){
   if(!Object.hasOwn(allowed,key))bad('evidence_key');
   if(typeof v==='string'&&v.length>LIMITS.string)bad('evidence_size');
   if(Array.isArray(v)&&(v.length>LIMITS.array||v.some(x=>typeof x!=='string'||x.length>LIMITS.string)))bad('evidence_size');
   if(isObj(v))bad('evidence_value');
   let ok=false;try{ok=allowed[key](v)===true}catch(_){ok=false}
   if(!ok)bad('evidence_value');
  }
 }
 k.sources(r.sources,r.checks,bad);
 const summary=Object.fromEntries(Object.keys(k.status).map(s=>[s,r.checks.filter(c=>c.status===s).length]));
 if(!exactKeys(r.summary,Object.keys(summary))||Object.keys(summary).some(s=>r.summary[s]!==summary[s]))bad('summary');
 return true;
}
module.exports=Object.freeze({validateReport,stateOf,KINDS,STATES,LIMITS});
