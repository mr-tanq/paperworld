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
 *   improved         the targeted reason's share went down and the overall
 *                    "needs work" share did not get materially worse;
 *   no_clear_change  neither an improvement nor a regression;
 *   regression       the overall "needs work" share rose by >= 15 points, OR
 *                    the targeted reason's share rose. Only this state can
 *                    lead to a rollback PROPOSAL (never an automatic rollback).
 * A possible cause, not proof: ratings change for many reasons. */
const {THRESHOLDS}=require('../signal-analyzer.cjs');
const RULES=Object.freeze({regressionNeedsWorkPoints:0.15,materialWorseningPoints:0.05});
const enough=a=>!!a&&a.dataComplete!==false&&Array.isArray(a.missing)&&a.missing.length===0&&
 a.independentRequests>=THRESHOLDS.minIndependentRequests&&a.rated>=THRESHOLDS.minRated&&a.rated*2>=a.independentRequests;
function side(a,reason){
 if(!a)return null;
 const r=reason&&a.reasonCounts?.[reason]?a.reasonCounts[reason].needsWork:0;
 return {version:a.skill_version,contentSha256:a.content_sha256,independentRequests:a.independentRequests,rated:a.rated,needsWork:a.needsWork,
  reasonNeedsWork:r,needsWorkShare:a.rated?a.needsWork/a.rated:null,reasonShare:a.rated?r/a.rated:null,enough:enough(a)};
}
/* compareVersions({analyses, current:{sha}, previous:{sha}, reason}) -> [{model, surface, state, current, previous, delta}] */
function compareVersions({analyses,current,previous,reason=null}){
 const list=Array.isArray(analyses)?analyses:[];
 const keys=[...new Set(list.filter(a=>a.content_sha256===current?.sha).map(a=>a.model+'|'+a.surface))].sort();
 return keys.map(k=>{
  const [model,surface]=k.split('|');
  const c=side(list.find(a=>a.content_sha256===current.sha&&a.model===model&&a.surface===surface),reason);
  const p=side(list.find(a=>a.content_sha256===previous?.sha&&a.model===model&&a.surface===surface),reason);
  const base={model,surface,current:c,previous:p,reason};
  if(!c?.enough||!p?.enough)return {...base,state:'collecting',delta:null};
  // Decide on the rounded (0.1 point) differences, so an exact +15 / +5 points is not lost to floating point.
  const r3=x=>Math.round(x*1000)/1000;
  const delta={needsWorkShare:r3(c.needsWorkShare-p.needsWorkShare),reasonShare:r3(c.reasonShare-p.reasonShare)};
  const dNW=delta.needsWorkShare,dR=delta.reasonShare;
  let state='no_clear_change';
  if(dNW>=RULES.regressionNeedsWorkPoints||(reason&&dR>0))state='regression';
  else if(reason&&dR<0&&dNW<RULES.materialWorseningPoints)state='improved';
  return {...base,state,delta};
 });
}
// The evidence stored with a rollback proposal: aggregates only.
function rollbackEvidence(row){
 return {state:row.state,model:row.model,surface:row.surface,reason:row.reason,delta:row.delta,rules:{...RULES},
  current:{version:row.current.version,contentSha256:row.current.contentSha256,rated:row.current.rated,needsWork:row.current.needsWork,reasonNeedsWork:row.current.reasonNeedsWork,independentRequests:row.current.independentRequests},
  previous:{version:row.previous.version,contentSha256:row.previous.contentSha256,rated:row.previous.rated,needsWork:row.previous.needsWork,reasonNeedsWork:row.previous.reasonNeedsWork,independentRequests:row.previous.independentRequests},
  causality:'possible_cause_not_proven'};
}
module.exports=Object.freeze({compareVersions,rollbackEvidence,RULES});
