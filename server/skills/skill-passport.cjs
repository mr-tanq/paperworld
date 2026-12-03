'use strict';
/* Paperworld Skills Engine V1.1, PR 2 — Skill Passport API (read-only, no AI).
 * POST /skills/passport {directorId, window:'7d'|'30d'|'all'}
 * GENERIC for every Director: what a Director's skills are comes from our
 * loader + registry (code), what happened comes from the Outcome Ledger views
 * read WITH THE OWNER'S OWN TOKEN (RLS decides what is visible; never the
 * service role). Directors without skills answer "no skills yet" and their
 * ledger is not queried. V1.1 enables Crow only (the registry decides).
 * Truthful numbers only:
 *  - counts are real counts of runs; unknown is null, never 0;
 *  - usage per skill is the WHOLE run's usage, shared with the run's other
 *    skills (sharedRunUsage, shared:true) — Director totals count each run once;
 *  - feedback per skill is the run's feedback, "associated", never a skill score;
 *  - no scores, XP, levels or estimates; no note text; no prompt or reply text. */
const path=require('node:path');
const {loadCatalog}=require('./skill-loader.cjs');
const {REGISTRY,DIRECTORS,SURFACES,skillsActive}=require('./skill-registry.cjs');
const {createSupabaseGuard}=require('../supabase-identity-guard.cjs');
const SKILLS_ROOT=path.join(__dirname,'..','..','.github','skills');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLISHABLE='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const ORIGIN='https://mr-tanq.github.io';
const WINDOWS=Object.freeze({'7d':7,'30d':30,all:null});
const MAX_ROWS=2000;
const FIELDS='run_id,director_id,surface,engine,started_at,effective_status,verified_result,model_calls,ai_credits_status,'+
 'nano_aiu,usage_status,usage_reconciliation,skill_count,skills,fallbacks,result_link_status,latest_verdict,feedback_changes';
