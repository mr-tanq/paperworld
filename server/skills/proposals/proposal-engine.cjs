'use strict';
/* Paperworld Skills Engine V2, PR 5 — Proposal Engine (Developer-authored; CLOSED by default).
 * buildProposal() turns ONE Signal Analyzer "candidate" plus ONE candidate
 * skill folder written by the Developer into a reviewable DRAFT:
 *   - a POSSIBLE weakness and its evidence (aggregate counts only). The
 *     evidence shows a possible cause, never a proven one (causality is not
 *     established by feedback counts);
 *   - the active version and its content sha256;
 *   - the exact diff of the one changed segment;
 *   - the Evaluation Framework status, with every PENDING step listed:
 *     static candidate checks are NOT a complete evaluation;
 *   - the expected improvement, as a HYPOTHESIS: the share of the same reason
 *     over comparable rated independent requests (same model, same surface,
 *     enough ratings), never a promise or a score;
 *   - the risks with mitigations, and the exact rollback (version + hash).
 * Two separate documents: a PRIVATE one for the owner (Town Hall) and a PUBLIC
 * one for a pull request. The public one needs a human review before anything
 * is published; nothing here publishes.
 * Everything is enforced again here (defence in depth):
 *  - ACTIVATION: BOTH PAPERWORLD_SKILL_PROPOSALS=on (env passed in) AND
 *    enabled:true; either alone is refused;
 *  - INTEGRITY of the evidence: runs >= independent requests >= rated >= needs
 *    work >= attributed, useful + needs work = rated, valid model/surface/
 *    version/hash, reason counts consistent with each other;
 *  - every threshold, the 7-day rule, 4-week cooldown, one per week, none open;
 *  - only a skill weakness (never a preference-sensitive reason, never "other");
 *  - the Evaluation Framework candidate checks;
 *  - privacy of every publishable field AND of the diff itself.
 * PROVENANCE: an analysis passed in here (e.g. from an offline JSON file) is
 * NOT verified production data. The result says verification:'unverified_offline';
 * before any future storage the server must recompute it from the owner-scoped
 * Ledger and link real analysis_ids (storageReadiness()). Nothing here writes,
 * opens a PR, calls a model or Suno, or changes a skill; the server does not use it. */
const crypto=require('node:crypto');
const {proposalGate,weekOf,THRESHOLDS,REASON_HYPOTHESES,PREFERENCE_SENSITIVE,REASONS}=require('../signal-analyzer.cjs');
const {checkCandidate,compareOutputs,releaseGate,loadDataset,CHANGE_LIMITS}=require('../evals/version-eval.cjs');
const {loadCatalog}=require('../skill-loader.cjs');
const {skillSegments,SKILLS_ROOT}=require('../../crow/crow-context.cjs');
const {scanText}=require('../../../scripts/validate-skills.cjs');
const knowledge=require('../../project-knowledge/lost-wanderer.cjs');
const owner=require('../../owner-defaults/crow.cjs');
// L17: per-Director profiles (reviewed registry). Crow's profile is exactly the V2 constants; Luna's has her own
// reasons, hypotheses, labels, surfaces, candidate checks (server/luna/luna-eval.cjs) and her own activation switch.
const {profileFor,PROFILES}=require('../evolution-registry.cjs');
const lunaEval=()=>require('../../luna/luna-eval.cjs');
const CROW_P=PROFILES['studio-director'];
const ENGINE_VERSION='v2';
const SURFACES=CROW_P.proposalSurfaces;
const SHA=/^[0-9a-f]{64}$/,MODEL=/^[A-Za-z0-9._:/-]{1,120}$/,VERSION=/^\d+\.\d+(?:\.\d+)?$/,UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const TEXT_LIMITS=Object.freeze({hypothesis:400,expected:300,risk:200,mitigation:200,risks:6});
const REASON_LABEL=CROW_P.labels;
// The evaluation steps a proposal needs before any release; only the first can be done offline today.
const EVALUATION_STEPS=Object.freeze(['candidate_static_checks','deterministic_reply_comparison','owner_blind_ab']);
// Always-present risks: the engine adds them, the Developer may add more.
const STANDARD_RISKS=Object.freeze([
 Object.freeze({risk:'Η αλλαγή βελτιώνει τη μορφή αλλά όχι το τραγούδι.',mitigation:'Οι ντετερμινιστικοί έλεγχοι δεν κρίνουν ποιότητα· την τελική κρίση την κάνεις εσύ στην τυφλή A/B.'}),
 Object.freeze({risk:'Χειροτερεύει άλλο σημείο χρήσης (chat, μέσω Matt, Πέμπτη).',mitigation:'Το Evaluation Framework ελέγχει το prompt κάθε σημείου· μετά την ένταξη συγκρίνεται με την προηγούμενη έκδοση.'}),
 Object.freeze({risk:'Η αιτία δεν ήταν η skill (προτίμηση, έλλειψη γνώσης ή τύχη).',mitigation:'Η τεκμηρίωση δείχνει πιθανή αιτία, όχι απόδειξη· μπορείς να αλλάξεις κατηγορία ή να απορρίψεις (4 εβδομάδες αναμονή).'})]);
