'use strict';
/* Luna Intelligence Stage 3 (L17) — the Luna evidence adapter for the EXISTING Signal Analyzer.
 *
 * Input: rows of public.paperworld_luna_evolution_facts_v1 (SQL v10; L15/L16 outcome records, owner token / RLS).
 * Output: rows in the analyzer's run shape, plus what was left out and why, and the side facts (validator verdicts,
 * verified correctness, tentative hints) that are REPORTED but never counted as quality.
 *
 * What counts, and what never does:
 *  - technical success, validator findings, verified correctness and owner satisfaction stay SEPARATE facts;
 *  - a RATING is only explicit owner feedback (source 'owner') on Luna's OWN result (result_author 'director'):
 *    owner_verdict useful | needs_work, with Luna's reasons. Silence is not a rating;
 *  - 'no_violation_found' from a validator is never a quality pass (it only means a rule was not seen broken);
 *  - a validator 'fail' is a lexical finding: reported as an exception, never a proven skill weakness and never
 *    turned into needs_work;
 *  - tentative conversational hints (approve / correct / reject / prefer) are never a rating, never owner
 *    satisfaction and never evolution evidence (NATURAL_FEEDBACK below);
 *  - Matt-authored summaries of Luna's delegated reports are excluded (summary satisfaction is about Matt);
 *  - the investigation SCOPE turn is an intermediate step of the same job as the REVIEW turn: only the review is
 *    a result the owner judges;
 *  - a result linked to more than one run is ambiguous: excluded (fail closed);
 *  - runs carrying an operational or not-Luna exception (Developer, tests, budget, Matt, owner cancel) are
 *    excluded: such failures are never attributed to Luna automatically;
 *  - file references read by a validator do not prove semantic correctness: verified_correctness is reported as
 *    it is stored ('not_checked' unless a separate verifier set it) and never derived here.
 * Every remaining eligibility rule (succeeded, engine on, linked, usage recorded, request key, one served model,
 * skill from its SKILL.md, active version, thresholds) is the analyzer's own, unchanged.
 * No AI, no network, no clock, no writes. */
const {LUNA}=require('../skills/evolution-registry.cjs');
const FIELDS='run_id,director_id,surface,turn_kind,result_author,engine,started_at,effective_status,usage_status,usage_reconciliation,'+
 'skills,fallbacks,result_link_status,run_purpose,brief_fingerprint,request_key_sha256,requested_model,models,verified_correctness,'+
 'owner_verdict,owner_reasons,feedback_source,result_shared,validator_fail,validator_inconclusive,validator_no_violation_found,'+
 'exception_layers,tentative_hints';
// The turn that is the owner-facing result of each Luna surface (one per independent request).
// Ordinary chat is not here: production chat selects no Luna skill, so its replies are never skill evidence
// (excluded as noSkillSurface; the owner may still rate them, which is recorded as owner satisfaction only).
const RESULT_TURN=Object.freeze({'daily-idea':'idea','task-planning':'task_spec',investigation:'investigation_review'});
const NO_SKILL_SURFACES=Object.freeze(['chat']);
// Exception layers that mean "not a Luna result to learn from" (never a Luna weakness).
const NOT_LEARNABLE=Object.freeze({operational:'operationalFailure',not_luna:'notLunaFailure'});
const ADAPTER_EXCLUSIONS=Object.freeze(['notLuna','mattSummary','intermediateTurn','noSkillSurface','unknownTurn','ambiguousResultLink',
 'operationalFailure','notLunaFailure','noLunaSkill']);
// Natural (conversational) feedback is NOT used for evolution. Stage 2 binds a hint to the reply it follows by
// message identity and order, but the hint's MEANING is a conservative lexical guess about a free-form message
// ("ok", "yes" may answer a question rather than judge the reply): that is not proven linkage to a quality
// judgement. Until a reviewed step proves it, hints are counted and shown only.
const NATURAL_FEEDBACK=Object.freeze({usedForEvolution:false,reason:'semantic_linkage_not_proven'});
const num=v=>Number.isSafeInteger(v)&&v>=0?v:0;
/* adapt(rows) -> {rows, excluded, side}
 * rows: analyzer rows. excluded: adapter reasons (a run is counted once, by its first reason).
 * side: separate, never-blended facts for reporting. */
