'use strict';
/* Luna Intelligence Stage 1 — one source of truth for Luna's behaviour baselines, used by the tests AND by
 * `node scripts/luna-behavior-golden.cjs --check`. The fixture (tests/fixtures/luna-behavior-baselines.json)
 * holds only hashes, lengths, surfaces and skill names, never prompt text:
 *   off        every captured turn with Luna Skills OFF (the default). Captured on main 2173b8a BEFORE Stage 1.
 *   on         the same turns with PAPERWORLD_LUNA_SKILLS=on.
 *   additions  for each turn that differs: the ONE inserted block (skill, version, byte offset, length, sha256).
 *              ON must equal OFF with exactly that block inserted, nothing else changed.
 *   goldenOn   the 24 skills-golden cases with Luna Skills ON (only Luna's idea cases may differ).
 * Returns problem codes + ids only. */
const fs=require('node:fs'),path=require('node:path');
const {captureLuna,fingerprint,sha256,LUNA_SURFACES}=require('./luna-capture.cjs');
const {captureAll,fingerprint:goldenPrint}=require('./prompt-capture.cjs');
const FIXTURE=path.join(__dirname,'..','fixtures','luna-behavior-baselines.json');
const GOLDEN=path.join(__dirname,'..','fixtures','skills-golden-prompts.json');
const ENV=['PAPERWORLD_LUNA_SKILLS','PAPERWORLD_SKILLS_ENGINE'];
async function withEnv(vars,fn){
 const old=Object.fromEntries(ENV.map(k=>[k,process.env[k]]));
 for(const k of ENV){if(vars[k]===undefined)delete process.env[k];else process.env[k]=vars[k]}
 try{return await fn()}finally{for(const k of ENV){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k]}}
}
// The single block that turns `off` into `on`, or null when `on` is not `off` plus one insertion.
function insertion(off,on){
 if(on===off)return null;
 if(on.length<=off.length)return {bad:true};
 let i=0;while(i<off.length&&off[i]===on[i])i++;
 const n=on.length-off.length;
 // The block may start with the same characters as the text after it: step back to the block's own start.
 for(let j=i;j>=Math.max(0,i-64);j--){
  const block=on.slice(j,j+n);
  const m=/^\nLUNA SKILL ([a-z0-9-]+) v(\d+\.\d+(?:\.\d+)?) \(/.exec(block);
  if(!m||!block.endsWith('\nEND LUNA SKILL.\n')||off.slice(0,j)+block+off.slice(j)!==on)continue;
  return {skill:m[1],version:m[2],offset:Buffer.byteLength(off.slice(0,j),'utf8'),bytes:Buffer.byteLength(block,'utf8'),sha256:sha256(block)};
 }
 return {bad:true};
}
async function build(){
 const off=await withEnv({},captureLuna);
 const on=await withEnv({PAPERWORLD_LUNA_SKILLS:'on'},captureLuna);
 const offFp=fingerprint(off),onFp=fingerprint(on);
 const additions={};const problems=[];
 for(const id of Object.keys(off))off[id].turns.forEach((p,i)=>{
  const key=id+'#'+i,add=insertion(p,on[id].turns[i]);
  if(add?.bad)problems.push('not_a_single_skill_insertion:'+key);
  else if(add){additions[key]=add;if(!offFp[key].luna)problems.push('non_luna_turn_changed:'+key)}
 });
 const goldenOff=goldenPrint(await withEnv({},captureAll));
 const goldenOn=goldenPrint(await withEnv({PAPERWORLD_LUNA_SKILLS:'on'},captureAll));
 const changedGolden=Object.fromEntries(Object.keys(goldenOn).filter(k=>goldenOn[k].sha256!==goldenOff[k].sha256).map(k=>[k,goldenOn[k]]));
 return {fixture:{version:1,capturedOff:'main 2173b8a, before Luna Intelligence Stage 1',
  off:offFp,on:Object.fromEntries(Object.entries(onFp).map(([k,v])=>[k,{sha256:v.sha256,length:v.length}])),
  additions,goldenOn:changedGolden},problems,raw:{off,on}};
}
function privacyProblems(raw){
 const p=[];
 if(/SYNTHETIC|You are |Listening Mirror Director|LUNA SKILL/.test(raw))p.push('fixture_prompt_text');
 if(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(raw))p.push('fixture_email');
 return p;
}
async function runLunaChecks(){
 const raw=fs.readFileSync(FIXTURE,'utf8'),saved=JSON.parse(raw);
 const {fixture:now,problems}=await build();
 const again=await build();
 if(JSON.stringify(again.fixture)!==JSON.stringify(now))problems.push('capture_not_deterministic');
 for(const part of ['off','on','additions','goldenOn']){
  const a=saved[part]||{},b=now[part]||{};
  if(JSON.stringify(Object.keys(a).sort())!==JSON.stringify(Object.keys(b).sort()))problems.push('set_changed:'+part);
  for(const k of Object.keys(b))if(JSON.stringify(a[k])!==JSON.stringify(b[k]))problems.push(part+'_changed:'+k);
 }
 // Engine off overrides the Luna flag: everything equals OFF.
 const offAgain=fingerprint(await withEnv({PAPERWORLD_LUNA_SKILLS:'on',PAPERWORLD_SKILLS_ENGINE:'off'},captureLuna));
 if(JSON.stringify(offAgain)!==JSON.stringify(now.off))problems.push('engine_off_does_not_disable_luna_skills');
 // With Luna Skills ON, the 24 golden cases change only for Luna's daily idea.
 for(const k of Object.keys(now.goldenOn))if(!/^idea\/workshop(\/past)?$/.test(k))problems.push('golden_non_luna_changed_on:'+k);
 // With Luna Skills OFF (and engine off), the committed 24-case golden fixture holds.
 const golden=JSON.parse(fs.readFileSync(GOLDEN,'utf8')).cases;
 for(const vars of [{},{PAPERWORLD_SKILLS_ENGINE:'off'},{PAPERWORLD_LUNA_SKILLS:'on',PAPERWORLD_SKILLS_ENGINE:'off'}]){
  const g=goldenPrint(await withEnv(vars,captureAll));
  for(const k of Object.keys(golden))if(g[k]?.sha256!==golden[k].sha256||g[k]?.length!==golden[k].length)problems.push('golden_changed_off:'+k);
 }
 if(!Object.values(now.off).some(v=>v.luna)||!LUNA_SURFACES.every(s=>Object.values(now.off).some(v=>v.surface===s)))problems.push('surface_missing');
 problems.push(...privacyProblems(raw));
 return problems;
}
module.exports=Object.freeze({runLunaChecks,build,insertion,withEnv,privacyProblems,FIXTURE});
