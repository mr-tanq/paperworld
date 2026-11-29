/* Paperworld Skills Engine V1.1, PR 5 — the Sunday skills line (deterministic, no AI).
 * Builds the week's per-Director skill facts from the Outcome Ledger view
 * paperworld_skill_run_facts_v1 (which holds no note text) and formats them
 * with the SAME skillsWeekText() as js/skill-week.js (a test compares them).
 * Directors with skills come from the registry (a test checks this list);
 * private Directors (Dave, Mike) are never included. */
// Directors that have skills (server/skills/skill-registry.cjs), with display names.
export const SKILL_DIRECTORS=Object.freeze({'studio-director':'Crow'});
const PRIVATE=new Set(['wellbeing-director','markets-director']);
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

// rows: the owner's runs (any age) of these Directors, newest first.
export function skillsWeek(rows,sinceIso){
 const list=[];
 for(const [id,name] of Object.entries(SKILL_DIRECTORS)){
  if(PRIVATE.has(id))continue;
  const mine=(Array.isArray(rows)?rows:[]).filter(r=>r?.director_id===id);
  const week=mine.filter(r=>r.started_at>=sinceIso);
  const first=new Map();
  for(const r of mine)for(const e of Array.isArray(r.skills)?r.skills:[]){
   if(!e?.name||!e?.version)continue;const k=e.name+'|'+e.version;
   if(!first.has(k)||r.started_at<first.get(k).at)first.set(k,{skill:e.name,version:e.version,at:r.started_at});
  }
  const c=(k,v)=>week.filter(r=>r[k]===v).length;
  list.push({name,runs:week.length,succeeded:c('effective_status','succeeded'),failed:c('effective_status','failed'),
   verified:c('verified_result','verified'),notVerified:c('verified_result','not_verified'),
   useful:c('latest_verdict','useful'),needsWork:c('latest_verdict','needs_work'),
   fallbacks:week.filter(r=>Array.isArray(r.fallbacks)&&r.fallbacks.length).length,
   newVersions:[...first.values()].filter(v=>v.at>=sinceIso).sort((a,b)=>a.at<b.at?-1:1).map(({skill,version})=>({skill,version}))});
 }
 return skillsWeekText(list);
}
export {skillsWeekText};
