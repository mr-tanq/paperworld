'use strict';
/* L12 — Director Context Architecture: the shared, deterministic Director Context Composer.
 *
 * Every Director prompt is a list of PARTS. Each part belongs to exactly one logical LAYER and comes
 * from one registered SOURCE. The composer only CONCATENATES the parts in the order the surface's recipe
 * gives (server/director-context/recipes.cjs): it never reorders, trims, wraps or adds a byte, so the
 * prompt text is exactly what the builders sent before L12 (pinned by the golden fixture).
 *
 * What the composer adds is ENFORCEMENT and a MANIFEST:
 *   - a source may be used only by the Directors (and surfaces) registered for it below. A part from
 *     another Director's project (Luna's knowledge in Crow's prompt, Dave's calendar or Mike's portfolio
 *     anywhere but their own chat) throws `context_source_denied` before any AI call;
 *   - the trusted-evidence layer accepts only the existing, owner-authenticated reads (Dave's calendar,
 *     Mike's portfolio). No new live retrieval is activated here: the composer has no network, no
 *     filesystem and no AI, and Luna's L9 evidence is NOT wired into any prompt;
 *   - a deterministic manifest for internal tests: layers, sources, byte lengths and, for PUBLIC parts
 *     only (committed code text), a sha256. Private parts (memory, conversation, the request, owner data)
 *     carry their length only, never a hash or any of their text.
 * The 7 layers (L12 brief): */
const crypto=require('node:crypto');
// Director -> project, from the same agent table the Skills registry reads (the composer does not use the
// Skills Engine: Crow's skills are selected only by server/crow/crow-context.cjs, unchanged).
const {AGENTS}=require('../../js/agents.js');
const PROJECT_OF=Object.freeze(Object.fromEntries(Object.entries(AGENTS).filter(([,a])=>a.role==='director').map(([id,a])=>[id,a.project])));
const LAYERS=Object.freeze(['identity','project_knowledge','approved_memory','trusted_evidence','skills','permissions','conversation']);
// Surfaces where a prompt is composed today (see tests/golden/prompt-capture.cjs).
const SURFACES=Object.freeze(['chat','delegation','matt_summary','idea','thursday-song','weekly-shop','daily-research',
 // Luna Intelligence Stage 1: the Developer task planner (Luna and Joey) and Luna's read-only investigation turns.
 'task-planning','investigation-scope','investigation-review']);
const ALL=Object.freeze(Object.keys(PROJECT_OF));
const MATT='matt',LUNA='listening-director';
// Registered sources: layer, who may receive it, on which surfaces, and whether its text is private.
// `directors` lists the Directors whose OWN prompt may contain it; Matt's summary is listed separately
// with the Director whose report it summarises (`about`).
const S=(layer,directors,surfaces,priv=false,about=null)=>Object.freeze({layer,directors:Object.freeze(directors),
 surfaces:Object.freeze(surfaces),private:priv,about:about&&Object.freeze(about)});
