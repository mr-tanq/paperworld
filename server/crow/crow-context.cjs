'use strict';
/* Paperworld Skills Engine V1, step 3 — Crow's context, recomposed from layers.
 * crowContext(surface) returns Crow's project bible + songwriting practice, the
 * same bytes as before step 3, now assembled from:
 *   - the skills `songwriting` and `suno-prompting` (.github/skills), chosen by
 *     the deterministic router and the fail-closed policy;
 *   - project knowledge (server/project-knowledge/lost-wanderer.cjs);
 *   - owner defaults (server/owner-defaults/crow.cjs);
 *   - safety rules (server/crow/safety-rules.cjs), always included.
 * Fallback, and how it is kept below the policy:
 *   - A POLICY DENIAL (not assigned, wrong surface, other project, private
 *     Director, requirement unmet...) omits the skill. No fallback, ever.
 *   - A TECHNICAL failure (skill missing, invalid, broken segments) uses the
 *     legacy copy in craft-fallback.cjs, but only after the SAME policy approves
 *     that skill's pinned descriptor for this Director and surface.
 * Rollback: PAPERWORLD_SKILLS_ENGINE=off (on Render, after a redeploy) returns
 * the pre-step-3 composition (all layers + legacy copy, no skills engine), but
 * ONLY to Crow: the Director check runs first in both modes.
 * No AI, no network, no tools. The catalog is read once per process. */
const path=require('node:path'),crypto=require('node:crypto');
const {loadCatalog}=require('../skills/skill-loader.cjs');
const {REGISTRY}=require('../skills/skill-registry.cjs');
const {decide}=require('../skills/skill-policy.cjs');
const {createRouter}=require('../skills/skill-router.cjs');
const layout=require('./prompt-layout.cjs');
const knowledge=require('../project-knowledge/lost-wanderer.cjs');
const owner=require('../owner-defaults/crow.cjs');
const safety=require('./safety-rules.cjs');
const fallback=require('./craft-fallback.cjs');
const SKILLS_ROOT=path.join(__dirname,'..','..','.github','skills');
const CROW='studio-director';
const SEGMENT=/^<!-- segment: ([a-z0-9-]+) -->\n```text\n([\s\S]*?)\n```$/gm;
// The segment ids each skill must provide, from the layout.
const NEEDED=Object.freeze(Object.fromEntries(['songwriting','suno-prompting'].map(n=>[n,
 Object.freeze([...layout.GUIDE_BLOCK,...layout.BIBLE_BLOCK].filter(([,l])=>l==='skill:'+n).map(([id])=>id))])));
