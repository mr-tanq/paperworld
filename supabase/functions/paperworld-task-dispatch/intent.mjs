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
// Binding (A1.2 review): an intent carries the id of the owner request it was read from, and decisionMismatch() pairs it
// only with a decision that has exactly its restrictions (protected paths, noMerge, repository). `purpose` separates
// project discovery from bug maintenance; discovery never writes. narrowDecision() is how narrowing will change
// execution once activated.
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
const EVIDENCE_FAMILY=/^(?:diagnostics|github\.actions|repository|project)\./;
const isEvidence=c=>!!c&&EVIDENCE_EFFECTS.includes(c.effect)&&EVIDENCE_FAMILY.test(c.id);
const KEYS=Object.freeze(['v','registry','director','request','action','purpose','restrictions','evidence','gaps']);
// What the request is FOR. `action` is the authority it needs; `purpose` tells apart requests with the same action,
// most importantly PROJECT DISCOVERY (explore, assess feasibility, design, plan; no fault, no code yet) from BUG
// MAINTENANCE (a reported fault that a bounded fix may follow). Discovery never writes.
export const PURPOSES=Object.freeze(['conversation','investigation','diagnostics','discovery','maintenance','change']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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
// Project discovery (the Reflections benchmark). Discovery words, no reported fault, and either an explicit "no code
// yet" or no A0 code-change reading. A fault mentioned only inside a "no …"/"without …" constraint ("no fabricated
// statistics or problems in existing features") is a requirement, not a reported fault.
const DISCOVERY=new RegExp(START+'(?:discovery|discover|feasibility|roadmap|visual identity|design the experience|'+
 'project owner|take ownership|implementation plan|phase 1|phased plan)'+NOT_LETTER+
 '|ανακαλυψ|εφικτοτητ|σκοπιμοτητ|οδικο χαρτη|πλανο υλοποιησ|σχεδιο υλοποιησ|υπευθυνη του project|υπευθυνος του project|'+
 'να αναλαβεις .{0,40}project|αισθητικ|'+START+'(?:anakalyps|efiktotit|skopimotit|plano ylopoiis|plano ulopoiis)','u');
const NO_CODE=new RegExp(START+'(?:no (?:coding|code|code changes)(?: yet)?|without (?:coding|writing code)|do not (?:code|write code)|'+
 'before (?:any )?coding)'+NOT_LETTER+'|οχι (?:αλλαγες στον κωδικα|κωδικα|κωδικας)|χωρις (?:κωδικα|αλλαγες στον κωδικα)|'+
 'μην γραψεις κωδικα|'+START+'(?:oxi allages ston kodika|xoris kodika|min grapseis kodika)','u');
const FAULT=new RegExp(START+'(?:broken|bugs?|failing|fails|failed|errors?|crash\w*|freez\w*|not working|doesn\'t work|regression)'+NOT_LETTER+
 '|προβλημ|βλαβ|σφαλμ|δεν δουλευ|δεν λειτουργ|χαλασ|κολλα|'+START+'(?:provlim|problim|den doulev|den douleu|xalas)','u');
const CONSTRAINT=/(?:^|[\s,(])(?:no|without|χωρις|οχι|μην|xoris|oxi)\s[^.!?;\n]{0,90}/gu;
const OWNERSHIP=new RegExp(START+'(?:take ownership|project owner|phase \\d|later phases|coordinate|project memory|track progress)'+NOT_LETTER+
 '|αναλαβεις|υπευθυνη του project|συντονισμ|παρακολουθηση της προοδου|φασ(?:η|εις)|'+START+'(?:analaveis|syntonism)','u');
function discoveryReading(text,mode){
 const fault=FAULT.test(text.replace(CONSTRAINT,' '));
 const noCode=NO_CODE.test(text);
 const discovery=DISCOVERY.test(text)&&!fault&&(noCode||mode!=='code_change');
 return {discovery,evidence:discovery?['repository.explore',...(OWNERSHIP.test(text)?['project.coordinate']:[])]:[]};
}
// Evidence ids in registry order, for stable comparison.
const ORDER=['diagnostics.data_health.read_report','diagnostics.data_health.run','diagnostics.app_inspection.read_report',
 'diagnostics.app_inspection.run','github.actions.list_runs','github.actions.read_jobs','github.actions.read_logs',
 'github.actions.rerun','repository.explore','project.coordinate'];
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
// `requestId` is the server's id of the authenticated owner request this message came from: the intent is bound to it,
// so an intent read from one request can never be used for another one (decisionMismatch, buildContract).
export function readIntent(message,{directorId,requestId}={}){
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 if(typeof requestId!=='string'||!UUID.test(requestId))fail('request_invalid');
 const text=normalizeMessage(message);
 const mode=lunaMode(message);
 const restrictions=requestRestrictions(message);
 // A0 grants diagnostics only to a read-only request; the evidence reading follows the same rule, so the intent
 // never names a run the A0 decision would not perform.
 const kinds=mode==='read_only'?diagnosticKinds(message):[];
 const found=discoveryReading(text,mode);
 const evidence=sortEvidence([...diagnosticEvidence(text,kinds),...actionsEvidence(text),...found.evidence]);
 const purpose=found.discovery?'discovery':mode==='code_change'?'change':mode==='maintenance'?'maintenance':
  mode==='conversation'?'conversation':kinds.length?'diagnostics':'investigation';
 const intent=deepFreeze({v:INTENT_VERSION,registry:REGISTRY_VERSION,director:d.id,request:requestId.toLowerCase(),
  action:ACTION_OF[mode],purpose,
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
 if(typeof intent.request!=='string'||!UUID.test(intent.request))return no('intent_request');
 if(!PURPOSES.includes(intent.purpose))return no('intent_purpose');
 const r=intent.restrictions;
 if(!isObject(r)||typeof r.repository!=='boolean'||typeof r.noMerge!=='boolean'||!Array.isArray(r.paths)||!Array.isArray(r.unresolved))
  return no('intent_restrictions');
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
  PROPOSAL_MARKER+' {"action":"<'+ACTIONS.join('|')+'>","purpose":"<'+PURPOSES.join('|')+'>","evidence":[<ids>]} '+
  'where action is what the owner asked for in this message, purpose is discovery for exploring or planning a project '+
  'and maintenance only for a reported fault, and evidence lists only the ids below that are needed '+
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
 if(!isObject(value)||Object.keys(value).some(k=>!['action','purpose','evidence'].includes(k))||!Object.hasOwn(value,'action'))
  return out(null,'proposal_fields');
 if(!ACTIONS.includes(value.action))return out(null,'proposal_action');
 if(value.purpose!==undefined&&!PURPOSES.includes(value.purpose))return out(null,'proposal_purpose');
 const evidence=value.evidence===undefined?[]:value.evidence;
 if(!Array.isArray(evidence)||evidence.length>8||evidence.some(id=>typeof id!=='string'||id.length>64)||
  new Set(evidence).size!==evidence.length)return out(null,'proposal_evidence');
 return out(Object.freeze({action:value.action,...(value.purpose!==undefined?{purpose:value.purpose}:{}),
  evidence:Object.freeze([...evidence])}),'parsed');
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
 if(!isObject(proposal)||Object.keys(proposal).some(k=>!['action','purpose','evidence'].includes(k))||!ACTIONS.includes(proposal.action)||
  (proposal.purpose!==undefined&&!PURPOSES.includes(proposal.purpose))||!Array.isArray(proposal.evidence))return reject('proposal_invalid');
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
 // Discovery never writes: a proposal that reads the request as discovery narrows a write action to investigate.
 const proposedAction=proposal.purpose==='discovery'&&rank(proposal.action)>rank('investigate')?'investigate':proposal.action;
 return done({...base,
  proposal:{status:'accepted',action:proposal.action,...(proposal.purpose!==undefined?{purpose:proposal.purpose}:{}),evidence:proposed},
  agreement:{action:proposal.action===intent.action,
   purpose:proposal.purpose===undefined?null:proposal.purpose===intent.purpose,
   evidence:proposed.length===intent.evidence.length&&proposed.every(id=>intent.evidence.includes(id))},
  // Narrowing only: a wider proposal never raises the action.
  narrowedAction:rank(proposedAction)<rank(intent.action)?proposedAction:intent.action,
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
// The binding check between an intent and an A0 decision (or a narrowed one, see narrowDecision). Returns null when
// they belong together, else the first reason. Same action is NOT enough: the intent must come from the same owner
// request (when `requestId` is given), and carry exactly the decision's restrictions: protected paths, noMerge and a
// repository-wide restriction. A discovery intent never goes with a writing decision.
const NARROWED=new WeakMap();
const samePaths=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&[...a].sort().every((p,i)=>p===[...b].sort()[i]);
export function decisionMismatch(intent,decision,binding={}){
 const v=validateIntent(intent);
 if(!v.valid)return v.reason;
 if(!isObject(decision)||typeof decision.writes!=='boolean'||!Array.isArray(decision.protectedPaths))return 'decision_invalid';
 if(Object.hasOwn(binding||{},'requestId')&&(typeof binding.requestId!=='string'||intent.request!==binding.requestId.toLowerCase()))
  return 'intent_request_mismatch';
 // A narrower mode than the intent's action is accepted only for the decision narrowDecision() produced from THIS
 // intent in this process: never for a read-only decision of another request.
 const narrowedFrom=NARROWED.get(decision)===intent&&ACTION_OF[decision.mode]!==undefined&&
  rank(ACTION_OF[decision.mode])<rank(intent.action)&&!decision.writes;
 const sameMode=decision.basis==='director_route'?
  intent.action==='converse'&&(decision.mode==='code_change'||(decision.mode==='conversation'&&!decision.writes)):
  MODE_OF[intent.action]===decision.mode||narrowedFrom;
 if(!sameMode)return 'intent_decision_mismatch';
 const r=intent.restrictions;
 if(!samePaths(r.paths,decision.protectedPaths)||r.noMerge!==(decision.noMerge===true))return 'intent_restrictions_mismatch';
 if(r.repository&&(!['read_only','conversation'].includes(decision.mode)||decision.writes))return 'intent_restrictions_mismatch';
 if(intent.purpose==='discovery'&&decision.writes)return 'intent_discovery_with_writes';
 return null;
}
export function intentMatchesDecision(intent,decision,binding){
 return decisionMismatch(intent,decision,binding)===null;
}

// ---------------------------------------------------------------------------------------------------
// How narrowing changes EXECUTION once activated (A1.4+). Inert in A1.2: nothing calls it in production.
// It turns an A0 decision into the decision that is stored and enforced, using:
//  1. the deterministic intent, BEFORE the reply turn: a discovery intent never writes, so a discovery request that A0
//     read as code_change or maintenance becomes read_only: no Developer hand-off, no task-planning turn, a read-only
//     discovery mission instead (the Reflections benchmark: no more planning turns that end in "no fault found");
//  2. the reconciled model proposal, AFTER the reply turn and BEFORE any hand-off: a narrower action replaces the
//     decision's mode and removes writes (converse → conversation; investigate → read_only). A planning turn and a
//     task are then never started. A wider or rejected proposal changes nothing.
// It only ever narrows: writes can turn false, never true; protected paths, noMerge and the basis are kept.
export function narrowDecision(decision,intent,reconciled=null){
 if(!isIssued(intent))fail('intent_not_issued');
 const why=decisionMismatch(intent,{...decision,writes:false});
 if(why&&why!=='intent_discovery_with_writes')fail(why);
 if(reconciled!==null&&(!isObject(reconciled)||reconciled.intent!==intent))fail('reconciled_intent_mismatch');
 let action=ACTION_OF[decision.mode];
 if(intent.purpose==='discovery'&&rank(action)>rank('investigate'))action='investigate';
 const proposed=reconciled?.proposal?.status==='accepted'?reconciled.narrowedAction:null;
 if(proposed&&rank(proposed)<rank(action))action=proposed;
 if(action===ACTION_OF[decision.mode]&&!(intent.purpose==='discovery'&&decision.writes))return decision;
 const narrowed={...decision,mode:MODE_OF[action],writes:false};
 delete narrowed.finding;
 const result=Object.freeze({...narrowed,protectedPaths:Object.freeze([...decision.protectedPaths])});
 NARROWED.set(result,intent);
 return result;
}

// ---------------------------------------------------------------------------------------------------
// Shared Autonomy A1.4. Two more deterministic, server-side readers. Neither reads model output; both only narrow or
// repeat a decision the owner already made.
//
// 1. A maintenance check whose planner named no concrete fault becomes a read-only investigation (A0 behaviour since
//    L18). The stored decision must say so: a maintenance decision narrowed to read_only, without writes or finding,
//    paired only with the intent of the same request. Any other mode is refused.
export function narrowToInvestigation(decision,intent){
 if(!isIssued(intent))fail('intent_not_issued');
 if(!isObject(decision)||decision.mode!=='maintenance'||intent.action!=='check')fail('narrowing_not_maintenance');
 // the narrowed decision never writes, so a discovery purpose is no obstacle here (as in narrowDecision)
 const why=decisionMismatch(intent,{...decision,writes:false});
 if(why)fail(why);
 const narrowed={...decision,mode:'read_only',writes:false};
 delete narrowed.finding;
 const result=Object.freeze({...narrowed,protectedPaths:Object.freeze([...decision.protectedPaths])});
 NARROWED.set(result,intent);
 return result;
}
// 2. The owner's short confirmation ("yes", "ναι") of a SERVER-ISSUED proposal (server/authority/owner-proposals.cjs).
//    The confirmation text itself says nothing about scope, so the intent is read from the proposal the server stored
//    and showed: its decision (a code change on the Director's own project, with exactly the restrictions of the owner
//    request it came from) and the id of the CONFIRMING request. It can never be wider than the stored proposal: the
//    decision must be an owner-message code change without unresolved restrictions, and the intent carries its
//    restrictions verbatim.
export function confirmationIntent(decision,{directorId,requestId}={}){
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 if(typeof requestId!=='string'||!UUID.test(requestId))fail('request_invalid');
 if(!isObject(decision)||decision.v!==1||decision.mode!=='code_change'||decision.writes!==true||decision.basis!=='owner_message'||
  !Array.isArray(decision.protectedPaths)||decision.protectedPaths.some(p=>typeof p!=='string')||
  (decision.noMerge!==undefined&&decision.noMerge!==true)||decision.finding!==undefined)fail('confirmation_decision_invalid');
 const intent=deepFreeze({v:INTENT_VERSION,registry:REGISTRY_VERSION,director:d.id,request:requestId.toLowerCase(),
  action:'change',purpose:'change',
  restrictions:{repository:false,paths:[...decision.protectedPaths].sort(),noMerge:decision.noMerge===true,unresolved:[]},
  evidence:[],gaps:[]});
 ISSUED.add(intent);
 return intent;
}
