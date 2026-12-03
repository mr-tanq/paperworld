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
 *                       The change must be small: ONE segment, at most 5
 *                       changed lines (approved plan: "about 5 lines");
 *  - compareOutputs()   DETERMINISTIC CHECKS (format and rules, not creative
 *                       quality) on old and new replies to the same cases:
 *                       a regression verdict AND, separately, release
 *                       eligibility (persistent failures still block);
 *  - releaseGate()      candidate checks + comparison together;
 *  - planBlindAB()      the order of a human blind A/B (N=4), reproducible
 *                       from a server-side seed, synthetic cases only;
 *  - currentSettings()  the fingerprint of everything both A/B sides share:
 *                       model + parameters, dataset content, composition
 *                       order and the content hash of every unchanged layer;
 *  - evaluationRow()    the shape of a v4 evaluation row (nothing writes it).
 * Where replies come from is NOT decided here: this module never calls a
 * model, Suno, a tool or the network, and never writes a file or a table. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {validateOutput,validateCase,BASIS}=require('./output-validators.cjs');
const {loadCatalog}=require('../skill-loader.cjs');
const {createCrowContext,skillSegments,contentSha,NEEDED,SKILLS_ROOT}=require('../../crow/crow-context.cjs');
const {validate:privacyScan}=require('../../../scripts/validate-skills.cjs');
const layout=require('../../crow/prompt-layout.cjs');
const knowledge=require('../../project-knowledge/lost-wanderer.cjs');
const owner=require('../../owner-defaults/crow.cjs');
const safety=require('../../crow/safety-rules.cjs');
const DATASET=path.join(__dirname,'crow-synthetic-v1.json');
const CROW_SURFACES=Object.freeze(['chat','delegation','thursday-song']);
const AB_SIZE=4;
const SHA=/^[0-9a-f]{64}$/,MODEL=/^[A-Za-z0-9._:/-]{1,120}$/;
// The agreed size of one proposal (approved V2 plan): ONE segment, about 5 lines.
const CHANGE_LIMITS=Object.freeze({segments:1,lines:5,addedChars:800});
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
/* changedLines(before, after) — line diff (LCS): a changed line counts once
 * (removed + added in its place), so lines = max(removed, added). */
function changedLines(before,after){
 const a=before||[],b=after||[],m=a.length,n=b.length;
 const L=Array.from({length:m+1},()=>new Array(n+1).fill(0));
 for(let i=m-1;i>=0;i--)for(let j=n-1;j>=0;j--)L[i][j]=a[i]===b[j]?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);
 const same=L[0][0],removed=m-same,added=n-same;
 const kept=new Set();for(let i=0,j=0;i<m&&j<n;){if(a[i]===b[j]){kept.add(j);i++;j++}else if(L[i+1][j]>=L[i][j+1])i++;else j++}
 const addedChars=b.reduce((t,l,j)=>t+(kept.has(j)?0:l.length),0);
 return {lines:Math.max(removed,added),removed,added,addedChars};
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
 // Small, reviewable changes only: one segment, at most ~5 changed lines.
 const size=aSegs&&cSegs?changedSegments.reduce((n,id)=>{const d=changedLines(aSegs[id],cSegs[id]);
  return {lines:n.lines+d.lines,addedChars:n.addedChars+d.addedChars}},{lines:0,addedChars:0}):{lines:0,addedChars:0};
 if(changedSegments.length>CHANGE_LIMITS.segments)P('too_many_segments_changed');
 if(size.lines>CHANGE_LIMITS.lines)P('too_many_lines_changed');
 if(size.addedChars>CHANGE_LIMITS.addedChars)P('too_much_text_added');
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
 return {ok:problems.length===0,problems,old:{version:a.version,contentSha256:oldSha},new:{version:c.version,contentSha256:newSha},changedSegments,
  change:{segments:changedSegments.length,...size,limits:CHANGE_LIMITS}};
}
/* compareOutputs({cases, oldOutputs, newOutputs}) — replies keyed by case id.
 * Two separate answers, both from DETERMINISTIC CHECKS only (format and rules,
 * not creative quality or full brief compliance):
 *  - verdict: is the new version WORSE than the old one?
 *      incomplete    no cases, or a reply is missing;
 *      regression    a required check that passed with the old version fails;
 *      no_regression nothing got worse (it may still fail checks!).
 *  - release.status: may the new version go further (to the owner's blind A/B)?
 *      eligible_for_release only when the verdict is no_regression AND every
 *      required check passes for the new version on every case. A required
 *      check failing with BOTH versions is still a failure ("persistent").
 * Neither is a decision to release: the owner decides after the blind A/B. */
