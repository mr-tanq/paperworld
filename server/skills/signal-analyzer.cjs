'use strict';
/* Paperworld Skills Engine V2, PR 2 — Signal Analyzer (pure, deterministic, no AI).
 * Input: rows of public.paperworld_skill_run_skill_facts_v1 (production runs
 * only, one row per run x skill), as the owner's own token sees them.
 * Output: one analysis per Director x skill x version x content sha x model x
 * surface — incompatible runs are never mixed — with the collection progress
 * and an outcome:
 *   insufficient_evidence  thresholds not met yet (the normal state for weeks);
 *   no_change_needed       enough evidence, no recurring problem;
 *   unknown_attribution    a recurring problem that this skill alone cannot be
 *                          shown to cause (other skills share the reason, only
 *                          "other", one brief repeated, unknown briefs, ...);
 *   candidate              a recurring reason attributable to this skill alone
 *                          across several distinct briefs. Evidence only: it is
 *                          NOT a proposal and changes nothing.
 * Rules (approved V2 plan + owner requirements):
 *  - experience = independent requests: retries of one request
 *    (request_key_sha256) count once, rated by their latest rated run;
 *  - thresholds: 20 independent requests, 10 rated, >=50% rated, 2 weeks;
 *  - reason -> skill is a HYPOTHESIS (REASON_HYPOTHESES), not proof; a reason
 *    several of the run's skills could explain is "shared", never attributed;
 *  - "other" never implies anything (no missing knowledge, no skill weakness);
 *  - private notes are never read (the input has no note column);
 *  - Dave and Mike (private projects) are never analysed.
 * Nothing here reads the network, writes a table or calls a model. */
const ANALYZER_VERSION='v2.0';
const THRESHOLDS=Object.freeze({minIndependentRequests:20,minRated:10,minRatedShare:0.5,minWeeks:2,
 minPatternRequests:3,minPatternShare:0.25,minPatternBriefs:3,problemShare:0.25,timeZone:'Europe/Amsterdam'});
const REASONS=Object.freeze(['ignored_brief','wrong_style','weak_lyrics','incomplete_package','too_long','other']);
// Which feedback reasons a skill COULD plausibly explain. A hypothesis only.
// Skills not listed explain nothing (every reason stays unattributed).
const REASON_HYPOTHESES=Object.freeze({
 songwriting:Object.freeze(['ignored_brief','weak_lyrics','too_long','incomplete_package']),
 'suno-prompting':Object.freeze(['ignored_brief','wrong_style','incomplete_package'])});
const PRIVATE_DIRECTORS=Object.freeze(['wellbeing-director','markets-director']);
const DIRECTOR=/^[a-z]+-director$/,NAME=/^[a-z0-9]+(?:-[a-z0-9]+)*$/,VERSION=/^\d+\.\d+(?:\.\d+)?$/,SHA=/^[0-9a-f]{64}$/,
 MODEL=/^[A-Za-z0-9._:/-]{1,120}$/,SURFACES=['chat','delegation','thursday-song','daily-idea','weekly-shop'];
