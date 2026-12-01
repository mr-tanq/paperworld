'use strict';
/* Luna 2.0 — one report contract for every Luna check (L2 data health, L3 app
 * inspection), so that L4 stores and shows them the same way.
 * Envelope: {schema, kind, generatedAt, sources, summary, checks[]}.
 * Each check: {id, area, repo, status, state, reason, evidence}:
 *   status  the kind's own vocabulary (L2: ok/warning/fail/stale/unknown;
 *           L3: pass/fail/not_tested/blocked/inspector_error);
 *   state   the SHARED vocabulary (ok/warning/fail/stale/unknown), derived from
 *           status by a fixed table: anything that was not verified is `unknown`.
 * validateReport() refuses any report that does not follow this (fail-closed). */
const STATES=Object.freeze(['ok','warning','fail','stale','unknown']);
const KINDS=Object.freeze({
 data_health:Object.freeze({schemas:['paperworld-listening-health-v2'],status:Object.freeze({ok:'ok',warning:'warning',fail:'fail',stale:'stale',unknown:'unknown'})}),
 app_inspection:Object.freeze({schemas:['paperworld-listening-inspection-v1'],status:Object.freeze({pass:'ok',fail:'fail',not_tested:'unknown',blocked:'unknown',inspector_error:'unknown'})})
});
const stateOf=(kind,status)=>KINDS[kind]&&Object.hasOwn(KINDS[kind].status,status)?KINDS[kind].status[status]:null;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function validateReport(r){
 const bad=why=>{throw Error('bad_report:'+why)};
 if(!r||typeof r!=='object')bad('not_an_object');
 const k=KINDS[r.kind];if(!k)bad('kind');if(!k.schemas.includes(r.schema))bad('schema');
 if(!ISO.test(r.generatedAt||''))bad('generatedAt');
 if(!r.sources||typeof r.sources!=='object')bad('sources');
 if(!Array.isArray(r.checks))bad('checks');
 const ids=new Set();
 for(const c of r.checks){
  if(!c||typeof c!=='object')bad('check');
  if(!/^[a-z][a-z0-9_.]{2,100}$/.test(c.id||'')||ids.has(c.id))bad('check_id');ids.add(c.id);
  if(!/^[a-z][a-z_]{1,30}$/.test(c.area||''))bad('area');
  if(!['concerts','friends','*'].includes(c.repo))bad('repo');
  if(stateOf(r.kind,c.status)===null)bad('status');
  if(c.state!==stateOf(r.kind,c.status))bad('state');
  if(!/^[a-z][a-z0-9_]{0,60}$/.test(c.reason||''))bad('reason');
  if(!c.evidence||typeof c.evidence!=='object'||Array.isArray(c.evidence))bad('evidence');
  for(const v of Object.values(c.evidence))if(!(v===null||['string','number','boolean'].includes(typeof v)||(Array.isArray(v)&&v.every(x=>typeof x==='string'))))bad('evidence_value');
 }
 const summary=Object.fromEntries(Object.keys(k.status).map(s=>[s,r.checks.filter(c=>c.status===s).length]));
 if(JSON.stringify(summary)!==JSON.stringify(r.summary))bad('summary');
 return true;
}
module.exports=Object.freeze({validateReport,stateOf,KINDS,STATES});
