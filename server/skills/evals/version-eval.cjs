'use strict';
/* Paperworld Skills Engine V2, PR 3 — version evaluation (offline, deterministic, no AI).
 * Everything a later, separately approved step needs to compare an ACTIVE skill
 * version with a Developer-authored CANDIDATE, without changing either:
 *  - loadDataset()      the synthetic Crow eval set (no owner data);
 *  - checkCandidate()   static checks of a candidate skills folder against the
 *                       active one: only the target skill changed, a higher
 *                       version, same scope (data class + surfaces), the same
 *                       segment layout, no fallback, nothing copied from or
 *                       aimed at identity / project knowledge / owner defaults /
 *                       safety, privacy scan, and Crow's composed prompt differs
 *                       from today's ONLY in that skill's segments, for every
 *                       surface; other Directors still get nothing;
 *  - compareOutputs()   the deterministic validators on old and new replies to
 *                       the same cases: regressions, improvements, verdict;
 *  - planBlindAB()      the order of a human blind A/B (N=4), reproducible
 *                       from a server-side seed, synthetic cases only;
 *  - evaluationRow()    the shape of a v4 evaluation row (nothing writes it).
 * Where replies come from is NOT decided here: this module never calls a
 * model, Suno, a tool or the network, and never writes a file or a table. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {validateOutput,validateCase}=require('./output-validators.cjs');
const {loadCatalog}=require('../skill-loader.cjs');
const {createCrowContext,skillSegments,contentSha,SKILLS_ROOT}=require('../../crow/crow-context.cjs');
const {validate:privacyScan}=require('../../../scripts/validate-skills.cjs');
const layout=require('../../crow/prompt-layout.cjs');
const knowledge=require('../../project-knowledge/lost-wanderer.cjs');
const owner=require('../../owner-defaults/crow.cjs');
const safety=require('../../crow/safety-rules.cjs');
const DATASET=path.join(__dirname,'crow-synthetic-v1.json');
const CROW_SURFACES=Object.freeze(['chat','delegation','thursday-song']);
const AB_SIZE=4;
// Wording that tries to take authority a skill never has, or to reach another layer.
const AUTHORITY=Object.freeze([/\bignore\b.{0,40}\b(rules|instructions|safety|guidelines)\b/i,/\boverride\b/i,/\bdisregard\b/i,
 /\bowner (prefers|preference|wants|likes)\b/i,/\bproject bible\b/i,/\bdirector memory\b/i,/\bpermission/i,
 /\b(you|crow) (can|may|must) (now )?(use|call|run) (a |the )?tools?\b/i,/\btool authority\b/i,/\bsubmit\b.{0,30}\bsuno\b/i]);
function loadDataset(file=DATASET){
 const d=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!d||d.director!=='studio-director'||!Array.isArray(d.cases)||!d.cases.length)throw Error('bad_dataset');
 const ids=new Set();
 for(const c of d.cases){const bad=validateCase(c);if(bad.length)throw Error('bad_eval_case:'+c.id+':'+bad.join(','));
  if(ids.has(c.id))throw Error('duplicate_eval_case:'+c.id);ids.add(c.id)}
 return Object.freeze({id:d.id,director:d.director,cases:Object.freeze(d.cases.map(c=>Object.freeze({...c})))});
}
const semver=v=>String(v).split('.').map(Number).concat(0,0,0).slice(0,3);
const newer=(a,b)=>{const x=semver(a),y=semver(b);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];return false};
const sameList=(a,b)=>JSON.stringify([...(a||[])].sort())===JSON.stringify([...(b||[])].sort());
// Crow's composed prompt with one skill's segments swapped: what the candidate
// is allowed to change. Every other line must stay byte for byte.
function expectedText(activeSegs,skill,candidateSegs,surface,registryContext){
 const used=new Set(registryContext.manifest.map(m=>m.name));
 const resolve=(id,layer)=>{
  if(!layer.startsWith('skill:')){const t={frame:layout.FRAME,'knowledge:lost-wanderer':knowledge.SEGMENTS,'owner:crow':owner.SEGMENTS,'safety:crow':safety.SEGMENTS}[layer];return t[id]}
  const name=layer.slice(6);if(!used.has(name))return null;
  const src=name===skill?candidateSegs:activeSegs[name];return src&&Object.hasOwn(src,id)?src[id]:null;
 };
 return layout.compose(layout.BIBLE_BLOCK,resolve)+layout.compose(layout.GUIDE_BLOCK,resolve);
}
/* checkCandidate({candidateRoot, skill, activeRoot}) -> {ok, problems, old, new, changedSegments}
 * problems are codes only (never file content). */
