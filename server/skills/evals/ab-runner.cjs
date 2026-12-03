'use strict';
/* Paperworld Skills Engine V2, PR 7 — blind A/B runner (DISABLED by default).
 *   POST /skills/ab/prepare {proposalId}    4 synthetic cases, random A/B order
 *   POST /skills/ab/next    {evaluationId}  at most ONE model call per request
 * Switches: PAPERWORLD_SKILL_PROPOSALS=on (else 404) AND the database flag
 * (else 403). A model call additionally needs: the owner's SEPARATE cost
 * approval of exactly 8 calls (database), PAPERWORLD_COPILOT_BUDGET_VERIFIED=yes,
 * the settings fingerprint recomputed NOW equal to the evaluation's, and a slot
 * claimed in the database (each item x version once, one active call per
 * evaluation; a failed, timed-out or unrecorded slot is NEVER retried: the
 * evaluation is cancelled or blocked, and a new A/B needs a new cost approval).
 * Each attempt gets a NEW random A/B mapping (never an earlier one's).
 * After the call the SDK's own report decides: exactly one usage event, served
 * by the evaluation's model; its nano-AIU when known (unknown is never 0). The
 * PR 3 deterministic checks run on every real reply and go to the database
 * (hidden until the end) for the acceptance rule.
 * Both versions get the SAME prompt: same model, same settings, same layers
 * (frame, project knowledge, owner defaults, safety, the other skill), the same
 * synthetic brief; only the target skill's segment differs. The candidate is
 * rebuilt from the stored diff and must have exactly the proposal's new hash;
 * the active skill must still have exactly the proposal's old hash.
 * Every reply is recorded as an EVALUATION run (never production experience)
 * and as an A/B output that does not say which version wrote it.
 * Nothing here merges, deploys, opens a PR or uses Suno. */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createSupabaseGuard}=require('../../supabase-identity-guard.cjs');
