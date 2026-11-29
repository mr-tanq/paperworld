'use strict';
/* Paperworld Skills Engine V1 — permission policy (pure, fail-closed).
 * A skill may DECLARE requirements; it can never GRANT anything. The effective
 * decision combines: the Director's assignment and capabilities (registry),
 * the skill's requirements, owner approval, project privacy, budget, and the
 * tool policy. Anything unknown, missing or throwing is a denial. */
// Requirements a skill may declare and how each is satisfied.
// - capability-style requirements must be in the Director's capabilities;
// - context-style requirements must be satisfied by the trusted caller.
const CONTEXT_REQUIREMENTS=Object.freeze({
 'owner-approval':ctx=>ctx.ownerApproved===true,
 'budget':ctx=>ctx.budgetOk===true
});
function decide({registry,directorId,surface,skill,context={}}={}){
 try{
  if(!registry||typeof registry.director!=='function')return deny('no_registry');
  const d=registry.director(directorId);
  if(!d)return deny('unknown_director');
  if(!skill||typeof skill.name!=='string'||!skill.paperworld)return deny('skill_not_loaded');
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
module.exports=Object.freeze({decide,CONTEXT_REQUIREMENTS});
