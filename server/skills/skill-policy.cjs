'use strict';
/* Paperworld Skills Engine V1 — permission policy (pure, fail-closed).
 * A skill may DECLARE requirements; it can never GRANT anything. The effective
 * decision combines: the Director's assignment and capabilities (registry),
 * the skill's requirements, owner approval, project privacy, budget, and the
 * tool policy. Anything unknown, missing or throwing is a denial. */
// Requirements a skill may declare and how each is satisfied.
// - capability-style requirements must be in the Director's capabilities;
// - context-style requirements must be satisfied by the trusted caller.
const {SURFACES}=require('./skill-registry.cjs');
const DATA_CLASSES=Object.freeze(['general','project']),MODEL_TIERS=Object.freeze(['strong','light']);
const strings=a=>Array.isArray(a)&&a.every(x=>typeof x==='string');
const CONTEXT_REQUIREMENTS=Object.freeze({
 'owner-approval':ctx=>ctx.ownerApproved===true,
 'budget':ctx=>ctx.budgetOk===true
});
function decide({registry,directorId,surface,skill,context={}}={}){
 try{
  if(!registry||typeof registry.director!=='function')return deny('no_registry');
  const d=registry.director(directorId);
  if(!d)return deny('unknown_director');
  if(typeof surface!=='string'||!SURFACES.includes(surface))return deny('unknown_surface');
  // Explicit, independent of the registry: private Directors (Dave, Mike) take
  // no skill through delegation, even if a future registry entry says so.
  if(d.private===true&&surface==='delegation')return deny('private_no_delegation');
  if(!skill||typeof skill.name!=='string'||!skill.paperworld)return deny('skill_not_loaded');
  const m0=skill.paperworld;
  // Unknown or malformed metadata categories are a denial, even for a skill
  // object that did not come from the loader.
  if(!DATA_CLASSES.includes(m0.data))return deny('unknown_data_class');
  if(!MODEL_TIERS.includes(m0.model))return deny('unknown_model_tier');
  if(!strings(m0.requires)||!strings(m0.surfaces))return deny('bad_skill_metadata');
  if(m0.data==='project'&&(typeof m0.project!=='string'||!m0.project))return deny('bad_skill_metadata');
  if(m0.data==='general'&&m0.project!==null&&m0.project!==undefined)return deny('bad_skill_metadata');
  if(!registry.assigned(directorId,surface).includes(skill.name))return deny('not_assigned');
  const meta=skill.paperworld;
  if(meta.surfaces.length&&!meta.surfaces.includes(surface))return deny('surface_not_supported');
  // Project knowledge belongs to one project only.
  if(meta.data==='project'&&meta.project!==d.project)return deny('other_project');
  // Private projects (Wellbeing, Markets) take only general skills or their own.
  if(d.private&&meta.data!=='general'&&meta.project!==d.project)return deny('private_project');
  for(const req of meta.requires){
   if(Object.hasOwn(CONTEXT_REQUIREMENTS,req)){
    if(!CONTEXT_REQUIREMENTS[req](context||{}))return deny('requirement_unmet:'+req);
   }else if(!d.capabilities.includes(req))return deny('missing_capability:'+req);
  }
  // Tool policy: V1 skills are text only. A skill's allowed-tools is never a grant.
  return Object.freeze({allowed:true,reason:null,tools:Object.freeze([])});
 }catch(_){return deny('policy_error')}
}
function deny(reason){return Object.freeze({allowed:false,reason,tools:Object.freeze([])})}
module.exports=Object.freeze({decide,CONTEXT_REQUIREMENTS,DATA_CLASSES,MODEL_TIERS});
