'use strict';
/* Paperworld Skills Engine V1, step 4 — Outcome Ledger & usage tracking.
 * Records ONE run per AI execution that used skills (V1: Crow), with the
 * manifest (every skill, version, file sha256 and the sha256 of the exact text
 * used), the requested model, a prompt fingerprint (sha256 + length, never the
 * text), the technical status, an optional verified result, and the real model
 * calls reported by the Copilot SDK (`assistant.usage`).
 * Rules (owner decisions):
 *  - one run id per real execution (random), retries grouped by request key;
 *  - usage counted once per run (summary view);
 *  - every real model call is one usage row keyed by its SDK usage id, so
 *    retries and duplicate events never double count (DB primary key + local set);
 *  - missing usage is NULL, never 0;
 *  - idempotent writes: run insert ignores duplicates, finish only moves a run
 *    out of 'started' once;
 *  - technical success, verified result and owner acceptance are separate.
 * It NEVER breaks or slows the AI path: every write has a short timeout, all
 * errors are swallowed (logged once with a code), and nothing is awaited in the
 * reply path unless a caller chooses to. No prompt or reply text is stored.
 * Disabled without the service-role secret or with PAPERWORLD_SKILL_LEDGER=off. */
const crypto=require('node:crypto');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const SURFACES=new Set(['chat','delegation','daily-idea','thursday-song','weekly-shop',
 'task-planning','investigation']);// L15 (migration v9): Luna's own task-planning and investigation-review turns
