#!/usr/bin/env node
'use strict';
/* Skills Engine V2 — offline evaluation tool for the Developer (no AI, no Suno, no network).
 *   node scripts/skill-evals.cjs --dataset
 *       validates the synthetic Crow eval set
 *   node scripts/skill-evals.cjs --candidate <skills-folder> <skill>
 *       static checks of a Developer-authored candidate against .github/skills
 *   node scripts/skill-evals.cjs --compare <old-replies.json> <new-replies.json>
 *       deterministic checks (format and rules, not creative quality) on two
 *       LOCAL files of replies ({caseId: text}); exit 0 only if eligible_for_release
 * Prints case ids, check ids, codes and counts only, never brief, reply or
 * skill text. Reply files must hold synthetic-case replies only: never paste
 * owner briefs, notes or feedback into them, and never commit them. */
const fs=require('node:fs');
const V=require('../server/skills/evals/version-eval.cjs');
const [mode,a,b]=process.argv.slice(2);
try{
 const ds=V.loadDataset();
 if(mode==='--candidate'){
  if(!a||!b)throw Error('usage: --candidate <skills-folder> <skill>');
  const r=V.checkCandidate({candidateRoot:a,skill:b});
  console.log(JSON.stringify({ok:r.ok,problems:r.problems,old:r.old,new:r.new,changedSegments:r.changedSegments,change:r.change},null,1));
  process.exit(r.ok?0:1);
 }
 if(mode==='--compare'){
  if(!a||!b)throw Error('usage: --compare <old.json> <new.json>');
  const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
  const r=V.compareOutputs({cases:ds.cases,oldOutputs:read(a),newOutputs:read(b)});
  console.log(JSON.stringify({basis:r.basis.kind,verdict:r.verdict,release:r.release,cases:r.cases,persistentFailures:r.persistentFailures,missing:r.missing,regressions:r.regressions,improvements:r.improvements,
   oldPassed:r.oldPassed,newPassed:r.newPassed,rows:r.rows.filter(x=>x.missing||x.regressions.length||x.persistentFailures.length||x.improvements.length||x.advisoryChanges.length)},null,1));
  process.exit(r.release.status==='eligible_for_release'?0:1);
 }
 console.log('eval set OK:',ds.id,ds.cases.length,'synthetic cases');
}catch(e){console.error(e.message);process.exit(1)}
