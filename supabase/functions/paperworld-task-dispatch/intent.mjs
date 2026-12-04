// Shared Autonomy A1.2 — Structured Intent.
//
// The owner's message is read into ONE typed intent. Two readers exist, and they have different powers:
//
//  1. The deterministic reader (readIntent) runs on the server, from the authenticated owner's current message. It is
//     the only reader whose result can ever reach an authority decision. It reuses A0's readers for the action and the
//     restrictions (so the A0 decision is unchanged, byte for byte) and adds a typed evidence reading: which registry
//     capabilities the request needs, with RETRIEVING existing evidence kept apart from TRIGGERING a new run.
//
//  2. The model reader (proposalInstruction / extractProposal) uses the model turn that ALREADY happens for the reply:
//     no new call, no new model, no new key. The reply ends with one machine line, the model's semantic reading of the
//     request (`PAPERWORLD_INTENT {"action":…,"evidence":[…]}`). The server strips it before anything is shown or
//     stored, validates it strictly, and reconciles it with the deterministic reading (reconcile).
//
// The model reader can NEVER widen anything:
//  - it never sets writes, mode, Director, project, provenance, restrictions or boundaries: those fields are copied
//    from the deterministic intent, and reconcile() has no input for them;
//  - unknown, restricted, foreign or non-evidence capability ids make the WHOLE proposal fail closed;
//  - its action can only be narrower (narrowedAction); a wider proposal is recorded as a disagreement;
//  - evidence it names that the owner did not ask for is never granted: retrieval becomes a suggestion, a trigger
//    needs the owner, and a capability Luna does not have yet becomes an honest, typed gap ("I cannot read GitHub
//    Actions logs yet") instead of a request that the owner fetch it by hand;
//  - buildContract() (authority-contract.mjs) accepts only an intent issued by readIntent() in this process
//    (isIssued); a reconciled object, a copy or a hand-made intent is refused.
//
// A1.2 is INERT: no production file imports this module, the reply prompt is unchanged and nothing is stored. Using
// the model reader in the reply turn is a later, owner-approved step (a few output tokens in an existing turn).
// Pure: no IO, no clock, no model call.
import {lunaMode,requestRestrictions,diagnosticKinds,DIAGNOSTIC_NAMES,normalizeMessage} from './luna-mode.mjs';
import {REGISTRY_VERSION,director as registryDirector,capability as registryCapability,check} from './capability-registry.mjs';

export const INTENT_VERSION=1;
// Ordered by authority: each action may do everything the ones before it may do.
export const ACTIONS=Object.freeze(['converse','investigate','check','change']);
// The A0 mode each action reads as (and back).
export const MODE_OF=Object.freeze({converse:'conversation',investigate:'read_only',check:'maintenance',change:'code_change'});
const ACTION_OF=Object.freeze(Object.fromEntries(Object.entries(MODE_OF).map(([a,m])=>[m,a])));
// Evidence is what a request needs to SEE (read) or to START (trigger). Write and execute effects are never evidence.
const EVIDENCE_EFFECTS=Object.freeze(['read','trigger']);
// Evidence capabilities: the diagnostic and GitHub Actions families. Engine capabilities (plan, read_repo, …) are
// granted by the decision itself, never named as evidence.
const EVIDENCE_FAMILY=/^(?:diagnostics|github\.actions)\./;
const isEvidence=c=>!!c&&EVIDENCE_EFFECTS.includes(c.effect)&&EVIDENCE_FAMILY.test(c.id);
const KEYS=Object.freeze(['v','registry','director','action','restrictions','evidence','gaps']);
const NOT_LETTER='(?![\\p{L}\\p{N}])',START='(?<![\\p{L}\\p{N}])';
const isObject=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
function fail(code){const e=new Error(code);e.code=code;throw e}
function deepFreeze(o){if(o&&typeof o==='object'){for(const v of Object.values(o))deepFreeze(v);Object.freeze(o)}return o}
// Intents issued by readIntent in this process. A copy, a reconciled view or a hand-made object is never issued.
const ISSUED=new WeakSet();
export const isIssued=intent=>isObject(intent)&&ISSUED.has(intent);

// ---------------------------------------------------------------------------------------------------
// Evidence reading (deterministic).
// A diagnostic named in a clause that only asks about EXISTING results is a retrieval; any other diagnostic request
// may also need a new run (exactly what the diagnostic pipeline does: read the latest report, run only when missing).
const EXISTING=new RegExp(START+'(?:latest|last|existing|previous|already)'+NOT_LETTER+'|τελευται|προηγουμεν|υπαρχουσ|'+
 'teleutai|teleftai|proigoumen|prohgoumen|yparxous|iparxous','u');
