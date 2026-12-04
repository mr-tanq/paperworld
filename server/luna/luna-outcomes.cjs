'use strict';
/* Luna Intelligence, Stage 2 (L15) — Luna's executions in the EXISTING Outcome Ledger, with the L16 validators.
 *
 * One ledger run per real Luna model turn, and ONLY for Luna's own turns: Matt's routing and summary turns, the
 * Worker's analysis and the Developer's work are never recorded as Luna (they are simply not Luna runs).
 *   chat                  turn 'reply'                 result: Luna's stored reply (director_reply)
 *   delegation            turn 'report'                result: the message the owner sees, which is MATT'S summary
 *                                                      of Luna's report (result_author 'matt', never Luna's words)
 *   daily-idea            turn 'idea'                  result: the proposal row
 *   task-planning         turn 'task_spec'             result: the planned mission (the Developer's later work,
 *                                                      tests, budget pauses or cancellations are NOT Luna's)
 *   investigation         turn 'investigation_scope'   result: the read-only agent job
 *                         turn 'investigation_review'  result: the read-only agent job
 * Recorded per run (codes, hashes and counts only; never prompt, reply or feedback text): surface, turn kind,
 * model, selected skill/version/hash (from the Luna Skills manifest), technical outcome, linked result, usage
 * (deduplicated by SDK usage id, reconciled against the SDK's own totals), validator verdicts and exceptions.
 * Technical success, verified correctness and owner satisfaction stay separate (see the v9 outcomes view).
 *
 * Switch: PAPERWORLD_LUNA_OUTCOMES=on (OFF by default; read on every call). The ledger's own switches still apply
 * (PAPERWORLD_SKILL_LEDGER=off, no service-role secret: nothing is written). OFF changes nothing at all: no prompt,
 * no reply, no extra network call. Recording never changes or delays what the owner sees (errors are swallowed).
 *
 * Natural feedback: the owner's next message in Luna's chat may carry a TENTATIVE hint (contracts.classifyFeedback:
 * conservative, mixed or unclear text is 'none'). 'none', silence and generic praise record nothing. A hint is never
 * approval, a rating or owner satisfaction. It is sent only after the request's reply was stored; the database then
 * proves the link by message identity and order (reply -> this owner message -> Luna's linked result) or stores
 * nothing, and dedups it with an HMAC key built from the server salt (PAPERWORLD_BRIEF_SALT, the brief-fingerprint
 * policy). Hints concern only Luna's own chat replies, never Matt's summary of her delegated report.
 * No routine notification: exceptions are only RECORDED for later reviewed reporting. */
const crypto=require('node:crypto');
const {ledger:defaultLedger}=require('../skills/outcome-ledger.cjs');
const {classifyFeedback,EXCEPTION_KINDS,LAYERS}=require('../autonomy/contracts.cjs');
const {validateTurn,hypothesisFor}=require('./validators.cjs');
const LUNA='listening-director';
const REPOSITORIES=Object.freeze(['mr-tanq/concerts']);
// Composer surface -> ledger surface, and the turn kinds each may record.
const SURFACE=Object.freeze({chat:'chat',delegation:'delegation',idea:'daily-idea','task-planning':'task-planning',
 'investigation-scope':'investigation','investigation-review':'investigation'});
const TURN=Object.freeze({chat:'reply',delegation:'report',idea:'idea','task-planning':'task_spec',
 'investigation-scope':'investigation_scope','investigation-review':'investigation_review'});
const NOOP_RUN=Object.freeze({enabled:false,watch(){},async mark(){},async settle(){},done(){},fail(){},check(){return Object.freeze([])},
 link(){},linkRef(){},notStored(){},exception(){}});
