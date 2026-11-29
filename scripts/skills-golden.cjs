#!/usr/bin/env node
'use strict';
/* Skills Engine V1 golden prompts (offline: no AI, no network, synthetic inputs).
 *   node scripts/skills-golden.cjs --check        the SAME checks as the CI baseline test
 *   node scripts/skills-golden.cjs --write        rewrite the fixture (only for an APPROVED prompt change)
 *   node scripts/skills-golden.cjs --show <case>  print one prompt LOCALLY to debug a parity failure
 * The fixture stores sha256 + length only. --show prints project text: never
 * run it in CI or paste its output into public issues, PRs or logs. */
const fs=require('node:fs'),path=require('node:path');
const {captureAll,fingerprint,crowSourceLines}=require('../tests/golden/prompt-capture.cjs');
const {runBaselineChecks}=require('../tests/golden/baseline-check.cjs');
const FIXTURE=path.join(__dirname,'..','tests','fixtures','skills-golden-prompts.json');
(async()=>{
 const [mode,arg]=process.argv.slice(2);
 if(mode==='--show'){
  if(process.env.CI)throw Error('--show is local only');
  const all=await captureAll();
  if(!Object.hasOwn(all,arg))throw Error('unknown case; cases: '+Object.keys(all).join(', '));
  process.stdout.write(all[arg]+'\n');return;
 }
 if(mode==='--write'){
  const now={version:1,cases:fingerprint(await captureAll()),crowSources:crowSourceLines()};
  fs.writeFileSync(FIXTURE,JSON.stringify(now,null,1)+'\n');console.log('written',Object.keys(now.cases).length,'cases');return}
 // --check (default): exactly the checks the CI baseline test runs.
 const problems=await runBaselineChecks();
 // Only problem codes and case ids are printed: never prompt text.
 if(problems.length){console.error('baseline problems:',problems.join(', '));process.exit(1)}
 const n=Object.keys(JSON.parse(fs.readFileSync(FIXTURE,'utf8')).cases).length;
 console.log('baseline OK:',n,'cases, sources, determinism and fixture privacy');
})().catch(e=>{console.error(e.message);process.exit(1)});