// Luna's standard risks (L17): her work is diagnosis, planning and ideas; the Developer's later work is never hers.
const LUNA_RISKS=Object.freeze([
 Object.freeze({risk:'Η αλλαγή περνά τους κανόνες αλλά δεν κάνει τη Luna πιο χρήσιμη.',mitigation:'Οι ντετερμινιστικοί έλεγχοι βρίσκουν μόνο παραβάσεις κανόνων, όχι ποιότητα· την κρίση την κάνεις εσύ.'}),
 Object.freeze({risk:'Χειροτερεύει άλλο σημείο της Luna (chat, ιδέα, σχεδιασμός εργασίας, διερεύνηση).',mitigation:'Ο έλεγχος υποψήφιας έκδοσης συγκρίνει κάθε επιλογή skill της Luna και του Crow· μετά την ένταξη συγκρίνεται με την προηγούμενη έκδοση.'}),
 Object.freeze({risk:'Η αιτία δεν ήταν η skill (προτίμηση, έλλειψη γνώσης του έργου, αποτυχία Developer/tests/budget ή τύχη).',mitigation:'Τέτοιες αποτυχίες δεν αποδίδονται στη Luna· η τεκμηρίωση δείχνει πιθανή αιτία, όχι απόδειξη, και μπορείς να απορρίψεις (4 εβδομάδες αναμονή).'})]);
const isEnabled=env=>String(env?.PAPERWORLD_SKILL_PROPOSALS||'').toLowerCase()==='on';
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
const int=v=>Number.isSafeInteger(v)&&v>=0;
// Line diff (LCS) of one segment: [' ', '-', '+'] lines.
function segmentDiff(before,after){
 const a=before,b=after,m=a.length,n=b.length;
 const L=Array.from({length:m+1},()=>new Array(n+1).fill(0));
 for(let i=m-1;i>=0;i--)for(let j=n-1;j>=0;j--)L[i][j]=a[i]===b[j]?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);
 const out=[];let i=0,j=0;
 while(i<m&&j<n){if(a[i]===b[j]){out.push(' '+a[i]);i++;j++}else if(L[i+1][j]>=L[i][j+1])out.push('-'+a[i++]);else out.push('+'+b[j++])}
 while(i<m)out.push('-'+a[i++]);while(j<n)out.push('+'+b[j++]);
 return out;
}
const LAYER_LINES=()=>new Set([knowledge.SEGMENTS,owner.SEGMENTS].flatMap(t=>Object.values(t).flat()).map(l=>l.trim()).filter(l=>l.length>=20));
// Luna's non-skill layers (project knowledge, operations, safety): never quoted in anything publishable.
function lunaLayerLines(){
 const {lunaKnowledge,SURFACES:KS}=require('../../project-knowledge/luna-knowledge.cjs');
 return new Set(KS.map(k=>{try{return lunaKnowledge(k)}catch(_){return ''}}).join('\n').split('\n').map(l=>l.trim()).filter(l=>l.length>=20));
}
/* textProblems(label, text, max, {kind}) — anything that may be published is checked.
 * kind 'prose' (Developer text) also refuses references to notes/private
 * sources; kind 'skill' (added diff lines) checks the same data patterns. */