function adapt(input){
 const excluded=Object.fromEntries(ADAPTER_EXCLUSIONS.map(k=>[k,0]));
 const side={validator:{fail:0,inconclusive:0,noViolationFound:0,runsWithFail:0},
  verified:{},tentativeHints:0,summarySatisfactionExcluded:0,explicitRatings:0,coverage:{}};
 const out=[],seen=new Set();
 for(const r of Array.isArray(input)?input:[]){
  if(!r||typeof r!=='object'||typeof r.run_id!=='string'||seen.has(r.run_id))continue;
  seen.add(r.run_id);
  // Side facts are reported for every Luna run, whatever happens to it below.
  if(r.director_id!==LUNA){excluded.notLuna++;continue}
  const vf=num(r.validator_fail);side.validator.fail+=vf;side.validator.inconclusive+=num(r.validator_inconclusive);
  side.validator.noViolationFound+=num(r.validator_no_violation_found);if(vf)side.validator.runsWithFail++;
  const vc=typeof r.verified_correctness==='string'?r.verified_correctness:'not_checked';side.verified[vc]=(side.verified[vc]||0)+1;
  side.tentativeHints+=num(r.tentative_hints);
  // Matt's summary: the view never carries its verdict as Luna's (owner_verdict is NULL); that the owner rated it
  // is visible only as feedback_source, and is counted apart as summary satisfaction.
  if(r.result_author!=='director'){excluded.mattSummary++;if(r.feedback_source==='owner')side.summarySatisfactionExcluded++;continue}
  if(r.turn_kind==='investigation_scope'){excluded.intermediateTurn++;continue}
  if(NO_SKILL_SURFACES.includes(r.surface)){excluded.noSkillSurface++;continue}
  if(!Object.hasOwn(RESULT_TURN,r.surface)||RESULT_TURN[r.surface]!==r.turn_kind){excluded.unknownTurn++;continue}
  if(num(r.result_shared)>0){excluded.ambiguousResultLink++;continue}
  const layers=Array.isArray(r.exception_layers)?r.exception_layers:[];
  const blocked=Object.keys(NOT_LEARNABLE).find(l=>layers.includes(l));
  if(blocked){excluded[NOT_LEARNABLE[blocked]]++;continue}
  // Luna's manifest marks her skills source 'luna' (loaded from their SKILL.md by the Luna selector).
  const skills=(Array.isArray(r.skills)?r.skills:[]).filter(s=>s&&typeof s==='object').map(s=>({name:s.name,version:s.version,
   contentSha256:s.contentSha256,source:s.source==='luna'?'skill':String(s.source||'unknown')}));
  if(!skills.length){excluded.noLunaSkill++;continue}
  // A rating: explicit owner feedback on Luna's own result, nothing else.
  const explicit=r.feedback_source==='owner'&&(r.owner_verdict==='useful'||r.owner_verdict==='needs_work');
  if(explicit)side.explicitRatings++;
  // Coverage, per skill, kept in two separate columns that are never added together:
  //  objective  - a trusted verifier set verified_correctness ('verified' | 'not_verified'); validators never do;
  //  subjective - an explicit owner rating.
  for(const name of new Set(skills.map(x=>x.name))){
   const c=side.coverage[name]||(side.coverage[name]={eligible:0,objective:{checked:0,verified:0,notVerified:0},subjective:{rated:0}});
   c.eligible++;
   if(r.verified_correctness==='verified'||r.verified_correctness==='not_verified'){c.objective.checked++;
    c.objective[r.verified_correctness==='verified'?'verified':'notVerified']++}
   if(explicit)c.subjective.rated++;
  }
  out.push({run_id:r.run_id,director_id:r.director_id,surface:r.surface,engine:r.engine,started_at:r.started_at,
   effective_status:r.effective_status,usage_status:r.usage_status,usage_reconciliation:r.usage_reconciliation,skills,
   fallbacks:Array.isArray(r.fallbacks)?r.fallbacks:null,result_link_status:r.result_link_status,run_purpose:r.run_purpose,
   brief_fingerprint:r.brief_fingerprint,request_key_sha256:r.request_key_sha256,requested_model:r.requested_model,models:r.models,
   latest_verdict:explicit?r.owner_verdict:null,latest_reasons:explicit&&Array.isArray(r.owner_reasons)?r.owner_reasons:[]});
 }
 return {rows:out,excluded,side};
}
/* classify(analysis, profile) -> per reason: the layer it most likely belongs to.
 *  skill_weakness     a candidate reason (all thresholds, attributed to this skill alone, distinct briefs);
 *  owner_preference   a preference-sensitive reason ('not_useful');
 *  missing_knowledge  a knowledge-sensitive reason ('repeated_idea');
 *  one_off            fewer than the pattern minimum: isolated bad results;
 *  unknown            recurring but not attributable (shared, unexplained, 'other', too few briefs ...).
 * Operational failures never reach a reason: they are excluded runs (see adapt). */