function compareOutputs({cases,oldOutputs,newOutputs}){
 const list=Array.isArray(cases)?cases:[];
 const rows=[];let missing=0;
 for(const c of list){
  const has=o=>o&&Object.hasOwn(o,c.id)&&typeof o[c.id]==='string';
  if(!has(oldOutputs)||!has(newOutputs)){missing++;rows.push(Object.freeze({caseId:c.id,missing:true}));continue}
  const o=validateOutput(c,oldOutputs[c.id]),n=validateOutput(c,newOutputs[c.id]);
  const req=r=>new Map(r.checks.filter(x=>x.severity==='required').map(x=>[x.id,x.pass]));
  const adv=r=>new Map(r.checks.filter(x=>x.severity==='advisory').map(x=>[x.id,x.pass]));
  const ro=req(o),rn=req(n),ao=adv(o),an=adv(n);
  const failing=[...rn].filter(([,v])=>!v).map(([k])=>k);
  rows.push(Object.freeze({caseId:c.id,oldPassed:o.passed,newPassed:n.passed,
   regressions:failing.filter(k=>ro.get(k)!==false),
   persistentFailures:failing.filter(k=>ro.get(k)===false),
   improvements:[...rn].filter(([k,v])=>v&&ro.get(k)===false).map(([k])=>k),
   advisoryChanges:[...an].filter(([k,v])=>ao.get(k)!==v).map(([k,v])=>k+(v?':better':':worse'))}));
 }
 const sum=k=>rows.reduce((n,r)=>n+(r[k]?.length||0),0);
 const regressions=sum('regressions'),persistent=sum('persistentFailures');
 const verdict=!list.length||missing?'incomplete':regressions?'regression':'no_regression';
 const blockers=[];
 if(!list.length)blockers.push('empty_eval_set');
 if(missing)blockers.push('missing_replies');
 if(regressions)blockers.push('regression');
 if(persistent)blockers.push('persistent_required_failures');
 return Object.freeze({basis:BASIS,verdict,cases:list.length,missing,regressions,persistentFailures:persistent,improvements:sum('improvements'),
  oldPassed:rows.filter(r=>r.oldPassed).length,newPassed:rows.filter(r=>r.newPassed).length,
  release:Object.freeze({status:blockers.length?'not_eligible':'eligible_for_release',blockers:Object.freeze(blockers)}),
  rows:Object.freeze(rows)});
}
/* releaseGate({candidate, comparison}) — both deterministic gates together:
 * the candidate's static checks AND the reply comparison. Passing it only
 * means "may be shown to the owner for the blind A/B"; it never releases. */
function releaseGate({candidate,comparison}){
 const blockers=[];
 if(!candidate||candidate.ok!==true)blockers.push('candidate_checks_failed');
 if(!comparison||comparison.release?.status!=='eligible_for_release')blockers.push(...(comparison?.release?.blockers||['no_comparison']));
 return Object.freeze({basis:BASIS,status:blockers.length?'not_eligible':'eligible_for_release',blockers:Object.freeze(blockers),
  next:'owner_blind_ab'});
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
// Canonical JSON (sorted keys) for hashing.
const canon=v=>Array.isArray(v)?'['+v.map(canon).join(',')+']':v&&typeof v==='object'
 ?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}':JSON.stringify(v===undefined?null:v);
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
const MODEL_PARAMS=/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;
/* settingsFingerprint() — the sha256 of EVERYTHING both sides of a comparison
 * must share; only the target skill may differ:
 *   model id + model parameters (every parameter, e.g. reasoning effort, max
 *   output), surface, the dataset id AND the dataset content hash, the
 *   composition order (layout segment ids + layers, in order), the content
 *   hash of every unchanged layer (frame, project knowledge, owner defaults,
 *   safety, every other skill), and the validators' version. */
