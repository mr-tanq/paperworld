'use strict';
/* Luna Intelligence, Stage 1 — reusable INTERFACES for later bounded autonomy. No storage, no scheduler, no model call,
 * no network, no clock (times are passed in). Stage 2: used ONLY by server/luna/luna-outcomes.cjs (classifyFeedback,
 * EXCEPTION_KINDS, LAYERS), behind PAPERWORLD_LUNA_OUTCOMES (OFF by default).
 * Luna is the pilot; any Director can later use the same shapes. Evolution and Autonomy are NOT implemented here.
 *
 *   outcomeRecord(...)   what one Director turn used and how it ended: hashes and names only (from the L12 context
 *                        manifest and the Luna Skills manifest), never prompt text, user text or private data.
 *   feedbackSignal(...)  the owner's natural conversational feedback, classified by CODE into a closed set of kinds.
 *                        A tentative signal only, never a quality verdict. No text or text fingerprint is kept.
 *   exceptionReport(...) / shouldReport(...)   exception-based reporting: the owner hears only about what needs them
 *                        (operational failures or denials), never about routine success or raw feedback.
 * Every builder validates strictly and throws a coded Error on anything unexpected (fail closed). */
const HEX64=/^[0-9a-f]{64}$/;
const ID=/^[a-z0-9][a-z0-9_-]{0,63}$/;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const OUTCOMES=Object.freeze(['answered','planned','investigated','declined','failed']);
const FEEDBACK_KINDS=Object.freeze(['approve','correct','reject','prefer','none']);
const EXCEPTION_KINDS=Object.freeze(['turn_failed','skill_denied','context_denied','safety_block','negative_feedback',
 // Stage 2 (L15/L16): a deterministic validator fail, and a skill-weakness HYPOTHESIS (never a Luna failure by itself).
 'validator_fail','skill_weakness_hypothesis']);
// Stage 2: where an exception points. Owner preferences stay apart from skill weaknesses and missing project knowledge.
const LAYERS=Object.freeze(['operational','skill','project_knowledge','owner_preference','not_luna','unknown']);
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

// Conservative lexical hints, NOT a determination of satisfaction, success, failure, or consent.
// Politeness, generic praise, silence, quotes, and mixed signals are not approval.
// Stage 2 must establish explicit correlation and evidence before using a hint in any evaluation.
const CUES=Object.freeze({
 approve:[/^(i approve (this|the) (result|answer)|εγκρίνω (αυτό το|το) αποτέλεσμα)[.!]?$/iu],
 reject:[/^(wrong|not what i asked( for)?|useless|no,? that's not what i asked( for)?|λάθος|άχρηστο|δεν είναι αυτό)[.!]?$/iu],
 correct:[/^(actually\b.*\b(should be|instead)\b|you missed\b|should be\b|instead of\b)/i,/^(αντί για|έπρεπε|ξέχασες)(\s|$)/iu],
 prefer:[/^(i prefer|next time|from now on|please always|please never)\b/i,/^(προτιμώ|την επόμενη φορά|από εδώ και πέρα|πάντα να|ποτέ να)(\s|$)/iu]});
function classifyFeedback(text){
 if(typeof text!=='string'||!text.trim()||text.length>2000)return 'none';
 const t=text.trim();
 // Quotations, uncertainty, and conjunctions may change meaning.
 if(/[\r\n"“”«»`]|(?:\bbut\b|\bhowever\b|\bmaybe\b|\bnot sure\b|αλλά|όμως|ίσως|δεν είμαι σίγουρ)/iu.test(t))return 'none';
 const hits=Object.keys(CUES).filter(k=>CUES[k].some(r=>r.test(t)));
 return hits.length===1?hits[0]:'none';
}
function feedbackSignal({directorId,outcomeAt,text,at}={}){
 need(ID.test(directorId||''),'feedback_director');
 need(ISO.test(outcomeAt||''),'feedback_outcome_time');
 need(ISO.test(at||''),'feedback_time');
 need(typeof text==='string','feedback_text');
 return Object.freeze({version:'feedback/v1',directorId,outcomeAt,at,kind:classifyFeedback(text),
  tentative:true});// never keep raw text, a text hash, or its length
}

// Only operational exceptions are reportable here. Natural-language hints alone never notify
// the owner, rate a turn, grant permission, or contribute to a skill evolution proposal.
function shouldReport({outcome=null}={}){
 const kinds=[];
 if(outcome){
  if(outcome.outcome==='failed')kinds.push('turn_failed');
  if(outcome.skills&&outcome.skills.status==='denied')kinds.push('skill_denied');
 }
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
 OUTCOMES,FEEDBACK_KINDS,EXCEPTION_KINDS,LAYERS});