function textProblems(label,text,max,{kind='prose',luna=false}={}){
 const p=[];
 if(typeof text!=='string'||!text.trim())return [label+':missing'];
 if(text.length>max)p.push(label+':too_long');
 for(const h of scanText(text))p.push(label+':personal_pattern:'+h.split('@')[0]);
 if(/[0-9a-f]{64}/i.test(text))p.push(label+':hash_or_fingerprint');
 if(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(text))p.push(label+':identifier');
 if(/https?:\/\/|www\./i.test(text))p.push(label+':link');
 // Private sources are never quoted or cited (Greek checked without accents).
 const folded=text.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase();
 if((kind==='prose'&&/\bnotes?\b|\bprivate\b/i.test(text))||/brief:|feedback text|owner said|ο ιδιοκτητης ειπε/i.test(folded)||/σημειωσ|ιδιωτικ/.test(folded))
  p.push(label+':private_source_reference');
 const layer=LAYER_LINES();if(luna)for(const l of lunaLayerLines())layer.add(l);
 if([...layer].some(l=>text.includes(l)))p.push(label+':project_or_owner_text');
 return p;
}
// Evidence integrity: the numbers must be possible together. Offline JSON is not trusted.
function integrityProblems(a,reason,profile=CROW_P){
 const p=[];const P=c=>p.push('integrity:'+c);
 for(const k of ['runs','independentRequests','rated','useful','needsWork','distinctWeeks'])if(!int(a[k]))P(k+'_invalid');
 if(p.length)return p;
 if(a.independentRequests>a.runs)P('requests_exceed_runs');
 if(a.rated>a.independentRequests)P('rated_exceeds_requests');
 if(a.needsWork>a.rated)P('needs_work_exceeds_rated');
 if(a.useful+a.needsWork!==a.rated)P('useful_plus_needs_work_not_rated');
 if(a.distinctWeeks>a.independentRequests)P('weeks_exceed_requests');
 if(a.distinctBriefs!=null&&(!int(a.distinctBriefs)||a.distinctBriefs>a.independentRequests))P('briefs_invalid');
 if(!MODEL.test(a.model||''))P('model_invalid');
 if(!profile.proposalSurfaces.includes(a.surface))P('surface_invalid');
 if(!VERSION.test(a.skill_version||'')||!SHA.test(a.content_sha256||''))P('version_or_hash_invalid');
 const rcs=a.reasonCounts;
 if(!rcs||typeof rcs!=='object'||Array.isArray(rcs))P('reason_counts_invalid');
 else for(const [r,c] of Object.entries(rcs)){
  if(r!=='none'&&!profile.reasons.includes(r)){P('reason_unknown');continue}
  if(!c||![c.needsWork,c.attributed,c.shared,c.unexplained].every(int)){P('reason_counts_invalid');continue}
  if(c.attributed+c.shared+c.unexplained!==c.needsWork)P('reason_parts_not_needs_work');
  if(c.needsWork>a.needsWork)P('reason_exceeds_needs_work');
  if(c.distinctBriefs!=null&&(!int(c.distinctBriefs)||c.distinctBriefs>c.attributed))P('reason_briefs_invalid');
 }
 const c=rcs?.[reason];
 if(c&&int(c.attributed)&&c.attributed>a.needsWork)P('attributed_exceeds_needs_work');
 return [...new Set(p)];
}
/* buildProposal({...}) -> {ok, problems, proposal?, row?, privateDocument?, publicDraft?}
 *  env + enabled  BOTH required: env.PAPERWORLD_SKILL_PROPOSALS=on and enabled:true;
 *  directorId     Crow only (the V2 pilot);
 *  analysis       one analysis (Skill Evolution view shape); UNVERIFIED here;
 *  proposals      the owner's existing proposals (cooldown / weekly / open);
 *  candidateRoot  the Developer's candidate skills folder; skill: its name;
 *  weakness       {reason, hypothesis} (a possible cause, written as such);
 *  expected       {targetShareAtMost, text}: hypothesis on the reason's share;
 *  risks          [{risk, mitigation}] in addition to the standard ones;
 *  replies        optional {old, new} synthetic replies for compareOutputs. */