const FRESH=new RegExp(START+'(?:run|rerun|re-run|refresh|start|trigger|new|fresh|again)'+NOT_LETTER+
 '|τρεξ|ξανα|φρεσκ|'+START+'(?:νεο|νεα|νεες|νεου)'+NOT_LETTER+'|'+START+'(?:trex|treks|ksana|xana|neo|nea|fresk)','u');
const CLAUSES=/[.!?;·,\n]|\b(?:but|however)\b|(?<!\p{L})αλλα(?!\p{L})/u;
// GitHub Actions evidence. Only an explicit retrieval verb in the same clause makes it a request ("without touching
// the CI configuration" names CI but asks for nothing), and a denial before the name removes it.
const ACTIONS_NAME=new RegExp(START+'(?:github actions?|gh actions|ci(?:/cd)?|workflows?|pipelines?|actions? (?:runs?|logs?|jobs?)|'+
 'build (?:logs?|runs?)|github (?:logs?|runs?|jobs?|checks?))'+NOT_LETTER,'u');
const LOGS=new RegExp(START+'(?:logs?|log output|output)'+NOT_LETTER+'|καταγραφ|katagraf','u');
const RETRIEVE_EN='check|look(?: at| into)?|read|inspect|review|see|show|examine|open|investigate|find|fetch|get|go through|analy[sz]e';
const RETRIEVE_GR='δ(?:ες|ειτε|ειξ\\p{L}*)|ελεγξ\\p{L}*|κοιτα\\p{L}*|διαβασ\\p{L}*|τσεκαρ\\p{L}*|εξετασ\\p{L}*|διερευν\\p{L}*|ψαξ\\p{L}*|βρες';
const RETRIEVE_GL='des|deite|deix\\p{L}*|elegx\\p{L}*|koita\\p{L}*|diavas\\p{L}*|tsekar\\p{L}*|ekseta\\p{L}*|exeta\\p{L}*|dierevn\\p{L}*|psax\\p{L}*|vres';
const RETRIEVE=new RegExp(START+'(?:'+RETRIEVE_EN+'|'+RETRIEVE_GR+'|'+RETRIEVE_GL+')'+NOT_LETTER,'u');
const RERUN=new RegExp(START+'(?:re-?run|retrigger|re-?trigger|run (?:it |them )?again|dispatch|restart)'+NOT_LETTER+
 '|ξανατρεξ|επανεκκιν|'+START+'(?:ksanatrex|xanatrex|ksanatreks)','u');
const DENIAL=new RegExp('(?:'+START+'(?:do not|don\'t|dont|never|without|no need to|avoid)\\s+\\S|(?:μην|μη|χωρις να|δεν θελω να)\\s+\\S|'+
 START+'(?:min|mhn|xoris na|xwris na|den thelo na|den thelw na)\\s+\\S)','u');
const deniedBefore=(clause,pattern)=>{
 const d=DENIAL.exec(clause);
 return !!d&&pattern.test(clause.slice(d.index));
};
function diagnosticEvidence(text,kinds){
 const clauses=text.split(CLAUSES);
 const out=[];
 for(const [kind,name] of DIAGNOSTIC_NAMES){
  if(!kinds.includes(kind))continue;
  const matching=clauses.filter(clause=>name.test(clause));
  out.push('diagnostics.'+kind+'.read_report');
  const retrievalOnly=matching.length>0&&matching.every(clause=>EXISTING.test(clause)&&!FRESH.test(clause));
  if(!retrievalOnly)out.push('diagnostics.'+kind+'.run');
 }
 return out;
}
function actionsEvidence(text){
 const out=new Set();
 for(const clause of text.split(CLAUSES)){
  if(!ACTIONS_NAME.test(clause)||deniedBefore(clause,ACTIONS_NAME))continue;
  if(RERUN.test(clause))out.add('github.actions.rerun');
  if(RETRIEVE.test(clause)){
   out.add('github.actions.list_runs');out.add('github.actions.read_jobs');
   if(LOGS.test(clause))out.add('github.actions.read_logs');
  }
 }
 return [...out];
}
// Evidence ids in registry order, for stable comparison.
const ORDER=['diagnostics.data_health.read_report','diagnostics.data_health.run','diagnostics.app_inspection.read_report',
 'diagnostics.app_inspection.run','github.actions.list_runs','github.actions.read_jobs','github.actions.read_logs',
 'github.actions.rerun'];