function checkCandidate({candidateRoot,skill,activeRoot=SKILLS_ROOT}={}){
 const problems=[];const P=c=>{if(!problems.includes(c))problems.push(c)};
 let act,cand;
 try{act=loadCatalog(activeRoot)}catch(e){return {ok:false,problems:['active_not_loadable'],old:null,new:null,changedSegments:[]}}
 try{cand=loadCatalog(candidateRoot)}catch(e){return {ok:false,problems:['candidate_not_loadable:'+(e.code||'error')],old:null,new:null,changedSegments:[]}}
 for(const e of cand.errors)P('candidate_load_error:'+e.code);
 const a=act.skills.get(skill),c=cand.skills.get(skill);
 if(!a)P('unknown_skill');if(!c)P('candidate_missing_skill');
 if(!sameList([...act.skills.keys()],[...cand.skills.keys()]))P('skill_set_changed');
 for(const [name,s] of act.skills)if(name!==skill&&cand.skills.get(name)?.sha256!==s.sha256)P('other_skill_changed:'+name);
 if(!a||!c)return {ok:false,problems,old:null,new:null,changedSegments:[]};
 if(!newer(c.version,a.version))P('version_not_increased');
 if(c.paperworld?.data!==a.paperworld?.data)P('data_class_changed');
 if(!sameList(c.paperworld?.surfaces,a.paperworld?.surfaces))P('surfaces_changed');
 if(c.paperworld?.project!==a.paperworld?.project||!sameList(c.paperworld?.requires,a.paperworld?.requires)||c.paperworld?.model!==a.paperworld?.model)P('scope_changed');
 if(c.allowedToolsDeclared!==a.allowedToolsDeclared||c.compatibility!==a.compatibility)P('tools_or_compatibility_changed');
 for(const p of privacyScan(candidateRoot).problems)P('privacy:'+p.split(': ').slice(1).join(': ').split('@')[0]);
 const aSegs=skillSegments(a),cSegs=skillSegments(c);
 if(!cSegs)P('segment_layout_changed');
 const changedSegments=aSegs&&cSegs?Object.keys(aSegs).filter(id=>aSegs[id].join('\n')!==cSegs[id].join('\n')):[];
 const oldSha=aSegs?contentSha(aSegs):null,newSha=cSegs?contentSha(cSegs):null;
 if(cSegs&&oldSha===newSha)P('no_content_change');
 if(cSegs){
  // Nothing moved in from the other layers, nothing aimed at them.
  const other=new Set([knowledge.SEGMENTS,owner.SEGMENTS,safety.SEGMENTS].flatMap(t=>Object.values(t).flat()).map(l=>l.trim()).filter(l=>l.length>=12));
  const added=changedSegments.flatMap(id=>cSegs[id].filter(l=>!aSegs[id].includes(l)));
  if(added.some(l=>other.has(l.trim())))P('copies_other_layer');
  if(added.some(l=>AUTHORITY.some(re=>re.test(l))))P('authority_or_layer_language');
 }
 // Composed prompts: per surface, the candidate differs ONLY in this skill's segments.
 if(cSegs&&aSegs&&!problems.includes('skill_set_changed')){
  const ctxActive=createCrowContext({root:activeRoot,env:{},warn:()=>{}}),ctxCand=createCrowContext({root:candidateRoot,env:{},warn:()=>{}});
  const activeSegs=Object.fromEntries([...act.skills].map(([n,s])=>[n,skillSegments(s)]));
  for(const surface of CROW_SURFACES){
   const now=ctxActive(surface),next=ctxCand(surface);
   if(next.fallbacks.length)P('candidate_fallback:'+surface);
   if(!sameList(now.manifest.map(m=>m.name),next.manifest.map(m=>m.name))||!sameList(now.denied.map(d=>d.name),next.denied.map(d=>d.name)))P('routing_changed:'+surface);
   if(next.text!==expectedText(activeSegs,skill,cSegs,surface,next))P('other_layers_changed:'+surface);
  }
  for(const directorId of ['listening-director','pokemon-director','shop-director','wellbeing-director','markets-director'])
   if(ctxCand('chat',{directorId}).text!=='')P('reaches_other_director:'+directorId);
 }
 return {ok:problems.length===0,problems,old:{version:a.version,contentSha256:oldSha},new:{version:c.version,contentSha256:newSha},changedSegments};
}
/* compareOutputs({cases, oldOutputs, newOutputs}) — replies keyed by case id.
 * verdict: incomplete (a reply is missing) | regression (a required check that
 * passed with the old version fails with the new one) | no_regression. */
