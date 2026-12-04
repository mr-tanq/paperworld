'use strict';
/* Paperworld Skills Engine V2, PR 8 — observe what runs, and propose (never perform) a rollback.
 * POST /skills/monitor/observe {directorId}     DISABLED by default (both switches)
 *  1. For each skill, the version the server LOADED (the composition's manifest:
 *     version + content sha256) is reported to the database. That is recorded
 *     only as 'loaded' (not proof of use). 'deployed' / 'rolled_back' are
 *     recorded only from a REAL succeeded production run that used exactly the
 *     approved hash (the database checks the runs). Nothing is applied here.
 *  2. The version monitor (read-only, one deployment epoch per side, comparable
 *     data, minimum sample, the targeted reason known) runs; a 'regression'
 *     creates ONE rollback PROPOSAL with aggregate evidence, which the database
 *     re-checks, for the owner to approve or reject. Approval only records it: a
 *     person opens a Git revert PR (scripts/skill-rollback-check.cjs proves the
 *     exact previous hash). Incomplete history or an unknown reason: nothing.
 *  3. Cadence: at most once per owner every 10 minutes ('too_soon' otherwise).
 * Owner token for every read (RLS); service role only for the two RPCs.
 * No model call, no merge, no deploy, no automatic rollback.
 * L17: Directors and switches come from the reviewed per-Director registry. Crow is unchanged; Luna additionally
 * needs PAPERWORLD_LUNA_EVOLUTION=on and her own database row (paperworld_skill_evolution_directors_v1). The row is
 * read here first AND again by both RPCs inside the database ('director_disabled'), so closing it mid-request stops
 * the request at the database boundary (fail closed: 403, nothing recorded after that point). */
