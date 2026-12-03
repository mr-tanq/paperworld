'use strict';
/* Paperworld Skills Engine V2, PR 2 — Signal Analyzer (pure, deterministic, no AI).
 * Input: rows of public.paperworld_skill_run_facts_v1 (production runs only,
 * one row per run, with its skills manifest), as the owner's own token sees
 * them; plus the ACTIVE skill versions (from our loader) and `now`.
 * Output: one analysis per Director x skill x version x content sha x SERVED
 * model x surface — incompatible runs are never mixed — with the collection
 * progress and an outcome:
 *   insufficient_evidence  thresholds not met yet (the normal state for weeks);
 *   no_change_needed       enough evidence, no recurring problem;
 *   unknown_attribution    a recurring problem that this skill alone cannot be
 *                          shown to cause (shared with other skills, only
 *                          "other", possibly an owner preference, one brief
 *                          repeated, unknown briefs, not the active version ...);
 *   candidate              a recurring reason attributable to this skill alone
 *                          across several distinct briefs, on the ACTIVE version
 *                          after at least 7 days. Evidence only: NOT a proposal.
 * proposalGate() adds the rules before any proposal could ever be drafted:
 * active version, 7 days, 4-week cooldown after a rejection, one per week.
 * Rules (approved V2 plan + owner requirements):
 *  - eligible learning data only: succeeded, skills engine on, no legacy
 *    fallback, the skill loaded from its SKILL.md, the result linked to the real
 *    stored message, usage recorded and not mismatched, a request key, one
 *    known served model equal to the requested one. Everything else is counted
 *    by reason in `excluded`, never guessed;
 *  - experience = independent requests (request_key_sha256): retries count
 *    once, rated by their latest rated run;
 *  - thresholds: 20 independent requests, 10 rated, >=50% rated (exact
 *    fraction), 2 weeks; a pattern needs >=4 requests and >=30% of the rated;
 *  - reason -> skill is a HYPOTHESIS (REASON_HYPOTHESES), not proof; a reason
 *    several of the run's skills could explain is "shared", never attributed;
 *  - "other" never implies anything; "wrong_style" may be an owner preference
 *    and never makes a candidate on its own;
 *  - private notes are never read (the input has no note column);
 *  - Dave and Mike (private projects) are never analysed.
 * Nothing here reads the network, writes a table or calls a model. */
const ANALYZER_VERSION='v2.2';
const DAY=86400000;
const THRESHOLDS=Object.freeze({minIndependentRequests:20,minRated:10,minRatedShare:0.5,minWeeks:2,
 minPatternRequests:4,minPatternShare:0.30,minPatternBriefs:3,problemShare:0.25,
 minActiveDays:7,cooldownDays:28,timeZone:'Europe/Amsterdam'});
const REASONS=Object.freeze(['ignored_brief','wrong_style','weak_lyrics','incomplete_package','too_long','other']);
// Which feedback reasons a skill COULD plausibly explain. A hypothesis only.
// Skills not listed explain nothing (every reason stays unattributed).
const REASON_HYPOTHESES=Object.freeze({
 songwriting:Object.freeze(['ignored_brief','weak_lyrics','too_long','incomplete_package']),
 'suno-prompting':Object.freeze(['ignored_brief','wrong_style','incomplete_package'])});
// Reasons that may express the owner's taste rather than a skill weakness:
// counted and shown, never enough on their own for a candidate.
const PREFERENCE_SENSITIVE=Object.freeze(['wrong_style']);
const PRIVATE_DIRECTORS=Object.freeze(['wellbeing-director','markets-director']);
const EXCLUSIONS=Object.freeze(['badRow','privateDirector','evaluationRun','failed','stale','running','engineOff','legacyFallback',
 'resultNotLinked','usageMismatch','usageIncomplete','noRequestKey','unknownModel','mixedModels','modelMismatch','legacySkill','unknownVersion']);
const DIRECTOR=/^[a-z]+-director$/,NAME=/^[a-z0-9]+(?:-[a-z0-9]+)*$/,VERSION=/^\d+\.\d+(?:\.\d+)?$/,SHA=/^[0-9a-f]{64}$/,
 MODEL=/^[A-Za-z0-9._:/-]{1,120}$/,SURFACES=['chat','delegation','thursday-song','daily-idea','weekly-shop'];