const {createCrowContext,SKILLS_ROOT}=require('../../crow/crow-context.cjs');
const {currentBriefPriority}=require('../../crow-songwriting-guide.cjs');
const {checkCandidate,currentSettings,planBlindAB,loadDataset}=require('./version-eval.cjs');
const {validateOutput}=require('./output-validators.cjs');
const {usageRow,metricsTotals}=require('../outcome-ledger.cjs');
const CALL_TIMEOUT_MS=180000;
const {isEnabled}=require('../proposals/proposal-engine.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLISHABLE='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const ORIGIN='https://mr-tanq.github.io';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
// The same frame for both versions (no memory, history or owner data: a synthetic request).
function buildEvalPrompt({crowText,brief}){
 return 'You are Crow, the The Lost Wanderer Director in PAPERWORLD. Support both Greek and English naturally. '+
  'Reply in the language of the latest user message. This is an evaluation with a synthetic request: answer exactly as you would in chat. '+
  'You CANNOT execute tools, access live files, send messages, create songs on any service or claim work was completed. '+
  crowText+'\nCurrent user message: '+String(brief).trim()+currentBriefPriority();
}
/* candidateFromDiff — the candidate SKILL.md, rebuilt from the stored diff of ONE
 * segment. The old side of the diff must be exactly today's segment. */
function candidateFromDiff({activeMd,diff,fromVersion,toVersion}){
 const lines=String(diff||'').split('\n');
 const m=(lines[0]||'').match(/^--- ([a-z0-9-]+) v(\S+) \(([a-z0-9-]+)\)$/);
 if(!m||!/^\+\+\+ /.test(lines[1]||''))throw Error('bad_diff');
 const body=lines.slice(2);
 if(body.some(l=>!/^[ +-]/.test(l)))throw Error('bad_diff');
 const old=body.filter(l=>l[0]!=='+').map(l=>l.slice(1)),neu=body.filter(l=>l[0]!=='-').map(l=>l.slice(1));
 const block=s=>'<!-- segment: '+m[3]+' -->\n```text\n'+s.join('\n')+'\n```';
 if(!activeMd.includes(block(old)))throw Error('active_changed');
 const from='version: "'+fromVersion+'"';
 if(!activeMd.includes(from))throw Error('active_changed');
 return activeMd.replace(block(old),block(neu)).replace(from,'version: "'+toVersion+'"');
}
/* Production model call: one Copilot session, one prompt, no retry, no tools.
 * Returns the reply AND the SDK's own usage: every `assistant.usage` event
 * (served model, nano-AIU) and the session's metrics totals when available. */
function makeCopilotGenerate({oauth,clientFactory}){
 const {createSafeSessionConfig}=require('../../matt-session-config.cjs');
 return async function generate({ownerId,model,prompt,signal=null}){
  const githubToken=oauth.getLinkedToken({ownerId});
  if(!githubToken)throw Error('github_reconnect_required');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paperworld-ab-'));
  let client,session;const usage=new Map();
  // A timeout (or any abort) really ends the SDK session and client: the in-flight
  // request is aborted and nothing keeps running (or billing) in the background.
  // Each resource is closed ONCE, whenever it exists: an abort during startup or
  // createSession closes what exists then, and the finally closes what was created
  // after it (no single "ended" flag that would skip the later cleanup).
  let sessionClosed=false,clientClosed=false;
  const end=async()=>{
   if(session&&!sessionClosed){sessionClosed=true;const s=session;try{await s.abort?.()}catch(_){}try{await s.disconnect?.()}catch(_){}}
   if(client&&!clientClosed){clientClosed=true;try{await client.stop?.()}catch(_){}}
  };
  const onAbort=()=>{void end()};
  if(signal){if(signal.aborted)throw Error('aborted');signal.addEventListener('abort',onAbort,{once:true})}
  try{
   client=await clientFactory({gitHubToken:githubToken,useLoggedInUser:false,mode:'empty',baseDirectory:dir});
   if(signal?.aborted)throw Error('aborted');
   await client.start();
   if(signal?.aborted)throw Error('aborted');
   session=await client.createSession(createSafeSessionConfig({model,gitHubToken:githubToken,probeMinimal:true}));
   if(signal?.aborted)throw Error('aborted');
   try{session.on?.('assistant.usage',ev=>{try{const u=usageRow(ev);if(u&&!usage.has(u.usage_id))usage.set(u.usage_id,u)}catch(_){}})}catch(_){}
   const reply=await session.sendAndWait({prompt});
   let metrics=null;try{metrics=metricsTotals(await session.rpc?.usage?.getMetrics?.())}catch(_){metrics=null}
   return {content:reply?.data?.content,usage:[...usage.values()],metrics};
  }finally{
   signal?.removeEventListener?.('abort',onAbort);
   await end();
   try{fs.rmSync(dir,{recursive:true,force:true})}catch(_){}
  }
 };
}
/* The SDK's report of ONE call: exactly one usage event, served by the requested
 * model, metrics (when available) saying one call. Unknown stays unknown. */
function verifyUsage(out,model){
 const rows=Array.isArray(out?.usage)?out.usage:[];
 const nano=rows.length===1&&Number.isSafeInteger(rows[0].nano_aiu)?rows[0].nano_aiu:null;
 const served=rows.length===1?rows[0].model||null:null;
 const report={servedModel:served,calls:rows.length?rows.length:null,nanoAiu:nano};
 if(rows.length!==1)return {ok:false,error:rows.length?'more_than_one_model_call':'usage_unverified',report:rows.length?report:{}};
 if(served!==model)return {ok:false,error:'served_model_mismatch',report};
 if(out?.metrics&&out.metrics.calls!==1)return {ok:false,error:'usage_unverified',report};
 return {ok:true,report};
}
// On timeout the controller is aborted, so generate() ends its SDK session and client.
function withTimeout(promise,ms,controller){
 let t;return Promise.race([promise,new Promise((_,rej)=>{t=setTimeout(()=>{try{controller?.abort()}catch(_){}rej(Error('model_timeout'))},ms)})]).finally(()=>clearTimeout(t));
}
const MAX_REPLY=12000;
function makeAbRunner({fetcher=globalThis.fetch,guard,env=process.env,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,generate=null,
 skillsRoot=SKILLS_ROOT,budgetVerified=()=>env.PAPERWORLD_COPILOT_BUDGET_VERIFIED==='yes',callTimeoutMs=CALL_TIMEOUT_MS,randomSeed=()=>crypto.randomBytes(32).toString('hex'),
 warn=(...a)=>console.warn(...a)}={}){
 guard=guard||createSupabaseGuard({baseUrl:BASE,publicKey:PUBLISHABLE,fetcher});
 const deny=(status,error,stage)=>{if(status>=500)try{warn('[skill-ab]',stage||'-',error)}catch(_){}return {status,body:{error,...(stage?{stage}:{})}}};
 const okSecret=()=>typeof secret==='string'&&(secret.startsWith('sb_secret_')||secret.startsWith('eyJ'));
 async function ownerGet(bearer,q){
  const r=await fetcher(BASE+'/rest/v1/'+q,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:PUBLISHABLE,Authorization:bearer,Accept:'application/json'}});
  if(!r?.ok)throw Error('read_failed');const rows=await r.json();if(!Array.isArray(rows))throw Error('read_failed');return rows;
 }
 async function rpc(name,args){
  const r=await fetcher(BASE+'/rest/v1/rpc/'+name,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify(args)});
  if(!r?.ok)throw Error('rpc_failed');return r.json();
 }
 // Common gate: both switches, origin, token, body, owner.
 async function gate({headers={},body},key){
  if(!isEnabled(env))return {stop:{status:404,body:{error:'proposals_disabled'}}};
  if(headers.origin!==ORIGIN)return {stop:deny(403,'origin_denied')};
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return {stop:deny(401,'unauthorized')};
  if(typeof body!=='string'||Buffer.byteLength(body)>256)return {stop:deny(413,'invalid_body')};
  let data;try{data=JSON.parse(body)}catch(_){return {stop:deny(400,'invalid_json')}}
  if(!data||Object.keys(data).join(',')!==key||!UUID.test(data[key]||''))return {stop:deny(400,'bad_request')};
  if(!okSecret())return {stop:deny(503,'not_configured','secret')};
  let who;try{who=await guard.authenticate(bearer.slice(7))}catch(_){return {stop:deny(401,'unauthorized','identity')}}
  if(!who?.ownerId)return {stop:deny(401,'unauthorized','identity')};
  let s;try{s=await ownerGet(bearer,'paperworld_skill_evolution_settings_v1?select=proposals_enabled&limit=1')}catch(_){return {stop:deny(503,'settings_unavailable','settings')}}
  if(s[0]?.proposals_enabled!==true)return {stop:deny(403,'proposals_disabled')};
  return {bearer,ownerId:who.ownerId,id:data[key]};
 }
 // The proposal (owner token) and both versions, verified against the stored hashes.
 async function versions(bearer,proposalId){
  const rows=await ownerGet(bearer,'paperworld_skill_proposals_v1?select=id,director_id,skill_name,status,from_version,from_content_sha256,to_version,to_content_sha256,'+
   'evidence,paperworld_skill_proposal_details_v1(diff,ab_requested_at)&id=eq.'+proposalId+'&limit=1');
  const p=rows[0];if(!p)return {error:'not_found'};
  // L17: the blind A/B is Crow's only. A Luna A/B needs the owner's separate approval of its exact eight-call budget
  // first (and its own runner): refused here, and by the database (SQL v10).
  if(p.director_id!==undefined&&p.director_id!=='studio-director')return {error:'ab_not_available_for_director'};
  const d=Array.isArray(p.paperworld_skill_proposal_details_v1)?p.paperworld_skill_proposal_details_v1[0]:p.paperworld_skill_proposal_details_v1;
  if(!d?.diff)return {error:'unverified'};
  const activeMd=fs.readFileSync(path.join(skillsRoot,p.skill_name,'SKILL.md'),'utf8');
  let md;try{md=candidateFromDiff({activeMd,diff:d.diff,fromVersion:p.from_version,toVersion:p.to_version})}catch(e){return {error:e.message}}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pw-ab-candidate-'));
  fs.cpSync(skillsRoot,dir,{recursive:true});fs.writeFileSync(path.join(dir,p.skill_name,'SKILL.md'),md);
  const c=checkCandidate({candidateRoot:dir,skill:p.skill_name,activeRoot:skillsRoot});
  const cleanup=()=>{try{fs.rmSync(dir,{recursive:true,force:true})}catch(_){}};
  if(c.old?.contentSha256!==p.from_content_sha256){cleanup();return {error:'active_changed'}}
  if(!c.ok||c.new?.contentSha256!==p.to_content_sha256){cleanup();return {error:'candidate_mismatch'}}
  return {p,d,candidateRoot:dir,cleanup};
 }
 async function prepare(input){
  const g=await gate(input,'proposalId');if(g.stop)return g.stop;
  let v;try{v=await versions(g.bearer,g.id)}catch(_){return deny(503,'proposal_unavailable','proposal_read')}
  if(v.error)return deny(409,v.error);
  try{
   const model=v.p.evidence?.model,surface=v.p.evidence?.surface;
   // Same model, same settings and layers for both sides (only the skill differs).
   const settings=currentSettings({model,modelParams:{},surface,skill:v.p.skill_name,root:skillsRoot});
   const ds=loadDataset();
   // A NEW random case selection and A/B mapping per attempt; the database refuses a reused mapping (we draw again, free).
   let out;
   for(let tries=0;tries<5;tries++){
    const plan=planBlindAB({cases:ds.cases,seed:randomSeed()});
    const items=plan.map(it=>({...it,brief:ds.cases.find(c=>'synthetic:'+c.id===it.case_ref).brief}));
    out=await rpc('paperworld_skill_ab_prepare_v1',{p_owner:g.ownerId,p_proposal:v.p.id,p_model:model,p_settings_sha256:settings.settingsSha256,
     p_surface:surface,p_items:items});
    if(out?.state!=='mapping_reused')break;
   }
   if(out?.state!=='planned')return {status:409,body:{error:String(out?.state||'refused').slice(0,40)}};
   return {status:200,body:{state:'planned',id:out.id,maxCalls:8}};
  }catch(_){return deny(503,'prepare_failed','prepare')}
  finally{v.cleanup()}
 }
 async function next(input){
  const g=await gate(input,'evaluationId');if(g.stop)return g.stop;
  if(typeof generate!=='function')return deny(503,'not_configured','model');
  if(await budgetVerified()!==true)return deny(403,'verify_github_zero_overage_budget');
  let ev;try{ev=(await ownerGet(g.bearer,'paperworld_skill_evaluations_v1?select=id,proposal_id,status,model,surface,settings_sha256,cost_approved_at&id=eq.'+g.id+'&limit=1'))[0]}
  catch(_){return deny(503,'evaluation_unavailable','evaluation_read')}
  if(!ev)return deny(404,'not_found');
  if(ev.status!=='running'||!ev.cost_approved_at)return deny(409,'not_running');
  let v;try{v=await versions(g.bearer,ev.proposal_id)}catch(_){return deny(503,'proposal_unavailable','proposal_read')}
  if(v.error)return deny(409,v.error);
  try{
   // The settings fingerprint, recomputed NOW, must still be the evaluation's (model, layers, order, dataset).
   const now=currentSettings({model:ev.model,modelParams:{},surface:ev.surface,skill:v.p.skill_name,root:skillsRoot}).settingsSha256;
   if(now!==ev.settings_sha256){
    await rpc('paperworld_skill_ab_abort_v1',{p_owner:g.ownerId,p_eval:ev.id,p_reason:'settings_changed'});
    return deny(409,'settings_changed');
   }
   // ONE slot, claimed in the database (never twice; one active call; within the approved 8).
   const claim=await rpc('paperworld_skill_ab_claim_v1',{p_owner:g.ownerId,p_eval:ev.id});
   if(claim?.state!=='claimed')return {status:409,body:{error:String(claim?.state||'refused').slice(0,40)}};
   const fail=(code,usage={})=>rpc('paperworld_skill_ab_fail_v1',{p_owner:g.ownerId,p_item:claim.item,p_side:claim.side,p_error:code,p_usage:usage});
   if(claim.settingsSha256!==now){await fail('settings_changed');return deny(409,'settings_changed')}
   const crow=createCrowContext({root:claim.side==='new'?v.candidateRoot:skillsRoot,env:{},warn:()=>{}})(claim.surface);
   const entry=crow.manifest.find(m=>m.name===v.p.skill_name);
   if(!entry||entry.source!=='skill'||entry.contentSha256!==claim.contentSha256||crow.fallbacks.length){
    await fail('version_hash_mismatch');
    return deny(409,'version_hash_mismatch');
   }
   const prompt=buildEvalPrompt({crowText:crow.text,brief:claim.brief});
   let out=null,error=null;
   // The paid call: exactly once, bounded in time. Any error, timeout or empty reply cancels the evaluation (no retry).
   const controller=new AbortController();
   try{out=await withTimeout(Promise.resolve().then(()=>generate({ownerId:g.ownerId,model:claim.model,prompt,signal:controller.signal})),callTimeoutMs,controller)}
   catch(e){error=e?.message==='model_timeout'?'model_timeout':'model_call_failed'}
   if(error){await fail(error,{});return {status:502,body:{error:'call_failed_not_retried'}}}
   const u=verifyUsage(out,claim.model);
   const reply=out?.content;
   if(!u.ok){await fail(u.error,u.report);return {status:502,body:{error:'call_failed_not_retried',reason:u.error}}}
   if(typeof reply!=='string'||!reply.trim()){await fail('empty_reply',u.report);return {status:502,body:{error:'call_failed_not_retried'}}}
   // Never cut a reply: the text stored is exactly the text judged (else the slot fails, no retry).
   if(reply.length>MAX_REPLY){await fail('reply_too_long',u.report);return {status:502,body:{error:'call_failed_not_retried',reason:'reply_too_long'}}}
   const stored=reply;
   // PR 3 deterministic checks on EXACTLY the stored reply; its sha256 goes with the checks (the database compares).
   const kase=loadDataset().cases.find(c=>'synthetic:'+c.id===claim.caseRef);
   const res=kase?validateOutput(kase,stored):null;
   const checks={...(res?{passed:res.passed,failed:res.failed,advisories:res.advisories}:{passed:false,failed:['unknown_case'],advisories:[]}),replySha256:sha(stored)};
   let rec;
   try{rec=await rpc('paperworld_skill_ab_record_v1',{p_owner:g.ownerId,p_item:claim.item,p_side:claim.side,p_reply:stored,
    p_skills:crow.manifest,p_prompt_sha256:sha(prompt),p_settings_sha256:now,p_checks:checks,p_usage:u.report})}
   catch(_){rec=null}
   if(rec?.state!=='recorded'){
    // Storage failed after a paid call: never call again; mark the slot failed if we can (else it stays blocked).
    try{await fail('store_failed',u.report)}catch(_){}
    return {status:503,body:{error:'store_failed_not_retried'}};
   }
   return {status:200,body:{state:'recorded',done:rec.done,of:rec.of}};
  }catch(_){return deny(503,'run_failed','run')}
  finally{v.cleanup()}
 }
 const safe=fn=>async input=>{try{return await fn(input)}catch(_){return deny(503,'ab_failed','unexpected')}};
 return Object.freeze({prepare:safe(prepare),next:safe(next)});
}
module.exports=Object.freeze({makeAbRunner,makeCopilotGenerate,buildEvalPrompt,candidateFromDiff,verifyUsage,CALL_TIMEOUT_MS,MAX_REPLY});
