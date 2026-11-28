'use strict';
/* Which Copilot model the village's agents use. Before: always the CHEAPEST
 * priced model (the weakest). Now: a strong model first, Claude Sonnet when
 * the owner's Copilot plan offers it, then other strong models, and the
 * cheapest only as a last resort. The account's zero-overage limit still
 * applies (strong models just use the plan's monthly allowance faster).
 * PAPERWORLD_MODEL_PREFERENCE (comma-separated id fragments) overrides. */
const DEFAULT_PREFERENCE=['claude-sonnet','claude-opus','gpt-5','claude','gemini-2.5-pro','gpt-4.1'];
const WEAK=/mini|nano|lite|flash|haiku|small/i;
function preference(env=process.env){
 const raw=String(env?.PAPERWORLD_MODEL_PREFERENCE||'').split(',').map(s=>s.trim().toLowerCase()).filter(s=>/^[a-z0-9.-]{2,40}$/.test(s));
 return raw.length?raw:DEFAULT_PREFERENCE;
}
// "claude-sonnet-4.5" -> [4,5]: newer versions first within the same family.
const version=id=>(String(id).match(/\d+/g)||[]).map(Number);
function newer(a,b){const x=version(a),y=version(b);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(y[i]||0)-(x[i]||0);if(d)return d}return 0}
function rank(id,prefs){
 const s=String(id).toLowerCase();
 if(WEAK.test(s))return prefs.length+1;
 const i=prefs.findIndex(p=>s.includes(p));
 return i<0?prefs.length:i;
}
// Reorders IN PLACE (and returns) a list of models that already passed the
// price checks: preferred families first, newest first inside a family; the
// original (cheapest-first) order is kept for everything else.
function preferSmart(models,env=process.env){
 if(!Array.isArray(models))return models;
 const prefs=preference(env);
 const order=new Map(models.map((m,i)=>[m,i]));
 return models.sort((a,b)=>{const ra=rank(a?.id,prefs),rb=rank(b?.id,prefs);
  if(ra!==rb)return ra-rb;
  if(ra<prefs.length){const n=newer(a.id,b.id);if(n)return n}
  return order.get(a)-order.get(b)});
}
module.exports=Object.freeze({preferSmart,DEFAULT_PREFERENCE});
