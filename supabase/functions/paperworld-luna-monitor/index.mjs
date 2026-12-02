/* Luna L6 — Proactive Monitoring (Edge Function). Deterministic: database reads + fixed rules.
 * No AI, no GitHub, no Developer missions, no assignment of any kind, no new secret.
 * NOT ACTIVE until the owner approves: settings start 'off'; a dry run (7 days, writes no chat
 * message) needs its own approval, and live needs another one after the dry run (enforced in SQL).
 * Two independent kill switches: env PAPERWORLD_LUNA_MONITOR_KILL=1 (nothing is read) and the
 * owner's own `killed` flag. Pause keeps watching but delivers nothing.
 * Refuses to run until the legacy automatic Luna Developer missions are confirmed off
 * (env PAPERWORLD_LUNA_LEGACY_MISSIONS_OFF=1, set after the safety PR is deployed). */
import {detect,snapshot,eventRow,plan,isQuiet} from './monitor.mjs';
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE=500,MAX_ROWS=5000,MAX_EVENTS=500;
const respond=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});

function createMonitor({environment,fetcher=fetch,clock=Date.now}={}){
 const env=k=>{try{return environment?.(k)}catch(_){return undefined}};
 function dbKey(){
  try{const m=JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default;if(typeof m==='string'&&m.startsWith('sb_secret_'))return m}catch(_){}
  const l=env('SUPABASE_SERVICE_ROLE_KEY');return typeof l==='string'&&l.length>20?l:null;
 }
 async function db(path,method='GET',body,prefer){
  const key=dbKey();if(!key)throw Error('backend_credential_unavailable');
  const r=await fetcher(BASE+'/rest/v1/'+path,{method,redirect:'error',signal:AbortSignal.timeout(10000),
   headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),Accept:'application/json',
    'Content-Type':'application/json',...(prefer?{Prefer:prefer}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!r?.ok)throw Error('database_request_failed');
  return r.status===204?null:r.json();
 }
 // Bounded pagination over a total order; only an empty page proves the end (server max rows).
 async function paged(table,fields,filter,order){
  const rows=[];let offset=0;
  for(let i=0;i<MAX_ROWS/PAGE+2;i++){
   const got=await db(table+'?select='+fields+filter+'&order='+order+'&limit='+PAGE+'&offset='+offset);
   if(!Array.isArray(got))throw Error('database_shape');
   if(!got.length)return {rows,complete:true};
   rows.push(...got);offset+=got.length;
   if(rows.length>MAX_ROWS)return {rows,complete:false};
  }
  return {rows,complete:false};
 }
 async function runOnce(){
  if(env('PAPERWORLD_LUNA_MONITOR_KILL')==='1')return {state:'killed_by_environment'};
  const owner=env('PAPERWORLD_OWNER_ID');
  if(typeof owner!=='string'||!UUID.test(owner))return {state:'owner_not_configured'};
  if(env('PAPERWORLD_LUNA_LEGACY_MISSIONS_OFF')!=='1')return {state:'safety_precondition_missing'};
  if(!dbKey())return {state:'credentials_unavailable'};
  const o='&owner_id=eq.'+owner,startedAt=new Date(clock()).toISOString();
  const settings=(await db('paperworld_luna_monitor_settings_v1?select=mode,paused,killed,baseline_at,dry_run_until,live_approved_at'+o+'&limit=1'))?.[0];
  if(settings?.killed===true)return {state:'killed'};
  if(!settings||settings.mode==='off')return {state:'off'};
  const mode=settings.mode;
  const log=async(outcome,c={})=>{await db('paperworld_luna_monitor_runs_v1','POST',{owner_id:owner,mode,outcome,detected:c.detected||0,
   delivered:c.delivered||0,held:c.held||0,started_at:startedAt},'return=minimal').catch(()=>null);
   return {state:outcome,mode,...c,...(mode==='dry_run'&&Date.parse(settings.dry_run_until)<=clock()?{dryRunComplete:true}:{})}};
  try{
   const F='id,kind,check_id,area,repo,status,state,reason,last_inspection_id';
   const findings=await paged('paperworld_luna_findings_v1',F,o,'id.asc');
   const seen=await paged('paperworld_luna_monitor_seen_v1','finding_id,status,state,last_inspection_id',o,'finding_id.asc');
   // Never judge on a partial picture: a missing finding would look "new" or a missing one "resolved".
   if(!findings.complete||!seen.complete)return log('incomplete');
   const all=detect(seen.rows,findings.rows);
   const events=all.slice(0,MAX_EVENTS);
   // Findings whose change could not be recorded keep their previous snapshot, so the next run sees them again.
   const skipped=new Set(all.slice(MAX_EVENTS).map(e=>e.finding.id)),prev=new Map(seen.rows.map(s=>[s.finding_id,s]));
   const snap=snapshot(findings.rows).map(s=>skipped.has(s.finding_id)?prev.get(s.finding_id)&&{...prev.get(s.finding_id),last_inspection_id:prev.get(s.finding_id).last_inspection_id||''}:s).filter(Boolean);
   // Evidence: the exact check (or derived check) that last saw each changed finding, and its report.
   const insIds=[...new Set(events.map(e=>e.finding.last_inspection_id).filter(x=>UUID.test(x||'')))].slice(0,100);
   const checkIds=[...new Set(events.map(e=>e.finding.check_id))].slice(0,200);
   let checks=[],derived=[],inspections=[];
   if(insIds.length){
    const ins='&inspection_id=in.('+insIds.join(',')+')',ids='&check_id=in.('+checkIds.map(c=>encodeURIComponent(c)).join(',')+')';
    [checks,derived,inspections]=await Promise.all([
     db('paperworld_luna_checks_v1?select=inspection_id,check_id,evidence'+o+ins+ids+'&limit=1000'),
     db('paperworld_luna_derived_checks_v1?select=inspection_id,check_id,evidence'+o+ins+'&limit=100'),
     db('paperworld_luna_inspections_v1?select=id,run_id,generated_at'+o+'&id=in.('+insIds.join(',')+')&limit=100')]);
   }
   const evidenceOf=new Map([...(derived||[]),...(checks||[])].map(c=>[c.inspection_id+'|'+c.check_id,c.evidence]));
   const inspectionOf=new Map((inspections||[]).map(i=>[i.id,i]));
   const rows=await Promise.all(events.map(e=>eventRow(e,{evidence:evidenceOf.get(e.finding.last_inspection_id+'|'+e.finding.check_id)||{},
    inspection:inspectionOf.get(e.finding.last_inspection_id)||null})));
   const rec=await db('rpc/paperworld_luna_monitor_record_v1','POST',{p_owner:owner,p_events:rows,p_seen:snap,p_at:startedAt});
   const detected=Number(rec?.inserted)||0;
   if(rec?.baseline)return log('baseline',{detected:0,held:0});
   const pending=await db('paperworld_luna_monitor_events_v1?select=id,event,check_id,repo,from_state,to_state,reason,evidence,run_id,report_generated_at,detected_at'+
    o+'&delivery=eq.pending&order=detected_at.asc,id.asc&limit=50');
   const held=Array.isArray(pending)?pending.length:0;
   if(settings.paused)return log('paused',{detected,held});
   if(isQuiet(startedAt))return log('quiet',{detected,held});
   const p=plan(pending);
   if(!p)return log('nothing',{detected});
   const out=await db('rpc/paperworld_luna_monitor_deliver_v1','POST',{p_owner:owner,p_mode:mode,p_events:p.ids,p_text:p.text});
   if(out?.state==='delivered')return log('delivered',{detected,delivered:p.ids.length,held:held-p.ids.length});
   const why={quiet_hours:'quiet',daily_cap:'daily_cap',paused:'paused'}[out?.state]||'error';
   return log(why,{detected,held});
  }catch(_){return log('error')}
 }
 async function handle(request){
  if(request.method!=='POST')return respond(405,{error:'method_not_allowed'});
  const secret=env('PAPERWORLD_DISPATCH_TRIGGER_SECRET');
  if(!secret||secret.length<32)return respond(503,{error:'credentials_unavailable'});
  if(request.headers.get('authorization')!=='Bearer '+secret)return respond(401,{error:'unauthorized'});
  try{return respond(200,await runOnce())}catch(_){return respond(503,{error:'monitor_unavailable'})}
 }
 return Object.freeze({handle,runOnce});
}
export {createMonitor};
if(typeof Deno!=='undefined'&&typeof Deno.serve==='function'){
 Deno.serve(createMonitor({environment:k=>Deno.env.get(k)}).handle);
}