// Optional per-Director prompt layers (how many lines each layer holds). Crow
// has a layout; other Directors get one when they are migrated.
const LAYERS=Object.freeze({'studio-director':()=>{
 const L=require('../crow/prompt-layout.cjs'),F=require('../crow/craft-fallback.cjs');
 const src={'knowledge:lost-wanderer':require('../project-knowledge/lost-wanderer.cjs').SEGMENTS,'owner:crow':require('../owner-defaults/crow.cjs').SEGMENTS,
  'safety:crow':require('../crow/safety-rules.cjs').SEGMENTS,'skill:songwriting':F.SEGMENTS.songwriting,'skill:suno-prompting':F.SEGMENTS['suno-prompting']};
 const out={};
 for(const [id,layer] of [...L.GUIDE_BLOCK,...L.BIBLE_BLOCK])if(layer!=='frame')out[layer]=(out[layer]||0)+src[layer][id].length;
 return Object.entries(out).map(([layer,lines])=>({layer,lines}));
}});
const nn=v=>Number.isSafeInteger(v)&&v>=0?v:null;
// Sum of known values + how many were unknown. All unknown -> value null.
function knownSum(values){
 let sum=0,known=0,unknown=0;
 for(const v of values){const n=nn(typeof v==='string'&&/^\d+$/.test(v)?Number(v):v);if(n===null)unknown++;else{sum+=n;known++}}
 return {value:known?sum:null,known,unknown};
}
function creditsSum(rows){
 const s=knownSum(rows.map(r=>r.ai_credits_status==='unavailable'?null:r.nano_aiu));
 const partial=rows.some(r=>r.ai_credits_status==='partial');
 return {nanoAiu:s.value,status:!rows.length||s.known===0?'unavailable':(s.unknown||partial)?'partial':'complete',runsWithoutAmount:s.unknown};
}
function outcomes(rows){
 const c=(k,v)=>rows.filter(r=>r[k]===v).length;
 return {runs:rows.length,
  technical:{succeeded:c('effective_status','succeeded'),failed:c('effective_status','failed'),stale:c('effective_status','stale'),running:c('effective_status','started')},
  verified:{verified:c('verified_result','verified'),notVerified:c('verified_result','not_verified'),notChecked:rows.filter(r=>!r.verified_result).length},
  feedback:{useful:c('latest_verdict','useful'),needsWork:c('latest_verdict','needs_work'),none:rows.filter(r=>!r.latest_verdict).length,
   linkedResults:c('result_link_status','linked')},
  fallbacks:rows.filter(r=>Array.isArray(r.fallbacks)&&r.fallbacks.length).length};
}
function usage(rows){
 const calls=knownSum(rows.map(r=>r.usage_status==='write_failed'||r.usage_status==='pending'?null:r.model_calls));
 return {modelCalls:calls.value,runsWithUnknownCalls:calls.unknown,...creditsSum(rows),
  reconciliation:{match:rows.filter(r=>r.usage_reconciliation==='match').length,mismatch:rows.filter(r=>r.usage_reconciliation==='mismatch').length}};
}
// Pure: build the passport from the static skills and the visible run facts.
function buildPassport({directorId,window,skills,rows,layers=null,truncated=false}){
 const director={...outcomes(rows),usage:usage(rows)};// each run counted once
 const perSkill=skills.map(s=>{
  const mine=rows.filter(r=>Array.isArray(r.skills)&&r.skills.some(e=>e?.name===s.name));
  const versions=new Map();
  for(const r of mine)for(const e of r.skills)if(e?.name===s.name){
   const k=(e.version||'?')+'|'+(e.contentSha256||e.sha256||'');
   const v=versions.get(k)||{version:e.version||null,contentSha256:e.contentSha256||null,source:new Set(),runs:0,firstUsed:r.started_at,lastUsed:r.started_at};
   v.runs++;v.source.add(e.source||'skill');
   if(r.started_at<v.firstUsed)v.firstUsed=r.started_at;if(r.started_at>v.lastUsed)v.lastUsed=r.started_at;
   versions.set(k,v);
  }
  const o=outcomes(mine);
  return {name:s.name,description:s.description,currentVersion:s.version,currentSha256:s.sha256,dataClass:s.data,
   surfaces:s.surfaces,loaded:s.loaded,
   ...o,
   // The feedback counted here is the RUN's, associated with this skill.
   feedback:{...o.feedback,kind:'associated_run_feedback'},
   // The WHOLE run's usage, shared with the run's other skills: never add these up across skills.
   sharedRunUsage:{...usage(mine),shared:true,runsSharedWithOtherSkills:mine.filter(r=>r.skill_count>1).length},
   versions:[...versions.values()].map(v=>({...v,source:[...v.source].sort()})).sort((a,b)=>a.firstUsed<b.firstUsed?-1:1)};
 });
 return {directorId,window,enabled:skills.length>0,director,skills:perSkill,layers,truncated,
  rules:{unknownIsNull:true,usagePerSkillIsShared:true,feedbackPerSkillIsAssociated:true,noScores:true}};
}
// Static: the Director's skills from our loader + registry.
function staticSkills({registry,root,directorId,env=process.env}){
 const d=registry.director(directorId);
 if(!d)return null;
 // A gated Director (Luna) shows no skills until its switch is on: assigned is not active.
 if(!skillsActive(directorId,env))return [];
 const names=[...new Set(SURFACES.flatMap(s=>registry.assigned(directorId,s)))];
 if(!names.length)return [];
 const cat=loadCatalog(root);
 return names.map(n=>{const s=cat.skills.get(n);
  return {name:n,loaded:!!s,description:s?.description||null,version:s?.version||null,sha256:s?.sha256||null,data:s?.paperworld.data||null,
   surfaces:SURFACES.filter(x=>registry.assigned(directorId,x).includes(n))};});
}
function makeSkillPassport({fetcher=globalThis.fetch,guard,registry=REGISTRY,root=SKILLS_ROOT,clock=Date.now,
 warn=(...a)=>console.warn(...a)}={}){
 guard=guard||createSupabaseGuard({baseUrl:BASE,publicKey:PUBLISHABLE,fetcher});
 const deny=(status,error,stage)=>{if(status>=500)try{warn('[skill-passport]',stage||'-',error)}catch(_){}
  return {status,body:{error,...(stage?{stage}:{})}}};
 async function handle(input){try{return await run(input)}catch(_){return deny(503,'passport_failed','unexpected')}}
 async function run({headers={},body}={}){
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(typeof body!=='string'||Buffer.byteLength(body)>256)return deny(413,'invalid_body');
  let data;try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  if(!data||Object.keys(data).sort().join(',')!=='directorId,window'||!Object.hasOwn(DIRECTORS,data.directorId)||!Object.hasOwn(WINDOWS,data.window))
   return deny(400,'bad_request');
  try{await guard.authenticate(bearer.slice(7))}catch(_){return deny(401,'unauthorized','identity')}
  let skills;
  try{skills=staticSkills({registry,root,directorId:data.directorId})}catch(_){return deny(503,'skills_catalog_failed','skills_catalog')}
  let layers=null;try{layers=LAYERS[data.directorId]?.()||null}catch(_){layers=null}
  if(!skills||!skills.length)// no skills yet: nothing to read
   return {status:200,body:buildPassport({directorId:data.directorId,window:data.window,skills:[],rows:[],layers})};
  const days=WINDOWS[data.window];
  const since=days?new Date(clock()-days*864e5).toISOString():null;
  const q='paperworld_skill_run_facts_v1?select='+FIELDS+'&director_id=eq.'+encodeURIComponent(data.directorId)+
   (since?'&started_at=gte.'+encodeURIComponent(since):'')+'&order=started_at.desc&limit='+(MAX_ROWS+1);
  let rows;
  try{
   const r=await fetcher(BASE+'/rest/v1/'+q,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),
    // The OWNER'S token: RLS decides what is visible (never the service role).
    headers:{apikey:PUBLISHABLE,Authorization:bearer,Accept:'application/json'}});
   if(!r?.ok)return deny(503,'ledger_unavailable','ledger_read');
   rows=await r.json();
   if(!Array.isArray(rows))return deny(503,'ledger_unavailable','ledger_read');
  }catch(_){return deny(503,'ledger_unavailable','ledger_read')}
  const truncated=rows.length>MAX_ROWS;
  return {status:200,body:buildPassport({directorId:data.directorId,window:data.window,skills,rows:rows.slice(0,MAX_ROWS),layers,truncated})};
 }
 return Object.freeze({handle});
}
module.exports=Object.freeze({makeSkillPassport,buildPassport,staticSkills,knownSum,WINDOWS,FIELDS});