const hyp=(skill,reason)=>Object.hasOwn(REASON_HYPOTHESES,skill)&&REASON_HYPOTHESES[skill].includes(reason);
// Monday (YYYY-MM-DD) of the local week of an instant.
function weekOf(iso,timeZone=THRESHOLDS.timeZone){
 const t=Date.parse(iso);if(!Number.isFinite(t))return null;
 const day=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
 const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));
 return d.toISOString().slice(0,10);
}
const share=(n,d)=>d?n/d:0;
function analyseGroup(key,runs,skillsByRun){
 // Independent requests: retries share a request key; a run without one stands alone.
 const requests=new Map();
 for(const r of runs){const k=SHA.test(r.request_key_sha256||'')?'k:'+r.request_key_sha256:'r:'+r.run_id;
  if(!requests.has(k))requests.set(k,[]);requests.get(k).push(r)}
 const reqs=[...requests.values()].map(rs=>{
  rs.sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at)));
  const rated=rs.find(r=>r.associated_run_verdict==='useful'||r.associated_run_verdict==='needs_work')||null;
  const fp=rs.map(r=>r.brief_fingerprint).find(f=>SHA.test(f||''))||null;
  return {latest:rs[0],rated,brief:fp,week:weekOf(rs[rs.length-1].started_at)};});
 const rated=reqs.filter(q=>q.rated);
 const weeks=new Set(reqs.map(q=>q.week).filter(Boolean));
 const briefs=new Set(reqs.map(q=>q.brief).filter(Boolean));
 const T=THRESHOLDS;
 const progress={independentRequests:{have:reqs.length,need:T.minIndependentRequests},rated:{have:rated.length,need:T.minRated},
  ratedShare:{have:Math.round(share(rated.length,reqs.length)*100)/100,need:T.minRatedShare},weeks:{have:weeks.size,need:T.minWeeks}};
 const missing=Object.entries(progress).filter(([,p])=>p.have<p.need).map(([k])=>k);
 // Reason counts over the rated "needs work" requests (aggregates only).
 const needsWork=rated.filter(q=>q.rated.associated_run_verdict==='needs_work');
 const reasonCounts={};
 for(const q of needsWork){
  const reasons=[...new Set((Array.isArray(q.rated.associated_run_reasons)?q.rated.associated_run_reasons:[]).filter(x=>REASONS.includes(x)))];
  if(!reasons.length)reasons.push('none');
  const others=(skillsByRun.get(q.rated.run_id)||[]).filter(s=>s!==key.skill_name);
  for(const reason of reasons){
   const c=reasonCounts[reason]||(reasonCounts[reason]={needsWork:0,attributed:0,shared:0,unexplained:0,_briefs:new Set(),_unknownBrief:0});
   c.needsWork++;
   if(!hyp(key.skill_name,reason)){c.unexplained++;continue}
   if(others.some(s=>hyp(s,reason))){c.shared++;continue}
   c.attributed++;if(q.brief)c._briefs.add(q.brief);else c._unknownBrief++;
  }
 }
 const patterns=[];const why=new Set();
 for(const [reason,c] of Object.entries(reasonCounts)){
  if(c.needsWork<T.minPatternRequests||share(c.needsWork,rated.length)<T.minPatternShare)continue;
  if(reason==='other'||reason==='none'){why.add(reason==='other'?'other_only':'no_reason');continue}
  if(c.attributed<T.minPatternRequests||share(c.attributed,rated.length)<T.minPatternShare){
   why.add(c.shared>=c.unexplained?'shared_with_other_skills':'not_explained_by_skill');continue}
  if(c._unknownBrief){why.add('briefs_unknown');continue}
  if(c._briefs.size<T.minPatternBriefs){why.add('too_few_distinct_briefs');continue}
  patterns.push(reason);
 }
 let outcome;
 if(missing.length)outcome='insufficient_evidence';
 else if(patterns.length)outcome='candidate';
 else if(share(needsWork.length,rated.length)>=T.problemShare){outcome='unknown_attribution';if(!why.size)why.add('scattered_reasons')}
 else outcome='no_change_needed';
 const counts=Object.fromEntries(Object.entries(reasonCounts).sort(([a],[b])=>a.localeCompare(b)).map(([r,c])=>[r,
  {needsWork:c.needsWork,attributed:c.attributed,shared:c.shared,unexplained:c.unexplained,distinctBriefs:c._unknownBrief?null:c._briefs.size}]));
 return {...key,runs:runs.length,independentRequests:reqs.length,rated:rated.length,useful:rated.length-needsWork.length,needsWork:needsWork.length,
  distinctWeeks:weeks.size,distinctBriefs:reqs.some(q=>!q.brief)?null:briefs.size,progress,missing,outcome,
  candidateReasons:outcome==='candidate'?patterns.sort():[],why:outcome==='unknown_attribution'?[...why].sort():[],reasonCounts:counts};
}
/* analyse({rows}) -> {analyses, excluded}
 * excluded counts rows that cannot be analysed honestly (never guessed). */
function analyse({rows}){
 const excluded={privateDirector:0,evaluationRun:0,unknownVersion:0,unknownModel:0,badRow:0};
 const ok=[],skillsByRun=new Map(),seen=new Set();
 for(const r of Array.isArray(rows)?rows:[]){
  if(!r||typeof r!=='object'||typeof r.run_id!=='string'||!DIRECTOR.test(r.director_id||'')||!NAME.test(r.skill_name||'')||!SURFACES.includes(r.surface)){excluded.badRow++;continue}
  if(PRIVATE_DIRECTORS.includes(r.director_id)){excluded.privateDirector++;continue}
  if(r.run_purpose!==undefined&&r.run_purpose!=='production'){excluded.evaluationRun++;continue}
  const dup=r.run_id+'|'+r.skill_name;if(seen.has(dup))continue;seen.add(dup);
  if(!skillsByRun.has(r.run_id))skillsByRun.set(r.run_id,[]);skillsByRun.get(r.run_id).push(r.skill_name);
  if(!VERSION.test(r.skill_version||'')||!SHA.test(r.content_sha256||'')){excluded.unknownVersion++;continue}
  if(!MODEL.test(r.requested_model||'')){excluded.unknownModel++;continue}
  ok.push(r);
 }
 const groups=new Map();
 for(const r of ok){const k=[r.director_id,r.skill_name,r.skill_version,r.content_sha256,r.requested_model,r.surface].join('|');
  if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}
 const analyses=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,rs])=>analyseGroup({director_id:rs[0].director_id,
  skill_name:rs[0].skill_name,skill_version:rs[0].skill_version,content_sha256:rs[0].content_sha256,model:rs[0].requested_model,surface:rs[0].surface},rs,skillsByRun));
 return {analyzerVersion:ANALYZER_VERSION,thresholds:THRESHOLDS,analyses,excluded};
}
// The row shape of the v4 analysis snapshot table (nothing writes it yet).
function toSnapshotRow(a,{ownerId,week}){
 return {owner_id:ownerId,director_id:a.director_id,skill_name:a.skill_name,skill_version:a.skill_version,content_sha256:a.content_sha256,
  model:a.model,surface:a.surface,week,runs:a.runs,independent_requests:a.independentRequests,rated:a.rated,distinct_weeks:a.distinctWeeks,
  distinct_briefs:a.distinctBriefs,reason_counts:a.reasonCounts,thresholds:THRESHOLDS,outcome:a.outcome,analyzer_version:ANALYZER_VERSION};
}
module.exports={analyse,toSnapshotRow,weekOf,THRESHOLDS,REASON_HYPOTHESES,REASONS,ANALYZER_VERSION};
