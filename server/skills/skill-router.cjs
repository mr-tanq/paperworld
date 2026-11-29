'use strict';
/* Paperworld Skills Engine V1 — deterministic skill router.
 * select({directorId, surface, hints, context}) returns the skills to load, in
 * registry order, after the policy. Optional `hints` (e.g. a future AI intent
 * from Matt's existing routing turn) can only NARROW the assigned list: a hint
 * naming a skill that is not assigned is ignored and reported, never added.
 * Same inputs, same output. No AI, no network, no side effects. */
const {decide}=require('./skill-policy.cjs');
function createRouter({registry,catalog}){
 if(!registry||!catalog||!(catalog.skills instanceof Map))throw Error('router_needs_registry_and_catalog');
 function select({directorId,surface,hints,context}={}){
  const assigned=registry.assigned(directorId,surface);
  if(!Array.isArray(assigned))throw Error('registry_assigned_not_array');
  let candidates=assigned,ignoredHints=[];
  if(hints!==undefined){
   const h=Array.isArray(hints)?hints.filter(x=>typeof x==='string'):[];
   ignoredHints=h.filter(x=>!assigned.includes(x));
   candidates=assigned.filter(n=>h.includes(n));
  }
  const skills=[],denied=[];
  for(const name of candidates){
   const skill=catalog.skills.get(name);
   const verdict=skill?decide({registry,directorId,surface,skill,context}):{allowed:false,reason:'skill_not_loaded'};
   if(verdict.allowed)skills.push(skill);else denied.push(Object.freeze({name,reason:verdict.reason}));
  }
  return Object.freeze({skills:Object.freeze(skills),denied:Object.freeze(denied),ignoredHints:Object.freeze(ignoredHints),
   // What the Outcome Ledger will record for this run (step 4): names + effective versions.
   manifest:Object.freeze(skills.map(s=>Object.freeze({name:s.name,version:s.version,sha256:s.sha256})))});
 }
 return Object.freeze({select});
}
module.exports=Object.freeze({createRouter});