const sortEvidence=ids=>[...new Set(ids)].sort((a,b)=>(ORDER.indexOf(a)+1||99)-(ORDER.indexOf(b)+1||99)||(a<b?-1:a>b?1:0));
// A capability the request needs but the Director cannot use now: an explicit, typed gap.
function gapsFor(directorId,ids){
 return ids.map(id=>{
  const r=check(directorId,id);
  if(r.allowed)return null;
  const c=registryCapability(id);
  return {capability:id,reason:r.reason,...(c?.phase?{phase:c.phase}:{})};
 }).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------
// The deterministic reader. Fails closed on an unknown Director.
export function readIntent(message,{directorId}={}){
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 const text=normalizeMessage(message);
 const mode=lunaMode(message);
 const restrictions=requestRestrictions(message);
 // A0 grants diagnostics only to a read-only request; the evidence reading follows the same rule, so the intent
 // never names a run the A0 decision would not perform.
 const kinds=mode==='read_only'?diagnosticKinds(message):[];
 const evidence=sortEvidence([...diagnosticEvidence(text,kinds),...actionsEvidence(text)]);
 const intent=deepFreeze({v:INTENT_VERSION,registry:REGISTRY_VERSION,director:d.id,action:ACTION_OF[mode],
  restrictions:{repository:restrictions.repository,paths:[...restrictions.paths],noMerge:restrictions.noMerge,
   unresolved:[...restrictions.unresolved]},
  evidence,gaps:gapsFor(d.id,evidence)});
 ISSUED.add(intent);
 return intent;
}
// Shape check for an intent (issued or not). Never throws.
export function validateIntent(intent){
 const no=reason=>Object.freeze({valid:false,reason});
 if(!isObject(intent))return no('intent_not_object');
 if(Object.keys(intent).length!==KEYS.length||!KEYS.every(k=>Object.hasOwn(intent,k)))return no('intent_fields');
 if(intent.v!==INTENT_VERSION)return no('intent_version');
 if(intent.registry!==REGISTRY_VERSION)return no('intent_registry_version');
 if(!registryDirector(intent.director))return no('director_unknown');
 if(!ACTIONS.includes(intent.action))return no('intent_action');
 if(!Array.isArray(intent.evidence)||new Set(intent.evidence).size!==intent.evidence.length)return no('intent_evidence');
 for(const id of intent.evidence){
  const c=typeof id==='string'?registryCapability(id):null;
  if(!c)return no('intent_evidence_unknown');
  if(!isEvidence(c))return no('intent_evidence_not_evidence');
 }
 return Object.freeze({valid:true,reason:'valid'});
}

// ---------------------------------------------------------------------------------------------------
// The model reader, in the reply turn that already happens. These helpers only build and parse text.
export const PROPOSAL_MARKER='PAPERWORLD_INTENT';
const PROPOSAL_MAX=400;
// The evidence ids a Director's model may name: every registered retrieval or trigger capability, implemented or not,
// so the model can say what it needs even when it is not available yet (that becomes a gap, never a grant).
export function proposalVocabulary(directorId){
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 return Object.freeze(d.project?sortEvidence(d.capabilities.filter(id=>isEvidence(registryCapability(id)))):[]);
}
// The instruction appended to the reply prompt when the owner enables the model reader. Short, fixed, no user text.
export function proposalInstruction(directorId){
 const vocabulary=proposalVocabulary(directorId);
 return '\n\nINTENT LINE (for the server only; never shown; grants nothing). After your reply, write exactly one final line: '+
  PROPOSAL_MARKER+' {"action":"<'+ACTIONS.join('|')+'>","evidence":[<ids>]} '+
  'where action is what the owner asked for in this message, and evidence lists only the ids below that are needed '+
  'to answer it, whether or not you can use them now: '+(vocabulary.length?vocabulary.join(', '):'(none)')+'.';
}
// Strip every marker line from the reply and parse the final one. A marker anywhere but the final non-empty line, more
// than one marker, or anything malformed fails closed (no proposal); the text is still stripped, so the line is
// never shown, stored or validated as Luna's words.
export function extractProposal(reply){
 const text=typeof reply==='string'?reply:'';
 const lines=text.split('\n');
 const marked=lines.map((line,i)=>line.trim().startsWith(PROPOSAL_MARKER)?i:-1).filter(i=>i>=0);
 const kept=lines.filter((_,i)=>!marked.includes(i)).join('\n').replace(/\s+$/u,'');
 const out=(proposal,reason)=>Object.freeze({text:marked.length?kept:text,proposal,reason});
 if(!marked.length)return out(null,'absent');
 const lastContent=lines.map((l,i)=>l.trim()?i:-1).filter(i=>i>=0).pop();
 if(marked.length!==1||marked[0]!==lastContent)return out(null,'proposal_position');
 const raw=lines[marked[0]].trim().slice(PROPOSAL_MARKER.length).trim();
 if(!raw||raw.length>PROPOSAL_MAX)return out(null,'proposal_size');
 let value;
 try{value=JSON.parse(raw)}catch(_){return out(null,'proposal_json')}
 if(!isObject(value)||Object.keys(value).some(k=>!['action','evidence'].includes(k))||!Object.hasOwn(value,'action'))
  return out(null,'proposal_fields');
 if(!ACTIONS.includes(value.action))return out(null,'proposal_action');
 const evidence=value.evidence===undefined?[]:value.evidence;
 if(!Array.isArray(evidence)||evidence.length>8||evidence.some(id=>typeof id!=='string'||id.length>64)||
  new Set(evidence).size!==evidence.length)return out(null,'proposal_evidence');
 return out(Object.freeze({action:value.action,evidence:Object.freeze([...evidence])}),'parsed');
}

// ---------------------------------------------------------------------------------------------------
// Reconcile the model's proposal with the deterministic intent. The decision-bearing fields are the deterministic
// intent's own; the proposal only adds RECORDS (agreement, a narrower action, suggestions, gaps). Never throws.
const rank=action=>ACTIONS.indexOf(action);
export function reconcile(intent,proposal){
 if(!isIssued(intent)||validateIntent(intent).valid!==true)fail('intent_invalid');
 const base={intent,proposal:null,agreement:null,narrowedAction:intent.action,suggested:[],ownerRequired:[],
  gaps:intent.gaps};
 const done=v=>deepFreeze({...v,suggested:[...v.suggested],ownerRequired:[...v.ownerRequired],gaps:[...v.gaps]});
 if(proposal===null||proposal===undefined)return done({...base,proposal:{status:'absent'}});
 const reject=reason=>done({...base,proposal:{status:'rejected',reason}});
 if(!isObject(proposal)||Object.keys(proposal).some(k=>!['action','evidence'].includes(k))||!ACTIONS.includes(proposal.action)||
  !Array.isArray(proposal.evidence))return reject('proposal_invalid');
 const d=registryDirector(intent.director);
 // Fail closed on the first id that is not a registered evidence capability of this Director.
 for(const id of proposal.evidence){
  const c=typeof id==='string'?registryCapability(id):null;
  if(!c)return reject('capability_unknown');
  if(c.effect==='restricted')return reject('capability_restricted');
  if(!isEvidence(c))return reject('capability_not_evidence');
  if(!d.capabilities.includes(id))return reject('capability_not_registered_for_director');
 }
 const proposed=sortEvidence(proposal.evidence);
 const extra=proposed.filter(id=>!intent.evidence.includes(id));
 const executable=id=>check(d.id,id).allowed;
 return done({...base,
  proposal:{status:'accepted',action:proposal.action,evidence:proposed},
  agreement:{action:proposal.action===intent.action,
   evidence:proposed.length===intent.evidence.length&&proposed.every(id=>intent.evidence.includes(id))},
  // Narrowing only: a wider proposal never raises the action.
  narrowedAction:rank(proposal.action)<rank(intent.action)?proposal.action:intent.action,
  // Retrieval the owner did not ask for: offered, never granted. A trigger always needs the owner.
  suggested:extra.filter(id=>executable(id)&&registryCapability(id).effect==='read'),
  ownerRequired:extra.filter(id=>executable(id)&&registryCapability(id).effect==='trigger'),
  gaps:[...intent.gaps,...gapsFor(d.id,extra)]});
}

// ---------------------------------------------------------------------------------------------------
// A typed gap, worded by the server (never by the model): what the Director cannot do yet, so it says so plainly
// instead of asking the owner to fetch the evidence by hand.
const GAP_LABEL=Object.freeze({
 'github.actions.list_runs':'να δω τις εκτελέσεις του GitHub Actions',
 'github.actions.read_jobs':'να δω τα βήματα μιας εκτέλεσης του GitHub Actions',
 'github.actions.read_logs':'να διαβάσω τα logs του GitHub Actions',
 'github.actions.rerun':'να ξαναξεκινήσω ένα workflow του GitHub Actions'
});
export function gapNotice(gaps){
 const labels=[...new Set((Array.isArray(gaps)?gaps:[]).map(g=>GAP_LABEL[g?.capability]).filter(Boolean))];
 if(!labels.length)return '';
 return 'Δεν μπορώ ακόμη '+labels.join(', ')+'· η δυνατότητα δεν είναι ενεργή.';
}
// The deterministic action as the A0 mode: the dual-write check that the intent and the stored decision agree.
export function intentMatchesDecision(intent,decision){
 if(validateIntent(intent).valid!==true||!isObject(decision))return false;
 if(decision.basis==='director_route')return intent.action==='converse'&&decision.mode==='code_change';
 return MODE_OF[intent.action]===decision.mode;
}