const V1_SURFACES=new Set(['chat','delegation','daily-idea','thursday-song','weekly-shop']);
// L15: what a run's turn was (migration v9). Recorded for Luna runs; Crow rows are written exactly as before.
const TURN_KINDS=new Set(['reply','report','idea','task_spec','investigation_scope','investigation_review']);
// L15: a run's result that is not a stored message: the row it produced (owner and Director checked by the DB).
const REF_KIND=Object.freeze({'daily-idea':'proposal','task-planning':'mission',investigation:'agent_job'});
// V1.1: which stored message a run's result is, per surface (the DB re-checks
// owner, thread scope, role, timing and uniqueness: migration v3).
const RESULT_KIND=Object.freeze({chat:'director_reply',delegation:'delegated_report','thursday-song':'thursday_song'});
const sha256=t=>crypto.createHash('sha256').update(String(t)).digest('hex');
// Every start() is ONE real execution with its own random run id, so a new AI
// execution for the same request (a retry with another prompt or model) gets
// its own row, prompt fingerprint and usage. Retries of the same request are
// grouped by request_key_sha256. Duplicate SDK events of one execution are
// collapsed by usage id inside that run.
// V2: a privacy-safe fingerprint of the BRIEF (what the owner asked), so that
// different requests can be told apart from repeats without storing any text.
// HMAC-SHA256 with a server-only salt (PAPERWORLD_BRIEF_SALT, >= 32 chars) over
// the normalised brief; without the salt it is NULL (never an unsalted hash,
// which could be guessed for short briefs). Retries of one request share the
// request key anyway; the brief fingerprint also groups the same brief asked again.
function normaliseBrief(text){
 // Case, accents (τόνοι), punctuation and spacing do not make a different brief.
 return String(text||'').normalize('NFKD').replace(/\p{M}+/gu,'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]+/gu,' ').replace(/\s+/g,' ').trim().slice(0,4000);
}
function briefFingerprint({brief,directorId,salt}){
 if(typeof salt!=='string'||salt.length<32)return null;
 const n=normaliseBrief(brief);if(!n)return null;
 return crypto.createHmac('sha256',salt).update('paperworld-brief:v1\0'+directorId+'\0'+n).digest('hex');
}
function requestKeyHash({ownerId,directorId,surface,requestKey}){
 return sha256('paperworld-skill-request:v1\0'+ownerId+'\0'+directorId+'\0'+surface+'\0'+requestKey);
}
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;// anything else is unknown, never 0
const word=(v,re)=>typeof v==='string'&&re.test(v)?v:null;
// One SDK `assistant.usage` event -> one usage row, or null when unusable.
function usageRow(event){
 if(!event||event.type!=='assistant.usage'||event.checkpoint===true)return null;// replays are not new calls
 const d=event.data||{};
 const id=[d.accounting?.usageId,d.apiCallId,d.providerCallId,event.id].find(v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,200}$/.test(v));
 if(!id)return null;
 // An amount counts only if the SDK says it is available for this call.
 const nano=d.aiCreditsStatus==='unavailable'?null:
  d.copilotUsage&&typeof d.copilotUsage==='object'?count(d.copilotUsage.totalNanoAiu):null;
 return Object.freeze({usage_id:id,model:word(d.model,/^[A-Za-z0-9._:/-]{1,120}$/),
  input_tokens:count(d.inputTokens),output_tokens:count(d.outputTokens),
  cache_read_tokens:count(d.cacheReadTokens),cache_write_tokens:count(d.cacheWriteTokens),
  reasoning_tokens:count(d.reasoningTokens),nano_aiu:nano,
  duration_ms:Number.isFinite(d.duration)&&d.duration>=0?Math.round(d.duration):null,
  finish_reason:word(d.finishReason,/^[a-z_]{1,40}$/)});
}
// The SDK's own session totals (session.usage.getMetrics, a local RPC, no
// model call) -> {calls, nanoAiu} to cross-check the events we captured.
function metricsTotals(m){
 if(!m||typeof m!=='object'||!m.modelMetrics||typeof m.modelMetrics!=='object')return null;
 let calls=0;
 for(const v of Object.values(m.modelMetrics)){const c=count(v?.requests?.count);if(c===null)return null;calls+=c}
 const nano=m.aiCreditsStatus==='unavailable'?null:count(m.totalNanoAiu);
 return {calls,nanoAiu:nano};
}
const cleanManifest=m=>(Array.isArray(m)?m:[]).slice(0,16).map(x=>({name:word(x?.name,/^[a-z0-9-]{1,64}$/),
 version:word(x?.version,/^\d+\.\d+(\.\d+)?$/),sha256:word(x?.sha256,/^[0-9a-f]{64}$/),
 contentSha256:word(x?.contentSha256,/^[0-9a-f]{64}$/),source:word(x?.source,/^[a-z-]{1,30}$/)}));
const cleanList=(a,keys)=>(Array.isArray(a)?a:[]).slice(0,16).map(x=>Object.fromEntries(keys.map(k=>[k,word(x?.[k],/^[a-z0-9_:*-]{1,64}$/)])));
// Columns added by migration v2. Until it runs, writes fall back to the v1
// columns (HTTP 400 from PostgREST), so deploying before the migration loses
// only the new fields, never the run.
const V2_COLUMNS=Object.freeze(['request_key_sha256','usage_status','sdk_reported_calls','sdk_reported_nano_aiu','usage_reconciliation',
 'brief_fingerprint']);// + v4 (V2 Skill Evolution); all stripped together if any is missing
