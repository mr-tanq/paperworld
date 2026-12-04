'use strict';
/* Luna Intelligence Stage 3 (L17) — the reviewed per-Director Skill Evolution registry.
 *
 * The V2 Skill Evolution pipeline (Signal Analyzer, Proposal Engine, Proposal Submission, Evaluation Framework,
 * Version Monitor, rollback, Skill Passport) was a Crow-only pilot: the pilot list, feedback reasons, reason ->
 * skill hypotheses, surfaces, labels and the active-version provider were hard-coded for Crow. This registry holds
 * them PER DIRECTOR. It is code, reviewed in a PR: never data from a database, a model or the owner's text.
 *
 *   studio-director (Crow)   exactly the V2 constants, unchanged. Same evidence source (paperworld_skill_run_facts_v1),
 *                            same surfaces, same switches (PAPERWORLD_SKILL_PROPOSALS + the database's global
 *                            proposals_enabled). Nothing about Crow changes.
 *   listening-director (Luna) her own reasons (v9 taxonomy), hypotheses for her three skills, labels, surfaces and
 *                            an evidence ADAPTER (server/luna/luna-evidence.cjs) over the v10 view
 *                            paperworld_luna_evolution_facts_v1. Independent switches, all OFF by default:
 *                              PAPERWORLD_LUNA_EVOLUTION=on       the read-only evolution view for Luna;
 *                              + PAPERWORLD_SKILL_PROPOSALS=on    the existing proposal route;
 *                              + database: global proposals_enabled AND the per-Director row
 *                                paperworld_skill_evolution_directors_v1('listening-director').proposals_enabled.
 *                            They are independent of PAPERWORLD_LUNA_SKILLS (prompts) and PAPERWORLD_LUNA_OUTCOMES
 *                            (recording). The global rollback PAPERWORLD_SKILLS_ENGINE=off turns Luna's evolution off.
 *   Dave and Mike (private)  never: a private Director cannot be registered (the registry refuses to build).
 *   every other Director     not registered: "not in pilot".
 * Blind A/B for Luna is NOT registered (abAllowed:false): any future A/B needs the owner's separate approval of its
 * exact eight-call budget, and the database refuses it too (SQL v10).
 * No AI, no network, no clock. */
const {REASONS:CROW_REASONS,REASON_HYPOTHESES:CROW_HYPOTHESES,PREFERENCE_SENSITIVE:CROW_PREFERENCE,CROW_PROFILE}=require('./signal-analyzer.cjs');
const {DIRECTORS,PRIVATE_PROJECTS,REGISTRY}=require('./skill-registry.cjs');
const LUNA='listening-director',CROW='studio-director';
// Luna's explicit feedback reasons: exactly the v9 database taxonomy (paperworld_skill_feedback_reason_guard).
const LUNA_REASONS=Object.freeze(['unclear_task','wrong_scope','missed_problem','unverified_claim','insufficient_evidence',
 'repeated_idea','not_useful','other']);
// Which reason each of Luna's skills COULD plausibly explain (a hypothesis, never proof). Each skill's segments:
//  investigation-diagnosis  scope / evidence / diagnosis / report
//  developer-task-planning  one-task / root-cause / acceptance / scope-discipline
//  product-improvement      user-moment / smallest-step / grounded / novelty
const LUNA_HYPOTHESES=Object.freeze({
 'investigation-diagnosis':Object.freeze(['wrong_scope','missed_problem','unverified_claim','insufficient_evidence']),
 'developer-task-planning':Object.freeze(['unclear_task','wrong_scope','unverified_claim']),
 'product-improvement':Object.freeze(['unverified_claim','repeated_idea','not_useful'])});
// "Not useful" may be the owner's taste or priorities: counted and shown, never a candidate on its own.
const LUNA_PREFERENCE=Object.freeze(['not_useful']);
// "Repeated idea" may mean Luna did not KNOW the earlier ideas (missing project knowledge / memory), not that her
// novelty method is weak: counted and shown, never a candidate on its own.
const LUNA_KNOWLEDGE=Object.freeze(['repeated_idea']);
// Luna's own production turns that can be evidence. Delegation is Matt's summary (result_author 'matt'): never.
// Only the production surfaces whose turn carries a Luna skill: ordinary chat selects none (no explicit task) and
// the delegation result is Matt's summary. Evidence and proposals are about these three alone.
const LUNA_SURFACES=Object.freeze(['daily-idea','task-planning','investigation']);
const LUNA_LABELS=Object.freeze({unclear_task:'Ασαφής εργασία',wrong_scope:'Λάθος εύρος',missed_problem:'Έχασε το πρόβλημα',
 unverified_claim:'Ανεπιβεβαίωτος ισχυρισμός',insufficient_evidence:'Ανεπαρκή τεκμήρια',repeated_idea:'Επαναλαμβανόμενη ιδέα',
 not_useful:'Δεν ήταν χρήσιμο',other:'Άλλο'});