// A skill's segments, or null when its body does not match the layout exactly.
function skillSegments(skill){
 const found={};
 for(const m of skill.body.matchAll(SEGMENT)){if(Object.hasOwn(found,m[1]))return null;found[m[1]]=Object.freeze(m[2].split('\n'))}
 const need=NEEDED[skill.name]||[];
 const ids=Object.keys(found);
 if(ids.length!==need.length||need.some(id=>!Object.hasOwn(found,id)))return null;
 return Object.freeze(found);
}
// sha256 of the exact instruction text a set of segments contributes, in
// layout order (id + lines): the Outcome Ledger can tell which text was used.
function contentSha(segments){
 const h=crypto.createHash('sha256');
 for(const id of Object.keys(segments)){const t=segments[id].join('\n');h.update(id+'\0'+Buffer.byteLength(t)+'\0'+t+'\0')}
 return h.digest('hex');
}
const fixed={'frame':layout.FRAME,'knowledge:lost-wanderer':knowledge.SEGMENTS,'owner:crow':owner.SEGMENTS,'safety:crow':safety.SEGMENTS};
function fixedLines(id,layer){
 const t=fixed[layer];
 if(!t||!Object.hasOwn(t,id))throw Error('crow_layout_segment_missing:'+id);
 return t[id];
}
// Pre-step-3 composition: every layer, the legacy copy for the skills. This is
// what the legacy modules export (GUIDE, BIBLE, forCrow) and what =off serves.
function legacyResolve(id,layer){
 if(layer.startsWith('skill:')){
  const t=fallback.SEGMENTS[layer.slice(6)];
  if(!t||!Object.hasOwn(t,id))throw Error('crow_layout_segment_missing:'+id);
  return t[id];
 }
 return fixedLines(id,layer);
}
function legacyText(){return layout.compose(layout.BIBLE_BLOCK,legacyResolve)+layout.compose(layout.GUIDE_BLOCK,legacyResolve)}
function createCrowContext({root=SKILLS_ROOT,registry=REGISTRY,env=process.env,warn=(...a)=>console.warn(...a)}={}){
 let catalog=null;
 const getCatalog=()=>{
  if(!catalog){
   try{catalog=loadCatalog(root)}catch(e){catalog={skills:new Map(),errors:[{entry:'*',code:e.code||'load_failed'}]}}
   for(const e of catalog.errors)warn('[skills] not loaded:',e.entry,e.code);// names and codes only
  }
  return catalog;
 };
 function crowContext(surface,{directorId=CROW,context}={}){
  const off=String(env.PAPERWORLD_SKILLS_ENGINE||'').toLowerCase()==='off';
  // FIRST, in both modes: Crow's context (project knowledge, owner defaults,
  // skills) belongs to Crow / the studio project only. The rollback switch
  // never widens who receives it.
  const d=registry.director(directorId);
  if(directorId!==CROW||!d||d.project!=='studio'||d.private)
   return Object.freeze({text:'',engine:off?'off':'on',manifest:Object.freeze([]),fallbacks:Object.freeze([]),denied:Object.freeze([{name:'*',reason:'not_crow'}])});
  if(off)return Object.freeze({text:legacyText(),engine:'off',
   manifest:Object.freeze(Object.keys(fallback.SEGMENTS).map(name=>Object.freeze({name,version:fallback.DESCRIPTORS[name].paperworld.version,
    sha256:contentSha(fallback.SEGMENTS[name]),contentSha256:contentSha(fallback.SEGMENTS[name]),source:'legacy-off'}))),fallbacks:Object.freeze([]),denied:Object.freeze([])});
  const cat=getCatalog();
  const sel=createRouter({registry,catalog:cat}).select({directorId,surface,context});
  const use={},manifest=[],fallbacks=[],denied=[];
  const tryFallback=(name,why)=>{
   const desc=fallback.DESCRIPTORS[name];
   // The SAME policy, on the pinned descriptor: a fallback cannot do what the skill could not.
   const v=desc?decide({registry,directorId,surface,skill:desc,context}):{allowed:false,reason:'no_fallback'};
   if(v.allowed){use[name]=fallback.SEGMENTS[name];fallbacks.push(Object.freeze({name,why}));
    // Fingerprint of the exact fallback text that reaches the model.
    manifest.push(Object.freeze({name,version:desc.paperworld.version,sha256:contentSha(fallback.SEGMENTS[name]),contentSha256:contentSha(fallback.SEGMENTS[name]),source:'legacy-fallback'}))}
   else denied.push(Object.freeze({name,reason:v.reason}));
  };
  for(const s of sel.skills){
   const segs=skillSegments(s);
   // sha256 = the skill's files (integrity/version); contentSha256 = the text actually used.
   if(segs){use[s.name]=segs;manifest.push(Object.freeze({name:s.name,version:s.version,sha256:s.sha256,contentSha256:contentSha(segs),source:'skill'}))}
   else tryFallback(s.name,'segments_mismatch');
  }
  for(const x of sel.denied){
   if(x.reason==='skill_not_loaded')tryFallback(x.name,'not_loaded');// technical
   else denied.push(x);// policy: omitted, no fallback
  }
  const resolve=(id,layer)=>{
   if(!layer.startsWith('skill:'))return fixedLines(id,layer);
   const t=use[layer.slice(6)];
   return t&&Object.hasOwn(t,id)?t[id]:null;// not selected or denied: omitted
  };
  const text=layout.compose(layout.BIBLE_BLOCK,resolve)+layout.compose(layout.GUIDE_BLOCK,resolve);
  if(fallbacks.length)warn('[skills] crow legacy fallback:',fallbacks.map(f=>f.name+':'+f.why).join(', '));
  return Object.freeze({text,engine:'on',manifest:Object.freeze(manifest),fallbacks:Object.freeze(fallbacks),denied:Object.freeze(denied)});
 }
 return crowContext;
}
const crowContext=createCrowContext();
module.exports=Object.freeze({crowContext,createCrowContext,legacyText,legacyResolve,skillSegments,contentSha,NEEDED,SKILLS_ROOT});
