'use strict';
/* Luna Intelligence, Stage 1 (L14) — Luna Skills: selection by code, through the EXISTING Skills Engine.
 *
 * lunaSkills(surface, {task}) returns the text of AT MOST ONE Luna skill for one of Luna's prompt surfaces, and a
 * deterministic manifest. It reuses, unchanged:
 *   - the loader (server/skills/skill-loader.cjs): the catalog in .github/skills, fail-closed validation;
 *   - the registry (server/skills/skill-registry.cjs): which skill is assigned to Luna on which surface;
 *   - the policy and the deterministic router (server/skills/skill-policy.cjs, skill-router.cjs).
 * It is not a second Skills Engine: it only chooses the router's `hints` from an EXPLICIT task context and turns
 * the one selected skill's segments into text for the L12 composer's `luna-skills` part (layer `skills`).
 *
 * Switches (read on every call):
 *   PAPERWORLD_LUNA_SKILLS=on      enables Luna Skills. Anything else, or unset (the default), keeps them OFF.
 *   PAPERWORLD_SKILLS_ENGINE=off   the global rollback; it ALSO disables Luna Skills (no legacy text for Luna).
 * OFF means: empty text, so every Luna prompt is byte-identical to the pre-L14 prompt.
 *
 * Selection (no model call): the task comes from code, never from model or user text.
 *   idea                  -> 'improve'      (fixed by the surface)
 *   task-planning         -> 'build'        (fixed by the surface)
 *   investigation-review  -> 'investigate'  (fixed by the surface)
 *   chat, delegation      -> only an explicit task given by the caller: 'investigate' or 'build' (Matt's existing
 *                            routing result). No task, 'answer', an unknown task or a conflict is AMBIGUOUS:
 *                            nothing is loaded (fail safe).
 * Fail closed, never a fallback: a skill that is missing, malformed (segments not exactly the pinned layout),
 * unauthorised (policy denial), or whose text contains an action marker is omitted and the denial is recorded.
 * A skill is a working method only: it never carries project facts, evidence, owner preferences or permission
 * (those stay in their own composer layers), and it grants no tool, authority or execution (policy: tools []).
 * No AI, no network, no clock. The catalog is read once per process. */
const path=require('node:path'),crypto=require('node:crypto');
const {loadCatalog}=require('../skills/skill-loader.cjs');
const {REGISTRY,skillsActive}=require('../skills/skill-registry.cjs');
const {createRouter}=require('../skills/skill-router.cjs');
const SKILLS_ROOT=path.join(__dirname,'..','..','.github','skills');
const LUNA='listening-director';
// Composer surface -> Skills-registry surface.
const REGISTRY_SURFACE=Object.freeze({chat:'chat',delegation:'delegation',idea:'daily-idea',
 'task-planning':'task-planning','investigation-review':'investigation'});
// Surfaces whose task is fixed by the surface itself.
const FIXED_TASK=Object.freeze({idea:'improve','task-planning':'build','investigation-review':'investigate'});
const TASK_SKILL=Object.freeze({investigate:'investigation-diagnosis',build:'developer-task-planning',improve:'product-improvement'});
// Tasks a caller may state on chat and delegation: Matt's existing routing actions only.
const CALLER_TASKS=Object.freeze(['investigate','build']);
// The exact segments each Luna skill must provide, in prompt order. Anything else is malformed.
const LAYOUT=Object.freeze({
 'investigation-diagnosis':Object.freeze(['scope','evidence','diagnosis','report']),
 'developer-task-planning':Object.freeze(['one-task','root-cause','acceptance','scope-discipline']),
 'product-improvement':Object.freeze(['user-moment','smallest-step','grounded','novelty'])});
// Strings that would let skill text trigger an action or a structured proposal: never allowed in a skill.
const FORBIDDEN=Object.freeze(['START_DEVELOPER_TASK','CREATE_SUNO_SONG','SAVE_TASK','REMIND_WEEKLY','PAPERWORLD_PROPOSAL',
 'workflow_dispatch','service_role','```']);