// L17: the per-Director evolution profile. Crow's is built from the constants above (unchanged behaviour); other
// Directors' profiles come from the reviewed registry (server/skills/evolution-registry.cjs).
// knowledgeSensitive: reasons that may mean MISSING PROJECT KNOWLEDGE rather than a skill weakness (never a
// candidate on their own). Crow has none.
const CROW_PROFILE=Object.freeze({directorId:'studio-director',reasons:REASONS,hypotheses:REASON_HYPOTHESES,
 preferenceSensitive:PREFERENCE_SENSITIVE,knowledgeSensitive:Object.freeze([]),surfaces:Object.freeze([...SURFACES])});
const hypIn=(H,skill,reason)=>Object.hasOwn(H,skill)&&H[skill].includes(reason);
// Local calendar date (YYYY-MM-DD) and Monday of the local week of an instant.
function localDate(t,timeZone=THRESHOLDS.timeZone){
 return new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
}
function weekOf(iso,timeZone=THRESHOLDS.timeZone){
 const t=Date.parse(iso);if(!Number.isFinite(t))return null;
 const d=new Date(localDate(t,timeZone)+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));
 return d.toISOString().slice(0,10);
}
const share=(n,d)=>d?n/d:0;
// Exact "n/d >= p" for the thresholds (no rounding, no float drift for p=0.5/0.3).
const atLeast=(n,d,p)=>d>0&&n*100>=Math.round(p*100)*d;
// Run-level reasons a production run is not eligible learning data (all that apply).
function runExclusions(r){
 const out=[];
 if(r.effective_status==='failed')out.push('failed');
 else if(r.effective_status==='stale')out.push('stale');
 else if(r.effective_status!=='succeeded')out.push('running');
 if(r.engine!=='on')out.push('engineOff');
 if(!Array.isArray(r.fallbacks)||r.fallbacks.length)out.push('legacyFallback');
 if(r.result_link_status!=='linked')out.push('resultNotLinked');
 if(r.usage_reconciliation==='mismatch')out.push('usageMismatch');
 if(r.usage_status!=='recorded')out.push('usageIncomplete');
 if(!SHA.test(r.request_key_sha256||''))out.push('noRequestKey');
 const served=Array.isArray(r.models)?[...new Set(r.models.filter(m=>typeof m==='string'))]:[];
 if(!served.length||!served.every(m=>MODEL.test(m)))out.push('unknownModel');
 else if(served.length>1)out.push('mixedModels');
 else if(r.requested_model!=null&&r.requested_model!==served[0])out.push('modelMismatch');
 return {reasons:out,model:served.length===1?served[0]:null};
}
function analyseGroup(key,runs,activeEntry,now,profile=CROW_PROFILE){
 const hyp=(skill,reason)=>hypIn(profile.hypotheses,skill,reason);
 const requests=new Map();
 for(const r of runs){const k=r.request_key_sha256;if(!requests.has(k))requests.set(k,[]);requests.get(k).push(r)}
 const reqs=[...requests.values()].map(rs=>{
  rs.sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at))||String(b.run_id).localeCompare(String(a.run_id)));
  const rated=rs.find(r=>r.latest_verdict==='useful'||r.latest_verdict==='needs_work')||null;
  const fp=rs.map(r=>r.brief_fingerprint).find(f=>SHA.test(f||''))||null;
  return {rated,brief:fp,week:weekOf(rs[rs.length-1].started_at)};});
 const rated=reqs.filter(q=>q.rated);
 const weeks=new Set(reqs.map(q=>q.week).filter(Boolean));
 const briefs=new Set(reqs.map(q=>q.brief).filter(Boolean));
 const T=THRESHOLDS;
 // Decisions use exact counts; `have` for ratedShare is for display only.
 const checks={independentRequests:reqs.length>=T.minIndependentRequests,rated:rated.length>=T.minRated,
  ratedShare:atLeast(rated.length,reqs.length,T.minRatedShare),weeks:weeks.size>=T.minWeeks};
 const progress={independentRequests:{have:reqs.length,need:T.minIndependentRequests},rated:{have:rated.length,need:T.minRated},
  ratedShare:{have:Math.floor(share(rated.length,reqs.length)*100)/100,rated:rated.length,of:reqs.length,need:T.minRatedShare},
  weeks:{have:weeks.size,need:T.minWeeks}};
 const missing=Object.keys(checks).filter(k=>!checks[k]);
 const needsWork=rated.filter(q=>q.rated.latest_verdict==='needs_work');
 const reasonCounts={};
 for(const q of needsWork){
  const reasons=[...new Set((Array.isArray(q.rated.latest_reasons)?q.rated.latest_reasons:[]).filter(x=>profile.reasons.includes(x)))];
  if(!reasons.length)reasons.push('none');
  const others=q.rated.skills.map(s=>s.name).filter(s=>s!==key.skill_name);
  for(const reason of reasons){
   const c=reasonCounts[reason]||(reasonCounts[reason]={needsWork:0,attributed:0,shared:0,unexplained:0,_briefs:new Set(),_unknownBrief:0});
   c.needsWork++;
   if(!hyp(key.skill_name,reason)){c.unexplained++;continue}
   if(others.some(s=>hyp(s,reason))){c.shared++;continue}
   c.attributed++;if(q.brief)c._briefs.add(q.brief);else c._unknownBrief++;
  }
 }
 const recurring=n=>n>=T.minPatternRequests&&atLeast(n,rated.length,T.minPatternShare);
 const patterns=[];const why=new Set();
 for(const [reason,c] of Object.entries(reasonCounts)){
  if(!recurring(c.needsWork))continue;
  if(reason==='other'||reason==='none'){why.add(reason==='other'?'other_only':'no_reason');continue}
  if(!recurring(c.attributed)){why.add(c.shared>=c.unexplained?'shared_with_other_skills':'not_explained_by_skill');continue}
  if(profile.preferenceSensitive.includes(reason)){why.add('possible_owner_preference');continue}
  if(profile.knowledgeSensitive.includes(reason)){why.add('possible_missing_knowledge');continue}
  if(c._unknownBrief){why.add('briefs_unknown');continue}
  if(c._briefs.size<T.minPatternBriefs){why.add('too_few_distinct_briefs');continue}
  patterns.push(reason);
 }
 // Candidates only for the version that is active now, active for >= 7 days.
 const isActive=!!activeEntry&&activeEntry.skill_version===key.skill_version&&activeEntry.content_sha256===key.content_sha256;
 const since=isActive?Date.parse(activeEntry.active_since):NaN;
 const activeDays=Number.isFinite(since)&&Number.isFinite(now)?Math.floor((now-since)/DAY):null;
 if(patterns.length){
  if(!activeEntry){why.add('active_version_unknown');patterns.length=0}
  else if(!isActive){why.add('not_active_version');patterns.length=0}
  // Active, but WHEN it became active is not known: not an old version, just no candidate.
  else if(activeDays===null){why.add('active_since_unknown');patterns.length=0}
  else if(activeDays<T.minActiveDays){why.add('active_less_than_7_days');patterns.length=0}
 }
 let outcome;
 if(missing.length)outcome='insufficient_evidence';
 else if(patterns.length)outcome='candidate';
 else if(why.size||atLeast(needsWork.length,rated.length,T.problemShare)){outcome='unknown_attribution';if(!why.size)why.add('scattered_reasons')}
 else outcome='no_change_needed';
 const counts=Object.fromEntries(Object.entries(reasonCounts).sort(([a],[b])=>a.localeCompare(b)).map(([r,c])=>[r,
  {needsWork:c.needsWork,attributed:c.attributed,shared:c.shared,unexplained:c.unexplained,distinctBriefs:c._unknownBrief?null:c._briefs.size}]));
 return {...key,active:isActive,activeSinceKnown:isActive&&activeDays!==null,activeDays:isActive?activeDays:null,runs:runs.length,independentRequests:reqs.length,rated:rated.length,
  useful:rated.length-needsWork.length,needsWork:needsWork.length,distinctWeeks:weeks.size,distinctBriefs:reqs.some(q=>!q.brief)?null:briefs.size,
  progress,missing,outcome,candidateReasons:outcome==='candidate'?patterns.sort():[],why:outcome==='unknown_attribution'?[...why].sort():[],
  reasonCounts:counts};
}
/* analyse({rows, active, now}) -> {analyses, excluded, eligibleRuns, excludedRuns}
 * active: [{director_id, skill_name, skill_version, content_sha256, active_since}]
 * excluded: per reason, how many runs (or run x skill pairs, for legacySkill /
 * unknownVersion) it applied to; one run may have several reasons. */