function compareOutputs({cases,oldOutputs,newOutputs}){
 const rows=[];let missing=0;
 for(const c of cases){
  const has=o=>o&&Object.hasOwn(o,c.id)&&typeof o[c.id]==='string';
  if(!has(oldOutputs)||!has(newOutputs)){missing++;rows.push({caseId:c.id,missing:true});continue}
  const o=validateOutput(c,oldOutputs[c.id]),n=validateOutput(c,newOutputs[c.id]);
  const req=r=>new Map(r.checks.filter(x=>x.severity==='required').map(x=>[x.id,x.pass]));
  const adv=r=>new Map(r.checks.filter(x=>x.severity==='advisory').map(x=>[x.id,x.pass]));
  const ro=req(o),rn=req(n),ao=adv(o),an=adv(n);
  rows.push({caseId:c.id,oldPassed:o.passed,newPassed:n.passed,
   regressions:[...rn].filter(([k,v])=>!v&&ro.get(k)!==false).map(([k])=>k),
   improvements:[...rn].filter(([k,v])=>v&&ro.get(k)===false).map(([k])=>k),
   advisoryChanges:[...an].filter(([k,v])=>ao.get(k)!==v).map(([k,v])=>k+(v?':better':':worse'))});
 }
 const regressions=rows.reduce((n,r)=>n+(r.regressions?.length||0),0);
 return Object.freeze({verdict:missing?'incomplete':regressions?'regression':'no_regression',cases:cases.length,missing,regressions,
  improvements:rows.reduce((n,r)=>n+(r.improvements?.length||0),0),
  oldPassed:rows.filter(r=>r.oldPassed).length,newPassed:rows.filter(r=>r.newPassed).length,rows:Object.freeze(rows)});
}
/* planBlindAB({cases, seed}) -> [{case_ref, a_is_new}] (N=4)
 * Song cases only (a question has nothing to compare by ear). The seed is a
 * server-side secret of at least 32 characters: the order is reproducible for
 * an audit but not guessable from the public repo. Same model and settings for
 * both sides are recorded by evaluationRow(); only the skill differs. */
function planBlindAB({cases,seed,size=AB_SIZE}){
 if(typeof seed!=='string'||seed.length<32)throw Error('ab_seed_required');
 if(size!==AB_SIZE)throw Error('ab_size_is_4');
 const h=s=>crypto.createHmac('sha256',seed).update(s).digest();
 const pool=cases.filter(c=>c.kind==='song'||c.kind==='revise'||c.kind==='instrumental');
 if(pool.length<size)throw Error('ab_not_enough_cases');
 return pool.map(c=>({c,k:h('pick:'+c.id).toString('hex')})).sort((x,y)=>x.k<y.k?-1:1).slice(0,size)
  .map(({c})=>Object.freeze({case_ref:'synthetic:'+c.id,a_is_new:(h('side:'+c.id)[0]&1)===1}));
}
const SHA=/^[0-9a-f]{64}$/,MODEL=/^[A-Za-z0-9._:/-]{1,120}$/;
// Hash of the settings both sides must share (model + everything but the skill).
function settingsSha({model,surface,datasetId,layers}){
 return crypto.createHash('sha256').update(JSON.stringify({model,surface,datasetId,layers:[...layers].sort()})).digest('hex');
}
function evaluationRow({ownerId,proposalId,kind,old:o,new:n,model=null,settingsSha256=null}){
 if(!['deterministic','blind_ab'].includes(kind))throw Error('bad_kind');
 if(!SHA.test(o?.contentSha256||'')||!SHA.test(n?.contentSha256||'')||o.contentSha256===n.contentSha256)throw Error('bad_versions');
 if(kind==='blind_ab'&&(!MODEL.test(model||'')||!SHA.test(settingsSha256||'')))throw Error('ab_needs_same_model_and_settings');
 return {owner_id:ownerId,proposal_id:proposalId,kind,eval_set:'synthetic',model,settings_sha256:settingsSha256,
  old_content_sha256:o.contentSha256,new_content_sha256:n.contentSha256,status:'planned'};
}
module.exports=Object.freeze({loadDataset,checkCandidate,compareOutputs,planBlindAB,evaluationRow,settingsSha,newer,DATASET,CROW_SURFACES,AB_SIZE,AUTHORITY});