const SEGMENT=/^<!-- segment: ([a-z0-9-]+) -->\n```text\n([\s\S]*?)\n```$/gm;
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
// The skill's segments in layout order, or null when the body does not match the layout exactly.
function lunaSegments(skill){
 const need=LAYOUT[skill?.name];
 if(!need||typeof skill.body!=='string')return null;
 const found=[];
 for(const m of skill.body.matchAll(SEGMENT))found.push([m[1],m[2]]);
 if(found.length!==need.length||found.some(([id],i)=>id!==need[i]))return null;
 const texts=found.map(([,t])=>t);
 if(texts.some(t=>!t.trim()||FORBIDDEN.some(f=>t.includes(f))))return null;
 return Object.freeze(texts);
}
// The exact text added to Luna's prompt for one skill.
function blockText(skill,segments){
 return '\nLUNA SKILL '+skill.name+' v'+skill.version+
  ' (a working method only: not project facts, not evidence, not permission or authority):\n'+
  segments.join('\n')+'\nEND LUNA SKILL.\n';
}
function createLunaSkills({root=SKILLS_ROOT,registry=REGISTRY,env=process.env,warn=(...a)=>console.warn(...a)}={}){
 let catalog=null;
 const getCatalog=()=>{
  if(!catalog){
   try{catalog=loadCatalog(root)}catch(e){catalog={skills:new Map(),errors:[{entry:'*',code:e.code||'load_failed'}]}}
   for(const e of catalog.errors)warn('[skills] not loaded:',e.entry,e.code);// names and codes only
  }
  return catalog;
 };
 const result=(text,manifest)=>Object.freeze({text,manifest:Object.freeze(manifest)});
 function lunaSkills(surface,{directorId=LUNA,task,context}={}){
  const flag=String(env.PAPERWORLD_LUNA_SKILLS||'').toLowerCase()==='on'?'on':'off';
  const engine=String(env.PAPERWORLD_SKILLS_ENGINE||'').toLowerCase()==='off'?'off':'on';
  const base={version:'luna-skills/v1',flag,engine,surface:typeof surface==='string'?surface:null};
  const none=(status,reason,extra={})=>result('',{...base,status,reason,selected:Object.freeze([]),denied:Object.freeze([]),...extra});
  // FIRST, in every mode: Luna's skills belong to Luna only.
  const d=registry.director(directorId);
  if(directorId!==LUNA||!d||d.project!=='workshop'||d.private)return none('denied','not_luna');
  if(!Object.hasOwn(REGISTRY_SURFACE,surface))return none('denied','unsupported_surface');
  if(engine==='off')return none('disabled','engine_off');
  if(flag!=='on')return none('disabled','luna_skills_off');
  // The registry's activation gate is the single rule (also used by the Skill Passport).
  if(!skillsActive(directorId,env))return none('disabled','luna_skills_off');
  // The task: fixed by the surface, or given explicitly by the caller (chat, delegation).
  const fixed=FIXED_TASK[surface];
  const given=typeof task==='string'?task:undefined;
  let chosen=null;
  if(fixed)chosen=given===undefined||given===fixed?fixed:null;
  else chosen=given!==undefined&&CALLER_TASKS.includes(given)?given:null;
  if(!chosen)return none('no_skill','ambiguous_task_context',{task:given===undefined?null:String(given).slice(0,40)});
  const name=TASK_SKILL[chosen];
  const sel=createRouter({registry,catalog:getCatalog()}).select({directorId,surface:REGISTRY_SURFACE[surface],hints:[name],context});
  const denied=[...sel.denied];
  let text='',selected=[];
  if(sel.skills.length===1&&sel.skills[0].name===name){
   const s=sel.skills[0],segs=lunaSegments(s);
   if(segs){
    text=blockText(s,segs);
    selected=[Object.freeze({name:s.name,version:s.version,sha256:s.sha256,contentSha256:sha(text)})];
   }else denied.push(Object.freeze({name,reason:'segments_invalid'}));
  }else if(!denied.length)denied.push(Object.freeze({name,reason:sel.ignoredHints.includes(name)?'not_assigned':
   sel.skills.length?'ambiguous_selection':'not_selected'}));
  if(!text)warn('[skills] luna skill omitted:',denied.map(x=>x.name+':'+x.reason).join(', '));
  return result(text,{...base,status:text?'selected':'denied',reason:text?null:denied[0].reason,task:chosen,
   selected:Object.freeze(selected),denied:Object.freeze(denied.map(x=>Object.freeze({name:x.name,reason:x.reason})))});
 }
 return lunaSkills;
}
const lunaSkills=createLunaSkills();
// L17: the catalog as Luna's selector reads it (for the offline candidate checks), and the ACTIVE version of each Luna
// skill as her selector would load it: the content hash is the sha256 of the exact prompt block (the same hash L15
// records). While Luna Skills are OFF (or the global rollback is on) every skill reads 'disabled': none is active, so
// the evolution pipeline can never make a candidate of a skill that is not in use.
const catalogOf=(root=SKILLS_ROOT)=>loadCatalog(root);
function lunaActive(env=process.env,root=SKILLS_ROOT){
 const on=skillsActive(LUNA,env)&&String(env.PAPERWORLD_LUNA_SKILLS||'').toLowerCase()==='on';
 const cat=catalogOf(root);
 return Object.values(TASK_SKILL).map(name=>{
  const s=cat.skills.get(name),segs=s?lunaSegments(s):null,c=segs?sha(blockText(s,segs)):null;
  if(!on||!c)return {skill_name:name,skill_version:s?.version||null,content_sha256:c,source:on?'not_loaded':'disabled'};
  return {skill_name:name,skill_version:s.version,content_sha256:c,source:'skill'};
 });
}
module.exports=Object.freeze({lunaSkills,createLunaSkills,lunaActive,catalogOf,lunaSegments,blockText,LAYOUT,TASK_SKILL,CALLER_TASKS,FIXED_TASK,REGISTRY_SURFACE,FORBIDDEN,SKILLS_ROOT});