// Surfaces whose result is a row (proposal, mission, agent job) rather than a stored message.
const REF_SURFACES=new Set(['idea','task-planning','investigation-scope','investigation-review']);
function hintKey({salt,ownerId,threadId,requestId}){
 if(typeof salt!=='string'||salt.length<32)return null;
 return crypto.createHmac('sha256',salt).update('paperworld-feedback-hint:v1\0'+ownerId+'\0'+threadId+'\0'+requestId).digest('hex');
}
// The Luna Skills manifest -> the ledger's skill context (names, versions and hashes only).
function skillContext(luna){
 const m=luna&&luna.manifest&&luna.manifest.version==='luna-skills/v1'?luna.manifest:null;
 return Object.freeze({engine:m&&m.engine==='off'?'off':'on',
  manifest:(m?m.selected:[]).map(s=>({name:s.name,version:s.version,sha256:s.sha256,contentSha256:s.contentSha256,source:'luna'})),
  fallbacks:[],denied:(m?m.denied:[]).map(d=>({name:d.name,reason:d.reason}))});
}
function createLunaOutcomes({ledger=defaultLedger,env=process.env,warn=(...a)=>console.warn(...a)}={}){
 const on=()=>String(env.PAPERWORLD_LUNA_OUTCOMES||'').toLowerCase()==='on'&&ledger&&ledger.enabled===true;
 const quiet=fn=>{try{const p=fn();if(p&&typeof p.catch==='function')p.catch(()=>{})}catch(_){}};
 // begin(): never throws; a no-op run when OFF or invalid.
 function begin({ownerId,surface,requestKey,model,prompt,brief,luna=null}={}){
  try{
   if(!on()||!Object.hasOwn(SURFACE,surface))return NOOP_RUN;
   const run=ledger.start({ownerId,directorId:LUNA,surface:SURFACE[surface],requestKey,skills:skillContext(luna),
    turnKind:TURN[surface],resultAuthor:surface==='delegation'?'matt':'director',model,prompt,brief});
   if(!run||run.enabled!==true)return NOOP_RUN;
   const turnKind=TURN[surface];
   let finished=false;
   const exceptions=[];
   const exception=(kind,layer,reason)=>{
    if(!EXCEPTION_KINDS.includes(kind)||!LAYERS.includes(layer))return;
    exceptions.push({kind,layer,reason:String(reason||'none').slice(0,80)});
   };
   // A denied Luna skill is an exception for later review (never a notification).
   if(luna?.manifest?.status==='denied')exception('skill_denied','skill',luna.manifest.reason||'denied');
   const flush=validations=>quiet(()=>run.record({validations,exceptions:exceptions.splice(0)}));
   return Object.freeze({enabled:true,runId:run.runId,
    watch:session=>quiet(()=>run.watch(session)),
    mark:async session=>{try{await run.mark(session)}catch(_){}},
    settle:async session=>{try{await run.settle(session)}catch(_){}},
    // Technical success: the turn returned text. Says nothing about correctness or satisfaction.
    done(){if(finished)return;finished=true;quiet(()=>run.finish('succeeded'))},
    // Technical failure at a fixed stage name (operational, not a quality judgement).
    fail(code){
     if(finished)return;finished=true;
     const c=/^[a-z_]{1,60}$/.test(code||'')?code:'unclassified';
     quiet(()=>run.finish('failed',{errorCode:c}));
     exception('turn_failed','operational',c);flush([]);
    },
    // L16: deterministic validators over the in-memory output and the server's facts. Text is never stored.
    check({text,facts}={}){
     let results=[];
     try{results=validateTurn({turnKind,text,facts})}catch(_){results=[]}
     for(const x of results){const h=hypothesisFor(x);if(h)exception(h.kind,h.layer,x.validator+':'+x.reason)}
     flush(results);
     return results;
    },
    link:args=>quiet(()=>run.link(args)),
    linkRef:args=>quiet(()=>run.linkRef(args)),
    // Nothing was stored for this run's result (each link is once per run, so an earlier real link is kept).
    notStored:()=>quiet(()=>REF_SURFACES.has(surface)?run.linkRef({created:false}):run.link({persisted:false})),
    exception(kind,layer,reason){exception(kind,layer,reason);flush([])}});
  }catch(_){return NOOP_RUN}
 }
 // The owner's message in Luna's own chat, called only after this request's reply was stored: a tentative hint,
 // bound by the database to the exact preceding linked result (identity and order), or nothing.
 async function feedback({ownerId,threadId,requestId,text}={}){
  try{
   if(!on())return 'disabled';
   const kind=classifyFeedback(text);
   if(kind==='none')return 'no_hint';// silence, praise, politeness, mixed or unclear: nothing is recorded
   const key=hintKey({salt:env.PAPERWORLD_BRIEF_SALT,ownerId,threadId,requestId});
   if(!key)return 'no_salt';// never an unkeyed fingerprint
   if(typeof ledger.hint!=='function')return 'unavailable';
   // the hash only proves to the database which stored owner message this request carried; it is not stored
   const messageSha256=crypto.createHash('sha256').update(String(text).trim(),'utf8').digest('hex');
   return await ledger.hint({ownerId,directorId:LUNA,threadId,hintKey:key,kind,requestId,messageSha256});
  }catch(_){return 'unavailable'}
 }
 return Object.freeze({begin,feedback,enabled:on});
}
/* ideaBrief(notes) — the BRIEF of a daily idea, for the ledger's brief fingerprint (HMAC; never stored as text).
 * The daily idea has no owner message: what it answers is the owner's approved project memory. So the brief is that
 * memory's content (order-insensitive), never the date: two days over the same notes are the SAME brief, and only
 * a genuinely different set of notes is a distinct one. Empty memory -> null (no fingerprint, never a guess). */
function ideaBrief(notes){
 const lines=(Array.isArray(notes)?notes:String(notes||'').split('\n')).map(x=>String(x).normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '))
  .filter(Boolean);
 if(!lines.length)return null;
 return 'daily-idea:memory:'+crypto.createHash('sha256').update([...new Set(lines)].sort().join('\n'),'utf8').digest('hex');
}
const lunaOutcomes=createLunaOutcomes();
// Facts the validators may rely on: they come from the server, never from the model.
const facts=Object.freeze({
 reply:({executed=[]}={})=>({executed,repositories:REPOSITORIES,evidence:null}),
 report:()=>({executed:[],repositories:REPOSITORIES,evidence:null}),
 idea:()=>({executed:[],repositories:REPOSITORIES,evidence:null}),
 taskSpec:raw=>({repositories:REPOSITORIES,taskSpec:{raw:typeof raw==='string'?raw:undefined}}),
 executionReview(task){
  const report=task?.report;
  const files=report?.kind==='static_repository'&&report.verified===true?report.files.map(file=>file.path):[];
  const diagnosticRuns=report?.kind==='diagnostics'?Object.values(report.evidence||{})
   .map(item=>item.runId).filter(id=>Number.isSafeInteger(id)&&id>0):[];
  // A verified artifact supports a dated observation only. It never proves
  // a fix, a current deployment, or the correctness of Luna's interpretation.
  return {executed:files.length?['read_only_read']:[],repositories:REPOSITORIES,
   evidence:files.length||diagnosticRuns.length?{files,diagnosticRuns,production:false}:null};
 },
 review:files=>({executed:['read_only_read'],repositories:REPOSITORIES,evidence:{files:[...files],production:false}})});
module.exports=Object.freeze({lunaOutcomes,createLunaOutcomes,skillContext,hintKey,ideaBrief,facts,SURFACE,TURN,REPOSITORIES,NOOP_RUN});
