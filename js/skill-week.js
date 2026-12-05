/* Paperworld Skills Engine V1.1, PR 5 — the week's skills line (deterministic, no AI).
 * Used by the Town Hall table in the app. The Sunday summary (Edge Function
 * paperworld-watch/skill-week.mjs) has the SAME skillsWeekText(); a test keeps
 * them identical. Real counts only; no notes, no scores; private Directors
 * (Dave, Mike) are never included. */
(function(root,factory){const node=typeof module==='object'&&module.exports;
 const api=factory(node?require('./director-registry.js'):root.PaperworldDirectorRegistry);if(node)module.exports=api;else root.PaperworldSkillWeek=api})
(typeof globalThis!=='undefined'?globalThis:this,function(registry){
'use strict';
// ---- skillsWeekText: SAME function in js/skill-week.js and supabase/functions/paperworld-watch/skill-week.mjs (a test compares them) ----
function skillsWeekText(list){
 const n=v=>Number.isSafeInteger(v)&&v>=0?v:0;
 const plural=(k,one,many)=>k===1?'1 '+one:k+' '+many;
 const parts=(Array.isArray(list)?list:[]).map(d=>{
  const name=String(d?.name||'').slice(0,30);if(!name)return null;
  const runs=n(d.runs);
  if(!runs)return name+': καμία εκτέλεση';
  const bits=[plural(runs,'εκτέλεση','εκτελέσεις')+' ('+plural(n(d.succeeded),'πέτυχε','πέτυχαν')+' τεχνικά'+(n(d.failed)?', '+plural(n(d.failed),'απέτυχε','απέτυχαν'):'')+')'];
  const checked=n(d.verified)+n(d.notVerified);
  if(checked)bits.push(n(d.verified)+' από '+checked+' επαληθευμένα');
  if(n(d.useful)||n(d.needsWork))bits.push('αξιολογήσεις σου: '+plural(n(d.useful),'χρήσιμη','χρήσιμες')+', '+plural(n(d.needsWork),'θέλει δουλειά','θέλουν δουλειά'));
  if(n(d.fallbacks))bits.push(plural(n(d.fallbacks),'legacy fallback','legacy fallbacks'));
  const nv=(Array.isArray(d.newVersions)?d.newVersions:[]).filter(v=>v&&v.skill&&v.version).slice(0,4)
   .map(v=>String(v.skill).slice(0,40)+' '+String(v.version).slice(0,12));
  if(nv.length)bits.push('νέα έκδοση: '+nv.join(', '));
  return name+': '+bits.join(', ');
 }).filter(Boolean);
 return parts.length?'Skills της εβδομάδας · '+parts.join(' · ')+'.':'';
}
// ---- end skillsWeekText ----

// A1.R4: from the registry's browser view (js/director-registry.js). A Director counts as private unless the registry
// says otherwise, and without the registry there is no candidate at all (fail closed).
const REG_DIRECTORS=Array.isArray(registry?.directors)?registry.directors:[];
const PRIVATE=new Set(REG_DIRECTORS.filter(d=>d?.private!==false).map(d=>d?.id));
const CANDIDATES=Object.freeze(REG_DIRECTORS.filter(d=>d?.private===false&&typeof d.id==='string'&&typeof d.name==='string')
 .map(d=>Object.freeze([d.id,d.name])));
// Passport answers (7 days + all time) -> the same aggregate the Edge Function builds.
function fromPassport(name,week,all,sinceIso){
 const d=week?.director||{};
 const newVersions=[];
 for(const s of all?.skills||[])for(const v of s.versions||[])
  if(v.firstUsed&&v.firstUsed>=sinceIso)newVersions.push({skill:s.name,version:v.version});
 return {name,runs:d.runs,succeeded:d.technical?.succeeded,failed:d.technical?.failed,verified:d.verified?.verified,
  notVerified:d.verified?.notVerified,useful:d.feedback?.useful,needsWork:d.feedback?.needsWork,fallbacks:d.fallbacks,newVersions};
}
// Read-only: asks the Passport API (owner's session) for the non-private Directors.
async function load(cloud,{now=Date.now()}={}){
 if(typeof cloud?.skillPassport!=='function')return '';
 const since=new Date(now-7*864e5).toISOString();
 const out=[];
 for(const [id,name] of CANDIDATES){
  if(PRIVATE.has(id))continue;
  let week;try{week=await cloud.skillPassport(id,'7d')}catch(_){continue}
  if(!week?.enabled)continue;
  let all=null;try{all=await cloud.skillPassport(id,'all')}catch(_){all=null}
  out.push(fromPassport(name,week,all,since));
 }
 return skillsWeekText(out);
}
return Object.freeze({skillsWeekText,fromPassport,load,CANDIDATES,PRIVATE});
});
