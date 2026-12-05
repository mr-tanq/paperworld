/* Shared Autonomy A1.4 — contextual authorization (the Self benchmark, owner 2026-12-04).
 *
 * In production Luna proposed a fix, the owner answered "yes", and Luna did not connect that "yes" to her own proposal:
 * the owner had to repeat the instruction. A short confirmation must authorize EXACTLY the proposal the owner just saw,
 * and nothing else:
 *  - when a Director's reply offers a code change and no work started in that turn, the SERVER issues a proposal: a
 *    random id, bound to the owner, the thread, the Director and the owner request it answered, with the exact decision
 *    it would create and an expiry. The decision is computed by the server from that owner request (a code change on
 *    the Director's own project with exactly the request's restrictions); the model's words only describe the work.
 *    A request with a repository-wide restriction or a discovery purpose never gets a write proposal;
 *  - the proposal answers ONLY the very next owner message in that thread: a short, unambiguous confirmation ("yes",
 *    "ναι", "ok, go ahead", "κάν' το") consumes it once and its decision becomes the decision of the NEW request (a new
 *    request id, the confirmation's own; the proposal id is recorded beside it). A decline closes it. Anything else
 *    (a question, "yes but…", "maybe", "ok thanks", a new topic) closes it and stays conversation;
 *  - it is refused after expiry, after a newer proposal, for another owner, thread or Director, and on a second use;
 *    replaying the same confirming request returns the same proposal (idempotent), never a second task;
 *  - it is confirmable only once the EXACT reply the owner saw is stored (its SHA-256 is part of the proposal) and
 *    only by the very next owner turn of the thread: every Matt and Director path records its turn first (turn()),
 *    and the database refuses a confirmation after any other turn, agent message or owner message (review of #390).
 * Off unless PAPERWORLD_A1_CONTRACTS=on and PAPERWORLD_A1_CONFIRMATIONS=on, and the table
 * sql/paperworld_owner_proposals_v1.sql exists (owner-applied). With the store unavailable, "yes" stays conversation.
 */
