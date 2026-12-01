'use strict';
/* Paperworld Skills Engine V2, PR 8 — version monitor (pure, deterministic, no AI).
 * After a deployment, compares the REAL production experience of the new version
 * with the previous one, only on comparable data: the same model and the same
 * surface, each side identified by its exact content sha256, using the Signal
 * Analyzer's eligible data (independent requests, ratings, exclusions).
 * Minimum sample on BOTH sides before any conclusion (the analyzer thresholds:
 * 20 independent requests, 10 rated, >=50% rated, 2 weeks, complete data).
 * States per model x surface:
 *   collecting       not enough comparable data yet (progress shown);
 *   reason_unknown   the targeted reason could not be read: nothing decided;
 *   improved         the targeted reason's share (attributed, as in the Proposal Engine) went down and the overall
 *                    "needs work" share did not get materially worse;
 *   no_clear_change  neither an improvement nor a regression;
 *   regression       the overall "needs work" share rose by >= 15 points, OR
 *                    the targeted reason's share rose. Only this state can
 *                    lead to a rollback PROPOSAL (never an automatic rollback).
 * A possible cause, not proof: ratings change for many reasons. */
const {THRESHOLDS}=require('../signal-analyzer.cjs');
const RULES=Object.freeze({regressionNeedsWorkPoints:0.15,materialWorseningPoints:0.05,metric:'reason_share_of_comparable_rated_independent_requests'});
const int=n=>Number.isSafeInteger(n)&&n>=0;
const enough=a=>!!a&&a.dataComplete===true&&Array.isArray(a.missing)&&a.missing.length===0&&int(a.independentRequests)&&int(a.rated)&&
 a.independentRequests>=THRESHOLDS.minIndependentRequests&&a.rated>=THRESHOLDS.minRated&&a.rated*2>=a.independentRequests;
/* The SAME metric as the Proposal Engine's expected improvement: the reason's ATTRIBUTED
 * count over the comparable rated independent requests (shared / unexplained do not count). */
function side(a,reason){
 if(!a)return null;
 const c=a.reasonCounts?.[reason];
 const attributed=c&&int(c.attributed)?c.attributed:0;
 return {version:a.skill_version,contentSha256:a.content_sha256,independentRequests:a.independentRequests,rated:a.rated,needsWork:a.needsWork,
  reasonAttributed:attributed,needsWorkShare:a.rated?a.needsWork/a.rated:null,reasonShare:a.rated?attributed/a.rated:null,enough:enough(a)};
}
/* Exact decisions on integers (no rounding, no floating point):
 *   (cN/cR - pN/pR) >= k/100   <=>   (cN*pR - pN*cR)*100 >= k*cR*pR */
const POINTS=Object.freeze({regression:15,material:5});
const diffAtLeast=(cn,cr,pn,pr,k)=>(cn*pr-pn*cr)*100>=k*cr*pr;
const diffBelow=(cn,cr,pn,pr,k)=>(cn*pr-pn*cr)*100<k*cr*pr;
/* compareVersions({analyses, current:{sha}, previous:{sha}, reason})
 * analyses must already be limited to ONE epoch per side (the view does this).
 * Without the targeted reason nothing is decided ('reason_unknown'): fail-closed. */
function compareVersions({analyses,current,previous,reason=null}){
 const list=Array.isArray(analyses)?analyses:[];
 const keys=[...new Set(list.filter(a=>a.content_sha256===current?.sha).map(a=>a.model+'|'+a.surface))].sort();
 return keys.map(k=>{
  const [model,surface]=k.split('|');
  const c=side(list.find(a=>a.content_sha256===current.sha&&a.model===model&&a.surface===surface),reason);
  const p=side(list.find(a=>a.content_sha256===previous?.sha&&a.model===model&&a.surface===surface),reason);
  const base={model,surface,current:c,previous:p,reason};
  if(!c?.enough||!p?.enough)return {...base,state:'collecting',delta:null};
  // Display only (rounded); every decision below uses the exact integers.
  const r3=x=>Math.round(x*1000)/1000;
  const delta={needsWorkShare:r3(c.needsWorkShare-p.needsWorkShare),reasonShare:r3(c.reasonShare-p.reasonShare)};
  if(!reason)return {...base,state:'reason_unknown',delta};
  let state='no_clear_change';
  if(diffAtLeast(c.needsWork,c.rated,p.needsWork,p.rated,POINTS.regression)||c.reasonAttributed*p.rated>p.reasonAttributed*c.rated)state='regression';
  else if(c.reasonAttributed*p.rated<p.reasonAttributed*c.rated&&diffBelow(c.needsWork,c.rated,p.needsWork,p.rated,POINTS.material))state='improved';
  return {...base,state,delta};
 });
}
// The evidence stored with a rollback proposal: aggregates only, for ONE deployment epoch.
function rollbackEvidence(row,{deployedSeq,epochs}={}){
 const pick=s=>({version:s.version,contentSha256:s.contentSha256,independentRequests:s.independentRequests,rated:s.rated,needsWork:s.needsWork,reasonAttributed:s.reasonAttributed});
 return {state:row.state,complete:true,reason:row.reason,deployedSeq,epochs,model:row.model,surface:row.surface,delta:row.delta,rules:{...RULES},
  current:pick(row.current),previous:pick(row.previous),causality:'possible_cause_not_proven'};
}
module.exports=Object.freeze({compareVersions,rollbackEvidence,RULES,POINTS});