function buildProposal({env={},enabled=false,directorId,analysis,proposals=[],now=Date.now(),candidateRoot,skill,activeRoot=SKILLS_ROOT,
 weakness,expected,risks=[],replies=null,serverRecomputed=false}={}){
 const off=[];if(!isEnabled(env))off.push('proposals_disabled:switch_off');if(enabled!==true)off.push('proposals_disabled:not_enabled_by_caller');
 if(off.length)return {ok:false,problems:['proposals_disabled',...off]};
 const problems=[];const P=c=>{if(!problems.includes(c))problems.push(c)};
 const T=THRESHOLDS;
 const known=profileFor(directorId);
 if(!known)P('not_in_v2_pilot');
 // Luna: her own switch too (PAPERWORLD_LUNA_EVOLUTION=on, and not the global rollback).
 else if(!known.proposalsEnabled(env)){P('not_in_v2_pilot');P(known.id+'_evolution_off')}
 const profile=known||CROW_P,isLuna=profile.id==='luna';
 const labels=profile.labels;
 if(!analysis||typeof analysis!=='object')return {ok:false,problems:[...problems,'no_analysis']};
 if(analysis.skill_name!==undefined&&analysis.skill_name!==skill)P('analysis_other_skill');
 const reason=weakness?.reason;
 for(const x of integrityProblems(analysis,reason,profile))P(x);
 // ---- the evidence must be complete, current and above every threshold ----
 if(analysis.dataComplete!==true)P('data_incomplete');
 const gate=proposalGate({analysis:{...analysis,director_id:directorId,skill_name:skill},proposals,now});
 for(const b of gate.blockers)P(b);
 const rc=analysis.reasonCounts?.[reason];
 if(!reason||!(analysis.candidateReasons||[]).includes(reason))P('reason_not_a_candidate_reason');
 if(reason==='other'||profile.preferenceSensitive.includes(reason)||profile.knowledgeSensitive.includes(reason))P('reason_not_a_skill_weakness');
 if(reason&&!(Object.hasOwn(profile.hypotheses,skill)?profile.hypotheses[skill]:[]).includes(reason))P('reason_not_explained_by_skill');
 const n=k=>int(analysis[k])?analysis[k]:-1;
 if(n('independentRequests')<T.minIndependentRequests)P('threshold:independent_requests');
 if(n('rated')<T.minRated)P('threshold:rated');
 if(n('rated')*100<Math.round(T.minRatedShare*100)*n('independentRequests')||n('independentRequests')<=0)P('threshold:rated_share');
 if(n('distinctWeeks')<T.minWeeks)P('threshold:weeks');
 const attributed=int(rc?.attributed)?rc.attributed:-1;
 if(attributed<T.minPatternRequests||attributed*100<Math.round(T.minPatternShare*100)*n('rated'))P('threshold:pattern');
 if(!int(rc?.distinctBriefs)||rc.distinctBriefs<T.minPatternBriefs)P('threshold:distinct_briefs');
 if(int(rc?.shared)&&rc.shared>0&&rc.shared>=attributed)P('attribution_shared');
 // ---- the candidate: one skill, one segment, <= 5 lines, other layers untouched, privacy ----
 const cand=isLuna?lunaEval().checkLunaCandidate({candidateRoot,skill,activeRoot}):checkCandidate({candidateRoot,skill,activeRoot});
 for(const c of cand.problems)P('candidate:'+c);
 if(cand.old&&(cand.old.version!==analysis.skill_version||cand.old.contentSha256!==analysis.content_sha256))P('analysis_not_on_active_version');
 // ---- every publishable Developer field ----
 for(const x of textProblems('hypothesis',weakness?.hypothesis,TEXT_LIMITS.hypothesis,{luna:isLuna}))P(x);
 for(const x of textProblems('expected',expected?.text,TEXT_LIMITS.expected,{luna:isLuna}))P(x);
 if(!Array.isArray(risks)||risks.length>TEXT_LIMITS.risks)P('risks:invalid');
 for(const [i,r] of (Array.isArray(risks)?risks:[]).entries()){
  for(const x of textProblems('risk'+(i+1),r?.risk,TEXT_LIMITS.risk,{luna:isLuna}))P(x);
  for(const x of textProblems('mitigation'+(i+1),r?.mitigation,TEXT_LIMITS.mitigation,{luna:isLuna}))P(x);
 }
 // ---- expected improvement: the reason's SHARE over comparable rated independent requests ----
 const rated=n('rated');
 const baselineShare=rated>0&&attributed>=0?attributed/rated:null;
 const target=expected?.targetShareAtMost;
 if(typeof target!=='number'||!Number.isFinite(target)||target<0||baselineShare===null||!(target<baselineShare))P('expected:share_not_below_baseline');
 // ---- deterministic reply comparison, when synthetic replies are supplied ----
 let comparison=null;
 if(replies&&isLuna){
  // Luna: the L16 validators on her synthetic cases for THIS skill (rule failures only; never a quality pass).
  const L=lunaEval();
  comparison=L.compareLunaOutputs({cases:L.loadLunaDataset().cases,skill,oldOutputs:replies.old,newOutputs:replies.new});
  for(const b of comparison.release.blockers)P('evaluation:'+b);
 }else if(replies){
  comparison=compareOutputs({cases:loadDataset().cases,oldOutputs:replies.old,newOutputs:replies.new});
  const g=releaseGate({candidate:cand,comparison});
  for(const b of g.blockers)if(b!=='candidate_checks_failed')P('evaluation:'+b);
 }
 // ---- the diff itself is publishable: privacy on every added line ----
 let diffText=null,segmentId=null;
 if(!cand.problems.length&&cand.changedSegments?.length===1){
  const segsOf=isLuna?lunaEval().lunaSegmentMap:skillSegments;
  const before=segsOf(loadCatalog(activeRoot).skills.get(skill)),after=segsOf(loadCatalog(candidateRoot).skills.get(skill));
  segmentId=cand.changedSegments[0];
  const diff=segmentDiff(before[segmentId],after[segmentId]);
  diff.filter(l=>l.startsWith('+')).forEach((l,i)=>{for(const x of textProblems('diff_line'+(i+1),l.slice(1),1000,{kind:'skill',luna:isLuna}))P(x)});
  diffText='--- '+skill+' v'+cand.old.version+' ('+segmentId+')\n+++ '+skill+' v'+cand.new.version+' ('+segmentId+')\n'+diff.join('\n');
 }
 if(problems.length)return {ok:false,problems};
 // ---- the draft ----
 const week=weekOf(new Date(now).toISOString());
 const evidence={reason,label:labels[reason],attributed,shared:rc.shared||0,needsWork:n('needsWork'),rated,
  independentRequests:n('independentRequests'),runs:n('runs'),distinctWeeks:n('distinctWeeks'),distinctBriefs:rc.distinctBriefs,
  model:analysis.model,surface:analysis.surface,activeDays:analysis.activeDays,analyzerVersion:analysis.analyzerVersion||null,
  thresholds:{...T},causality:'possible_cause_not_proven'};
 const rollback={method:'git_revert_of_the_skill_pr',toVersion:cand.old.version,toContentSha256:cand.old.contentSha256,
  fromVersion:cand.new.version,fromContentSha256:cand.new.contentSha256,
  // The history row a rollback would append (append-only; not written here).
  historyEvent:{event:'rolled_back',version:cand.old.version,content_sha256:cand.old.contentSha256,
   previous_version:cand.new.version,previous_content_sha256:cand.new.contentSha256}};
 const done=['candidate_static_checks',...(comparison?['deterministic_reply_comparison']:[])];
 const evaluation={complete:false,done,pending:EVALUATION_STEPS.filter(s=>!done.includes(s)),change:cand.change,
  replyComparison:comparison?{basis:comparison.basis.kind,verdict:comparison.verdict,release:comparison.release.status,cases:comparison.cases}:null,
  status:comparison?'partial:deterministic_checks_passed':'partial:static_checks_only',
  note:'Οι έλεγχοι είναι ντετερμινιστικοί (μορφή και κανόνες)· δεν αποδεικνύουν ποιότητα. Η αξιολόγηση δεν είναι ολοκληρωμένη: εκκρεμεί η τυφλή A/B, με ξεχωριστή άδεια κόστους.'+
   (isLuna?' Για τη Luna η A/B δεν υπάρχει ακόμα: χρειάζεται ξεχωριστή έγκριση του ακριβούς προϋπολογισμού των 8 κλήσεων.':'')};
 const allRisks=[...(isLuna?LUNA_RISKS:STANDARD_RISKS),...risks.map(r=>({risk:r.risk.trim(),mitigation:r.mitigation.trim()}))];
 const proposal={engineVersion:ENGINE_VERSION,author:'developer',directorId,skill,week,status:'draft',
  // serverRecomputed: set ONLY by the server submit path, which recomputed the
  // analysis itself from the owner-scoped Ledger; the database then links the
  // real analysis id in the same transaction (proposal-submit.cjs + SQL v6).
  verification:serverRecomputed===true
   ?{status:'server_recomputed',analysisIds:[],requiredBeforeStorage:['link_real_analysis_ids']}
   :{status:'unverified_offline',analysisIds:[],requiredBeforeStorage:['server_side_recompute_from_owner_ledger','link_real_analysis_ids']},
  weakness:{reason,label:labels[reason],hypothesis:weakness.hypothesis.trim(),category:'skill_weakness',attribution:'attributed',
   causality:'possible_cause_not_proven'},
  evidence,active:{version:cand.old.version,contentSha256:cand.old.contentSha256,activeDays:analysis.activeDays},
  candidate:{version:cand.new.version,contentSha256:cand.new.contentSha256,segment:segmentId,diff:diffText,diffSha256:sha(diffText),
   lines:cand.change.lines,limits:{...CHANGE_LIMITS}},
  evaluation,
  expected:{kind:'hypothesis',metric:'reason_share_of_comparable_rated_independent_requests',reason,
   baseline:{count:attributed,of:rated,share:Math.round(baselineShare*1000)/1000},targetShareAtMost:target,
   comparableOn:{version:cand.new.version,contentSha256:cand.new.contentSha256,model:analysis.model,surface:analysis.surface},
   coverage:{minIndependentRequests:T.minIndependentRequests,minRated:T.minRated,minRatedShare:T.minRatedShare,dataComplete:true},
   text:expected.text.trim()},
  risks:allRisks,rollback,
  publication:{requiresHumanReview:true,reviewed:false,published:false}};
 const publicDraft=toPublicDocument(proposal);
 // Last line of defence: the whole public text, scanned again.
 for(const x of publicTextProblems(publicDraft,proposal))P(x);
 if(problems.length)return {ok:false,problems};
 return {ok:true,problems:[],proposal,row:toProposalRow(proposal),privateDocument:toPrivateDocument(proposal),publicDraft};
}
/* checkRevisedPublicText(text, {allowedHashes}) — a REVISED public text (after
 * "changes requested") gets the same scans as the original: the draft header,
 * personal data, ids, links, private-source wording, owner/project text, and no
 * hash except the proposal's own (active, candidate, diff). */
