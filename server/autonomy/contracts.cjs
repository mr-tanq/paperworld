'use strict';
/* Luna Intelligence, Stage 1 — reusable INTERFACES for later bounded autonomy. Contracts only: NOT wired into any
 * request path, no storage, no scheduler, no model call, no network, no clock (times are passed in).
 * Luna is the pilot; any Director can later use the same shapes. Evolution and Autonomy are NOT implemented here.
 *
 *   outcomeRecord(...)   what one Director turn used and how it ended: hashes and names only (from the L12 context
 *                        manifest and the Luna Skills manifest), never prompt text, user text or private data.
 *   feedbackSignal(...)  the owner's natural conversational feedback, classified by CODE into a closed set of kinds.
 *                        The free text is never stored: only its kind, length and sha256.
 *   exceptionReport(...) / shouldReport(...)   exception-based reporting: the owner hears only about what needs them
 *                        (failures, denials, safety events, negative feedback), never about routine success.
 * Every builder validates strictly and throws a coded Error on anything unexpected (fail closed). */
const crypto=require('node:crypto');
const sha=s=>crypto.createHash('sha256').update(String(s),'utf8').digest('hex');
const HEX64=/^[0-9a-f]{64}$/;
const ID=/^[a-z0-9][a-z0-9_-]{0,63}$/;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const OUTCOMES=Object.freeze(['answered','planned','investigated','declined','failed']);
const FEEDBACK_KINDS=Object.freeze(['approve','correct','reject','prefer','none']);
const EXCEPTION_KINDS=Object.freeze(['turn_failed','skill_denied','context_denied','safety_block','negative_feedback']);
function fail(code){const e=new Error(code);e.code=code;throw e}
function need(ok,code){if(!ok)fail(code)}
function only(o,keys,code){need(o&&typeof o==='object'&&!Array.isArray(o),code);for(const k of Object.keys(o))need(keys.includes(k),code+':'+k)}

// One turn's outcome. `context` is an L12 manifest summary, `skills` a Luna Skills manifest (or null).
function outcomeRecord({directorId,surface,outcome,at,context=null,skills=null}={}){
 need(ID.test(directorId||''),'outcome_director');
 need(ID.test(surface||''),'outcome_surface');
 need(OUTCOMES.includes(outcome),'outcome_kind');
 need(ISO.test(at||''),'outcome_time');
 let ctx=null;
 if(context!==null){
  only(context,['sha256','layers'],'outcome_context');
  need(HEX64.test(context.sha256||''),'outcome_context_hash');
  need(Array.isArray(context.layers)&&context.layers.every(l=>ID.test(l)),'outcome_context_layers');
  ctx=Object.freeze({sha256:context.sha256,layers:Object.freeze([...context.layers])});
 }
 let sk=null;
 if(skills!==null){
  need(skills&&skills.version==='luna-skills/v1','outcome_skills_version');
  need(Array.isArray(skills.selected),'outcome_skills_selected');
  sk=Object.freeze({status:String(skills.status),selected:Object.freeze(skills.selected.map(s=>{
   need(ID.test(s.name||'')&&HEX64.test(s.contentSha256||''),'outcome_skill_entry');
   return Object.freeze({name:s.name,version:String(s.version),contentSha256:s.contentSha256});
  }))});
 }
 return Object.freeze({version:'outcome/v1',directorId,surface,outcome,at,context:ctx,skills:sk});
}

// Natural conversational feedback -> a closed kind, by code (no model). Ambiguous or mixed text is 'none'.
const CUES=Object.freeze({
 approve:[/\b(great|perfect|exactly|thanks|thank you|well done|good job|love it)\b/i,/(τέλειο|ωραίο|μπράβο|ευχαριστώ|ακριβώς)/i],
 reject:[/\b(wrong|not what i asked|useless|no,? that's not)\b/i,/(λάθος|άχρηστο|δεν είναι αυτό)/i],
 correct:[/\b(actually|instead|should be|you missed|not quite)\b/i,/(στην πραγματικότητα|αντί για|έπρεπε|ξέχασες)/i],
 prefer:[/\b(i prefer|next time|from now on|please always|please never)\b/i,/(προτιμώ|την επόμενη φορά|από εδώ και πέρα|πάντα να|ποτέ να)/i]});
function classifyFeedback(text){
 if(typeof text!=='string'||!text.trim())return 'none';
 const hits=Object.keys(CUES).filter(k=>CUES[k].some(r=>r.test(text)));
 return hits.length===1?hits[0]:'none';
}
function feedbackSignal({directorId,outcomeAt,text,at}={}){
 need(ID.test(directorId||''),'feedback_director');
 need(ISO.test(outcomeAt||''),'feedback_outcome_time');
 need(ISO.test(at||''),'feedback_time');
 need(typeof text==='string','feedback_text');
 return Object.freeze({version:'feedback/v1',directorId,outcomeAt,at,kind:classifyFeedback(text),
  length:text.length,sha256:sha(text)});// the text itself is never kept
}

// Exception-based reporting: only what needs the owner.
function shouldReport({outcome=null,feedback=null}={}){
 const kinds=[];
 if(outcome){
  if(outcome.outcome==='failed')kinds.push('turn_failed');
  if(outcome.skills&&outcome.skills.status==='denied')kinds.push('skill_denied');
 }
 if(feedback&&(feedback.kind==='reject'||feedback.kind==='correct'))kinds.push('negative_feedback');
 return Object.freeze(kinds);
}
function exceptionReport({directorId,kind,at,refs=[]}={}){
 need(ID.test(directorId||''),'report_director');
 need(EXCEPTION_KINDS.includes(kind),'report_kind');
 need(ISO.test(at||''),'report_time');
 need(Array.isArray(refs)&&refs.length<=10&&refs.every(r=>HEX64.test(r)||ID.test(r)),'report_refs');
 return Object.freeze({version:'exception/v1',directorId,kind,at,refs:Object.freeze([...refs])});
}
module.exports=Object.freeze({outcomeRecord,feedbackSignal,classifyFeedback,shouldReport,exceptionReport,
 OUTCOMES,FEEDBACK_KINDS,EXCEPTION_KINDS});
