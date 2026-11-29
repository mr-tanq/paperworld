#!/usr/bin/env node
'use strict';
/* Skills Engine V1 golden prompts (offline: no AI, no network, synthetic inputs).
 *   node scripts/skills-golden.cjs --check        compare with the committed fixture
 *   node scripts/skills-golden.cjs --write        rewrite the fixture (only for an APPROVED prompt change)
 *   node scripts/skills-golden.cjs --show <case>  print one prompt LOCALLY to debug a parity failure
 * The fixture stores sha256 + length only. --show prints project text: never
 * run it in CI or paste its output into public issues, PRs or logs. */
const fs=require('node:fs'),path=require('node:path');
const {captureAll,fingerprint,crowSourceLines}=require('../tests/golden/prompt-capture.cjs');
const FIXTURE=path.join(__dirname,'..','tests','fixtures','skills-golden-prompts.json');
(async()=>{
 const [mode,arg]=process.argv.slice(2);
 if(mode==='--show'){
  if(process.env.CI)throw Error('--show is local only');
  const all=await captureAll();
  if(!Object.hasOwn(all,arg))throw Error('unknown case; cases: '+Object.keys(all).join(', '));
  process.stdout.write(all[arg]+'\n');return;
 }
 const now={version:1,cases:fingerprint(await captureAll()),crowSources:crowSourceLines()};
 if(mode==='--write'){fs.writeFileSync(FIXTURE,JSON.stringify(now,null,1)+'\n');console.log('written',Object.keys(now.cases).length,'cases');return}
 const saved=JSON.parse(fs.readFileSync(FIXTURE,'utf8'));
 const diff=Object.keys({...saved.cases,...now.cases}).filter(k=>saved.cases[k]?.sha256!==now.cases[k]?.sha256);
 // Only case ids are printed: never prompt text.
 if(diff.length){console.error('changed cases:',diff.join(', '));process.exit(1)}
 console.log('all',Object.keys(now.cases).length,'cases match');
})().catch(e=>{console.error(e.message);process.exit(1)});
