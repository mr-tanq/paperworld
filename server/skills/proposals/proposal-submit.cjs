'use strict';
/* Paperworld Skills Engine V2, PR 6 — submit a Developer-authored proposal (server-verified; DISABLED by default).
 * POST /skills/proposals/submit
 *   {directorId, skill, model, surface, candidateSkillMd, weakness, expected, risks}
 * Two switches, both required: PAPERWORLD_SKILL_PROPOSALS=on on the server
 * (otherwise 404) AND proposals_enabled in the database (otherwise 403). Both
 * stay off until Phase 0 is complete and the owner approves activation.
 * What it does, with the OWNER'S session:
 *  1. recomputes the evidence ITSELF from the owner-scoped Ledger (the Skill
 *     Evolution view: owner token, RLS, full pagination); the analysis sent by
 *     no one is trusted — the request carries no analysis at all;
 *  2. reads the owner's proposals (cooldown, weekly, open) with the owner token;
 *  3. builds the proposal with the Proposal Engine (every threshold, integrity,
 *     Evaluation Framework, privacy check) on a temporary copy of the skills
 *     with the candidate SKILL.md (deleted afterwards);
 *  4. stores it through ONE service-role RPC (one transaction): the recomputed
 *     analysis snapshot (a REAL analysis id), the proposal ('presented'), its
 *     private details and the 'proposed' history event. The database repeats
 *     the ownership, integrity, cooldown and open-proposal checks.
 * It never publishes, opens a pull request, merges, deploys, calls a model or
 * Suno, or changes an active skill. The answer carries a state and an id only. */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createSupabaseGuard}=require('../../supabase-identity-guard.cjs');
