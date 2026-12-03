#!/usr/bin/env node
'use strict';
/* Luna Intelligence Stage 1 — Luna behaviour baselines (offline: no AI, no network, synthetic inputs).
 *   node scripts/luna-behavior-golden.cjs --check      the SAME checks as the CI test (default)
 *   node scripts/luna-behavior-golden.cjs --write      write the fixture. The `off` section is the pre-Stage-1
 *                                                      baseline: --write REFUSES to change an existing `off`
 *                                                      entry (a Luna Skills change may only change on/additions).
 *   node scripts/luna-behavior-golden.cjs --additions  print the exact Luna Skills blocks added with the flag ON
 *                                                      (committed SKILL.md text only, never prompt or owner text).
 * Only problem codes and turn ids are printed by --check. */
const fs=require('node:fs');
const {runLunaChecks,build,withEnv,FIXTURE}=require('../tests/golden/luna-baseline-check.cjs');
(async()=>{
 const mode=process.argv[2]||'--check';
 if(mode==='--write'){
  const {fixture,problems}=await build();
  if(problems.length)throw Error('refused: '+problems.join(', '));
  if(fs.existsSync(FIXTURE)){
   const saved=JSON.parse(fs.readFileSync(FIXTURE,'utf8')).off||{};
   const moved=Object.keys(saved).filter(k=>JSON.stringify(saved[k])!==JSON.stringify(fixture.off[k]));
   if(moved.length||Object.keys(saved).length!==Object.keys(fixture.off).length)
    throw Error('refused: the OFF baseline would change ('+moved.slice(0,5).join(', ')+'); Luna Skills OFF must stay byte-identical');
  }
  fs.writeFileSync(FIXTURE,JSON.stringify(fixture,null,1)+'\n');
  console.log('written',Object.keys(fixture.off).length,'turns,',Object.keys(fixture.additions).length,'with a Luna skill when ON');return;
 }
 if(mode==='--additions'){
  const {lunaSkills}=require('../server/luna/luna-skills.cjs');
  await withEnv({PAPERWORLD_LUNA_SKILLS:'on'},async()=>{
   for(const [surface,task] of [['idea'],['task-planning'],['investigation-review'],['delegation','investigate'],['delegation','build'],['chat'],['delegation','answer']]){
    const r=lunaSkills(surface,task?{task}:{});
    console.log('=== '+surface+(task?' / task='+task:'')+' -> '+r.manifest.status+(r.manifest.reason?' ('+r.manifest.reason+')':''));
    if(r.text)process.stdout.write(r.text);
   }
  });return;
 }
 const problems=await runLunaChecks();
 if(problems.length){console.error('luna baseline problems:',problems.join(', '));process.exit(1)}
 const f=JSON.parse(fs.readFileSync(FIXTURE,'utf8'));
 console.log('luna baseline OK:',Object.keys(f.off).length,'turns OFF byte-identical,',Object.keys(f.additions).length,
  'Luna-only additions ON, engine-off override, 24 golden OFF, determinism and privacy');
})().catch(e=>{console.error(e.message);process.exit(1)});