const CROW_LABELS=Object.freeze({ignored_brief:'Δεν ακολούθησε το brief',weak_lyrics:'Αδύναμοι στίχοι',incomplete_package:'Μη πλήρες πακέτο',
 too_long:'Πολύ μεγάλο',wrong_style:'Λάθος ύφος/ήχος',other:'Άλλο'});
const on=(env,k)=>String(env?.[k]||'').toLowerCase()==='on';
const engineOff=env=>String(env?.PAPERWORLD_SKILLS_ENGINE||'').toLowerCase()==='off';
function fail(code){const e=new Error(code);e.code=code;throw e}
// Every entry is checked once, at load: a malformed registry is a startup error, never a silent pilot.
function build(entries){
 const out={};
 for(const p of entries){
  if(!Object.hasOwn(DIRECTORS,p.directorId))fail('unknown_director:'+p.directorId);
  if(PRIVATE_PROJECTS.includes(DIRECTORS[p.directorId]))fail('private_director:'+p.directorId);
  for(const [skill,reasons] of Object.entries(p.hypotheses)){
   if(!Object.values(REGISTRY.director(p.directorId).surfaces).some(list=>list.includes(skill)))fail('skill_not_assigned:'+skill);
   if(reasons.some(r=>!p.reasons.includes(r)||r==='other'))fail('bad_hypothesis:'+skill);
  }
  for(const r of [...p.preferenceSensitive,...p.knowledgeSensitive])if(!p.reasons.includes(r)||r==='other')fail('bad_sensitive:'+r);
  for(const r of p.reasons)if(typeof p.labels[r]!=='string')fail('missing_label:'+r);
  for(const s of p.proposalSurfaces)if(!p.surfaces.includes(s))fail('bad_proposal_surface:'+s);
  out[p.directorId]=Object.freeze(p);
 }
 return Object.freeze(out);
}
const PROFILES=build([
 Object.freeze({...CROW_PROFILE,id:'crow',reasons:CROW_REASONS,hypotheses:CROW_HYPOTHESES,preferenceSensitive:CROW_PREFERENCE,
  labels:CROW_LABELS,proposalSurfaces:Object.freeze(['chat','delegation','thursday-song']),evidence:'skill_run_facts',
  directorGate:false,abAllowed:true,
  // The read-only view has always been on for Crow; proposals keep their two V2 switches (env + global DB flag).
  viewEnabled:()=>true,proposalsEnabled:env=>on(env,'PAPERWORLD_SKILL_PROPOSALS')}),
 Object.freeze({directorId:LUNA,id:'luna',reasons:LUNA_REASONS,hypotheses:LUNA_HYPOTHESES,preferenceSensitive:LUNA_PREFERENCE,
  knowledgeSensitive:LUNA_KNOWLEDGE,surfaces:LUNA_SURFACES,labels:LUNA_LABELS,proposalSurfaces:LUNA_SURFACES,evidence:'luna_outcomes',
  directorGate:true,abAllowed:false,
  viewEnabled:env=>on(env,'PAPERWORLD_LUNA_EVOLUTION')&&!engineOff(env),
  proposalsEnabled:env=>on(env,'PAPERWORLD_LUNA_EVOLUTION')&&!engineOff(env)&&on(env,'PAPERWORLD_SKILL_PROPOSALS')})]);
const profileFor=id=>typeof id==='string'&&Object.hasOwn(PROFILES,id)?PROFILES[id]:null;
// Why a Director has no evolution view (null = it has one).
function viewBlocker(id,env=process.env){
 if(!Object.hasOwn(DIRECTORS,id))return 'unknown_director';
 if(PRIVATE_PROJECTS.includes(DIRECTORS[id]))return 'private_excluded';
 const p=profileFor(id);if(!p)return 'not_in_v2_pilot';
 if(!p.viewEnabled(env))return p.id==='luna'?'luna_evolution_off':'evolution_off';
 return null;
}
module.exports=Object.freeze({PROFILES,profileFor,viewBlocker,LUNA_REASONS,LUNA_HYPOTHESES,LUNA_PREFERENCE,LUNA_KNOWLEDGE,LUNA_SURFACES,
 LUNA_LABELS,CROW_LABELS,LUNA,CROW});
