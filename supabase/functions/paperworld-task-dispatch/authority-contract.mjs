// Shared Autonomy A1.1 — the versioned Authority Contract (v2).
//
// A0 stores the owner's decision as policy.authority v1 ({v:1,mode,writes,basis,protectedPaths[,noMerge][,finding]}).
// The v2 contract lifts that decision into one shape every Director can use. It makes explicit what v1 left implicit:
//
//   {
//     v: 2,                        contract version
//     registry: 1,                 the Capability Registry version it was checked against
//     director, project, repository   project scope, taken from the registry (never from input)
//     mode, writes                 execution mode and write authority (the A0 decision, unchanged)
//     capabilities: [...]          the granted capabilities: COMPUTED from the registry, the decision and the
//                                  deterministic intent (A1.2), never requested
//     subject: {owner, mission}    the authenticated owner and the ROOT mission it belongs to (A1.2); retries and
//                                  redo keep the root, so a contract can never be moved to another owner or mission
//     provenance: {basis, ref}     who granted it, with a structured reference (ids only, never free text)
//     protectedPaths: [...]        owner restrictions (unchanged from A0)
//     boundaries: {maxFiles, merge, deploy, additionalSpendUsd}   the limits that always apply
//     finding?: {...}              a reported, unverified fault (unchanged from A0)
//   }
//
// Rules (all deterministic, no model call, no network, no clock):
//  1. The model never grants itself permissions. Capabilities are computed here from the Capability Registry and the
//     owner's decision; no caller can pass a capability list, and nothing is read from a spec, a brief or model output.
//  2. Narrowing only. A contract can carry only capabilities the registry registers for its Director AND marks
//     implemented. Planned, unavailable, restricted and unknown capabilities fail closed.
//  3. Writes are bounded. writes:true needs a write capability and a write mode; writes:false carries no write or
//     execute capability; a read-only mission carries read capabilities only.
//  4. Provenance is structured. Each basis has one reference shape. A Luna finding task and an owner draft can never
//     carry writes.
//  5. Shapes are not trust. validateContract() checks shapes only. verifyBinding() checks the contract against records
//     the SERVER fetched (the owner, the mission and the provenance record: request, routine, CI run, finding, draft);
//     no contract may be activated by a reader that skipped it (A1.2 requirement for A1.4+).
//  6. Retrieving existing evidence (effect read) and triggering a new workflow run (effect trigger) are separate
//     capabilities. A trigger is held only by a read-only mission whose basis is the owner's own message.
//  7. A0 is preserved. The v1 decision is still the enforced field: toV1() of a contract built from an A0 decision is
//     that decision, byte for byte (dual-write consistency). taskWritesAllowed() is unchanged and refuses a v2 object
//     placed in policy.authority (fail closed) until the SQL guard for v2 exists (A1.3).
//
// A1.1 added this module and A1.2 extended it, with NO callers in production paths. Nothing is stored, deployed or
// activated until the SQL guard (A1.3), the binding check in the writers (A1.4) and the execution boundaries exist.
import {AUTHORITY_VERSION as V1,protectablePath} from './luna-mode.mjs';
import {isIssued,validateIntent,decisionMismatch} from './intent.mjs';
import {REGISTRY_VERSION,director as registryDirector,capability as registryCapability,check,legacyProject} from './capability-registry.mjs';

export const CONTRACT_VERSION=2;
export const MODES=Object.freeze(['code_change','maintenance','read_only','conversation']);
const WRITE_MODES=Object.freeze(['code_change','maintenance']);
export const BASES=Object.freeze(['owner_message','director_route','routine','ci_initiative','luna_finding','owner_draft']);
// Bases that can never carry write authority.
const READ_BASES=Object.freeze(['luna_finding','owner_draft']);
// The engine capabilities a write mission holds, in a fixed order (a subset when the registry has fewer).
const WRITE_SET=Object.freeze(['plan','read_repo','write_branch','run_tests','draft_pr']);
const KEYS=Object.freeze(['v','registry','director','project','repository','mode','writes','capabilities','subject',
 'provenance','protectedPaths','boundaries','finding']);