const {makeSkillEvolution}=require('../skill-evolution-view.cjs');
const {buildProposal,checkRevisedPublicText,isEnabled}=require('./proposal-engine.cjs');
const {SKILLS_ROOT}=require('../../crow/crow-context.cjs');
// L17: which Directors may submit, on which surfaces, with which switches: the reviewed per-Director registry.
const {profileFor}=require('../evolution-registry.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLISHABLE='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const ORIGIN='https://mr-tanq.github.io';
const MAX_BODY=48*1024,MAX_SKILL=32*1024;
const KEYS='candidateSkillMd,directorId,expected,model,risks,skill,surface,weakness';
const NAME=/^[a-z0-9]+(?:-[a-z0-9]+)*$/,MODEL=/^[A-Za-z0-9._:/-]{1,120}$/;
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
function makeProposalSubmit({fetcher=globalThis.fetch,guard,env=process.env,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 evolution,skillsRoot=SKILLS_ROOT,clock=Date.now,warn=(...a)=>console.warn(...a)}={}){
 guard=guard||createSupabaseGuard({baseUrl:BASE,publicKey:PUBLISHABLE,fetcher});
 evolution=evolution||makeSkillEvolution({fetcher,guard,clock,env});
 const deny=(status,error,stage)=>{if(status>=500)try{warn('[skill-proposal-submit]',stage||'-',error)}catch(_){}
  return {status,body:{error,...(stage?{stage}:{})}}};
 async function ownerGet(bearer,q){
  const r=await fetcher(BASE+'/rest/v1/'+q,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:PUBLISHABLE,Authorization:bearer,Accept:'application/json'}});
  if(!r?.ok)throw Error('read_failed');const rows=await r.json();if(!Array.isArray(rows))throw Error('read_failed');return rows;
 }
 async function handle(input){try{return await run(input)}catch(_){return deny(503,'submit_failed','unexpected')}}
 async function run({headers={},body}={}){
  // Switch 1 (server): off -> the route does not exist.
  if(!isEnabled(env))return {status:404,body:{error:'proposals_disabled'}};
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(typeof body!=='string'||Buffer.byteLength(body)>MAX_BODY)return deny(413,'invalid_body');
  let data;try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  const profile=data&&typeof data==='object'?profileFor(data.directorId):null;
  if(!data||Object.keys(data).sort().join(',')!==KEYS||!profile||!NAME.test(data.skill||'')||
   !MODEL.test(data.model||'')||!profile.proposalSurfaces.includes(data.surface)||
   typeof data.candidateSkillMd!=='string'||!data.candidateSkillMd.trim())return deny(400,'bad_request');
  // Luna's own switch (PAPERWORLD_LUNA_EVOLUTION=on, not the global rollback): otherwise her route does not exist.
  if(!profile.proposalsEnabled(env))return {status:404,body:{error:'proposals_disabled'}};
  if(Buffer.byteLength(data.candidateSkillMd)>MAX_SKILL)return deny(413,'candidate_too_large');
  if(typeof secret!=='string'||!(secret.startsWith('sb_secret_')||secret.startsWith('eyJ')))return deny(503,'not_configured','secret');
  let who;try{who=await guard.authenticate(bearer.slice(7))}catch(_){return deny(401,'unauthorized','identity')}
  if(!who?.ownerId)return deny(401,'unauthorized','identity');
  // Switch 2 (database).
  let settings;try{settings=await ownerGet(bearer,'paperworld_skill_evolution_settings_v1?select=proposals_enabled&limit=1')}catch(_){return deny(503,'settings_unavailable','settings')}
  if(settings[0]?.proposals_enabled!==true)return deny(403,'proposals_disabled');
  // Switch 3 (database, L17): a per-Director row, OFF by default, for every Director except Crow (whose two V2
  // switches are unchanged). The database repeats this check when the proposal is stored (SQL v10).
  if(profile.directorGate){
   let rows;try{rows=await ownerGet(bearer,'paperworld_skill_evolution_directors_v1?select=proposals_enabled&director_id=eq.'+
    encodeURIComponent(data.directorId)+'&limit=1')}catch(_){return deny(503,'settings_unavailable','director_settings')}
   if(rows[0]?.proposals_enabled!==true)return deny(403,'director_proposals_disabled');
  }
  // 1. Recompute the evidence from the owner's own Ledger.
  const evo=await evolution.handle({headers,body:JSON.stringify({directorId:data.directorId})});
  if(evo.status!==200||evo.body?.enabled!==true)return deny(503,'evidence_unavailable','recompute');
  if(evo.body.data?.complete!==true||evo.body.data?.historyComplete!==true)return deny(409,'evidence_incomplete');
  const skillView=(evo.body.skills||[]).find(s=>s.name===data.skill);
  const analysis=(skillView?.analyses||[]).find(a=>a.active===true&&a.model===data.model&&a.surface===data.surface);
  if(!analysis)return deny(409,'no_matching_analysis');
  // 2. The owner's proposals (cooldown / weekly / open), owner token.
  let proposals;
  try{proposals=await ownerGet(bearer,'paperworld_skill_proposals_v1?select=director_id,skill_name,week,status,cooldown_until,from_content_sha256'+
   '&director_id=eq.'+encodeURIComponent(data.directorId)+'&skill_name=eq.'+encodeURIComponent(data.skill)+'&limit=1000')}
  catch(_){return deny(503,'proposals_unavailable','proposals_read')}
  // 3. Build on a temporary copy of the skills with the candidate (removed afterwards).
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pw-candidate-'));
  let built;
  try{
   fs.cpSync(skillsRoot,dir,{recursive:true});
   const target=path.join(dir,data.skill,'SKILL.md');
   if(!fs.existsSync(target))return deny(400,'unknown_skill');
   fs.writeFileSync(target,data.candidateSkillMd);
   built=buildProposal({env,enabled:true,serverRecomputed:true,directorId:data.directorId,skill:data.skill,now:clock(),candidateRoot:dir,activeRoot:skillsRoot,
    analysis:{...analysis,analyzerVersion:evo.body.analyzerVersion},proposals,weakness:data.weakness,expected:data.expected,risks:data.risks});
  }finally{try{fs.rmSync(dir,{recursive:true,force:true})}catch(_){}}
  if(!built.ok)return {status:422,body:{error:'proposal_refused',problems:built.problems.slice(0,40)}};
  // 4. One transaction in the database (service role): snapshot + proposal + details + history.
  const p=built.proposal,a=analysis;
  const pAnalysis={director_id:data.directorId,skill_name:data.skill,skill_version:a.skill_version,content_sha256:a.content_sha256,model:a.model,
   surface:a.surface,runs:a.runs,independent_requests:a.independentRequests,rated:a.rated,distinct_weeks:a.distinctWeeks,distinct_briefs:a.distinctBriefs,
   reason_counts:a.reasonCounts,thresholds:evo.body.thresholds,outcome:a.outcome,analyzer_version:evo.body.analyzerVersion};
  // The stored hashes must be the hashes of the stored text (the database checks again).
  if(built.row.diff_sha256!==sha(p.candidate.diff))return deny(500,'hash_mismatch','diff_hash');
  const pDetails={engine_version:p.engineVersion,diff:p.candidate.diff,private_document:built.privateDocument,public_draft:built.publicDraft,
   public_draft_sha256:sha(built.publicDraft),evaluation:p.evaluation,expected:p.expected,risks:p.risks,rollback:p.rollback};
  let out;
  try{
   const r=await fetcher(BASE+'/rest/v1/rpc/paperworld_skill_proposal_submit_v1',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify({p_owner:who.ownerId,p_analysis:pAnalysis,p_proposal:built.row,p_details:pDetails})});
   if(!r?.ok)return deny(503,'store_failed','store');
   out=await r.json();
  }catch(_){return deny(503,'store_failed','store')}
  // The database re-reads the Director's gate inside the call: closed while this request was in flight.
  if(out?.state==='director_disabled')return deny(403,'director_proposals_disabled');
  if(out?.state!=='presented')return {status:409,body:{error:String(out?.state||'refused').slice(0,40)}};
  return {status:200,body:{state:'presented',id:out.id}};
 }
 /* POST /skills/proposals/revise-public-text {proposalId, publicText}
  * After the owner asked for changes to the public text: a revised version,
  * privacy-checked here, stored as a NEW version that needs a NEW approval.
  * Same two switches; the proposal is read with the OWNER token (RLS). */
 async function handleRevise(input){try{return await revise(input)}catch(_){return deny(503,'revise_failed','unexpected')}}
 async function revise({headers={},body}={}){
  if(!isEnabled(env))return {status:404,body:{error:'proposals_disabled'}};
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(typeof body!=='string'||Buffer.byteLength(body)>16*1024)return deny(413,'invalid_body');
  let data;try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  if(!data||Object.keys(data).sort().join(',')!=='proposalId,publicText'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data.proposalId||'')||
   typeof data.publicText!=='string')return deny(400,'bad_request');
  if(typeof secret!=='string'||!(secret.startsWith('sb_secret_')||secret.startsWith('eyJ')))return deny(503,'not_configured','secret');
  let who;try{who=await guard.authenticate(bearer.slice(7))}catch(_){return deny(401,'unauthorized','identity')}
  if(!who?.ownerId)return deny(401,'unauthorized','identity');
  let settings;try{settings=await ownerGet(bearer,'paperworld_skill_evolution_settings_v1?select=proposals_enabled&limit=1')}catch(_){return deny(503,'settings_unavailable','settings')}
  if(settings[0]?.proposals_enabled!==true)return deny(403,'proposals_disabled');
  let rows;try{rows=await ownerGet(bearer,'paperworld_skill_proposals_v1?select=id,from_content_sha256,to_content_sha256,diff_sha256&id=eq.'+data.proposalId+'&limit=1')}
  catch(_){return deny(503,'proposals_unavailable','proposals_read')}
  if(!rows.length)return deny(404,'not_found');
  const problems=checkRevisedPublicText(data.publicText,{allowedHashes:[rows[0].from_content_sha256,rows[0].to_content_sha256,rows[0].diff_sha256].filter(Boolean)});
  if(problems.length)return {status:422,body:{error:'public_text_refused',problems:problems.slice(0,20)}};
  let out;
  try{
   const r=await fetcher(BASE+'/rest/v1/rpc/paperworld_skill_public_text_revise_v1',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify({p_owner:who.ownerId,p_id:data.proposalId,p_text:data.publicText})});
   if(!r?.ok)return deny(503,'store_failed','store');
   out=await r.json();
  }catch(_){return deny(503,'store_failed','store')}
  if(out?.state!=='revised')return {status:409,body:{error:String(out?.state||'refused').slice(0,40)}};
  return {status:200,body:{state:'revised',textVersion:out.textVersion}};
 }
 return Object.freeze({handle,handleRevise});
}
module.exports=Object.freeze({makeProposalSubmit,MAX_SKILL,KEYS});
