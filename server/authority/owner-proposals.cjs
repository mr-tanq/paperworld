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
 *    replaying the same confirming request returns the same proposal (idempotent), never a second task.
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
// The store: service-role REST on paperworld_owner_proposals_v1. Every state change is a conditional PATCH, so a
// proposal is consumed at most once even under concurrent requests.
function makeProposalStore({query,clock=Date.now}){
 const T='paperworld_owner_proposals_v1';
 const scope=({ownerId,threadId})=>'owner_id=eq.'+ownerId+'&thread_id=eq.'+threadId;
 return Object.freeze({
  async open({ownerId,threadId}){
   const rows=await query(T+'?'+scope({ownerId,threadId})+'&status=eq.open&select=*&order=created_at.desc&limit=2');
   return Array.isArray(rows)?rows:[];
  },
  async consumedBy({ownerId,threadId,requestId}){
   const rows=await query(T+'?'+scope({ownerId,threadId})+'&status=eq.consumed&consumed_request_id=eq.'+requestId+'&select=*&limit=1');
   return Array.isArray(rows)&&rows.length===1?rows[0]:null;
  },
  async close({ownerId,threadId,status}){
   await query(T+'?'+scope({ownerId,threadId})+'&status=eq.open','PATCH',{status});
  },
  async issue(row){
   await query(T+'?'+scope({ownerId:row.owner_id,threadId:row.thread_id})+'&status=eq.open','PATCH',{status:'superseded'});
   const created=await query(T,'POST',row);
   return Array.isArray(created)&&created.length===1&&created[0].id===row.id?created[0]:null;
  },
  async consume({id,ownerId,threadId,requestId}){
   const rows=await query(T+'?id=eq.'+id+'&'+scope({ownerId,threadId})+'&status=eq.open&expires_at=gt.'+
    encodeURIComponent(new Date(clock()).toISOString()),'PATCH',
    {status:'consumed',consumed_request_id:requestId,consumed_at:new Date(clock()).toISOString()});
   return Array.isArray(rows)&&rows.length===1&&rows[0].consumed_request_id===requestId?rows[0]:null;
  },
  async decline({id,ownerId,threadId}){
   await query(T+'?id=eq.'+id+'&'+scope({ownerId,threadId})+'&status=eq.open','PATCH',{status:'declined'});
  }
 });
}
const asProposal=row=>Object.freeze({id:row.id,ownerId:row.owner_id,threadId:row.thread_id,directorId:row.director_id,
 sourceRequestId:row.source_request_id,decision:row.decision,goal:row.goal,offer:row.offer,expiresAt:row.expires_at});

function makeOwnerProposals({store,clock=Date.now,enabled=()=>false,random=()=>crypto.randomUUID()}={}){
 const off=Object.freeze({state:'off'});
 // Called at the START of a turn, with the authenticated owner and thread, before any model turn.
 // directorId: the Director of a direct chat; null for Matt's thread (the proposal names its Director).
 async function resolve({ownerId,threadId,directorId=null,requestId,text}){
  if(enabled()!==true||!store)return off;
  if(![ownerId,threadId,requestId].every(x=>UUID.test(x||'')))return Object.freeze({state:'none'});
  // An idempotent replay of the request that already consumed a proposal.
  const replay=await store.consumedBy({ownerId,threadId,requestId});
  if(replay&&(!directorId||replay.director_id===directorId))return Object.freeze({state:'confirmed',proposal:asProposal(replay),replayed:true});
  const open=await store.open({ownerId,threadId});
  if(!open.length)return Object.freeze({state:'none'});
  const latest=open[0];
  const kind=classifyReply(text);
  const valid=latest.owner_id===ownerId&&latest.thread_id===threadId&&(!directorId||latest.director_id===directorId)&&
   Date.parse(latest.expires_at)>clock()&&open.length===1;
  if(kind==='confirm'&&valid){
   const used=await store.consume({id:latest.id,ownerId,threadId,requestId});
   if(used)return Object.freeze({state:'confirmed',proposal:asProposal(used)});
   await store.close({ownerId,threadId,status:'superseded'});
   return Object.freeze({state:'unavailable'});
  }
  if(kind==='decline'&&valid){
   await store.decline({id:latest.id,ownerId,threadId});
   return Object.freeze({state:'declined'});
  }
  // Anything else answers no proposal: it closes every open one in this thread (a later "yes" can never reach back
  // to an older offer) and the message stays conversation.
  await store.close({ownerId,threadId,status:Date.parse(latest.expires_at)>clock()?'superseded':'expired'});
  return Object.freeze({state:kind==='confirm'?'expired_or_foreign':kind==='decline'?'expired_or_foreign':'closed'});
 }
 // Called AFTER the reply, when no work started in this turn. `available` is the live intake check.
 async function offer({ownerId,threadId,directorId,sourceRequestId,source,reply,available}){
  if(enabled()!==true||!store||!PROPOSING.has(directorId))return null;
  if(![ownerId,threadId,sourceRequestId].every(x=>UUID.test(x||'')))return null;
  const sentence=detectOffer(reply);
  if(!sentence)return null;
  const decision=proposalDecision({source,directorId,sourceRequestId});
  if(!decision)return null;
  try{if(await available()!==true)return null}catch(_){return null}
  const row={id:random(),owner_id:ownerId,thread_id:threadId,director_id:directorId,source_request_id:sourceRequestId,
   decision,goal:proposalGoal({source,offer:sentence,directorId}),offer:sentence,status:'open',
   // issued and expiry times come from the same server clock, so the row's one-hour bound holds whatever the skew
   created_at:new Date(clock()).toISOString(),expires_at:new Date(clock()+TTL_MS).toISOString()};
  const stored=await store.issue(row);
  return stored?asProposal(stored):null;
 }
 return Object.freeze({resolve,offer});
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
 const project=proposal.directorId==='listening-director'?'Listening Mirror':'Pokémon Echoes';
 const limits=[proposal.decision.protectedPaths.length?'χωρίς αλλαγές σε: '+proposal.decision.protectedPaths.join(', '):'',
  proposal.decision.noMerge?'χωρίς merge':''].filter(Boolean).join(', ');
 return 'Αν απαντήσεις «ναι», ξεκινά αυτή η εργασία κώδικα στο '+project+(limits?' ('+limits+')':'')+
  '. Η πρόταση ισχύει 30 λεπτά και μόνο για την επόμενη απάντησή σου.';
}
module.exports=Object.freeze({serviceQuery,proposalNotice,makeOwnerProposals,makeProposalStore,classifyReply,detectOffer,proposalDecision,proposalGoal,TTL_MS});