const SOURCES=Object.freeze({
 // identity
 'director-identity':S('identity',ALL,['chat','delegation','idea','thursday-song','weekly-shop','daily-research']),
 'planner-identity':S('identity',['listening-director','pokemon-director'],['task-planning']),
 'investigator-identity':S('identity',[LUNA],['investigation-scope','investigation-review']),
 'language-policy':S('identity',[...ALL,MATT],['chat','delegation','matt_summary']),
 'matt-identity':S('identity',[MATT],['matt_summary']),
 // permissions and safety constraints
 'director-permissions':S('permissions',ALL,['chat','delegation','idea','thursday-song','weekly-shop']),
 'planner-rules':S('permissions',['listening-director','pokemon-director'],['task-planning']),
 'investigation-rules':S('permissions',[LUNA],['investigation-review']),
 'director-actions':S('permissions',['studio-director','wellbeing-director'],['chat']),
 'matt-rules':S('permissions',[MATT],['matt_summary']),
 // project knowledge (each Director's own project only)
 'luna-knowledge':S('project_knowledge',['listening-director',MATT],['chat','delegation','idea','matt_summary'],false,['listening-director']),
 'dave-guide':S('project_knowledge',['wellbeing-director'],['chat','delegation']),
 'james-guide':S('project_knowledge',['shop-director'],['chat','weekly-shop','daily-research']),
 'mike-guide':S('project_knowledge',['markets-director'],['chat']),
 'crow-reference-dossier':S('project_knowledge',['studio-director'],['chat','delegation'],true),
 'planner-project-context':S('project_knowledge',['listening-director','pokemon-director'],['task-planning'],true),
 // owner-approved memory
 'approved-memory':S('approved_memory',ALL,['chat','delegation','idea','thursday-song'],true),
 'planner-memory':S('approved_memory',['listening-director','pokemon-director'],['task-planning'],true),
 'investigation-memory':S('approved_memory',[LUNA],['investigation-scope','investigation-review'],true),
 'colleague-notes':S('approved_memory',['listening-director','studio-director','pokemon-director'],['delegation'],true),
 // trusted evidence: existing owner-authenticated reads only (no new retrieval)
 'dave-calendar':S('trusted_evidence',['wellbeing-director'],['chat'],true),
 'mike-portfolio':S('trusted_evidence',['markets-director'],['chat'],true),
 'team-snapshot':S('trusted_evidence',[MATT],['matt_summary'],true),
 // The read-only investigation's allowlisted repository read (server/listening-repo-reader.cjs, pre-existing).
 'repo-evidence':S('trusted_evidence',[LUNA],['investigation-review'],true),
 // skills (Crow's Skills Engine output, its manifest is recorded as-is)
 'crow-context':S('skills',['studio-director'],['chat','delegation','thursday-song']),
 'crow-brief-check':S('skills',['studio-director'],['chat','delegation']),
 // Luna Skills (L14): selected by server/luna/luna-skills.cjs through the Skills Engine; OFF by default.
 'luna-skills':S('skills',[LUNA],['chat','delegation','idea','task-planning','investigation-review']),
 // conversation context and current request
 'reply-language':S('conversation',[...ALL,MATT],['chat','delegation','matt_summary']),
 'task-instructions':S('conversation',ALL,['idea','thursday-song','weekly-shop']),
 'thread-history':S('conversation',[...ALL,MATT],['chat','delegation','matt_summary'],true),
 'own-earlier-work':S('conversation',ALL,['idea','thursday-song','weekly-shop'],true),
 'current-request':S('conversation',[...ALL,MATT],['chat','delegation','matt_summary'],true),
 'director-report':S('conversation',[MATT],['matt_summary'],true),
 'research-request':S('conversation',['shop-director'],['daily-research'],true),
 'planner-instructions':S('conversation',['listening-director','pokemon-director'],['task-planning']),
 'planner-request':S('conversation',['listening-director','pokemon-director'],['task-planning'],true),
 'investigation-instructions':S('conversation',[LUNA],['investigation-scope','investigation-review']),
 'investigation-request':S('conversation',[LUNA],['investigation-scope','investigation-review'],true),
 'worker-report':S('conversation',[LUNA],['investigation-review'],true)
});
// Private projects: their Director's private context never reaches anyone else.
const PRIVATE_SOURCES=Object.freeze({'wellbeing-director':['dave-guide','dave-calendar'],'markets-director':['mike-guide','mike-portfolio']});
const sha256=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
function deny(code){const e=new Error(code);e.code=code;throw e}
// One part: [layer, source, text]. The layer is stated by the recipe AND checked against the source.
function part(layer,source,text){return Object.freeze({layer,source,text})}
function composeContext({directorId,surface,about=null,parts}){
 const actor=directorId;
 if(actor!==MATT&&!Object.hasOwn(PROJECT_OF,actor))deny('context_unknown_director');
 if(!SURFACES.includes(surface))deny('context_unknown_surface');
 if(actor===MATT&&(!about||!Object.hasOwn(PROJECT_OF,about)))deny('context_unknown_subject');
 if(!Array.isArray(parts))deny('context_bad_parts');
 let text='';const rows=[];
 for(const p of parts){
  if(!p||typeof p.text!=='string')deny('context_bad_part');
  if(!Object.hasOwn(SOURCES,p.source))deny('context_unknown_source');
  const src=SOURCES[p.source];
  if(p.layer!==src.layer||!LAYERS.includes(p.layer))deny('context_layer_mismatch');
  if(p.text==='')continue;// an absent part adds nothing, exactly as the old `cond?x:''`
  if(!src.directors.includes(actor)||!src.surfaces.includes(surface))deny('context_source_denied');
  // Matt carries a Director's material only when summarising that Director's own report.
  if(actor===MATT&&src.about&&!src.about.includes(about))deny('context_source_denied');
  text+=p.text;
  const bytes=Buffer.byteLength(p.text,'utf8');
  rows.push(Object.freeze({layer:p.layer,source:p.source,bytes,private:src.private,sha256:src.private?null:sha256(p.text)}));
 }
 const layers=LAYERS.map(layer=>{const r=rows.filter(x=>x.layer===layer);
  return Object.freeze({layer,parts:r.length,bytes:r.reduce((n,x)=>n+x.bytes,0)})});
 const manifest=Object.freeze({version:'director-context/v1',directorId:actor,...(actor===MATT?{about}:{}),surface,
  project:actor===MATT?PROJECT_OF[about]:PROJECT_OF[actor],bytes:Buffer.byteLength(text,'utf8'),
  layers:Object.freeze(layers),parts:Object.freeze(rows)});
 return Object.freeze({text,manifest});
}
// The manifest with Crow's skill manifest attached (names, versions, content hashes of committed skills).
function withSkills(composed,crow){
 if(!crow)return composed;
 return Object.freeze({text:composed.text,manifest:Object.freeze({...composed.manifest,skills:Object.freeze({engine:crow.engine,
  selected:Object.freeze(crow.manifest.map(m=>Object.freeze({name:m.name,version:m.version,contentSha256:m.contentSha256,source:m.source}))),
  fallbacks:Object.freeze(crow.fallbacks.map(f=>f.name)),denied:Object.freeze(crow.denied.map(d=>d.name+':'+d.reason))})})});
}
// The manifest with Luna's skill selection attached (L14): flag state, the explicit task context, the selected
// skill (name, version, file sha256, content sha256) and every denial. Recorded even when nothing was selected.
function withLunaSkills(composed,luna){
 if(!luna)return composed;
 return Object.freeze({text:composed.text,manifest:Object.freeze({...composed.manifest,lunaSkills:luna.manifest})});
}
module.exports=Object.freeze({composeContext,withSkills,withLunaSkills,part,LAYERS,SURFACES,SOURCES,PRIVATE_SOURCES,MATT});
