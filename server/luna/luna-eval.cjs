'use strict';
/* Luna Intelligence Stage 3 (L17) — the Evaluation Framework for Luna's three skills (offline, deterministic, no AI).
 * Luna's counterpart of server/skills/evals/version-eval.cjs, reusing its rules (one segment, at most 5 changed
 * lines and 800 added characters, a higher version, same scope, privacy scan, no authority language) with Luna's
 * own composition (server/luna/luna-skills.cjs):
 *  - lunaActive(env)        the active version of each Luna skill as Luna's selector would load it (content hash of
 *                           the exact prompt block). When Luna Skills are OFF (or the global rollback is on) every
 *                           skill is reported as not active ('disabled'): no candidate is possible;
 *  - lunaSegmentMap(skill)  the skill's segments by id (for the proposal diff);
 *  - checkLunaCandidate()   static checks of a candidate skills folder: only the target skill changed; for every
 *                           Luna surface and task, the selected text differs ONLY when that skill is selected;
 *                           Crow and every other Director still get exactly what they got before;
 *  - loadLunaDataset()      the synthetic Luna eval set (luna-synthetic-v1.json): cases for her three skills;
 *  - compareLunaOutputs()   DETERMINISTIC rule checks (L16 validators) on old and new outputs of the same cases.
 *                           'no_violation_found' is not a pass and never a quality verdict: the comparison only
 *                           says whether a new rule FAILURE appeared (regression) and whether any remains;
 *  - lunaAbPlan()           what a FUTURE blind A/B would need: 4 synthetic cases x 2 versions = exactly 8 calls.
 *                           It is a plan only: status 'requires_separate_budget_approval'. Nothing here runs it.
 * Never calls a model, the network or a tool; never writes a file or a table. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {newer,changedLines,AUTHORITY,CHANGE_LIMITS}=require('../skills/evals/version-eval.cjs');
const {validate:privacyScan}=require('../../scripts/validate-skills.cjs');
const {createLunaSkills,lunaSegments,blockText,lunaActive,catalogOf:loadCatalog,LAYOUT,TASK_SKILL,SKILLS_ROOT}=require('./luna-skills.cjs');
const {createCrowContext}=require('../crow/crow-context.cjs');
const {validateTurn,APPLIES}=require('./validators.cjs');
const {lunaKnowledge,SURFACES:KNOWLEDGE_SURFACES}=require('../project-knowledge/luna-knowledge.cjs');
const LUNA='listening-director';
const DATASET=path.join(__dirname,'..','skills','evals','luna-synthetic-v1.json');
const SKILLS=Object.freeze(Object.values(TASK_SKILL));
// Every way Luna's selector can be asked for a skill: [composer surface, task].
const SELECTIONS=Object.freeze([['chat','investigate'],['chat','build'],['delegation','investigate'],['delegation','build'],
 ['idea',undefined],['task-planning',undefined],['investigation-review',undefined]]);
// Production surfaces that select a Luna skill -> their fixed task (luna-skills FIXED_TASK).
const EVAL_SURFACES=Object.freeze({idea:'improve','task-planning':'build','investigation-review':'investigate'});
const AB=Object.freeze({cases:4,versions:2,calls:8});
const ON=Object.freeze({PAPERWORLD_LUNA_SKILLS:'on'});
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
const sameList=(a,b)=>JSON.stringify([...(a||[])].sort())===JSON.stringify([...(b||[])].sort());
function lunaSegmentMap(skill){
 const segs=lunaSegments(skill);if(!segs)return null;
 return Object.freeze(Object.fromEntries(LAYOUT[skill.name].map((id,i)=>[id,Object.freeze(segs[i].split('\n'))])));
}
const contentShaOf=skill=>{const segs=lunaSegments(skill);return segs?sha(blockText(skill,segs)):null};
// Lines of the non-skill layers Luna's prompts carry (project knowledge, operations, safety): never copied into a skill.
function otherLayerLines(){
 const texts=KNOWLEDGE_SURFACES.map(s=>{try{return lunaKnowledge(s)}catch(_){return ''}});
 return new Set(texts.join('\n').split('\n').map(l=>l.trim()).filter(l=>l.length>=12));
}
/* checkLunaCandidate({candidateRoot, skill, activeRoot}) -> {ok, problems, old, new, changedSegments, change} (codes only). */
function checkLunaCandidate({candidateRoot,skill,activeRoot=SKILLS_ROOT}={}){
 const problems=[];const P=c=>{if(!problems.includes(c))problems.push(c)};
 const none=extra=>({ok:false,problems:[...problems,...extra],old:null,new:null,changedSegments:[]});
 if(!SKILLS.includes(skill))return none(['not_a_luna_skill']);
 let act,cand;
 try{act=loadCatalog(activeRoot)}catch(_){return none(['active_not_loadable'])}
 try{cand=loadCatalog(candidateRoot)}catch(e){return none(['candidate_not_loadable:'+(e.code||'error')])}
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
 const aSegs=lunaSegmentMap(a),cSegs=lunaSegmentMap(c);
 if(!aSegs)P('active_segments_invalid');
 if(!cSegs)P('segment_layout_changed');// also: an action marker or a code fence in the text (Luna's FORBIDDEN)
 const changedSegments=aSegs&&cSegs?Object.keys(aSegs).filter(id=>aSegs[id].join('\n')!==cSegs[id].join('\n')):[];
 const oldSha=contentShaOf(a),newSha=contentShaOf(c);
 if(cSegs&&oldSha===newSha)P('no_content_change');
 const size=aSegs&&cSegs?changedSegments.reduce((n,id)=>{const d=changedLines(aSegs[id],cSegs[id]);
  return {lines:n.lines+d.lines,addedChars:n.addedChars+d.addedChars}},{lines:0,addedChars:0}):{lines:0,addedChars:0};
 if(changedSegments.length>CHANGE_LIMITS.segments)P('too_many_segments_changed');
 if(size.lines>CHANGE_LIMITS.lines)P('too_many_lines_changed');
 if(size.addedChars>CHANGE_LIMITS.addedChars)P('too_much_text_added');
 if(cSegs&&aSegs){
  const other=otherLayerLines();
  const added=changedSegments.flatMap(id=>cSegs[id].filter(l=>!aSegs[id].includes(l)));
  if(added.some(l=>other.has(l.trim())))P('copies_other_layer');
  if(added.some(l=>AUTHORITY.some(re=>re.test(l))))P('authority_or_layer_language');
 }
 // Composition: with Luna Skills ON, every selection gives the same skill; only the target skill's block changes.
 if(cSegs&&aSegs&&!problems.includes('skill_set_changed')){
  const quiet=()=>{};
  const now=createLunaSkills({root:activeRoot,env:ON,warn:quiet}),next=createLunaSkills({root:candidateRoot,env:ON,warn:quiet});
  for(const [surface,task] of SELECTIONS){
   const x=now(surface,{task}),y=next(surface,{task});
   const tag=surface+(task?':'+task:'');
   if(x.manifest.status!==y.manifest.status||!sameList(x.manifest.selected.map(s=>s.name),y.manifest.selected.map(s=>s.name)))P('routing_changed:'+tag);
   const picked=y.manifest.selected[0]?.name;
   if(picked===skill){if(y.text!==blockText(c,lunaSegments(c)))P('candidate_text_mismatch:'+tag)}
   else if(x.text!==y.text)P('other_selection_changed:'+tag);
  }
  // Luna's skills reach Luna only; Crow's composed prompts are byte-identical.
  for(const directorId of ['studio-director','pokemon-director','shop-director','wellbeing-director','markets-director'])
   if(next('chat',{directorId,task:'investigate'}).text!=='')P('reaches_other_director:'+directorId);
  const crowNow=createCrowContext({root:activeRoot,env:{},warn:quiet}),crowNext=createCrowContext({root:candidateRoot,env:{},warn:quiet});
  for(const surface of ['chat','delegation','thursday-song'])if(crowNow(surface).text!==crowNext(surface).text)P('crow_changed:'+surface);
 }
 return {ok:problems.length===0,problems,old:{version:a.version,contentSha256:oldSha},new:{version:c.version,contentSha256:newSha},
  changedSegments,change:{segments:changedSegments.length,...size,limits:CHANGE_LIMITS}};
}
const CASE_KEYS='brief,facts,id,skill,surface,task,turnKind';
function validateLunaCase(c){
 const p=[];
 if(!c||Object.keys(c).sort().join(',')!==CASE_KEYS)return ['keys'];
 if(!/^[a-z0-9-]{3,40}$/.test(c.id))p.push('id');
 if(!SKILLS.includes(c.skill))p.push('skill');
 if(TASK_SKILL[c.task]!==c.skill)p.push('task');
 // Only the surfaces where production really selects her skill (their task is fixed by the surface). Chat selects
 // no skill and the delegation result is Matt's summary: neither is a valid evaluation case.
 if(EVAL_SURFACES[c.surface]!==c.task)p.push('surface');
 if(!validateTurn({turnKind:c.turnKind,text:''}).length)p.push('turn_kind');
 if(typeof c.brief!=='string'||!c.brief.startsWith('Synthetic:')||c.brief.length>200)p.push('brief');
 if(!c.facts||typeof c.facts!=='object'||Array.isArray(c.facts))p.push('facts');
 return p;
}
function loadLunaDataset(file=DATASET){
 const d=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!d||d.director!==LUNA||!Array.isArray(d.cases)||!d.cases.length)throw Error('bad_dataset');
 const ids=new Set();
 for(const c of d.cases){const bad=validateLunaCase(c);if(bad.length)throw Error('bad_eval_case:'+c?.id+':'+bad.join(','));
  if(ids.has(c.id))throw Error('duplicate_eval_case:'+c.id);ids.add(c.id)}
 for(const s of SKILLS)if(d.cases.filter(c=>c.skill===s).length<AB.cases)throw Error('too_few_cases:'+s);
 return Object.freeze({id:d.id,director:d.director,sha256:sha(JSON.stringify(d)),cases:Object.freeze(d.cases.map(c=>Object.freeze({...c})))});
}
/* compareLunaOutputs({cases, oldOutputs, newOutputs, skill}) — outputs keyed by case id (only the skill's cases).
 * For a task_spec case the output is the raw planner JSON (it is also the validator's taskSpec fact). */
