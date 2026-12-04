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
//     capabilities: [...]          the granted capabilities: COMPUTED from the registry, the mode and the decision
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
//  5. A0 is preserved. The v1 decision is still the enforced field: toV1() of a contract built from an A0 decision is
//     that decision, byte for byte (dual-write consistency). taskWritesAllowed() is unchanged and refuses a v2 object
//     placed in policy.authority (fail closed) until the SQL guard for v2 exists (A1.3).
//
// A1.1 adds this module with NO callers in production paths. Nothing is stored, deployed or activated.
import {AUTHORITY_VERSION as V1,protectablePath} from './luna-mode.mjs';
import {REGISTRY_VERSION,director as registryDirector,capability as registryCapability,check} from './capability-registry.mjs';

export const CONTRACT_VERSION=2;
export const MODES=Object.freeze(['code_change','maintenance','read_only','conversation']);
const WRITE_MODES=Object.freeze(['code_change','maintenance']);
export const BASES=Object.freeze(['owner_message','director_route','routine','ci_initiative','luna_finding','owner_draft']);
// Bases that can never carry write authority.
const READ_BASES=Object.freeze(['luna_finding','owner_draft']);
// The engine capabilities a write mission holds, in a fixed order (a subset when the registry has fewer).
const WRITE_SET=Object.freeze(['plan','read_repo','write_branch','run_tests','draft_pr']);
const KEYS=Object.freeze(['v','registry','director','project','repository','mode','writes','capabilities','provenance',
 'protectedPaths','boundaries','finding']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
function fail(code){const e=new Error(code);e.code=code;throw e}
const isObject=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const sameKeys=(o,keys)=>isObject(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));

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
// The deterministic validator. Never throws; returns the first reason a contract is refused.
export function validateContract(c){
 const no=reason=>Object.freeze({valid:false,reason});
 if(!isObject(c))return no('contract_not_object');
 if(Object.keys(c).some(k=>!KEYS.includes(k)))return no('contract_unknown_field');
 if(c.v!==CONTRACT_VERSION)return no('contract_version');
 if(c.registry!==REGISTRY_VERSION)return no('contract_registry_version');
 const d=registryDirector(c.director);
 if(!d)return no('director_unknown');
 if(!d.project)return no('director_without_project');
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
 if(c.mode==='read_only'&&effects.some(e=>e!=='read'))return no('read_only_with_non_read_capability');
 if(c.writes&&!effects.includes('write'))return no('writes_without_write_capability');
 if(!c.writes&&effects.some(e=>e==='write'||e==='execute'))return no('write_capability_without_writes');
 if(!Array.isArray(c.protectedPaths)||c.protectedPaths.length>16||
  new Set(c.protectedPaths).size!==c.protectedPaths.length||!c.protectedPaths.every(protectablePath))
  return no('protected_paths_invalid');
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
// The granted capabilities: computed, never requested. A read-only investigation holds only the read capabilities it
// needs (the repository, and the diagnostics the owner asked for); a write mission holds the engine set.
function grantFor(d,{mode,writes},diagnostics){
 if(writes)return WRITE_SET.filter(id=>d.capabilities.includes(id)&&check(d.id,id).allowed);
 if(mode!=='read_only')return [];
 const wanted=['read_repo',...diagnostics.map(kind=>'diagnostics.'+kind)];
 for(const id of wanted)if(!check(d.id,id).allowed)fail('capability_denied:'+id);
 return wanted;
}
// Lift an A0 decision into a v2 contract. `decision` is ownerAuthority()'s result (or a stored v1 authority);
// `directorId` and `provenance` come from the server's authenticated context; `diagnostics` are the kinds the
// deterministic diagnosticKinds() found in the owner's message. Throws a coded Error on anything unexpected.
export function buildContract(decision,{directorId,provenance,diagnostics=[],maxFiles}={}){
 if(!validV1(decision))fail('decision_invalid');
 const d=registryDirector(directorId);
 if(!d)fail('director_unknown');
 if(!d.project)fail('director_without_project');
 if(!Array.isArray(diagnostics)||diagnostics.some(k=>typeof k!=='string'))fail('diagnostics_invalid');
 const contract={v:CONTRACT_VERSION,registry:REGISTRY_VERSION,director:d.id,project:d.project.id,
  repository:d.project.repository,mode:decision.mode,writes:decision.writes,
  capabilities:grantFor(d,decision,[...new Set(diagnostics)]),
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
// Retry and redo carry their parent's contract verbatim; they never rebuild it.
export function inheritContract(parent){
 const verdict=validateContract(parent);
 if(!verdict.valid)fail(verdict.reason);
 return deepFreeze(structuredClone(parent));
}
export function sameContract(a,b){return canonical(a)===canonical(b)}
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