// Bases that may hold a trigger capability: only the owner's own message starts a new workflow run.
const TRIGGER_BASES=Object.freeze(['owner_message']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
function fail(code){const e=new Error(code);e.code=code;throw e}
const isObject=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const sameKeys=(o,keys)=>isObject(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const validSubject=s=>sameKeys(s,['owner','mission'])&&UUID.test(s.owner)&&UUID.test(s.mission);

// ---------------------------------------------------------------------------------------------------
// Provenance: one reference shape per basis. Ids only; never free text, never a URL outside the project repository.
const REF={
 owner_message:{keys:['requestId'],ok:r=>UUID.test(r.requestId)},
 director_route:{keys:['requestId'],ok:r=>UUID.test(r.requestId)},
 routine:{keys:['routineId','scheduledAt'],ok:r=>UUID.test(r.routineId)&&ISO.test(r.scheduledAt)&&
  Number.isFinite(Date.parse(r.scheduledAt))},
 ci_initiative:{keys:['initiativeKey','run'],ok:(r,d)=>{
  const m=/^ci:([1-9]\d*):[0-9a-f]{40}$/.exec(r.initiativeKey||'');
  return !!m&&typeof r.run==='string'&&
   new RegExp('^https://github\\.com/'+d.project.repository.replace(/[.\-/]/g,'\\$&')+'/actions/runs/[1-9]\\d*$').test(r.run);
 }},
 luna_finding:{keys:['findingId'],ok:r=>UUID.test(r.findingId)},
 owner_draft:{keys:['missionId'],ok:r=>UUID.test(r.missionId)}
};
function validProvenance(p,d){
 if(!sameKeys(p,['basis','ref'])||!BASES.includes(p.basis))return false;
 const shape=REF[p.basis];
 return sameKeys(p.ref,shape.keys)&&shape.keys.every(k=>typeof p.ref[k]==='string')&&shape.ok(p.ref,d);
}

// ---------------------------------------------------------------------------------------------------
// A1.8 — a PRIVATE contract: a Director without an engine project (Studio, Wellbeing) records the owner's draft or a
// routine reminder. It is non-executable by its shape (the SQL guard checks the same): its project is the registry's
// legacy project of that Director, no repository, conversation mode, no writes, no capability, no protected path, zero
// files, never merge or deploy, no spend; basis owner_draft or routine only.
const PRIVATE_BASES=Object.freeze(['owner_draft','routine']);
const PRIVATE_BOUNDARIES=Object.freeze({maxFiles:0,merge:'never',deploy:'never',additionalSpendUsd:0});
function validPrivate(c,d){
 const no=reason=>Object.freeze({valid:false,reason});
 const project=legacyProject(d.id);
 if(!project||c.project!==project||c.repository!==null)return no('director_without_project');
 if(c.mode!=='conversation'||c.writes!==false||!Array.isArray(c.capabilities)||c.capabilities.length!==0||
  !Array.isArray(c.protectedPaths)||c.protectedPaths.length!==0||Object.hasOwn(c,'finding')||
  !sameKeys(c.boundaries,Object.keys(PRIVATE_BOUNDARIES))||
  Object.entries(PRIVATE_BOUNDARIES).some(([k,v])=>c.boundaries[k]!==v))return no('private_contract_invalid');
 if(!validSubject(c.subject))return no('subject_invalid');
 if(!sameKeys(c.provenance,['basis','ref'])||!PRIVATE_BASES.includes(c.provenance.basis))return no('provenance_invalid');
 const shape=REF[c.provenance.basis];
 if(!sameKeys(c.provenance.ref,shape.keys)||!shape.keys.every(k=>typeof c.provenance.ref[k]==='string')||!shape.ok(c.provenance.ref,d))
  return no('provenance_invalid');
 return Object.freeze({valid:true,reason:'valid'});
}
export function isPrivateContract(c){return isObject(c)&&c.repository===null&&validateContract(c).valid}

// ---------------------------------------------------------------------------------------------------
// The deterministic validator. Never throws; returns the first reason a contract is refused.
export function validateContract(c){
 const no=reason=>Object.freeze({valid:false,reason});
 if(!isObject(c))return no('contract_not_object');
 if(Object.keys(c).some(k=>!KEYS.includes(k)))return no('contract_unknown_field');
 if(c.v!==CONTRACT_VERSION)return no('contract_version');
 if(c.registry!==REGISTRY_VERSION)return no('contract_registry_version');
 const d=registryDirector(c.director);
 if(!d)return no('director_unknown');
 if(!d.project)return validPrivate(c,d);
 if(c.project!==d.project.id||c.repository!==d.project.repository)return no('project_scope_mismatch');
 if(!MODES.includes(c.mode)||typeof c.writes!=='boolean')return no('mode_invalid');
 if(c.writes&&!WRITE_MODES.includes(c.mode))return no('writes_without_write_mode');
 if(!validProvenance(c.provenance,d))return no('provenance_invalid');
 if(c.writes&&READ_BASES.includes(c.provenance.basis))return no('basis_cannot_write');
 if(c.writes&&c.provenance.basis==='director_route'&&!d.routeGrantsWrites)return no('route_cannot_write');
 if(!Array.isArray(c.capabilities)||new Set(c.capabilities).size!==c.capabilities.length)return no('capabilities_invalid');
 for(const id of c.capabilities){
  if(typeof id!=='string'||!registryCapability(id))return no('capability_unknown');
  const r=check(d.id,id);
  if(!r.allowed)return no(r.reason);
 }
 const effects=c.capabilities.map(id=>registryCapability(id).effect);
 if(c.mode==='read_only'&&effects.some(e=>e!=='read'&&e!=='trigger'))return no('read_only_with_non_read_capability');
 if(c.writes&&!effects.includes('write'))return no('writes_without_write_capability');
 if(!c.writes&&effects.some(e=>e==='write'||e==='execute'))return no('write_capability_without_writes');
 if(effects.includes('trigger')&&c.mode!=='read_only')return no('trigger_outside_read_only');
 if(effects.includes('trigger')&&!TRIGGER_BASES.includes(c.provenance.basis))return no('trigger_without_owner_basis');
 // A trigger never comes alone: the pipeline reads the existing report first and runs only when it is missing.
 for(const id of c.capabilities)if(registryCapability(id).effect==='trigger'&&id.endsWith('.run')&&
  !c.capabilities.includes(id.slice(0,-4)+'.read_report'))return no('trigger_without_retrieval');
 if(!Array.isArray(c.protectedPaths)||c.protectedPaths.length>16||
  new Set(c.protectedPaths).size!==c.protectedPaths.length||!c.protectedPaths.every(protectablePath))
  return no('protected_paths_invalid');
 if(!validSubject(c.subject))return no('subject_invalid');
 const b=c.boundaries;
 if(!sameKeys(b,['maxFiles','merge','deploy','additionalSpendUsd'])||!Number.isSafeInteger(b.maxFiles)||b.maxFiles<1||
  b.maxFiles>d.project.maxFiles||!['owner_switch','never'].includes(b.merge)||b.deploy!=='never'||
  b.additionalSpendUsd!==0)return no('boundaries_invalid');
 if(Object.hasOwn(c,'finding')&&(!isObject(c.finding)||c.finding.diagnosis!=='unverified'||c.mode!=='maintenance'))
  return no('finding_invalid');
 return Object.freeze({valid:true,reason:'valid'});
}

// ---------------------------------------------------------------------------------------------------
// The A0 decision as it is stored today (v1). Only decisions with exactly this shape can be lifted.
function validV1(a){
 const keys=Object.keys(a||{});
 return isObject(a)&&a.v===V1&&keys.every(k=>['v','mode','writes','basis','protectedPaths','noMerge','finding'].includes(k))&&
  MODES.includes(a.mode)&&typeof a.writes==='boolean'&&['owner_message','director_route'].includes(a.basis)&&
  Array.isArray(a.protectedPaths)&&(a.noMerge===undefined||a.noMerge===true);
}
// The granted capabilities: computed, never requested. A write mission holds the engine set. A read-only investigation
// holds read_repo and the evidence capabilities of the DETERMINISTIC intent that the registry implements for the
// Director: retrieval and, only when the owner's message asked for a new run, the trigger. Evidence that is planned or
// unavailable is a gap in the intent, never a grant. Other modes hold nothing.
function grantFor(d,{mode,writes},intent){
 if(writes)return WRITE_SET.filter(id=>d.capabilities.includes(id)&&check(d.id,id).allowed);
 if(mode!=='read_only')return [];
 return ['read_repo',...intent.evidence.filter(id=>check(d.id,id).allowed)];
}
// Lift an A0 decision into a v2 contract. `decision` is ownerAuthority()'s result (or a stored v1 authority);
// `directorId`, `subject` and `provenance` come from the server's authenticated context; `intent` is the deterministic
// intent readIntent() issued for the same request, message and Director (A1.2). `decision` may be narrowDecision()'s
// narrower form of the A0 decision. A copied, reconciled or hand-made intent is
// refused, so model output can never reach the grant. Throws a coded Error on anything unexpected.
export function buildContract(decision,{directorId,provenance,subject,intent,maxFiles}={}){
 if(!validV1(decision))fail('decision_invalid');
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 if(!d.project)fail('director_without_project');
 if(!isIssued(intent))fail('intent_not_issued');
 const iv=validateIntent(intent);
 if(!iv.valid)fail(iv.reason);
 if(intent.director!==d.id)fail('intent_director_mismatch');
 // Same action is not enough: the restrictions (protected paths, noMerge, repository) must be the decision's own,
 // and a discovery intent never goes with writes. The request identity is checked below, once provenance is valid.
 const why=decisionMismatch(intent,decision);
 if(why)fail(why);
 const contract={v:CONTRACT_VERSION,registry:REGISTRY_VERSION,director:d.id,project:d.project.id,
  repository:d.project.repository,mode:decision.mode,writes:decision.writes,
  capabilities:grantFor(d,decision,intent),
  subject:isObject(subject)?{owner:subject.owner,mission:subject.mission}:subject,
  provenance:isObject(provenance)?{basis:provenance.basis,ref:isObject(provenance.ref)?{...provenance.ref}:provenance.ref}:provenance,
  protectedPaths:[...decision.protectedPaths],
  boundaries:{maxFiles:maxFiles===undefined?d.project.maxFiles:maxFiles,merge:decision.noMerge===true?'never':'owner_switch',
   deploy:'never',additionalSpendUsd:0},
  ...(decision.finding!==undefined?{finding:structuredClone(decision.finding)}:{})};
 // An owner-message decision is lifted with its own basis only. Standing decisions (routine, CI initiative) and
 // non-writing sources (Luna finding, owner draft) get their own builders when their writers move (A1.6/A1.7).
 if(!isObject(contract.provenance)||contract.provenance.basis!==decision.basis)fail('provenance_basis_mismatch');
 const verdict=validateContract(contract);
 if(!verdict.valid)fail(verdict.reason);
 // The intent must have been read from THIS owner request: an intent of another request (even with the same action
 // and restrictions) is refused.
 if(decisionMismatch(intent,decision,{requestId:contract.provenance.ref.requestId}))fail('intent_request_mismatch');
 return deepFreeze(contract);
}
// The v1 view of a v2 contract, for the A0 field that stays enforced. Defined only for the bases v1 knows.
export function toV1(c){
 if(!validateContract(c).valid)fail('contract_invalid');
 if(!['owner_message','director_route'].includes(c.provenance.basis))return null;
 return Object.freeze({v:V1,mode:c.mode,writes:c.writes,basis:c.provenance.basis,
  protectedPaths:Object.freeze([...c.protectedPaths]),...(c.boundaries.merge==='never'?{noMerge:true}:{}),
  ...(c.finding!==undefined?{finding:c.finding}:{})});
}
// Dual-write (documented rollout step 1): the v1 decision that stays enforced, and the v2 contract beside it. The
// two can never disagree: the v1 field is the caller's own decision, unchanged, and the contract must map back to it.
export function dualWrite(decision,context){
 const contract=buildContract(decision,context);
 const v1=toV1(contract);
 if(v1&&canonical(v1)!==canonical(decision))fail('dual_write_mismatch');
 return Object.freeze({authority:decision,contract});
}
// A1.7 — the contract of a source that is not an owner message. Every field comes from the server's own records: the
// Director (registry), the owner and mission id the writer holds, and the provenance record it fetched (the failed CI
// run, the owner's own draft). Nothing comes from a request body, a goal, a spec or model output; no v1 view exists for
// these bases (the database refuses policy.authority beside them).
function sourceContract({directorId,owner,mission,basis,ref,writes,maxFiles,protectedPaths=[],merge='owner_switch'}){
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 if(!d.project)fail('director_without_project');
 const contract={v:CONTRACT_VERSION,registry:REGISTRY_VERSION,director:d.id,project:d.project.id,
  repository:d.project.repository,mode:writes?'code_change':'conversation',writes,
  capabilities:writes?WRITE_SET.filter(id=>d.capabilities.includes(id)&&check(d.id,id).allowed):[],
  subject:{owner,mission},provenance:{basis,ref:{...ref}},protectedPaths:[...protectedPaths],
  boundaries:{maxFiles,merge,deploy:'never',additionalSpendUsd:0}};
 const verdict=validateContract(contract);
 if(!verdict.valid)fail(verdict.reason);
 return deepFreeze(contract);
}
// A CI initiative (paperworld-watch): the Director's standing decision to fix a workflow whose latest run on main failed.
// It writes the engine set the registry grants, inside the brief's own limits: at most `maxFiles` files, workflow files
// (.github/) protected, merge by the owner's switch as for every Task Engine mission, never deploy, no spend.
export function buildInitiativeContract({directorId,owner,mission,initiativeKey,run,maxFiles=6}={}){
 return sourceContract({directorId,owner,mission,basis:'ci_initiative',ref:{initiativeKey,run},writes:true,maxFiles,
  protectedPaths:['.github/']});
}
// An owner draft (mission API create): a goal saved for later. It never writes and never executes; work on it starts
// only as a SEPARATE mission through the normal planning intake, with its own owner-message contract and attestation.
export function buildDraftContract({directorId,owner,mission,maxFiles=6}={}){
 return sourceContract({directorId,owner,mission,basis:'owner_draft',ref:{missionId:mission},writes:false,maxFiles,
  merge:'never'});
}
// A1.8 — the private contract of an owner draft or a routine reminder of Studio or Wellbeing (never executable).
export function buildPrivateContract({directorId,owner,mission,basis='owner_draft',ref}={}){
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 if(d.project)fail('director_has_project');
 const contract={v:CONTRACT_VERSION,registry:REGISTRY_VERSION,director:d.id,project:legacyProject(d.id),repository:null,
  mode:'conversation',writes:false,capabilities:[],subject:{owner,mission},
  provenance:{basis,ref:basis==='owner_draft'&&ref===undefined?{missionId:mission}:{...ref}},protectedPaths:[],
  boundaries:{...PRIVATE_BOUNDARIES}};
 const verdict=validateContract(contract);
 if(!verdict.valid)fail(verdict.reason);
 return deepFreeze(contract);
}
// Retry and redo carry their parent's contract verbatim; they never rebuild it.
export function inheritContract(parent){
 const verdict=validateContract(parent);
 if(!verdict.valid)fail(verdict.reason);
 return deepFreeze(structuredClone(parent));
}
export function sameContract(a,b){return canonical(a)===canonical(b)}
// A1.5: the policy of a retry or redo, built from the STORED parent row only. What the parent was authorized with is
// carried verbatim and never rebuilt: policy.authority (v1, still enforced), policy.contract (v2, through
// inheritContract: validated, copied, never widened) and policy.confirmation (A1.4). `drop` removes the parent's own
// lineage keys, `lineage` adds the child's; neither may name one of those keys. Throws when the parent's contract is
// invalid or its v1 view disagrees with it: no retry is better than a reconstructed one. The database checks the same
// (exact inheritance, inherited attestation, confirmation of the parent).
const INHERITED=Object.freeze(['authority','contract','confirmation']);
export function inheritPolicy(parentPolicy,{drop=[],lineage={}}={}){
 if(parentPolicy!=null&&!isObject(parentPolicy))fail('policy_invalid');
 if(!Array.isArray(drop)||!isObject(lineage))fail('inheritance_invalid');
 const parent=parentPolicy||{};
 if([...drop,...Object.keys(lineage)].some(k=>INHERITED.includes(k)))fail('inheritance_widening');
 const out={};
 for(const [k,v] of Object.entries(parent))if(!drop.includes(k)&&!INHERITED.includes(k))out[k]=structuredClone(v);
 for(const [k,v] of Object.entries(lineage))if(v!==undefined)out[k]=structuredClone(v);
 if(Object.hasOwn(parent,'contract')){
  out.contract=structuredClone(inheritContract(parent.contract));
  const v1=toV1(parent.contract);
  if(v1&&canonical(v1)!==canonical(parent.authority))fail('inheritance_v1_mismatch');
 }
 if(Object.hasOwn(parent,'authority'))out.authority=structuredClone(parent.authority);
 if(Object.hasOwn(parent,'confirmation'))out.confirmation=structuredClone(parent.confirmation);
 if(!sameInheritance(parent,out))fail('inheritance_mismatch');
 return out;
}
// The child carries exactly the parent's authority, contract and confirmation (each present in both or in neither).
export function sameInheritance(parentPolicy,childPolicy){
 const p=isObject(parentPolicy)?parentPolicy:{},c=isObject(childPolicy)?childPolicy:{};
 return INHERITED.every(k=>Object.hasOwn(p,k)===Object.hasOwn(c,k)&&canonical(p[k])===canonical(c[k]));
}
// An interrupted retry or redo resumes only on the row it would have written: same owner, thread, project, goal and an
// identical policy. Anything else (a row written by another path, or changed) is never planned or queued.
export function sameMissionRow(row,expected){
 return isObject(row)&&isObject(expected)&&['owner_id','thread_id','project_id','goal'].every(k=>row[k]===expected[k])&&
  canonical(row.policy)===canonical(expected.policy);
}
// Resuming an existing retry or redo also needs its execution scope to be exactly the expected one: a draft has none
// yet (no engine, no spec); a planned row has exactly the expected engine and the exact bounded spec the writer plans.
// Any other status is never resumed (the writer reports it only after sameMissionRow).
export function resumableMission(row,expected,{engine,spec}={}){
 if(!sameMissionRow(row,expected)||!isObject(spec)||typeof engine!=='string')return false;
 if(row.status==='draft')return row.engine===null&&row.spec===null;
 if(row.status==='planned')return row.engine===engine&&isObject(row.spec)&&canonical(row.spec)===canonical(spec);
 return false;
}

// ---------------------------------------------------------------------------------------------------
// Binding: a valid SHAPE is not trust. Before a stored contract may authorize anything (A1.4+), the reader checks it
// against records it fetched itself with server credentials, never against the request body, the spec or model output:
//   trusted.mission  {id, owner, root, director, project}       the stored mission row (root = its own id, or the
//                                                                original mission of a retry/redo chain)
//   trusted.source   one record per provenance basis:
//     owner_message / director_route  {kind:'owner_request', requestId, owner, director, authenticated:true}
//     routine                         {kind:'routine', routineId, owner, scheduledAt, enabled:true}
//     ci_initiative                   {kind:'ci_run', initiativeKey, run, repository, owner}
//     luna_finding                    {kind:'finding', findingId, owner}
//     owner_draft                     {kind:'draft', missionId, owner}
// Every id must be EQUAL, and every record must belong to the contract's owner. Never throws.
const SOURCE={
 owner_message:{kind:'owner_request',keys:['kind','requestId','owner','director','authenticated'],
  ok:(s,c)=>s.requestId===c.provenance.ref.requestId&&s.authenticated===true&&s.director===c.director},
 director_route:{kind:'owner_request',keys:['kind','requestId','owner','director','authenticated'],
  ok:(s,c)=>s.requestId===c.provenance.ref.requestId&&s.authenticated===true&&s.director===c.director},
 routine:{kind:'routine',keys:['kind','routineId','owner','scheduledAt','enabled'],
  ok:(s,c)=>s.routineId===c.provenance.ref.routineId&&s.scheduledAt===c.provenance.ref.scheduledAt&&s.enabled===true},
 ci_initiative:{kind:'ci_run',keys:['kind','initiativeKey','run','repository','owner'],
  ok:(s,c)=>s.initiativeKey===c.provenance.ref.initiativeKey&&s.run===c.provenance.ref.run&&s.repository===c.repository},
 luna_finding:{kind:'finding',keys:['kind','findingId','owner'],ok:(s,c)=>s.findingId===c.provenance.ref.findingId},
 owner_draft:{kind:'draft',keys:['kind','missionId','owner'],ok:(s,c)=>s.missionId===c.provenance.ref.missionId}
};
export function verifyBinding(c,trusted){
 const no=reason=>Object.freeze({bound:false,reason});
 const verdict=validateContract(c);
 if(!verdict.valid)return no(verdict.reason);
 if(!isObject(trusted)||!sameKeys(trusted,['mission','source']))return no('binding_record_missing');
 const m=trusted.mission;
 if(!sameKeys(m,['id','owner','root','director','project'])||![m.id,m.owner,m.root].every(x=>typeof x==='string'&&UUID.test(x)))
  return no('binding_mission_invalid');
 if(m.owner!==c.subject.owner)return no('binding_owner_mismatch');
 if(m.root!==c.subject.mission)return no('binding_mission_mismatch');
 if(m.director!==c.director||m.project!==c.project)return no('binding_scope_mismatch');
 const rule=SOURCE[c.provenance.basis];
 const s=trusted.source;
 if(!sameKeys(s,rule.keys)||s.kind!==rule.kind)return no('binding_source_kind');
 if(s.owner!==c.subject.owner)return no('binding_source_owner_mismatch');
 if(!rule.ok(s,c))return no('binding_provenance_mismatch');
 return Object.freeze({bound:true,reason:'bound'});
}
// The deterministic authorization check for ONE capability under a stored contract. Unknown capabilities, invalid
// contracts and capabilities the contract does not carry are refused.
export function authorize(c,capabilityId){
 const verdict=validateContract(c);
 if(!verdict.valid)return Object.freeze({allowed:false,reason:verdict.reason});
 if(!registryCapability(capabilityId))return Object.freeze({allowed:false,reason:'capability_unknown'});
 const r=check(c.director,capabilityId);
 if(!r.allowed)return r;
 if(!c.capabilities.includes(capabilityId))return Object.freeze({allowed:false,reason:'capability_not_in_contract'});
 return Object.freeze({allowed:true,reason:'contract_grants'});
}

function canonical(v){
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(isObject(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 return JSON.stringify(v);
}
function deepFreeze(o){
 if(o&&typeof o==='object'){for(const v of Object.values(o))deepFreeze(v);Object.freeze(o)}
 return o;
}