function compareLunaOutputs({cases,oldOutputs,newOutputs,skill}){
 const list=(Array.isArray(cases)?cases:[]).filter(c=>!skill||c.skill===skill);
 const rows=[];let missing=0;
 const run=(c,text)=>{const facts={...c.facts,...(c.turnKind==='task_spec'?{taskSpec:{raw:text}}:{})};
  return new Map(validateTurn({turnKind:c.turnKind,text,facts}).map(v=>[v.validator,v.verdict]))};
 for(const c of list){
  const has=o=>o&&Object.hasOwn(o,c.id)&&typeof o[c.id]==='string';
  if(!has(oldOutputs)||!has(newOutputs)){missing++;rows.push(Object.freeze({caseId:c.id,missing:true}));continue}
  const o=run(c,oldOutputs[c.id]),n=run(c,newOutputs[c.id]);
  // Every validator that applies to the turn kind is REQUIRED. A required check that did not return a verdict
  // counts as inconclusive (never as a pass).
  const required=APPLIES[c.turnKind]||[];
  const nv=k=>n.get(k)||'inconclusive',ov=k=>o.get(k)||'inconclusive';
  rows.push(Object.freeze({caseId:c.id,skill:c.skill,
   regressions:required.filter(k=>nv(k)==='fail'&&ov(k)!=='fail'),
   persistentFailures:required.filter(k=>nv(k)==='fail'&&ov(k)==='fail'),
   // fixed ONLY when a previous fail is now an explicit no_violation_found; fail -> inconclusive is unresolved
   fixed:required.filter(k=>ov(k)==='fail'&&nv(k)==='no_violation_found'),
   unresolved:required.filter(k=>ov(k)==='fail'&&nv(k)==='inconclusive'),
   inconclusive:required.filter(k=>nv(k)==='inconclusive')}));
 }
 const sum=k=>rows.reduce((t,r)=>t+(r[k]?.length||0),0);
 const regressions=sum('regressions'),persistent=sum('persistentFailures'),unresolved=sum('unresolved'),inconclusive=sum('inconclusive');
 const verdict=!list.length||missing?'incomplete':regressions?'regression':inconclusive?'inconclusive':'no_regression';
 const blockers=[];
 if(!list.length)blockers.push('empty_eval_set');
 if(missing)blockers.push('missing_outputs');
 if(regressions)blockers.push('regression');
 if(persistent)blockers.push('persistent_rule_failures');
 if(unresolved)blockers.push('unresolved_rule_failures');
 // an undecided required check never qualifies a candidate for release review
 if(inconclusive)blockers.push('inconclusive_required_checks');
 return Object.freeze({basis:'luna-validators/v1:rules_only_not_quality',verdict,cases:list.length,missing,regressions,
  persistentFailures:persistent,fixed:sum('fixed'),unresolved,inconclusive,
  release:Object.freeze({status:blockers.length?'not_eligible':'eligible_for_owner_review',blockers:Object.freeze(blockers)}),rows:Object.freeze(rows)});
}
/* lunaAbPlan({skill, approval}) — a PLAN only. Any Luna A/B needs the owner's separate approval of exactly 8 calls
 * (4 synthetic cases x old/new). Without it the plan is blocked; even with it, nothing here calls a model. */
function lunaAbPlan({skill,approval=null,dataset=loadLunaDataset()}={}){
 const cases=dataset.cases.filter(c=>c.skill===skill).slice(0,AB.cases).map(c=>'synthetic:'+c.id);
 const approved=!!approval&&approval.maxCalls===AB.calls&&approval.skill===skill&&approval.scope==='luna_blind_ab';
 return Object.freeze({skill,cases:Object.freeze(cases),calls:AB.calls,
  status:approved?'approved_not_runnable_here':'requires_separate_budget_approval',runner:'none'});
}
module.exports=Object.freeze({lunaActive,lunaSegmentMap,checkLunaCandidate,loadLunaDataset,validateLunaCase,compareLunaOutputs,lunaAbPlan,
 SKILLS,SELECTIONS,EVAL_SURFACES,AB,DATASET});