const {createSupabaseGuard}=require('../../supabase-identity-guard.cjs');
const {makeSkillEvolution}=require('../skill-evolution-view.cjs');
const {rollbackEvidence}=require('./version-monitor.cjs');
const {isEnabled}=require('../proposals/proposal-engine.cjs');
const {profileFor}=require('../evolution-registry.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLISHABLE='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const ORIGIN='https://mr-tanq.github.io';
function crowActive(){
 const {crowContext}=require('../../crow/crow-context.cjs');
 const out=new Map();
 for(const surface of ['chat','delegation','thursday-song'])for(const m of crowContext(surface).manifest)if(!out.has(m.name))out.set(m.name,m);
 return [...out.values()];
}
// Luna: her selector's active versions, in the manifest shape (OFF -> source 'disabled': nothing is observed).
const lunaActive=env=>require('../../luna/luna-skills.cjs').lunaActive(env)
 .map(a=>({name:a.skill_name,version:a.skill_version,contentSha256:a.content_sha256,source:a.source}));
const MIN_INTERVAL_MS=10*60*1000;
function makeMonitorObserve({fetcher=globalThis.fetch,guard,env=process.env,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 activeFor={'studio-director':crowActive,'listening-director':lunaActive},evolution,warn=(...a)=>console.warn(...a),clock=()=>Date.now(),minIntervalMs=MIN_INTERVAL_MS}={}){
 const last=new Map();// owner -> last observation (ms); a controlled cadence, not one check per page load
 guard=guard||createSupabaseGuard({baseUrl:BASE,publicKey:PUBLISHABLE,fetcher});
 evolution=evolution||makeSkillEvolution({fetcher,guard,env});
 const deny=(status,error,stage)=>{if(status>=500)try{warn('[skill-monitor]',stage||'-',error)}catch(_){}return {status,body:{error,...(stage?{stage}:{})}}};
 async function rpc(name,args){
  const r=await fetcher(BASE+'/rest/v1/rpc/'+name,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify(args)});
  if(!r?.ok)throw Error('rpc_failed');return r.json();
 }
 async function run({headers={},body}={}){
  if(!isEnabled(env))return {status:404,body:{error:'proposals_disabled'}};
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(typeof body!=='string'||Buffer.byteLength(body)>128)return deny(413,'invalid_body');
  let data;try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  const profile=data&&typeof data==='object'?profileFor(data.directorId):null;
  if(!data||Object.keys(data).join(',')!=='directorId'||!profile||!activeFor[data.directorId])return deny(400,'bad_request');
  if(!profile.proposalsEnabled(env))return {status:404,body:{error:'proposals_disabled'}};
  if(typeof secret!=='string'||!(secret.startsWith('sb_secret_')||secret.startsWith('eyJ')))return deny(503,'not_configured','secret');
  let who;try{who=await guard.authenticate(bearer.slice(7))}catch(_){return deny(401,'unauthorized','identity')}
  if(!who?.ownerId)return deny(401,'unauthorized','identity');
  let s;try{const r=await fetcher(BASE+'/rest/v1/paperworld_skill_evolution_settings_v1?select=proposals_enabled&limit=1',{method:'GET',redirect:'error',
   signal:AbortSignal.timeout(8000),headers:{apikey:PUBLISHABLE,Authorization:bearer,Accept:'application/json'}});s=r?.ok?await r.json():null}catch(_){s=null}
  if(!Array.isArray(s)||s[0]?.proposals_enabled!==true)return deny(403,'proposals_disabled');
  if(profile.directorGate){
   let d;try{const r=await fetcher(BASE+'/rest/v1/paperworld_skill_evolution_directors_v1?select=proposals_enabled&director_id=eq.'+encodeURIComponent(data.directorId)+'&limit=1',
    {method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),headers:{apikey:PUBLISHABLE,Authorization:bearer,Accept:'application/json'}});d=r?.ok?await r.json():null}catch(_){d=null}
   if(!Array.isArray(d)||d[0]?.proposals_enabled!==true)return deny(403,'director_proposals_disabled');
  }
  // Cadence: at most once per owner per interval (new data arrives slowly; no AI is ever called here).
  const t=clock(),prevAt=last.get(who.ownerId);
  if(Number.isFinite(prevAt)&&t-prevAt<minIntervalMs)return {status:200,body:{state:'too_soon',retryAfterSeconds:Math.ceil((minIntervalMs-(t-prevAt))/1000)}};
  last.set(who.ownerId,t);if(last.size>1000)last.delete(last.keys().next().value);
  const recorded=[],rollbacks=[];
  try{
   for(const m of activeFor[data.directorId](env))if(m.source==='skill'){
    const r=await rpc('paperworld_skill_observe_active_v1',{p_owner:who.ownerId,p_director:data.directorId,p_skill:m.name,p_version:m.version,p_sha:m.contentSha256});
    // The database re-checks the Director's gate inside the call: closed while this request was in flight -> stop.
    if(r?.state==='director_disabled')return deny(403,'director_proposals_disabled');
    for(const x of r?.recorded||[])recorded.push({skill:m.name,event:x.event});
   }
   const evo=await evolution.handle({headers,body:JSON.stringify({directorId:data.directorId})});
   if(evo.status===200&&evo.body?.enabled)for(const sk of evo.body.skills||[]){
    // Fail-closed: only a complete epoch comparison with the targeted reason known can lead to a PROPOSAL.
    const mon=sk.monitoring;if(mon?.state!=='ok'||!mon.proposalId||!mon.reason||!Number.isSafeInteger(mon.deployedSeq))continue;
    const reg=(mon.comparisons||[]).find(c=>c.state==='regression'&&c.reason===mon.reason);if(!reg)continue;
    const r=await rpc('paperworld_skill_rollback_propose_v1',{p_owner:who.ownerId,p_proposal:mon.proposalId,p_active_sha:sk.active.contentSha256,
     p_evidence:rollbackEvidence(reg,{deployedSeq:mon.deployedSeq,epochs:mon.epochs})});
    if(r?.state==='director_disabled')return deny(403,'director_proposals_disabled');
    rollbacks.push({skill:sk.name,state:String(r?.state||'error').slice(0,40)});
   }
  }catch(_){return deny(503,'observe_failed','observe')}
  return {status:200,body:{state:'observed',recorded,rollbacks}};
 }
 return Object.freeze({handle:async i=>{try{return await run(i)}catch(_){return deny(503,'observe_failed','unexpected')}}});
}
module.exports=Object.freeze({makeMonitorObserve,MIN_INTERVAL_MS});
