'use strict';
/* Paperworld Skills Engine V2, PR 8 — observe what runs, and propose (never perform) a rollback.
 * POST /skills/monitor/observe {directorId}     DISABLED by default (both switches)
 *  1. For each skill, the version that REALLY runs (the composition's manifest:
 *     version + content sha256) is reported to the database, which records
 *     'deployed' (an approved application's exact new hash runs) or 'rolled_back'
 *     (an APPROVED rollback's exact previous hash runs). Observation only: a
 *     person merged / reverted and deployed; nothing is applied here.
 *  2. The version monitor (read-only, comparable data, minimum sample) runs; a
 *     'regression' creates ONE rollback PROPOSAL with aggregate evidence, for the
 *     owner to approve or reject. Approval only records it: a person opens a Git
 *     revert PR (scripts/skill-rollback-check.cjs proves the exact previous hash).
 * Owner token for every read (RLS); service role only for the two RPCs.
 * No model call, no merge, no deploy, no automatic rollback. */
const {createSupabaseGuard}=require('../../supabase-identity-guard.cjs');
const {makeSkillEvolution}=require('../skill-evolution-view.cjs');
const {rollbackEvidence}=require('./version-monitor.cjs');
const {isEnabled}=require('../proposals/proposal-engine.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLISHABLE='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const ORIGIN='https://mr-tanq.github.io';
function crowActive(){
 const {crowContext}=require('../../crow/crow-context.cjs');
 const out=new Map();
 for(const surface of ['chat','delegation','thursday-song'])for(const m of crowContext(surface).manifest)if(!out.has(m.name))out.set(m.name,m);
 return [...out.values()];
}
function makeMonitorObserve({fetcher=globalThis.fetch,guard,env=process.env,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 activeFor={'studio-director':crowActive},evolution,warn=(...a)=>console.warn(...a)}={}){
 guard=guard||createSupabaseGuard({baseUrl:BASE,publicKey:PUBLISHABLE,fetcher});
 evolution=evolution||makeSkillEvolution({fetcher,guard});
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
  if(!data||Object.keys(data).join(',')!=='directorId'||data.directorId!=='studio-director')return deny(400,'bad_request');
  if(typeof secret!=='string'||!(secret.startsWith('sb_secret_')||secret.startsWith('eyJ')))return deny(503,'not_configured','secret');
  let who;try{who=await guard.authenticate(bearer.slice(7))}catch(_){return deny(401,'unauthorized','identity')}
  if(!who?.ownerId)return deny(401,'unauthorized','identity');
  let s;try{const r=await fetcher(BASE+'/rest/v1/paperworld_skill_evolution_settings_v1?select=proposals_enabled&limit=1',{method:'GET',redirect:'error',
   signal:AbortSignal.timeout(8000),headers:{apikey:PUBLISHABLE,Authorization:bearer,Accept:'application/json'}});s=r?.ok?await r.json():null}catch(_){s=null}
  if(!Array.isArray(s)||s[0]?.proposals_enabled!==true)return deny(403,'proposals_disabled');
  const recorded=[],rollbacks=[];
  try{
   for(const m of activeFor[data.directorId]())if(m.source==='skill'){
    const r=await rpc('paperworld_skill_observe_active_v1',{p_owner:who.ownerId,p_director:data.directorId,p_skill:m.name,p_version:m.version,p_sha:m.contentSha256});
    for(const x of r?.recorded||[])recorded.push({skill:m.name,event:x.event});
   }
   const evo=await evolution.handle({headers,body:JSON.stringify({directorId:data.directorId})});
   if(evo.status===200&&evo.body?.enabled)for(const sk of evo.body.skills||[]){
    const mon=sk.monitoring;if(!mon?.proposalId)continue;
    const reg=(mon.comparisons||[]).find(c=>c.state==='regression');if(!reg)continue;
    const r=await rpc('paperworld_skill_rollback_propose_v1',{p_owner:who.ownerId,p_proposal:mon.proposalId,p_active_sha:sk.active.contentSha256,p_evidence:rollbackEvidence(reg)});
    rollbacks.push({skill:sk.name,state:String(r?.state||'error').slice(0,40)});
   }
  }catch(_){return deny(503,'observe_failed','observe')}
  return {status:200,body:{state:'observed',recorded,rollbacks}};
 }
 return Object.freeze({handle:async i=>{try{return await run(i)}catch(_){return deny(503,'observe_failed','unexpected')}}});
}
module.exports=Object.freeze({makeMonitorObserve});