function analyse({rows,active=null,now=Date.now(),profile=CROW_PROFILE}={}){
 const excluded=Object.fromEntries(EXCLUSIONS.map(k=>[k,0]));
 const groups=new Map(),seen=new Set();let eligibleRuns=0,excludedRuns=0;
 for(const r of Array.isArray(rows)?rows:[]){
  if(!r||typeof r!=='object'||typeof r.run_id!=='string'||!DIRECTOR.test(r.director_id||'')||!profile.surfaces.includes(r.surface)||!Array.isArray(r.skills)){
   excluded.badRow++;excludedRuns++;continue}
  if(seen.has(r.run_id))continue;seen.add(r.run_id);
  if(PRIVATE_DIRECTORS.includes(r.director_id)){excluded.privateDirector++;excludedRuns++;continue}
  if(r.run_purpose!==undefined&&r.run_purpose!=='production'){excluded.evaluationRun++;excludedRuns++;continue}
  const {reasons,model}=runExclusions(r);
  if(reasons.length){for(const k of reasons)excluded[k]++;excludedRuns++;continue}
  const skills=r.skills.filter(s=>s&&NAME.test(s.name||''));
  let used=false;
  for(const s of skills){
   if(s.source!=='skill'){excluded.legacySkill++;continue}
   if(!VERSION.test(s.version||'')||!SHA.test(s.contentSha256||'')){excluded.unknownVersion++;continue}
   const k=[r.director_id,s.name,s.version,s.contentSha256,model,r.surface].join('|');
   if(!groups.has(k))groups.set(k,[]);groups.get(k).push({...r,skills});used=true;
  }
  if(used)eligibleRuns++;else excludedRuns++;
 }
 const activeList=Array.isArray(active)?active:null;
 const analyses=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,rs])=>{
  const [director_id,skill_name,skill_version,content_sha256,model,surface]=k.split('|');
  const entry=activeList?activeList.find(a=>a&&a.director_id===director_id&&a.skill_name===skill_name)||null:null;
  return analyseGroup({director_id,skill_name,skill_version,content_sha256,model,surface},rs,entry,now,profile);});
 return {analyzerVersion:ANALYZER_VERSION,thresholds:THRESHOLDS,analyses,excluded,eligibleRuns,excludedRuns};
}
/* proposalGate({analysis, proposals, now}) -> {allowed, blockers}
 * The checks before any proposal could ever be drafted (nothing calls this yet;
 * drafting needs Phase 0 and the owner's separate activation approval).
 * proposals: the owner's existing proposals for any skill (status, week,
 * cooldown_until, director_id, skill_name, from_content_sha256). */