function settingsFingerprint({model,modelParams,surface,datasetId,datasetSha256,order,layerHashes,skill,validators=BASIS.version}){
 if(!MODEL.test(model||''))throw Error('settings_model');
 if(!modelParams||typeof modelParams!=='object'||Array.isArray(modelParams)||Object.keys(modelParams).some(k=>!MODEL_PARAMS.test(k)))throw Error('settings_model_params');
 if(!CROW_SURFACES.includes(surface))throw Error('settings_surface');
 if(typeof datasetId!=='string'||!SHA.test(datasetSha256||''))throw Error('settings_dataset');
 if(!Array.isArray(order)||!order.length)throw Error('settings_order');
 if(!layerHashes||!Object.keys(layerHashes).length||Object.values(layerHashes).some(h=>!SHA.test(h)))throw Error('settings_layers');
 if(Object.hasOwn(layerHashes,'skill:'+skill))throw Error('settings_includes_target_skill');
 return sha(canon({v:1,model,modelParams,surface,datasetId,datasetSha256,order,layerHashes,skill,validators}));
}
// The content hash of each layer of Crow's composition, from today's code and skills.
function layerHashesFor({skill,root=SKILLS_ROOT}){
 const seg=t=>sha(canon(t));
 const out={frame:seg(layout.FRAME),'knowledge:lost-wanderer':seg(knowledge.SEGMENTS),'owner:crow':seg(owner.SEGMENTS),'safety:crow':seg(safety.SEGMENTS)};
 // Crow's composition only: other Directors' skills (Luna) are not layers of Crow's prompt.
 for(const [name,s] of loadCatalog(root).skills){if(name===skill||!Object.hasOwn(NEEDED,name))continue;const g=skillSegments(s);if(!g)throw Error('settings_skill_layout:'+name);out['skill:'+name]=contentSha(g)}
 return out;
}
/* currentSettings({model, modelParams, surface, skill}) -> {settingsSha256, parts}
 * built from the repository as it is: dataset file, layout order, layer hashes. */
function currentSettings({model,modelParams,surface,skill,datasetFile=DATASET,root=SKILLS_ROOT}){
 const raw=fs.readFileSync(datasetFile,'utf8');
 const parts={model,modelParams,surface,datasetId:JSON.parse(raw).id,datasetSha256:sha(raw),
  order:[...layout.BIBLE_BLOCK,...layout.GUIDE_BLOCK].map(([id,layer])=>id+'@'+layer),layerHashes:layerHashesFor({skill,root}),skill};
 return Object.freeze({settingsSha256:settingsFingerprint(parts),parts:Object.freeze(parts)});
}
function evaluationRow({ownerId,proposalId,kind,old:o,new:n,model=null,settingsSha256=null}){
 if(!['deterministic','blind_ab'].includes(kind))throw Error('bad_kind');
 if(!SHA.test(o?.contentSha256||'')||!SHA.test(n?.contentSha256||'')||o.contentSha256===n.contentSha256)throw Error('bad_versions');
 if(kind==='blind_ab'&&(!MODEL.test(model||'')||!SHA.test(settingsSha256||'')))throw Error('ab_needs_same_model_and_settings');
 return {owner_id:ownerId,proposal_id:proposalId,kind,eval_set:'synthetic',model,settings_sha256:settingsSha256,
  old_content_sha256:o.contentSha256,new_content_sha256:n.contentSha256,status:'planned'};
}
module.exports=Object.freeze({loadDataset,checkCandidate,compareOutputs,releaseGate,planBlindAB,evaluationRow,settingsFingerprint,currentSettings,layerHashesFor,
 changedLines,newer,DATASET,CROW_SURFACES,AB_SIZE,AUTHORITY,CHANGE_LIMITS});
