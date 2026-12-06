#!/usr/bin/env node
/* Shared Autonomy A1.R1 — Director-ID literal ratchet (offline, read-only; no network, no AI).
 *
 * Counts quoted Director-id literals ('…-director', "…-director", `…-director`) for every Director in the Capability
 * Registry, per production file, outside the registry's own sources (capability-registry.mjs, the two projects.mjs
 * copies and the generated browser view js/director-registry.js). tests/a1-r1-registry-consumers.test.cjs compares the counts with tests/fixtures/a1-r1-director-literals.json:
 *  - a file whose count RISES, or a new file with any literal, fails: read the id from the registry instead;
 *  - a file whose count FALLS also fails, until the baseline is lowered, so a removed copy can never come back silently.
 * Lowering the baseline after a migration: `node scripts/director-literal-ratchet.cjs --write` (reviewed in the PR).
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.join(__dirname,'..');
const DIRS=Object.freeze(['server','js','supabase','scripts','sql']);
const EXT=/\.(?:c?js|mjs|ts|sql)$/;
const SOURCES=Object.freeze(['supabase/functions/paperworld-task-dispatch/capability-registry.mjs',
 'supabase/functions/paperworld-task-dispatch/projects.mjs','supabase/functions/paperworld-watch/projects.mjs',
 // A1.R4: generated from the registry (scripts/browser-director-registry.cjs --check keeps it identical)
 'js/director-registry.js',
 // A1.R5: the per-table Director lists are generated from the registry (scripts/capability-registry-sql.cjs --check)
 'sql/paperworld_skill_runs_director_registry_v1.sql',
 'sql/paperworld_skill_analysis_director_registry_v1.sql',
 'sql/paperworld_skill_proposals_director_registry_v1.sql','sql/paperworld_skill_evolution_director_registry_v1.sql']);
const BASELINE=path.join(ROOT,'tests/fixtures/a1-r1-director-literals.json');

function directorIds(){
 return require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs').directors();
}
function literalPattern(ids){
 const esc=ids.map(id=>id.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 return new RegExp('([\'"`])(?:'+esc.join('|')+')\\1','g');
}
function countLiterals({root=ROOT,ids=directorIds()}={}){
 const re=literalPattern(ids),out={};
 const walk=dir=>{
  const abs=path.join(root,dir);
  if(!fs.existsSync(abs))return;
  for(const e of fs.readdirSync(abs,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
   const rel=path.posix.join(dir,e.name);
   if(e.isDirectory()){if(!['node_modules','.git'].includes(e.name))walk(rel);continue}
   if(!EXT.test(e.name)||SOURCES.includes(rel))continue;
   const n=(fs.readFileSync(path.join(root,rel),'utf8').match(re)||[]).length;
   if(n>0)out[rel]=n;
  }
 };
 for(const d of DIRS)walk(d);
 return out;
}
function compare(actual,baseline){
 const problems=[];
 for(const [f,n] of Object.entries(actual)){
  if(!Object.hasOwn(baseline,f))problems.push('new_file:'+f+':'+n);
  else if(n>baseline[f])problems.push('increase:'+f+':'+baseline[f]+'->'+n);
  else if(n<baseline[f])problems.push('decrease_lower_baseline:'+f+':'+baseline[f]+'->'+n);
 }
 for(const f of Object.keys(baseline))if(!Object.hasOwn(actual,f))problems.push('removed_lower_baseline:'+f);
 return problems;
}
module.exports=Object.freeze({DIRS,SOURCES,BASELINE,countLiterals,compare,literalPattern});

if(require.main===module){
 const counts=countLiterals();
 const total=Object.values(counts).reduce((a,b)=>a+b,0);
 if(process.argv.includes('--write')){
  fs.writeFileSync(BASELINE,JSON.stringify({total,files:counts},null,1)+'\n');
  console.log('baseline written: '+Object.keys(counts).length+' files, '+total+' literals');
 }else{
  const base=JSON.parse(fs.readFileSync(BASELINE,'utf8'));
  const problems=compare(counts,base.files);
  console.log(problems.length?problems.join('\n'):'ok: '+total+' literals in '+Object.keys(counts).length+' files');
  process.exitCode=problems.length?1:0;
 }
}