const v1Only=o=>Object.fromEntries(Object.entries(o).filter(([k])=>!V2_COLUMNS.includes(k)));
// Columns added by migration v9 (L15). A row that needs them is never written without them (no silent fallback).
const V9_COLUMNS=Object.freeze(['turn_kind','result_author']);
// Finishes still writing, process-wide, so a shutdown can wait for them.
const PENDING=new Set();
async function drainLedgers(ms=3000){
 if(!PENDING.size)return true;
 let t;const timeout=new Promise(r=>{t=setTimeout(()=>r(false),ms)});
 const all=Promise.allSettled([...PENDING]).then(()=>true);
 try{return await Promise.race([all,timeout])}finally{clearTimeout(t)}
}
function createOutcomeLedger({fetcher=globalThis.fetch,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 env=process.env,clock=Date.now,warn=(...a)=>console.warn(...a),timeoutMs=4000,metricsTimeoutMs=1000,randomId=()=>crypto.randomUUID()}={}){
 const enabled=String(env.PAPERWORLD_SKILL_LEDGER||'').toLowerCase()!=='off'&&typeof secret==='string'&&
  (secret.startsWith('sb_secret_')||secret.startsWith('eyJ'))&&typeof fetcher==='function';
 const warned=new Set();
 const note=code=>{if(!warned.has(code)){warned.add(code);try{warn('[skill-ledger]',code)}catch(_){}}};
 const codeOf=e=>String(e?.message||'').startsWith('ledger_http_')?e.message:'ledger_unreachable';
 async function db(pathAndQuery,method,body,prefer){
  const r=await fetcher(BASE+'/rest/v1/'+pathAndQuery,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),
    Accept:'application/json','Content-Type':'application/json',Prefer:prefer||'return=minimal'},body:JSON.stringify(body)});
  if(!r?.ok)throw Error('ledger_http_'+(r?.status||0));
 }
 // Idempotent writes may be retried once (a duplicate is ignored by the DB).
 async function twice(fn){try{return await fn()}catch(_){return await fn()}}
 const NOOP=Object.freeze({runId:null,enabled:false,watch:()=>{},mark:async()=>{},settle:async()=>{},finish:()=>Promise.resolve(false),
  link:()=>Promise.resolve(false),linkRef:()=>Promise.resolve(false),record:()=>Promise.resolve(false)});
 // start() never throws and returns a run handle (a no-op one when disabled or invalid).
 // `crow` is Crow's skill context. L15: `skills` is the same shape for another Director (Luna), with the run's
 // `turnKind` and `resultAuthor` ('director', or 'matt' when the owner sees Matt's summary of the Director's report).
 function start({ownerId,directorId,surface,requestKey,crow,skills,turnKind,resultAuthor,model,prompt,brief}={}){
  try{
   if(!enabled)return NOOP;
   const ctx=crow||skills;
   const v9=turnKind!==undefined||resultAuthor!==undefined;
   if(!UUID.test(ownerId||'')||typeof directorId!=='string'||!SURFACES.has(surface)||
    typeof requestKey!=='string'||!requestKey||requestKey.length>200||!ctx||
    (v9&&(!TURN_KINDS.has(turnKind)||!['director','matt'].includes(resultAuthor)))||
    (!v9&&!V1_SURFACES.has(surface))){note('invalid_run');return NOOP}
   const runId=randomId();
   if(!UUID.test(runId)){note('bad_run_id');return NOOP}
   const row={run_id:runId,owner_id:ownerId,director_id:directorId,surface,engine:ctx.engine==='off'?'off':'on',
    request_key_sha256:requestKeyHash({ownerId,directorId,surface,requestKey}),
    brief_fingerprint:briefFingerprint({brief,directorId,salt:env.PAPERWORLD_BRIEF_SALT}),
    skills:cleanManifest(ctx.manifest),fallbacks:cleanList(ctx.fallbacks,['name','why']),denied:cleanList(ctx.denied,['name','reason']),
    requested_model:word(model,/^[A-Za-z0-9._-]{1,80}$/),
    prompt_sha256:typeof prompt==='string'?sha256(prompt):null,prompt_chars:typeof prompt==='string'?prompt.length:null,
    technical_status:'started',usage_status:'pending',started_at:new Date(clock()).toISOString(),
    ...(v9?{turn_kind:turnKind,result_author:resultAuthor}:{})};
   const compat=(method,q,body)=>db(q,method,body,method==='POST'?'resolution=ignore-duplicates,return=minimal':undefined)
    .catch(e=>{if(e.message!=='ledger_http_400')throw e;
     // An L15 run is never written without its v9 columns: before migration v9 it is simply not recorded.
     if(v9){note('ledger_v9_missing');throw e}
     note('ledger_v2_columns_missing');return db(q,method,v1Only(body),
     method==='POST'?'resolution=ignore-duplicates,return=minimal':undefined)});
   const insert=()=>compat('POST','paperworld_skill_runs_v1?on_conflict=run_id',row);
   let inserted=insert().then(()=>true,e=>{note(codeOf(e));return false});
   const usage=new Map(),unsubs=[],sessions=new Set();let sdk=null,sdkUnavailable=false,base=null,marked=false;
   function watch(session){
    try{
     if(!session||typeof session.on!=='function')return note('session_without_events');
     sessions.add(session);
     const off=session.on('assistant.usage',ev=>{try{const u=usageRow(ev);if(u&&!usage.has(u.usage_id))usage.set(u.usage_id,u)}catch(_){}});
     if(typeof off==='function')unsubs.push(off);
    }catch(_){note('watch_failed')}
   }
   const readTotals=async session=>{
    const get=session?.rpc?.usage?.getMetrics;
    if(typeof get!=='function')return null;
    let t;const m=await Promise.race([get.call(session.rpc.usage),new Promise(r=>{t=setTimeout(()=>r(null),metricsTimeoutMs)})]);
    clearTimeout(t);
    return metricsTotals(m);
   };
   // L15: a session already used by an EARLIER turn (Luna's chat reply, then her task specification in the same
   // session): read the SDK totals BEFORE this run's turn, so settle() reconciles only this run's calls.
   async function mark(session){
    marked=true;
    try{base=await readTotals(session)}catch(_){base=null}
    if(!base)sdkUnavailable=true;
   }
   // Call after the last sendAndWait and BEFORE disconnect: reads the SDK's own
   // totals for the cross-check. Bounded wait, never throws.
   async function settle(session){
    try{
     if(typeof session?.rpc?.usage?.getMetrics!=='function'){sdkUnavailable=true;return}
     let tot=await readTotals(session);
     if(!tot){sdkUnavailable=true;return}
     if(marked){
      if(!base||tot.calls<base.calls){sdkUnavailable=true;return}
      tot={calls:tot.calls-base.calls,nanoAiu:tot.nanoAiu===null||base.nanoAiu===null?null:tot.nanoAiu-base.nanoAiu};
     }
     sdk={calls:(sdk?.calls||0)+tot.calls,nanoAiu:sdk&&sdk.nanoAiu===null?null:tot.nanoAiu===null?null:(sdk?.nanoAiu||0)+tot.nanoAiu};
    }catch(_){sdkUnavailable=true}
   }
   let finishing=null;
   function finish(status,{errorCode,verified}={}){
    if(finishing)return finishing;// once per run
    for(const off of unsubs.splice(0))try{off()}catch(_){}
    const captured=[...usage.values()];// snapshot: late duplicates cannot change it
    finishing=(async()=>{
     try{
      if(!(await inserted))inserted=await insert().then(()=>true,e=>{note(codeOf(e));return false});
      if(!inserted)return false;
      // Usage is recorded separately: its failure never hides the task's own result.
      let usageStatus='none';
      if(captured.length){
       usageStatus='recorded';
       try{await twice(()=>db('paperworld_skill_run_usage_v1?on_conflict=run_id,usage_id','POST',
        captured.map(u=>({run_id:runId,...u})),'resolution=ignore-duplicates,return=minimal'))}
       catch(e){usageStatus='write_failed';note('usage_'+codeOf(e))}
      }
      const ok=status==='succeeded';
      const patch={technical_status:ok?'succeeded':'failed',finished_at:new Date(clock()).toISOString(),
       error_code:ok?null:(word(errorCode,/^[a-z_]{1,60}$/)||'unclassified'),usage_status:usageStatus};
      if(sdk){
       const ours=captured.reduce((a,u)=>a===null||u.nano_aiu===null?null:a+u.nano_aiu,0);
       patch.sdk_reported_calls=sdk.calls;patch.sdk_reported_nano_aiu=sdk.nanoAiu;
       patch.usage_reconciliation=sdk.calls===captured.length&&(sdk.nanoAiu===null||ours===null||sdk.nanoAiu===ours)?'match':'mismatch';
      }else patch.usage_reconciliation='unavailable';
      if(verified&&typeof verified==='object'&&typeof verified.ok==='boolean'){
       patch.verified_result=verified.ok?'verified':'not_verified';patch.verified_reason=word(verified.reason,/^[a-z_]{1,60}$/);
      }
      // Only moves a run out of 'started', once; retried once. If both fail the
      // summary view shows the run as 'stale' after 30 minutes, never "running".
      await twice(()=>compat('PATCH','paperworld_skill_runs_v1?run_id=eq.'+runId+'&technical_status=eq.started',patch));
      return true;
     }catch(e){note(codeOf(e));return false}
    })();
    PENDING.add(finishing);finishing.finally(()=>PENDING.delete(finishing));
    return finishing;
   }
   // Link the run to the ONE message the owner sees, only after that message
   // was really stored (persisted:true + its id). A failed or skipped save is
   // recorded as not_persisted, never as a link. Once per run; never throws.
   let linking=null;
   function link({messageId,persisted,reviewThread}={}){
    if(linking)return linking;
    linking=(async()=>{
     try{
      if(!(await inserted))return false;
      const q='paperworld_skill_runs_v1?run_id=eq.'+runId+'&result_message_id=is.null';
      const kind=surface==='investigation'&&turnKind==='investigation_review'?
       (reviewThread==='chat'||reviewThread==='delegation'?RESULT_KIND[reviewThread]:null):RESULT_KIND[surface];
      if(persisted!==true||!UUID.test(messageId||'')||!kind){
       await db(q,'PATCH',{result_link_status:'not_persisted'});return false;
      }
      try{
       await db(q,'PATCH',{result_message_id:messageId,result_kind:kind,
        result_linked_at:new Date(clock()).toISOString(),result_link_status:'linked'});
       return true;
      }catch(e){
       note('link_'+codeOf(e));// the DB refused (owner/scope/role/age/uniqueness) or v3 is not installed
       try{await db(q,'PATCH',{result_link_status:'link_rejected'})}catch(_){}
       return false;
      }
     }catch(e){note(codeOf(e));return false}
    })();
    PENDING.add(linking);linking.finally(()=>PENDING.delete(linking));
    return linking;
   }
   // L15: link the run to the row it produced (daily idea -> proposal, task specification -> mission, investigation
   // review -> agent job), only when that row really exists. The database checks owner and Director. Once per run.
   let refLinking=null;
   function linkRef({id,created}={}){
    if(refLinking)return refLinking;
    refLinking=(async()=>{
     try{
      if(!(await inserted))return false;
      const kind=REF_KIND[surface];
      const q='paperworld_skill_runs_v1?run_id=eq.'+runId+'&result_ref_id=is.null';
      if(!kind||created!==true||!UUID.test(id||'')){await db(q,'PATCH',{result_link_status:'not_persisted'});return false}
      try{
       await db(q,'PATCH',{result_ref_kind:kind,result_ref_id:id,result_linked_at:new Date(clock()).toISOString(),result_link_status:'linked'});
       return true;
      }catch(e){note('ref_'+codeOf(e));try{await db(q,'PATCH',{result_link_status:'link_rejected'})}catch(_){}return false}
     }catch(e){note(codeOf(e));return false}
    })();
    PENDING.add(refLinking);refLinking.finally(()=>PENDING.delete(refLinking));
    return refLinking;
   }
   // L15: deterministic validator verdicts and recorded exceptions of this run (codes only, never text).
   // Idempotent: one row per run x validator x version, and per run x exception kind x reason.
   function record({validations=[],exceptions=[]}={}){
    const p=(async()=>{
     try{
      if(!(await inserted))return false;
      const v=(Array.isArray(validations)?validations:[]).slice(0,16).map(x=>({run_id:runId,validator:word(x?.validator,/^[a-z_]{1,40}$/),
       validator_version:word(x?.version,/^[0-9]{1,4}$/),verdict:word(x?.verdict,/^(fail|no_violation_found|inconclusive)$/),
       reason:word(x?.reason,/^[a-z_:]{1,80}$/)})).filter(x=>x.validator&&x.validator_version&&x.verdict);
      const ex=(Array.isArray(exceptions)?exceptions:[]).slice(0,16).map(x=>({run_id:runId,kind:word(x?.kind,/^[a-z_]{1,40}$/),
       layer:word(x?.layer,/^[a-z_]{1,40}$/),reason:word(x?.reason,/^[a-z_:]{1,80}$/)||'none'})).filter(x=>x.kind&&x.layer);
      if(v.length)await twice(()=>db('paperworld_skill_run_validations_v1?on_conflict=run_id,validator,validator_version','POST',v,
       'resolution=ignore-duplicates,return=minimal'));
      if(ex.length)await twice(()=>db('paperworld_skill_run_exceptions_v1?on_conflict=run_id,kind,reason','POST',ex,
       'resolution=ignore-duplicates,return=minimal'));
      return true;
     }catch(e){note('record_'+codeOf(e));return false}
    })();
    PENDING.add(p);p.finally(()=>PENDING.delete(p));
    return p;
   }
   return Object.freeze({runId,enabled:true,watch,mark,settle,finish,link,linkRef,record,get usage(){return [...usage.values()]}});
  }catch(_){note('start_failed');return NOOP}
 }
 // L15: a TENTATIVE hint from the owner's next message (never a verdict, never approval). The DATABASE proves the
 // link by message identity and order: the stored reply to this request (id = requestId) directly follows the owner's
 // message (its text hash = messageSha256, compared there and never stored), which directly follows the linked
 // result of one of that Director's chat-reply runs. Otherwise nothing is stored. Dedup by an HMAC key and by
 // request id. Never throws; returns a state code.
 function hint({ownerId,directorId,threadId,hintKey,kind,requestId,messageSha256}={}){
  const p=(async()=>{
   try{
    if(!enabled)return 'disabled';
    if(!UUID.test(ownerId||'')||!UUID.test(threadId||'')||!UUID.test(requestId||'')||typeof directorId!=='string'||
     !/^[0-9a-f]{64}$/.test(hintKey||'')||!/^[0-9a-f]{64}$/.test(messageSha256||'')||
     !['approve','correct','reject','prefer'].includes(kind))return 'invalid';
    const r=await fetcher(BASE+'/rest/v1/rpc/paperworld_skill_run_hint_v1',{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs),
     headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),Accept:'application/json','Content-Type':'application/json'},
     body:JSON.stringify({p_owner:ownerId,p_director:directorId,p_thread:threadId,p_hint_key:hintKey,p_kind:kind,
      p_request:requestId,p_message_sha256:messageSha256})});
    if(!r?.ok){note('hint_ledger_http_'+(r?.status||0));return 'unavailable'}
    const out=await r.json().catch(()=>null);
    return ['recorded','duplicate','uncorrelated','invalid'].includes(out?.state)?out.state:'unavailable';
   }catch(_){note('hint_unreachable');return 'unavailable'}
  })();
  PENDING.add(p);p.finally(()=>PENDING.delete(p));
  return p;
 }
 return Object.freeze({start,hint,enabled});
}
const ledger=createOutcomeLedger();
module.exports=Object.freeze({ledger,createOutcomeLedger,usageRow,metricsTotals,requestKeyHash,drainLedgers,RESULT_KIND,REF_KIND,TURN_KINDS,
 briefFingerprint,normaliseBrief});
