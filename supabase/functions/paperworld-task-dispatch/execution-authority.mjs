// Shared Autonomy A1.8 — the ONE execution-authority reader for Developer work after the authority cut-over.
//
// Every execution boundary reads a mission through executionDecision(): the dispatch claim of each step, recovery of
// uncertain effects, automatic retries, the owner's redo, intake replays and the mission list. Two ways only:
//
//  1. A mission WITH policy.contract (v2) is authorized through authorize() for the exact capability the boundary
//     needs (the dispatch steps map to registry capabilities: STEP_CAPABILITY). The contract must grant writes, name
//     this row's owner and project, and be bound to this row by its basis (the owner's v1 view for owner bases, the
//     routine or CI record for those bases); a spec must stay inside its protected paths and file limit. The database
//     enforced its structure, binding, attestation and immutability (v2 guard); this reader never trusts a contract
//     the guard would refuse, and never reads the goal text.
//  2. A mission WITHOUT a contract is read with the A0 rules (luna-mode taskWritesAllowed: the stored v1 authority, the
//     trusted routine and CI readings and the pre-A0 legacy reading) ONLY when the database classified it as a legacy
//     row (authority_era='legacy': inserted while the cut-over was inactive). A row whose era is missing, unknown or
//     'contract' and that has no contract is refused: fail closed.
//
// A new legacy DESCENDANT (an automatic retry or the owner's redo of a contract-less row) is allowed only while the
// database states the cut-over is inactive (legacyDescendantAllowed). An unreadable state refuses. The database refuses
// the same insert on its own (paperworld_authority_cutover_v1); this is the early, truthful answer.
import {taskWritesAllowed as legacyWritesAllowed,trustedRoutine,trustedInitiativeContract,trustedLunaInitiative,
 authorityAllows,scopeConflict} from './luna-mode.mjs';
import {authorize,toV1,sameContract,validateContract} from './authority-contract.mjs';

export const ERAS=Object.freeze(['legacy','contract']);
// The registry capability each Task Engine step exercises.
export const STEP_CAPABILITY=Object.freeze({create_issue:'plan',start_agent:'write_branch',await_agent:'write_branch',
 verify:'run_tests',report:'draft_pr'});
const OWNER_BASES=Object.freeze(['owner_message','director_route']);
const isObject=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const refuse=reason=>Object.freeze({allowed:false,reason,via:null});

function contractDecision(mission,policy,capability){
 const c=policy.contract;
 const verdict=validateContract(c);
 if(!verdict.valid)return refuse(verdict.reason);
 const grant=authorize(c,capability);
 if(!grant.allowed)return refuse(grant.reason);
 if(c.writes!==true||!authorize(c,'write_branch').allowed)return refuse('contract_without_writes');
 if(c.project!==mission.project_id)return refuse('contract_project_mismatch');
 if(typeof mission.owner_id!=='string'||c.subject.owner!==mission.owner_id.toLowerCase())return refuse('contract_owner_mismatch');
 if(policy.source==='luna_finding'||policy.lunaExecution==='read_only'||
  (policy.executionMode!==undefined&&!['task_v1','draft_review_only'].includes(policy.executionMode)))
  return refuse('contract_mission_not_executable');
 const basis=c.provenance.basis;
 if(OWNER_BASES.includes(basis)){
  // the owner's decision: its stored v1 view is exactly the contract's, and it allows this scope
  let v1;
  try{v1=toV1(c)}catch(_){return refuse('contract_v1_unavailable')}
  if(!isObject(policy.authority)||!sameContract(v1,policy.authority))return refuse('contract_v1_mismatch');
  if(!authorityAllows(policy.authority,mission.spec))return refuse('contract_scope_denied');
 }else if(basis==='routine'){
  if(!trustedRoutine(mission))return refuse('contract_routine_unbound');
 }else if(basis==='ci_initiative'){
  // the original row names its CI key and run; an inherited retry or redo may drop them (the database checked the
  // exact inheritance), but whatever it names must be the contract's
  const named=['initiativeKey','initiativeRun'].some(k=>Object.hasOwn(policy,k));
  if(named?!trustedInitiativeContract(mission):!(typeof policy.retryOf==='string'||typeof policy.redoOf==='string'))
   return refuse('contract_initiative_unbound');
  if(mission.project_id==='listening'&&(policy.initiative===true||policy.lunaExecution==='ci_repair')&&!trustedLunaInitiative(mission))
   return refuse('contract_initiative_unbound');
 }else return refuse('contract_basis_not_executable');
 if(policy.executionMode==='draft_review_only'&&basis!=='routine')return refuse('contract_mission_not_executable');
 // the execution scope stays inside the contract
 const spec=mission.spec;
 if(spec!==undefined&&spec!==null){
  if(!isObject(spec))return refuse('contract_scope_denied');
  const allowed=Array.isArray(spec.allowedPaths)?spec.allowedPaths:[];
  if(allowed.some(path=>c.protectedPaths.some(p=>scopeConflict(path,p))))return refuse('contract_protected_path');
  if(spec.maxFiles!==undefined&&!(Number.isSafeInteger(spec.maxFiles)&&spec.maxFiles>=1&&spec.maxFiles<=c.boundaries.maxFiles))
   return refuse('contract_file_limit');
 }
 return Object.freeze({allowed:true,reason:'contract_grants',via:'contract'});
}

// The decision for one capability (default: write_branch, the Developer's write). Never throws.
export function executionDecision(mission,{capability='write_branch'}={}){
 if(!isObject(mission))return refuse('mission_missing');
 const policy=isObject(mission.policy)?mission.policy:{};
 if(Object.hasOwn(policy,'contract'))return contractDecision(mission,policy,capability);
 if(mission.authority_era!=='legacy')return refuse('contract_required');
 if(!Object.values(STEP_CAPABILITY).includes(capability))return refuse('capability_unknown');
 return legacyWritesAllowed(mission)?Object.freeze({allowed:true,reason:'legacy_a0',via:'legacy'}):refuse('legacy_denied');
}
export function taskWritesAllowed(mission,options){return executionDecision(mission,options).allowed}
// The database's answer (paperworld_v5_authority_cutover_state) about new legacy descendants: only an exact
// "inactive" allows one; anything else (active, an error, a missing function, another shape) refuses.
export function legacyDescendantAllowed(state){
 return isObject(state)&&state.active===false&&Object.keys(state).every(k=>['active','cutoverAt'].includes(k))&&state.cutoverAt===null;
}
export const hasContract=mission=>isObject(mission?.policy)&&Object.hasOwn(mission.policy,'contract');
