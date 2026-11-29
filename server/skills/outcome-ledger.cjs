'use strict';
/* Paperworld Skills Engine V1, step 4 — Outcome Ledger & usage tracking.
 * Records ONE run per AI execution that used skills (V1: Crow), with the
 * manifest (every skill, version, file sha256 and the sha256 of the exact text
 * used), the requested model, a prompt fingerprint (sha256 + length, never the
 * text), the technical status, an optional verified result, and the real model
 * calls reported by the Copilot SDK (`assistant.usage`).
 * Rules (owner decisions):
 *  - one run id per execution; usage counted once per run (summary view);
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
const SURFACES=new Set(['chat','delegation','daily-idea','thursday-song','weekly-shop']);
const sha256=t=>crypto.createHash('sha256').update(String(t)).digest('hex');
// Deterministic run id: the same request (a retry) maps to the same run.
function runIdFor({ownerId,directorId,surface,requestKey}){
 const b=crypto.createHash('sha256').update('paperworld-skill-run:v1\0'+ownerId+'\0'+directorId+'\0'+surface+'\0'+requestKey).digest().subarray(0,16);
 b[6]=(b[6]&0x0f)|0x40;b[8]=(b[8]&0x3f)|0x80;const h=b.toString('hex');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;// anything else is unknown, never 0
const word=(v,re)=>typeof v==='string'&&re.test(v)?v:null;
// One SDK `assistant.usage` event -> one usage row, or null when unusable.
function usageRow(event){
 if(!event||event.type!=='assistant.usage'||event.checkpoint===true)return null;// replays are not new calls
 const d=event.data||{};
 const id=[d.accounting?.usageId,d.apiCallId,d.providerCallId,event.id].find(v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,200}$/.test(v));
 if(!id)return null;
 const nano=d.copilotUsage&&typeof d.copilotUsage==='object'?count(d.copilotUsage.totalNanoAiu):null;
 return Object.freeze({usage_id:id,model:word(d.model,/^[A-Za-z0-9._:/-]{1,120}$/),
  input_tokens:count(d.inputTokens),output_tokens:count(d.outputTokens),
  cache_read_tokens:count(d.cacheReadTokens),cache_write_tokens:count(d.cacheWriteTokens),
  reasoning_tokens:count(d.reasoningTokens),nano_aiu:nano,
  duration_ms:Number.isFinite(d.duration)&&d.duration>=0?Math.round(d.duration):null,
  finish_reason:word(d.finishReason,/^[a-z_]{1,40}$/)});
}
const cleanManifest=m=>(Array.isArray(m)?m:[]).slice(0,16).map(x=>({name:word(x?.name,/^[a-z0-9-]{1,64}$/),
 version:word(x?.version,/^\d+\.\d+(\.\d+)?$/),sha256:word(x?.sha256,/^[0-9a-f]{64}$/),
 contentSha256:word(x?.contentSha256,/^[0-9a-f]{64}$/),source:word(x?.source,/^[a-z-]{1,30}$/)}));
const cleanList=(a,keys)=>(Array.isArray(a)?a:[]).slice(0,16).map(x=>Object.fromEntries(keys.map(k=>[k,word(x?.[k],/^[a-z0-9_:*-]{1,64}$/)])));
function createOutcomeLedger({fetcher=globalThis.fetch,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 env=process.env,clock=Date.now,warn=(...a)=>console.warn(...a),timeoutMs=4000}={}){
 const enabled=String(env.PAPERWORLD_SKILL_LEDGER||'').toLowerCase()!=='off'&&typeof secret==='string'&&
  (secret.startsWith('sb_secret_')||secret.startsWith('eyJ'))&&typeof fetcher==='function';
 const warned=new Set();
 const note=code=>{if(!warned.has(code)){warned.add(code);try{warn('[skill-ledger]',code)}catch(_){}}};
 async function db(pathAndQuery,method,body,prefer){
  const r=await fetcher(BASE+'/rest/v1/'+pathAndQuery,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),
    Accept:'application/json','Content-Type':'application/json',Prefer:prefer||'return=minimal'},body:JSON.stringify(body)});
  if(!r?.ok)throw Error('ledger_http_'+(r?.status||0));
 }
 const NOOP=Object.freeze({runId:null,enabled:false,watch:()=>{},finish:async()=>false,done:Promise.resolve(false)});
 // start() never throws and returns a run handle (a no-op one when disabled or invalid).
 function start({ownerId,directorId,surface,requestKey,crow,model,prompt}={}){
  try{
   if(!enabled)return NOOP;
   if(!UUID.test(ownerId||'')||typeof directorId!=='string'||!SURFACES.has(surface)||
    typeof requestKey!=='string'||!requestKey||requestKey.length>200||!crow){note('invalid_run');return NOOP}
   const runId=runIdFor({ownerId,directorId,surface,requestKey});
   const row={run_id:runId,owner_id:ownerId,director_id:directorId,surface,engine:crow.engine==='off'?'off':'on',
    skills:cleanManifest(crow.manifest),fallbacks:cleanList(crow.fallbacks,['name','why']),denied:cleanList(crow.denied,['name','reason']),
    requested_model:word(model,/^[A-Za-z0-9._-]{1,80}$/),
    prompt_sha256:typeof prompt==='string'?sha256(prompt):null,prompt_chars:typeof prompt==='string'?prompt.length:null,
    technical_status:'started',started_at:new Date(clock()).toISOString()};
   const inserted=db('paperworld_skill_runs_v1?on_conflict=run_id','POST',row,'resolution=ignore-duplicates,return=minimal')
    .then(()=>true,e=>{note(e.message.startsWith('ledger_http_')?e.message:'ledger_unreachable');return false});
   const usage=new Map(),unsubs=[];
   function watch(session){
    try{
     if(!session||typeof session.on!=='function')return note('session_without_events');
     const off=session.on('assistant.usage',ev=>{try{const u=usageRow(ev);if(u&&!usage.has(u.usage_id))usage.set(u.usage_id,u)}catch(_){}});
     if(typeof off==='function')unsubs.push(off);
    }catch(_){note('watch_failed')}
   }
   let finishing=null;
   function finish(status,{errorCode,verified}={}){
    if(finishing)return finishing;// once per run
    for(const off of unsubs.splice(0))try{off()}catch(_){}
    finishing=(async()=>{
     try{
      if(!(await inserted))return false;
      const rows=[...usage.values()].map(u=>({run_id:runId,...u}));
      if(rows.length)await db('paperworld_skill_run_usage_v1?on_conflict=run_id,usage_id','POST',rows,'resolution=ignore-duplicates,return=minimal');
      const ok=status==='succeeded';
      const patch={technical_status:ok?'succeeded':'failed',finished_at:new Date(clock()).toISOString(),
       error_code:ok?null:(word(errorCode,/^[a-z_]{1,60}$/)||'unclassified')};
      if(verified&&typeof verified==='object'&&typeof verified.ok==='boolean'){
       patch.verified_result=verified.ok?'verified':'not_verified';patch.verified_reason=word(verified.reason,/^[a-z_]{1,60}$/);
      }
      await db('paperworld_skill_runs_v1?run_id=eq.'+runId+'&technical_status=eq.started','PATCH',patch);
      return true;
     }catch(e){note(String(e?.message||'').startsWith('ledger_http_')?e.message:'ledger_unreachable');return false}
    })();
    return finishing;
   }
   return Object.freeze({runId,enabled:true,watch,finish,get usage(){return [...usage.values()]}});
  }catch(_){note('start_failed');return NOOP}
 }
 return Object.freeze({start,enabled});
}
const ledger=createOutcomeLedger();
module.exports=Object.freeze({ledger,createOutcomeLedger,usageRow,runIdFor});
