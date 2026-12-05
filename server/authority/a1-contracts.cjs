/* Shared Autonomy A1.4 — Director integration of the Authority Contract v2.
 *
 * The owner-message writers (Luna and Joey, through direct chat and Matt's delegation, and Luna's read-only
 * investigations) store the v2 contract beside the unchanged A0 decision (dual-write), and a contract mission becomes
 * executable only through the A1.3 database flow:
 *   1. insert the mission as a DRAFT carrying policy.authority (v1, still the enforced field) and policy.contract;
 *   2. verifyBinding(): the stored row, read back by the server, against the authenticated owner and the exact request
 *      id of this owner message (never a request body, a spec or model output);
 *   3. paperworld_execution_contract_attest_v2(mission, owner): the database binds the attestation to the contract,
 *      owner, goal, thread, project and source request (A1.3.1);
 *   4. only then plan and queue (the SQL guard refuses any executable status or execution scope before step 3).
 *
 * Off by default (PAPERWORLD_A1_CONTRACTS=on enables it). Off, every writer behaves exactly as before A1.4.
 * Pure helpers plus one RPC; no model call, no new paid call.
 */
'use strict';
const crypto=require('node:crypto');
const {ownerAuthority}=require('../../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const {readIntent,narrowDecision,narrowToInvestigation,confirmationIntent}=
 require('../../supabase/functions/paperworld-task-dispatch/intent.mjs');
const {dualWrite,verifyBinding}=require('../../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');

const contractsEnabled=(env=process.env)=>env.PAPERWORLD_A1_CONTRACTS==='on';
// Contextual confirmation needs contracts (its result is a contract mission) and its own reviewed table.
const confirmationsEnabled=(env=process.env)=>contractsEnabled(env)&&env.PAPERWORLD_A1_CONFIRMATIONS==='on';
// The model reader of A1.2 (semantic intent) stays OFF until its acceptance tests pass; A1.4 never enables it.
const SEMANTIC_ACTIVATION=false;

function code(name){const e=new Error(name);e.code=name;return e}

// The decision a writer stores, and the intent it is bound to. Deterministic only: the A0 decision of the owner's
// CURRENT message, narrowed by the deterministic intent (project discovery never writes: the Reflections benchmark).
// A confirmed proposal supplies its stored decision instead (see owner-proposals.cjs); it is never re-read from text.
function ownerDecision({request,directorId,requestId,routed=false,confirmation=null}){
 if(confirmation){
  const intent=confirmationIntent(confirmation.decision,{directorId,requestId});
  return Object.freeze({decision:confirmation.decision,intent,narrowed:false});
 }
 const decision=ownerAuthority(request,{directorId,routed});
 const intent=readIntent(request,{directorId,requestId});
 const narrowed=narrowDecision(decision,intent);
 return Object.freeze({decision:narrowed,intent,narrowed:narrowed!==decision});
}
// The mode a caller should follow before any model turn (no planning turn for a discovery request).
function effectiveMode(request,{directorId,requestId,routed=false}={}){
 return ownerDecision({request,directorId,requestId,routed}).decision.mode;
}
// Lift the stored decision into {authority, contract}. `decision` may carry a finding (Luna's maintenance claim): it is
// a description of the reported fault, never a permission, and the v1 field keeps it unchanged.
function ownerContract({decision,intent,directorId,ownerId,requestId}){
 return dualWrite(decision,{directorId,provenance:{basis:decision.basis,ref:{requestId}},
  subject:{owner:ownerId,mission:requestId},intent});
}
// A maintenance check that ends as a read-only investigation stores the narrowed decision of the same request.
function investigationDecision({request,directorId,requestId}){
 const decision=ownerAuthority(request,{directorId});
 const intent=readIntent(request,{directorId,requestId});
 if(decision.mode==='read_only'&&!decision.writes)return {decision,intent};
 // project discovery first (it never writes), then a maintenance check whose planner named no fault
 const narrowed=narrowDecision(decision,intent);
 if(narrowed.mode==='read_only'&&!narrowed.writes)return {decision:narrowed,intent};
 if(decision.mode==='maintenance')return {decision:narrowToInvestigation(decision,intent),intent};
 throw code('investigation_decision_invalid');
}
// The binding records the server itself holds: the row it read back and the authenticated request.
function bindingFor(row,{ownerId,directorId,requestId,projectId}){
 return {mission:{id:row?.id,owner:row?.owner_id,root:row?.id,director:directorId,project:projectId},
  source:{kind:'owner_request',requestId,owner:ownerId,director:directorId,authenticated:true}};
}
// The exact stored authorization of a row: with contracts, the stored v1 decision (its finding is a description of the
// reported fault, never a permission), the v2 contract and the confirmation record must equal what this request
// computes; without contracts, a row must carry none of them.
function sameStoredContract(policy,expected){
 if(!expected)return !policy?.contract&&!policy?.confirmation;
 const strip=a=>{if(!a||typeof a!=='object')return a;const {finding,...rest}=a;return rest};
 const eq=(a,b)=>JSON.stringify(canonical(a??null))===JSON.stringify(canonical(b??null));
 return !!policy?.contract&&eq(policy.contract,expected.contract)&&eq(strip(policy.authority),strip(expected.authority))&&
  (!('confirmation' in expected)||eq(policy.confirmation,expected.confirmation));
}
// Steps 2 and 3 of the flow. Throws on any refusal: the mission then stays an inert draft.
async function authorize({query,row,contract,ownerId,directorId,requestId,projectId}){
 if(row?.id!==requestId||row.owner_id!==ownerId||row.project_id!==projectId)throw code('contract_row_mismatch');
 const stored=row.policy?.contract;
 if(!stored)throw code('contract_missing');
 if(contract&&JSON.stringify(canonical(stored))!==JSON.stringify(canonical(contract)))throw code('contract_row_mismatch');
 // A confirmed mission is the consumed proposal, read back by the server: this request consumed it, and the goal and
 // decision are the proposal's own (the database trigger enforces the same independently).
 const confirmation=row.policy?.confirmation;
 if(confirmation){
  const rows=await query('paperworld_owner_proposals_v1?id=eq.'+confirmation.proposalId+'&owner_id=eq.'+ownerId+
   '&status=eq.consumed&consumed_request_id=eq.'+requestId+'&select=id,source_request_id,director_id,decision,goal&limit=1');
  const p=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  const {finding,...decision}=row.policy.authority||{};
  if(!p||p.source_request_id!==confirmation.sourceRequestId||p.director_id!==directorId||p.goal!==row.goal||
   JSON.stringify(canonical(p.decision))!==JSON.stringify(canonical(decision))||
   confirmation.goalSha256!==crypto.createHash('sha256').update(p.goal,'utf8').digest('hex'))
   throw code('contract_confirmation_mismatch');
 }
 const bound=verifyBinding(stored,bindingFor(row,{ownerId,directorId,requestId,projectId}));
 if(!bound.bound)throw code('contract_'+bound.reason);
 const verdict=await query('rpc/paperworld_execution_contract_attest_v2','POST',{p_mission:requestId,p_owner:ownerId});
 if(verdict!=='server_owner_session'&&verdict!=='already_attested')throw code('contract_attestation_refused');
 return verdict;
}
function canonical(v){
 if(Array.isArray(v))return v.map(canonical);
 if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));
 return v;
}
module.exports=Object.freeze({contractsEnabled,confirmationsEnabled,SEMANTIC_ACTIVATION,ownerDecision,effectiveMode,
 ownerContract,investigationDecision,bindingFor,authorize,sameStoredContract});