function classify(a,profile){
 const T=require('../skills/signal-analyzer.cjs').THRESHOLDS;
 const out={};
 for(const [reason,c] of Object.entries(a?.reasonCounts||{})){
  let cat='unknown';
  if((a.candidateReasons||[]).includes(reason))cat='skill_weakness';
  else if(profile.preferenceSensitive.includes(reason))cat='owner_preference';
  else if(profile.knowledgeSensitive.includes(reason))cat='missing_knowledge';
  else if(num(c.needsWork)<T.minPatternRequests)cat='one_off';
  out[reason]=cat;
 }
 return out;
}
/* report({adapted, analyses, profile}) -> exception-based reporting for the Passport / Town Hall.
 * Only what deserves attention is listed; nothing is sent, published or proposed. Codes and counts only. */
function report({adapted,analyses=[],profile}){
 const items=[];
 const add=(code,extra={})=>items.push(Object.freeze({code,...extra}));
 for(const a of analyses){
  const cats=classify(a,profile);
  if(a.outcome==='candidate')add('possible_skill_weakness',{skill:a.skill_name,surface:a.surface,reasons:[...a.candidateReasons]});
  for(const [reason,cat] of Object.entries(cats)){
   const c=a.reasonCounts[reason];
   if(cat==='owner_preference'&&c.needsWork>=2)add('possible_owner_preference',{skill:a.skill_name,surface:a.surface,reason,count:c.needsWork});
   if(cat==='missing_knowledge'&&c.needsWork>=2)add('possible_missing_knowledge',{skill:a.skill_name,surface:a.surface,reason,count:c.needsWork});
  }
 }
 const e=adapted.excluded,s=adapted.side;
 if(e.operationalFailure)add('operational_failures',{count:e.operationalFailure});
 if(e.notLunaFailure)add('not_luna_failures',{count:e.notLunaFailure});
 if(e.ambiguousResultLink)add('ambiguous_result_links',{count:e.ambiguousResultLink});
 if(s.validator.runsWithFail)add('validator_findings',{runs:s.validator.runsWithFail,note:'lexical_not_proven'});
 return Object.freeze({items:Object.freeze(items),notifications:false,published:false});
}
/* collection(analyses) -> per skill: the most advanced comparable group's progress toward the thresholds (no
 * request to rate every answer: the bar is 10 explicit ratings and at least half of the independent requests). */
const OBJECTIVE_BASIS=Object.freeze({counts:'reported_only',thresholdsUse:'explicit_owner_ratings',
 note:'objective_outcomes_never_lower_or_replace_thresholds; lexical_validators_are_not_outcomes'});
function collection(analyses,skills,coverage={}){
 return Object.freeze(skills.map(name=>{
  const cv=coverage[name]||{eligible:0,objective:{checked:0,verified:0,notVerified:0},subjective:{rated:0}};
  const list=analyses.filter(a=>a.skill_name===name);
  const best=list.slice().sort((x,y)=>y.independentRequests-x.independentRequests||y.rated-x.rated)[0]||null;
  return Object.freeze({skill:name,groups:list.length,
   coverage:Object.freeze({eligible:cv.eligible,objective:Object.freeze({...cv.objective}),subjective:Object.freeze({...cv.subjective}),basis:OBJECTIVE_BASIS}),
   best:best?{model:best.model,surface:best.surface,active:best.active,
   independentRequests:best.independentRequests,rated:best.rated,distinctWeeks:best.distinctWeeks,outcome:best.outcome,missing:best.missing}:null});
 }));
}
module.exports=Object.freeze({adapt,classify,report,collection,FIELDS,RESULT_TURN,NO_SKILL_SURFACES,ADAPTER_EXCLUSIONS,NATURAL_FEEDBACK,OBJECTIVE_BASIS});