function checkRevisedPublicText(text,{allowedHashes=[]}={}){
 if(typeof text!=='string'||!text.trim())return ['public_text:missing'];
 const p=[];
 if(text.length>8000)p.push('public_text:too_long');
 if(!/^> ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί\./.test(text))p.push('public_text:draft_header_missing');
 const allowed=new Set(allowedHashes.map(h=>String(h).toLowerCase()));
 for(const m of text.matchAll(/[0-9a-f]{64}/gi))if(!allowed.has(m[0].toLowerCase()))p.push('public_text:unexpected_hash');
 const stripped=text.replace(/[0-9a-f]{64}/gi,'');
 for(const x of textProblems('public_text',stripped,8000,{kind:'skill'}))if(!x.endsWith(':missing'))p.push(x);
 return [...new Set(p)];
}
function publicTextProblems(text,p){
 const allowed=new Set([p.active.contentSha256,p.candidate.contentSha256,p.candidate.diffSha256]);
 const out=[];
 for(const h of scanText(text))out.push('public:personal_pattern:'+h.split('@')[0]);
 for(const m of text.matchAll(/[0-9a-f]{64}/gi))if(!allowed.has(m[0].toLowerCase()))out.push('public:unexpected_hash');
 if(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(text))out.push('public:identifier');
 if(/https?:\/\/|www\./i.test(text))out.push('public:link');
 return [...new Set(out)];
}
// The v4 proposal row (owner_id added by whoever writes it). NOT storable yet: see storageReadiness().
function toProposalRow(p){
 const e=p.evidence;
 return {director_id:p.directorId,skill_name:p.skill,target_layer:'skill',week:p.week,from_version:p.active.version,
  from_content_sha256:p.active.contentSha256,to_version:p.candidate.version,to_content_sha256:p.candidate.contentSha256,
  diff_sha256:p.candidate.diffSha256,category:'skill_weakness',attribution:'attributed',
  evidence:{reason:e.reason,attributed:e.attributed,shared:e.shared,needsWork:e.needsWork,rated:e.rated,independentRequests:e.independentRequests,
   runs:e.runs,distinctWeeks:e.distinctWeeks,distinctBriefs:e.distinctBriefs,model:e.model,surface:e.surface,engine:ENGINE_VERSION,
   causality:'possible_cause_not_proven',verification:p.verification.status},
  analysis_ids:[...p.verification.analysisIds],status:'draft'};
}
/* storageReadiness(proposal) — what is still missing before a FUTURE step may
 * store it. An offline proposal is never storable: the server must recompute
 * the evidence from the owner-scoped Ledger and link real analysis ids. */
