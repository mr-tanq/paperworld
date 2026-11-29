'use strict';
/* One source of truth for the golden-prompt baseline: used by the tests AND by
 * `node scripts/skills-golden.cjs --check`, so the manual check is exactly as
 * strict as CI. Returns a list of problems (codes + case ids, never prompt text). */
const fs=require('node:fs'),path=require('node:path');
const {captureAll,fingerprint,crowSourceLines}=require('./prompt-capture.cjs');
const FIXTURE=path.join(__dirname,'..','fixtures','skills-golden-prompts.json');
const REQUIRED=['direct/studio/general','direct/studio/song','direct/studio/reference','direct/studio/greek',
 'matt/studio/turn0','matt/studio/turn1','matt/studio/turn2','idea/studio','idea/studio/past','song/thursday',
 'direct/workshop/general','direct/pokemon/general','direct/wellbeing/general','direct/shop/general','direct/markets/general'];
function fixturePrivacyProblems(raw,fixture){
 const problems=[];
 const walk=(v,k)=>{if(v&&typeof v==='object'){for(const [kk,vv] of Object.entries(v))walk(vv,kk);return}
  if(typeof v==='number'){if(!Number.isInteger(v))problems.push('fixture_non_integer:'+k);return}
  if(!/^[0-9a-f]{64}$/.test(String(v)))problems.push('fixture_non_hash_value:'+k)};
 walk(fixture,'');
 if(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(raw))problems.push('fixture_email');
 if(/SYNTHETIC|Lost Wanderer|SUNO STYLE|You are /.test(raw))problems.push('fixture_prompt_text');
 return problems;
}
async function runBaselineChecks(){
 const raw=fs.readFileSync(FIXTURE,'utf8'),fixture=JSON.parse(raw),problems=[];
 const a=fingerprint(await captureAll()),b=fingerprint(await captureAll());
 const savedIds=Object.keys(fixture.cases),nowIds=Object.keys(a);
 if(JSON.stringify(savedIds)!==JSON.stringify(nowIds))problems.push('case_set_changed');
 for(const id of new Set([...savedIds,...nowIds]))
  if(a[id]?.sha256!==fixture.cases[id]?.sha256||a[id]?.length!==fixture.cases[id]?.length)problems.push('case_changed:'+id);
 for(const id of REQUIRED)if(!savedIds.includes(id))problems.push('required_case_missing:'+id);
 if(JSON.stringify(a)!==JSON.stringify(b))problems.push('capture_not_deterministic');
 const src=crowSourceLines();
 if(JSON.stringify(src)!==JSON.stringify(fixture.crowSources))problems.push('crow_sources_changed');
 problems.push(...fixturePrivacyProblems(raw,fixture));
 return problems;
}
module.exports=Object.freeze({runBaselineChecks,fixturePrivacyProblems,REQUIRED,FIXTURE});
