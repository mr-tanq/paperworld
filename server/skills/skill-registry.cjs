'use strict';
/* Paperworld Skills Engine V1 — Skill registry (who may use which skill, where).
 * Code, not data from a database or a model: it changes only through a PR.
 * A Director's entry lists its capabilities (what it is trusted to do) and,
 * per surface, the skills assigned to it in load order. Assigning a skill
 * NEVER adds a capability: requirements are checked by the policy. */
const {AGENTS}=require('../../js/agents.js');
// Where a prompt is built today (see tests/golden/prompt-capture.cjs).
// Luna Intelligence Stage 1 (L14): 'task-planning' (the Developer task planner) and 'investigation' (Luna's review
// in the read-only investigation) are Luna-only surfaces.
const SURFACES=Object.freeze(['chat','delegation','daily-idea','thursday-song','weekly-shop','task-planning','investigation']);
// Projects whose data never leaves their own Director (owner decision).
const PRIVATE_PROJECTS=Object.freeze(['wellbeing','markets']);
const DIRECTORS=Object.freeze(Object.fromEntries(Object.entries(AGENTS)
 .filter(([,a])=>a.role==='director').map(([id,a])=>[id,a.project])));
const NAME=/^[a-z0-9]+(?:-[a-z0-9]+)*$/,CAP=/^[a-z][a-z0-9-]{0,40}$/;
function fail(code){const e=new Error(code);e.code=code;throw e}
function createRegistry(definition){
 if(!definition||typeof definition!=='object'||Array.isArray(definition))fail('bad_registry');
 const out={};
 for(const [id,entry] of Object.entries(definition)){
  if(!Object.hasOwn(DIRECTORS,id))fail('unknown_director:'+id);
  if(!entry||typeof entry!=='object')fail('bad_entry:'+id);
  const unknown=Object.keys(entry).filter(k=>!['capabilities','surfaces'].includes(k));
  if(unknown.length)fail('bad_entry_key:'+unknown[0]);
  const caps=entry.capabilities||[];
  if(!Array.isArray(caps)||caps.some(c=>!CAP.test(c))||new Set(caps).size!==caps.length)fail('bad_capabilities:'+id);
  const surfaces={};
  for(const [surface,names] of Object.entries(entry.surfaces||{})){
   if(!SURFACES.includes(surface))fail('unknown_surface:'+surface);
   // Private Directors (Dave, Mike) are never reached through Matt's delegation.
   if(PRIVATE_PROJECTS.includes(DIRECTORS[id])&&surface==='delegation')fail('private_no_delegation:'+id);
   if(!Array.isArray(names)||names.some(n=>typeof n!=='string'||!NAME.test(n))||new Set(names).size!==names.length)
    fail('bad_assignment:'+id+'/'+surface);
   surfaces[surface]=Object.freeze([...names]);
  }
  out[id]=Object.freeze({project:DIRECTORS[id],private:PRIVATE_PROJECTS.includes(DIRECTORS[id]),
   capabilities:Object.freeze([...caps]),surfaces:Object.freeze(surfaces)});
 }
 // Every Director has an entry (empty when it has no skills yet).
 for(const id of Object.keys(DIRECTORS))if(!out[id])out[id]=Object.freeze({project:DIRECTORS[id],
  private:PRIVATE_PROJECTS.includes(DIRECTORS[id]),capabilities:Object.freeze([]),surfaces:Object.freeze({})});
 const frozen=Object.freeze(out);
 return Object.freeze({
  director:id=>Object.hasOwn(frozen,id)?frozen[id]:null,
  // Only known surfaces, only own properties: 'constructor' or '__proto__' give [].
  assigned:(id,surface)=>(typeof surface==='string'&&SURFACES.includes(surface)&&Object.hasOwn(frozen,id)&&
   Object.hasOwn(frozen[id].surfaces,surface))?frozen[id].surfaces[surface]:Object.freeze([]),
  directors:()=>Object.keys(frozen)
 });
}
// V1 production registry: Crow only (step 3 pilot). Every other Director has
// no skills and its prompts are untouched. Load order = prompt order.
const CROW_SKILLS=['songwriting','suno-prompting'];
// Luna Intelligence Stage 1 (L14): Luna's three skills. Assigning them does nothing on its own: Luna's selector
// (server/luna/luna-skills.cjs) loads at most ONE, only when PAPERWORLD_LUNA_SKILLS=on (OFF by default) and the
// engine is not off, and only for an explicit task context. Load order = prompt order.
const LUNA_SKILLS=['investigation-diagnosis','developer-task-planning','product-improvement'];
const REGISTRY=createRegistry({
 'studio-director':{surfaces:{chat:CROW_SKILLS,delegation:CROW_SKILLS,'thursday-song':CROW_SKILLS}},
 'listening-director':{surfaces:{chat:LUNA_SKILLS,delegation:LUNA_SKILLS,'daily-idea':['product-improvement'],
  'task-planning':['developer-task-planning'],investigation:['investigation-diagnosis']}}
});
// Activation gates (code, not data): a Director whose assigned skills need an explicit switch before ANY of them
// is used or shown as active. Luna: PAPERWORLD_LUNA_SKILLS=on (OFF by default), and the global rollback
// PAPERWORLD_SKILLS_ENGINE=off also turns Luna's skills off. Crow has no gate (its rollback serves the legacy copy).
const ACTIVATION=Object.freeze({'listening-director':'PAPERWORLD_LUNA_SKILLS'});
function skillsActive(directorId,env=process.env){
 if(!Object.hasOwn(ACTIVATION,directorId))return true;
 return String(env[ACTIVATION[directorId]]||'').toLowerCase()==='on'&&String(env.PAPERWORLD_SKILLS_ENGINE||'').toLowerCase()!=='off';
}
module.exports=Object.freeze({createRegistry,REGISTRY,SURFACES,PRIVATE_PROJECTS,DIRECTORS,ACTIVATION,skillsActive});