function proposalGate({analysis,proposals=[],now=Date.now()}={}){
 const T=THRESHOLDS,blockers=[];
 if(!analysis||analysis.outcome!=='candidate')blockers.push('not_a_candidate');
 if(!analysis||analysis.active!==true)blockers.push('not_active_version');
 if(analysis&&analysis.active===true&&analysis.activeDays==null)blockers.push('active_since_unknown');
 else if(!analysis||!(analysis.activeDays>=T.minActiveDays))blockers.push('active_less_than_7_days');
 const today=localDate(now),week=weekOf(new Date(now).toISOString());
 const mine=(Array.isArray(proposals)?proposals:[]).filter(p=>analysis&&p&&p.director_id===analysis.director_id&&p.skill_name===analysis.skill_name);
 if(mine.some(p=>p.status==='rejected'&&(typeof p.cooldown_until!=='string'||p.cooldown_until>today)))blockers.push('cooldown_after_rejection');
 if(mine.some(p=>p.week===week))blockers.push('already_proposed_this_week');
 // Still open: drafted/presented, or approved for this same version and not deployed yet.
 if(mine.some(p=>['draft','presented'].includes(p.status)||(p.status==='approved'&&p.from_content_sha256===analysis.content_sha256)))
  blockers.push('open_proposal');
 return {allowed:blockers.length===0,blockers};
}
// The row shape of the v4 analysis snapshot table (nothing writes it yet).
function toSnapshotRow(a,{ownerId,week}){
 return {owner_id:ownerId,director_id:a.director_id,skill_name:a.skill_name,skill_version:a.skill_version,content_sha256:a.content_sha256,
  model:a.model,surface:a.surface,week,runs:a.runs,independent_requests:a.independentRequests,rated:a.rated,distinct_weeks:a.distinctWeeks,
  distinct_briefs:a.distinctBriefs,reason_counts:a.reasonCounts,thresholds:THRESHOLDS,outcome:a.outcome,analyzer_version:ANALYZER_VERSION};
}
module.exports={CROW_PROFILE,analyse,proposalGate,toSnapshotRow,weekOf,THRESHOLDS,REASON_HYPOTHESES,PREFERENCE_SENSITIVE,REASONS,EXCLUSIONS,ANALYZER_VERSION};