function storageReadiness(p){
 const b=[];
 if(p?.verification?.status!=='server_verified')b.push('not_server_verified');
 if(!Array.isArray(p?.verification?.analysisIds)||!p.verification.analysisIds.length||!p.verification.analysisIds.every(id=>UUID.test(id)))b.push('no_real_analysis_ids');
 return {storable:b.length===0,blockers:b};
}
/* releaseReadiness(proposal) — release is impossible until EVERY evaluation
 * step is done, the evidence is server-verified, a human reviewed the public
 * text and the owner approved. Offline, it is always blocked. */
function releaseReadiness(p){
 const b=[];
 for(const s of p?.evaluation?.pending||EVALUATION_STEPS)b.push('evaluation_pending:'+s);
 if(p?.evaluation?.complete!==true)b.push('evaluation_incomplete');
 if(p?.verification?.status!=='server_verified')b.push('not_server_verified');
 if(p?.publication?.reviewed!==true)b.push('human_review_required');
 b.push('owner_approval_required');
 return {allowed:false,blockers:[...new Set(b)]};
}
const pct=x=>Math.round(x*100)+'%';
// PRIVATE: for the owner only (Town Hall card). Full aggregate evidence.
function toPrivateDocument(p){
 const e=p.evidence,x=p.expected;
 return ['# Πρόταση (ιδιωτική, μόνο για σένα): '+p.skill+' v'+p.active.version+' → v'+p.candidate.version,'',
  '**Κατάσταση:** πρόχειρο · γραμμένο από τον Developer · '+(p.verification.status==='server_recomputed'?'στοιχεία επανυπολογισμένα από τον server, από το δικό σου Ledger':'μη επαληθευμένα στοιχεία (offline)')+' · δεν έχει εφαρμοστεί τίποτα.','',
  '## Πιθανή αδυναμία',
  '«'+e.label+'» σε '+e.attributed+' από '+e.rated+' αξιολογημένα αιτήματα ('+e.independentRequests+' ανεξάρτητα αιτήματα, '+e.runs+' εκτελέσεις, '+
   e.distinctWeeks+' εβδομάδες, '+e.distinctBriefs+' διαφορετικά αιτήματα), μοντέλο '+e.model+', '+e.surface+'.',
  'Πιθανή αιτία (υπόθεση, όχι αποδεδειγμένη): '+p.weakness.hypothesis,
  'Οι αξιολογήσεις δείχνουν συσχέτιση με αυτή τη skill· δεν αποδεικνύουν ότι αυτή είναι η αιτία.','',
  '## Ενεργή έκδοση','v'+p.active.version+' · content sha256 `'+p.active.contentSha256+'` · σε χρήση '+p.active.activeDays+' ημέρες.','',
  '## Αλλαγή (ένα segment, '+p.candidate.lines+' γραμμές)','```diff',p.candidate.diff,'```','',
  '## Αξιολόγηση (δεν είναι ολοκληρωμένη)','Έγινε: '+p.evaluation.done.join(', ')+'.','Εκκρεμεί: '+p.evaluation.pending.join(', ')+'.',p.evaluation.note,'',
  '## Αναμενόμενη βελτίωση (υπόθεση)',
  'Μέτρο: το ποσοστό «'+e.label+'» στα αξιολογημένα ανεξάρτητα αιτήματα, με το ίδιο μοντέλο ('+x.comparableOn.model+') και σημείο ('+x.comparableOn.surface+').',
  'Σήμερα '+x.baseline.count+' από '+x.baseline.of+' ('+pct(x.baseline.share)+'). Στόχος: το πολύ '+pct(x.targetShareAtMost)+
   ', μετρημένο μόνο με επαρκή κάλυψη (τουλάχιστον '+x.coverage.minIndependentRequests+' αιτήματα, '+x.coverage.minRated+' αξιολογήσεις, '+pct(x.coverage.minRatedShare)+' αξιολογημένα).',x.text,'',
  '## Κίνδυνοι',...p.risks.map(r=>'- '+r.risk+' → '+r.mitigation),'',
  '## Rollback','Revert του PR: επιστροφή σε v'+p.rollback.toVersion+' (`'+p.rollback.toContentSha256+'`), καταγραφή στο ιστορικό ως rolled_back με τα δύο hashes.'].join('\n');
}
// PUBLIC DRAFT: for a pull request, only after human review. General know-how
// and summary numbers only: no model, surface, run counts, briefs or timing.
function toPublicDocument(p){
 const e=p.evidence;
 return ['> ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί. Δεν έχει δημοσιευτεί.','',
  '# Skill '+p.skill+': v'+p.active.version+' → v'+p.candidate.version,'',
  'Πιθανή αδυναμία (υπόθεση, όχι αποδεδειγμένη αιτία): «'+e.label+'», σε '+e.attributed+' από '+e.rated+' αξιολογημένα αιτήματα.',
  p.weakness.hypothesis,'',
  '```diff',p.candidate.diff,'```','',
  'Από `'+p.active.contentSha256+'` σε `'+p.candidate.contentSha256+'` · diff `'+p.candidate.diffSha256+'`.',
  'Αξιολόγηση: μη ολοκληρωμένη (εκκρεμεί: '+p.evaluation.pending.join(', ')+').',
  'Rollback: revert σε v'+p.rollback.toVersion+'.'].join('\n');
}
module.exports=Object.freeze({buildProposal,checkRevisedPublicText,toProposalRow,toPrivateDocument,toPublicDocument,segmentDiff,textProblems,integrityProblems,
 storageReadiness,releaseReadiness,isEnabled,STANDARD_RISKS,LUNA_RISKS,TEXT_LIMITS,EVALUATION_STEPS,ENGINE_VERSION});