'use strict';
const crypto=require('node:crypto');
const {ownerAuthority,requestRestrictions,normalizeMessage}=require('../../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const {readIntent}=require('../../supabase/functions/paperworld-task-dispatch/intent.mjs');
const {director:registryDirector}=require('../../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');

const TTL_MS=30*60*1000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROPOSING=new Set(['listening-director','pokemon-director']);
const NAMES={'listening-director':'Luna','pokemon-director':'Joey'};

// ---------------------------------------------------------------------------------------------------
// The owner's reply. Only a message made ENTIRELY of confirmation words is a confirmation; one decline word or phrase
// alone is a decline. Every other message (questions, conditions, new instructions, thanks) is neither.
const PREFIX=['luna','joey','matt','λουνα','τζοι','ματ'];
const AFFIRM=['yes','yeah','yep','yup','sure','ok','okay','k','alright','fine','agreed','proceed','continue','please',
 'go','ahead','for','it','do','start','fix','that','sounds','good','great','perfect','lets','let\'s','right','away','now',
 'ναι','ναιι','οκ','οκει','εντα','ενταξει','φυσικα','βεβαιως','σιγουρα','συμφωνω','προχωρα','προχωρησε','προχωραμε','καν',
 'κανε','κανεις','το','ξεκινα','ξεκινησε','φτιαξ','φτιαξε','φτιαξτο','διορθωσ','διορθωσε','αμεσως','τωρα','παρακαλω','σε','παρακαλω',
 'nai','ne','oki','entaxei','entaksei','fysika','proxora','proxwra','proxorise','kane','kan','to','ksekina','xekina',
 'ftiax','ftiaxe','ftiakse','diorthose','tora','twra','parakalo','parakalw'];
const AFFIRM_HEAD=new Set(['yes','yeah','yep','yup','sure','ok','okay','alright','fine','agreed','proceed','go','do','start','fix',
 'sounds','lets','let\'s','ναι','ναιι','οκ','οκει','ενταξει','φυσικα','βεβαιως','σιγουρα','συμφωνω','προχωρα','προχωρησε','προχωραμε',
 'καν','κανε','ξεκινα','ξεκινησε','φτιαξ','φτιαξε','διορθωσ','διορθωσε','nai','ne','oki','entaxei','entaksei','fysika','proxora',
 'proxwra','proxorise','kane','kan','ksekina','xekina','ftiax','ftiaxe','ftiakse','diorthose']);
const DECLINE=new Set(['no','nope','nah','not now','cancel','stop','dont','don\'t','no thanks','όχι','οχι','οχι ακομα','οχι τωρα',
 'ασ το','ασε το','ασε','ακυρο','ακυρωσε','μη','μην','oxi','ochi','asto','as to','ase to','akyro','akiro']);
const words=text=>normalizeMessage(text).replace(/['’]/gu,'\'').replace(/[!.,…👍🙏🙂😊]+/gu,' ').replace(/\s+/gu,' ').trim();
function classifyReply(text){
 if(typeof text!=='string'||!text.trim()||text.length>80)return 'other';
 // A question (Latin "?" or the Greek question mark ";") is never a confirmation.
 if(/[?;;]/u.test(text))return 'other';
 const w=words(text).replace(/(\p{L})'(?=\s|$)/gu,'$1').replace(/(\p{L})'(\p{L})/gu,'$1 $2');
 if(!w)return 'other';
 if(DECLINE.has(w))return 'decline';
 const tokens=w.split(' ').filter(t=>!PREFIX.includes(t));
 if(!tokens.length||tokens.length>8)return 'other';
 if(!AFFIRM_HEAD.has(tokens[0]))return 'other';
 return tokens.every(t=>AFFIRM.includes(t))?'confirm':'other';
}

// ---------------------------------------------------------------------------------------------------
// The Director's reply. An offer is a QUESTION that proposes a code change. The sentence is kept only as the
// description the owner saw; it never sets scope, paths, budget or any other permission.
const OFFER=[
 /\b(?:do you want|would you like|want|shall|should|can|may)\s+(?:me|i)\b[^?;;]{0,120}?\b(?:fix|repair|patch|implement|build|change|update|add|remove|restore|correct|open a task|start a task|create a task|hand (?:it|this|that) (?:to|over)|give (?:it|this|that) to the developer|make (?:the|this|that) change)/u,
 /(?:θελεις|θελετε)\s+να\s+(?:το\s+|τα\s+|την\s+|τον\s+)?(?:φτιαξ|διορθωσ|αλλαξ|προσθεσ|αφαιρεσ|υλοποιησ|ανοιξ\p{L}*\s+(?:μια\s+)?εργασια|ξεκινησ\p{L}*\s+(?:μια\s+)?εργασια|αναθεσ|δωσ\p{L}*\s+(?:στον\s+)?developer|κανω\s+(?:την\s+|τη\s+)?(?:αλλαγη|διορθωση))/u,
 /(?:^|\s)να\s+(?:το\s+|τα\s+)?(?:φτιαξω|διορθωσω|αλλαξω|προσθεσω|υλοποιησω|αναθεσω)\b/u,
 /\b(?:theleis|thelis|thelete)\s+na\s+(?:to\s+)?(?:ftiax|ftiaks|diorthos|allax|allaks|prosthes|ylopoiis)/u
];
function detectOffer(reply){
 if(typeof reply!=='string')return null;
 const sentences=reply.split(/\n+|(?<=[.!?;;])\s+/u).map(s=>s.trim()).filter(Boolean);
 for(let i=sentences.length-1;i>=0;i--){
  const s=sentences[i];
  if(!/[?;;]$/u.test(s))continue;
  const n=normalizeMessage(s);
  if(OFFER.some(re=>re.test(n)))return s.slice(0,300);
 }
 return null;
}

// ---------------------------------------------------------------------------------------------------
// Structured proposals (hotfix, Self benchmark 2026-12-05). In production Luna wrote a detailed Developer task as a
// statement and told the owner to create it manually: no question, so detectOffer saw nothing and no proposal was
// issued. The Director's prompt said only what she CANNOT execute; it never said that the server can prepare a
// pending proposal. Now, whenever the server could issue a proposal for this request (mayPropose), the SAME model turn
// is told so and may end its reply with one structured line:
//   PAPERWORLD_OFFER {"task":"<the Developer task>"}
// The server strips every such line from the reply the owner sees and accepts the task only when it is exactly one
// line, the last line, a JSON object with exactly one string key "task" of bounded length. The task is a DESCRIPTION
// only (it is quoted to the owner and becomes part of the goal); scope, restrictions, project and expiry stay
// server-computed from the owner's request (proposalDecision), and the store keeps persistence, single use and
// next-message semantics unchanged. No extra model call.
const OFFER_LINE='PAPERWORLD_OFFER';
// TASK_MAX: the installed production constraint on paperworld_owner_proposals_v1.offer (length(btrim(offer)) <= 300).
const TASK_MAX=300,TASK_MIN=12;
const FENCE=/^\s*```[a-z]*\s*$/i;
function readOfferLine(reply){
 if(typeof reply!=='string'||!reply.includes(OFFER_LINE))return Object.freeze({text:reply,task:null,present:false});
 const lines=reply.split('\n');
 const marked=lines.map((l,i)=>l.includes(OFFER_LINE)?i:-1).filter(i=>i>=0);
 // fence lines directly around a marker line are part of it (a model may wrap the line in a code block)
 const drop=new Set(marked);
 for(const i of marked){if(i>0&&FENCE.test(lines[i-1]))drop.add(i-1);if(i+1<lines.length&&FENCE.test(lines[i+1]))drop.add(i+1)}
 const text=lines.filter((_,i)=>!drop.has(i)).join('\n').replace(/\n{3,}/g,'\n\n').trim();
 let last=-1;for(let i=lines.length-1;i>=0;i--)if(lines[i].trim()&&!(drop.has(i)&&FENCE.test(lines[i]))){last=i;break}
 let task=null;
 if(marked.length===1&&marked[0]===last&&text){
  const m=/^\s*PAPERWORLD_OFFER\s*(\{.*\})\s*$/u.exec(lines[last]);
  let o=null;try{o=m?JSON.parse(m[1]):null}catch(_){o=null}
  if(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===1&&typeof o.task==='string'){
   const t=o.task.replace(/\s+/gu,' ').trim();
   if(t.length>=TASK_MIN&&t.length<=TASK_MAX&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(o.task.replace(/[\n\t]/g,' '))&&
    !t.includes(OFFER_LINE)&&!t.includes('START_DEVELOPER_TASK'))task=t;
  }
 }
 return Object.freeze({text,task,present:true});
}
const PROJECTS={'listening-director':'Listening Mirror','pokemon-director':'Pokémon Echoes'};
// Appended to the existing Director prompt (same turn) only when mayPropose is true; with confirmations off, or for a
// request that can never get a write proposal, the prompt is byte-identical to before.
function offerLinePrompt(directorId){
 if(!PROPOSING.has(directorId))return '';
 return '\n\nPENDING PROPOSALS (server rule; it does not change what you may execute): in this reply you still cannot '+
  'start, queue or run any work, and you must not say that work has started. The server CAN prepare a pending '+
  'proposal that the owner confirms with a single word. If you recommend one concrete code task for the Developer on '+
  PROJECTS[directorId]+' (to investigate and fix, change or build something), present it to the owner as your '+
  'proposal and end your reply with exactly one last line:\n'+OFFER_LINE+' {"task":"<the Developer task in one or '+
  'two sentences, in the owner\'s language, at most '+TASK_MAX+' characters>"}\nThe server sets the scope and the '+
  'owner\'s restrictions, issues the proposal and tells the owner under your reply how to confirm it. Never tell the '+
  'owner to create the task manually or to repeat the request, and do not explain how to confirm. Write that line at '+
  'most once and only for a code task you actually recommend; otherwise never write it.';
}

// ---------------------------------------------------------------------------------------------------
// The decision a proposal carries: server-computed from the owner request it answered. Never wider than that request
// allows: a repository-wide restriction (or an unresolved one), or a discovery request, yields no write proposal.
function proposalDecision({source,directorId,sourceRequestId}){
 const d=registryDirector(directorId);
 if(!PROPOSING.has(directorId)||!d?.project)return null;
 const restrictions=requestRestrictions(source);
 if(restrictions.repository||restrictions.unresolved.length)return null;
 let intent;
 try{intent=readIntent(source,{directorId,requestId:sourceRequestId})}catch(_){return null}
 if(intent.purpose==='discovery')return null;
 const a0=ownerAuthority(source,{directorId});
 return Object.freeze({v:1,mode:'code_change',writes:true,basis:'owner_message',
  protectedPaths:Object.freeze([...a0.protectedPaths]),...(a0.noMerge?{noMerge:true}:{})});
}
function proposalGoal({source,offer,directorId}){
 const head='Πρόταση '+(NAMES[directorId]==='Luna'?'της Luna':'του Joey')+' που ενέκρινε ο owner: «'+offer.replace(/[«»]/gu,'"')+'»';
 const room=1200-head.length-20;
 const asked=String(source).trim().replace(/\s+/gu,' ');
 return head+'\nΑρχικό αίτημα: '+(asked.length>room?asked.slice(0,room):asked);
}

// ---------------------------------------------------------------------------------------------------
// The store: service-role REST on paperworld_owner_proposals_v1. The service role can only read and insert; every
// state change is one of the database functions of sql/paperworld_owner_proposals_v1.sql, which serialize per thread
// and enforce next-message semantics, the stored reply and expiry themselves.
function makeProposalStore({query}){
 const T='paperworld_owner_proposals_v1';
 const rpc=(name,args)=>query('rpc/'+name,'POST',args);
 return Object.freeze({
  async turn({ownerId,threadId,requestId}){
   return await rpc('paperworld_owner_turn_v1',{p_owner:ownerId,p_thread:threadId,p_request:requestId})===true;
  },
  async insert(row){
   const created=await query(T,'POST',row);
   return Array.isArray(created)&&created.length===1&&created[0].id===row.id&&created[0].status==='pending'?created[0]:null;
  },
  async arm({id,ownerId}){return await rpc('paperworld_owner_proposal_arm_v1',{p_proposal:id,p_owner:ownerId})===true},
  async withdraw({id,ownerId}){return await rpc('paperworld_owner_proposal_withdraw_v1',{p_proposal:id,p_owner:ownerId})===true},
  async consume({ownerId,threadId,requestId,text,directorId=null}){
   const row=await rpc('paperworld_owner_proposal_consume_v1',{p_owner:ownerId,p_thread:threadId,p_request:requestId,
    p_text:text,p_director:directorId});
   return row&&typeof row==='object'&&row.status==='consumed'&&row.consumed_request_id===requestId&&row.owner_id===ownerId&&
    row.thread_id===threadId?row:null;
  },
  async close({ownerId,threadId,status}){
   const n=await rpc('paperworld_owner_proposal_close_v1',{p_owner:ownerId,p_thread:threadId,p_status:status});
   return Number.isInteger(n)?n:0;
  },
  // The consumed proposal of a request, read back for the mission binding (never a confirmation by itself).
  async consumedBy({ownerId,requestId}){
   const rows=await query(T+'?owner_id=eq.'+ownerId+'&status=eq.consumed&consumed_request_id=eq.'+requestId+'&select=*&limit=1');
   return Array.isArray(rows)&&rows.length===1?rows[0]:null;
  }
 });
}
const asProposal=row=>Object.freeze({id:row.id,ownerId:row.owner_id,threadId:row.thread_id,directorId:row.director_id,
 sourceRequestId:row.source_request_id,decision:row.decision,goal:row.goal,offer:row.offer,expiresAt:row.expires_at});
const sha256=text=>crypto.createHash('sha256').update(String(text),'utf8').digest('hex');

function makeOwnerProposals({store,enabled=()=>false,random=()=>crypto.randomUUID()}={}){
 const off=Object.freeze({state:'off'});
 const ids=(...xs)=>xs.every(x=>UUID.test(x||''));
 // 1. At the START of every accepted owner request of a Matt or Director thread (early returns included): the
 // request's place in the thread. Fails closed: without its turn a request can never confirm anything.
 async function turn({ownerId,threadId,requestId}){
  if(enabled()!==true||!store||!ids(ownerId,threadId,requestId))return false;
  try{return await store.turn({ownerId,threadId,requestId})}catch(_){return false}
 }
 // 2. Before any model turn: a short confirmation consumes the proposal the owner just saw, only when this request
 // directly follows its source request and nothing came between (the database decides). Anything else closes it.
 // directorId: the Director of a direct chat; null for Matt's thread (the proposal names its Director).
 async function resolve({ownerId,threadId,directorId=null,requestId,text}){
  if(enabled()!==true||!store)return off;
  if(!ids(ownerId,threadId,requestId))return Object.freeze({state:'none'});
  const kind=classifyReply(text);
  if(kind==='confirm'){
   const row=await store.consume({ownerId,threadId,requestId,text,directorId});
   return row?Object.freeze({state:'confirmed',proposal:asProposal(row),replayed:row.replayed===true}):Object.freeze({state:'none'});
  }
  const closed=await store.close({ownerId,threadId,status:kind==='decline'?'declined':'superseded'});
  return Object.freeze({state:closed?kind==='decline'?'declined':'closed':'none'});
 }
 // 0. Before the model turn: whether the server could issue a proposal for this request at all (then, and only then,
 // the turn is told it may end with a structured proposal line). Deterministic, no I/O.
 function mayPropose({directorId,source,sourceRequestId}){
  if(enabled()!==true||!store||!PROPOSING.has(directorId)||!ids(sourceRequestId))return false;
  try{return !!proposalDecision({source,directorId,sourceRequestId})}catch(_){return false}
 }
 // 3. After the reply, when no work started in this turn: the draft of a proposal (nothing stored yet).
 // proposed: the validated task of the reply's structured line (readOfferLine), when the turn was allowed to
 // write one; otherwise the pre-hotfix reading of a question-shaped offer.
 async function prepare({ownerId,threadId,directorId,sourceRequestId,source,reply,available,proposed=null}){
  if(enabled()!==true||!store||!PROPOSING.has(directorId)||!ids(ownerId,threadId,sourceRequestId))return null;
  const structured=typeof proposed==='string'&&proposed.length>=TASK_MIN&&proposed.length<=TASK_MAX&&
   !proposed.includes(OFFER_LINE);
  const sentence=structured?proposed:detectOffer(reply);
  if(!sentence)return null;
  const decision=proposalDecision({source,directorId,sourceRequestId});
  if(!decision)return null;
  try{if(await available()!==true)return null}catch(_){return null}
  return Object.freeze({id:random(),ownerId,threadId,directorId,sourceRequestId,decision,
   goal:proposalGoal({source,offer:sentence,directorId}),offer:sentence,...(structured?{structured:true}:{})});
 }
 // 4. Bound to the EXACT text that will be stored as the reply of the source request, inserted as 'pending'. Only
 // arm() after a successful save makes it confirmable; a failed save withdraws it.
 async function publish(draft,storedReply){
  if(!draft||typeof storedReply!=='string'||!storedReply)return false;
  try{
   return !!await store.insert({id:draft.id,owner_id:draft.ownerId,thread_id:draft.threadId,director_id:draft.directorId,
    source_request_id:draft.sourceRequestId,decision:draft.decision,goal:draft.goal,offer:draft.offer,
    reply_sha256:sha256(storedReply),status:'pending'});
  }catch(_){return false}
 }
 async function settle(draft,persisted){
  if(!draft)return false;
  try{
   if(persisted===true&&await store.arm({id:draft.id,ownerId:draft.ownerId}))return true;
   await store.withdraw({id:draft.id,ownerId:draft.ownerId});
  }catch(_){}
  return false;
 }
 // 6. The notice the owner reads is never ahead of the database. offer(): the reply carries the notice only when the
 // proposal bound to exactly that text (stored(text): the stored form) is published; otherwise the plain reply.
 // fits(text): the persistence layer's own check that this exact text is stored whole (Director replies: 2000
 // characters; Matt: the envelope's 5500/6000). The notice is never cut: when reply + notice do not fit, the Director's
 // reply is shortened at a word boundary with a visible marker (fitReply); if even that cannot fit, no proposal.
 async function offer(draft,reply,stored=text=>text,fits=()=>true){
  const base=String(reply);
  if(!draft)return Object.freeze({text:base,proposal:null});
  const text=fitReply(base,proposalNotice(draft),fits);
  if(text===null)return Object.freeze({text:base,proposal:null});
  let bound=null;try{bound=stored(text)}catch(_){bound=null}
  return typeof bound==='string'&&bound&&await publish(draft,bound)?Object.freeze({text,proposal:draft}):
   Object.freeze({text:base,proposal:null});
 }
 // conclude(): after the save. Armed: the notice stands. Otherwise the proposal is withdrawn and the owner is never
 // told that "yes" starts anything: an unsaved reply is returned without the notice; a saved reply (whose stored
 // text already carries the notice) is followed by a stored correction, and the live reply says the same.
 async function conclude({proposal,persisted,reply,text,saveCorrection}){
  if(!proposal)return Object.freeze({text,proposal:null,corrected:false});
  if(await settle(proposal,persisted===true))return Object.freeze({text,proposal,corrected:false});
  if(persisted!==true)return Object.freeze({text:String(reply),proposal:null,corrected:false});
  let corrected=false;
  try{corrected=typeof saveCorrection==='function'&&await saveCorrection(PROPOSAL_INACTIVE)===true}catch(_){corrected=false}
  return Object.freeze({text:String(reply)+'\n\n'+PROPOSAL_INACTIVE,proposal:null,corrected});
 }
 return Object.freeze({turn,resolve,mayPropose,prepare,publish,settle,offer,conclude});
}
// Reply + notice within the persistence limit, without ever cutting the notice. A reply that does not fit is
// shortened (never silently: SHORTENED says so, the owner sees the same text that is stored) to the longest prefix
// that fits, ending at a word boundary; below MIN_KEPT characters of analysis there is no proposal at all.
const SHORTENED='[…] Η ανάλυση συντομεύτηκε εδώ, ώστε να χωρέσει ολόκληρη η πρόταση.';
const MIN_KEPT=200;
function fitReply(reply,notice,fits){
 const ok=t=>{try{return fits(t)===true}catch(_){return false}};
 const whole=reply+'\n\n'+notice;
 if(ok(whole))return whole;
 const shortened=keep=>{
  let cut=reply.slice(0,keep);
  if(/[\uD800-\uDBFF]$/u.test(cut))cut=cut.slice(0,-1);
  const space=cut.search(/\s\S*$/u);
  if(space>=keep*0.8)cut=cut.slice(0,space);
  return cut.trimEnd()+'\n\n'+SHORTENED+'\n\n'+notice;
 };
 let lo=MIN_KEPT,hi=reply.length-1,best=null;
 while(lo<=hi){const mid=(lo+hi)>>1;const t=shortened(mid);if(ok(t)){best=t;lo=mid+1}else hi=mid-1}
 return best;
}
// The correction that follows a saved reply whose proposal could not be armed, and its stable message id (derived
// from the request id, so a retried save of the same correction is idempotent and never a second message).
const PROPOSAL_INACTIVE='Διόρθωση: η πρόταση δεν ενεργοποιήθηκε, οπότε ένα «ναι» δεν ξεκινά καμία εργασία. '+
 'Αν τη θέλεις, γράψε ξανά το αίτημα.';
function correctionId(requestId){
 if(!UUID.test(requestId||''))return null;
 const h=crypto.createHash('sha256').update('paperworld-a1-4-proposal-correction:'+String(requestId).toLowerCase(),'utf8').digest('hex');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-'+(8|parseInt(h[16],16)&3).toString(16)+h.slice(17,20)+'-'+h.slice(20,32);
}
// The default service-role REST client (the same shape as the task intake's). Throws when unconfigured, so the
// caller treats the store as unavailable and "yes" stays conversation.
function serviceQuery({fetcher=globalThis.fetch,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 base='https://jrevhzvrgenucuozjowm.supabase.co'}={}){
 const configured=typeof secret==='string'&&(secret.startsWith('sb_secret_')||secret.startsWith('eyJ'));
 return async function query(resource,method='GET',body){
  if(!configured||typeof fetcher!=='function')throw Error('proposal_store_unavailable');
  const response=await fetcher(base+'/rest/v1/'+resource,{method,redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),Accept:'application/json',
    'Content-Type':'application/json',...(method!=='GET'?{Prefer:'return=representation'}:{})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response?.ok)throw Error('proposal_store_unavailable');
  return response.json();
 };
}
// The server-authored line shown under a Director's offer when a proposal was issued (scope stated by the server).
function proposalNotice(proposal){
 if(!proposal)return '';
 // The server states the scope it computed; the database decides whether the proposal ever becomes confirmable.
 const project=proposal.directorId==='listening-director'?'Listening Mirror':'Pokémon Echoes';
 const limits=[proposal.decision.protectedPaths.length?'χωρίς αλλαγές σε: '+proposal.decision.protectedPaths.join(', '):'',
  proposal.decision.noMerge?'χωρίς merge':''].filter(Boolean).join(', ');
 // A structured proposal is not part of the visible reply: the server quotes the exact task the owner confirms.
 const quoted=proposal.structured===true?'Προτεινόμενη εργασία για τον Developer: «'+String(proposal.offer).replace(/[«»]/gu,'"')+'»\n':'';
 return quoted+'Αν απαντήσεις «ναι», ξεκινά αυτή η εργασία κώδικα στο '+project+(limits?' ('+limits+')':'')+
  '. Η πρόταση ισχύει 30 λεπτά και μόνο για την επόμενη απάντησή σου.';
}
// The record a confirmed mission carries (policy.confirmation); the database checks it against the consumed proposal.
const confirmationRecord=proposal=>Object.freeze({proposalId:proposal.id,sourceRequestId:proposal.sourceRequestId,
 goalSha256:sha256(proposal.goal)});
module.exports=Object.freeze({serviceQuery,proposalNotice,fitReply,SHORTENED,TASK_MAX,readOfferLine,offerLinePrompt,OFFER_LINE,PROPOSAL_INACTIVE,correctionId,makeOwnerProposals,makeProposalStore,classifyReply,detectOffer,proposalDecision,proposalGoal,
 confirmationRecord,sha256,TTL_MS});
