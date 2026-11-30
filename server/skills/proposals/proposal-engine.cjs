'use strict';
/* Paperworld Skills Engine V2, PR 5 — Proposal Engine (Developer-authored; CLOSED by default).
 * buildProposal() turns ONE Signal Analyzer "candidate" plus ONE candidate
 * skill folder written by the Developer into a reviewable proposal:
 *   - the specific weakness and its evidence (aggregate counts only);
 *   - the active version and its content sha256;
 *   - the exact diff of the one changed segment;
 *   - the Evaluation Framework checks (static candidate checks; the
 *     deterministic reply comparison when synthetic replies are supplied);
 *   - the expected improvement, as a HYPOTHESIS measured against the real
 *     baseline count, never a promise or a score;
 *   - the risks with mitigations, and the exact rollback (version + hash).
 * Every rule is enforced again here (defence in depth), whatever the caller
 * says: the analysis must be complete and a candidate on the active version,
 * active >= 7 days; all thresholds re-checked from the counts; one proposal
 * per skill per week, 4-week cooldown after a rejection, none open; only a
 * skill weakness (never a preference-sensitive reason, never "other"); the
 * candidate passes every static check (one segment, <= 5 lines, no other
 * layer touched, privacy scan); all Developer text is privacy-checked.
 * CLOSED: nothing runs unless PAPERWORLD_SKILL_PROPOSALS=on AND the caller
 * passes enabled:true. Even then it only RETURNS a document and the shape of
 * a v4 proposal row: it writes nothing, opens no PR, calls no model or Suno,
 * changes no skill, and nothing in the running server uses it. */
const crypto=require('node:crypto');
const {proposalGate,weekOf,THRESHOLDS,REASON_HYPOTHESES,PREFERENCE_SENSITIVE}=require('../signal-analyzer.cjs');
const {checkCandidate,compareOutputs,releaseGate,loadDataset,changedLines,CHANGE_LIMITS}=require('../evals/version-eval.cjs');
const {loadCatalog}=require('../skill-loader.cjs');
const {skillSegments,SKILLS_ROOT}=require('../../crow/crow-context.cjs');
const {scanText}=require('../../../scripts/validate-skills.cjs');
const knowledge=require('../../project-knowledge/lost-wanderer.cjs');
const owner=require('../../owner-defaults/crow.cjs');
const ENGINE_VERSION='v1';
const PILOTS=Object.freeze(['studio-director']);
const SHA=/^[0-9a-f]{64}$/;
const TEXT_LIMITS=Object.freeze({hypothesis:400,expected:300,risk:200,mitigation:200,risks:6});
const REASON_LABEL=Object.freeze({ignored_brief:'Δεν ακολούθησε το brief',weak_lyrics:'Αδύναμοι στίχοι',incomplete_package:'Μη πλήρες πακέτο',
 too_long:'Πολύ μεγάλο',wrong_style:'Λάθος ύφος/ήχος',other:'Άλλο'});
// Always-present risks: the engine adds them, the Developer may add more.
const STANDARD_RISKS=Object.freeze([
 Object.freeze({risk:'Η αλλαγή βελτιώνει τη μορφή αλλά όχι το τραγούδι.',mitigation:'Οι ντετερμινιστικοί έλεγχοι δεν κρίνουν ποιότητα· την τελική κρίση την κάνεις εσύ στην τυφλή A/B.'}),
 Object.freeze({risk:'Χειροτερεύει άλλο σημείο χρήσης (chat, μέσω Matt, Πέμπτη).',mitigation:'Το Evaluation Framework ελέγχει το prompt κάθε σημείου· μετά την ένταξη συγκρίνεται με την προηγούμενη έκδοση.'}),
 Object.freeze({risk:'Ο λόγος ήταν προτίμηση ή έλλειψη γνώσης, όχι αδυναμία της skill.',mitigation:'Μπορείς να αλλάξεις κατηγορία ή να απορρίψεις· η απόρριψη κρατά το θέμα κλειστό 4 εβδομάδες.'})]);
const isEnabled=env=>String(env?.PAPERWORLD_SKILL_PROPOSALS||'').toLowerCase()==='on';
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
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
// Free text written by the Developer goes into a PUBLIC pull request: checked.
function textProblems(label,text,max){
 const p=[];
 if(typeof text!=='string'||!text.trim())return [label+':missing'];
 if(text.length>max)p.push(label+':too_long');
 for(const h of scanText(text))p.push(label+':personal_pattern:'+h.split('@')[0]);
 if(/[0-9a-f]{64}/i.test(text))p.push(label+':hash_or_fingerprint');
 if(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(text))p.push(label+':identifier');
 if(/https?:\/\/|www\./i.test(text))p.push(label+':link');
 // Private sources are never quoted or cited (Greek checked without accents).
 const folded=text.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase();
 if(/\bnotes?\b|\bprivate\b|brief:|feedback text/i.test(text)||/σημειωσ|ιδιωτικ/.test(folded))p.push(label+':private_source_reference');
 const layer=new Set([knowledge.SEGMENTS,owner.SEGMENTS].flatMap(t=>Object.values(t).flat()).map(l=>l.trim()).filter(l=>l.length>=20));
 if([...layer].some(l=>text.includes(l)))p.push(label+':project_or_owner_text');
 return p;
}
/* buildProposal({...}) -> {ok, problems, proposal?}
 *  enabled        must be true (the caller checked isEnabled(env));
 *  directorId     Crow only (the V2 pilot);
 *  analysis       one analysis from the Skill Evolution view / Signal Analyzer;
 *  proposals      the owner's existing proposals (for cooldown / weekly / open);
 *  candidateRoot  the Developer's candidate skills folder; skill: its name;
 *  weakness       {reason, hypothesis} (the reason must be the analysis's);
 *  expected       {targetAtMost, text}: the hypothesis, as counts;
 *  risks          [{risk, mitigation}] in addition to the standard ones;
 *  replies        optional {old, new} synthetic replies for compareOutputs. */
function buildProposal({enabled=false,directorId,analysis,proposals=[],now=Date.now(),candidateRoot,skill,activeRoot=SKILLS_ROOT,
 weakness,expected,risks=[],replies=null}={}){
 if(enabled!==true)return {ok:false,problems:['proposals_disabled']};
 const problems=[];const P=c=>{if(!problems.includes(c))problems.push(c)};
 const T=THRESHOLDS;
 if(!PILOTS.includes(directorId))P('not_in_v2_pilot');
 if(!analysis||typeof analysis!=='object')return {ok:false,problems:[...problems,'no_analysis']};
 if(analysis.skill_name!==undefined&&analysis.skill_name!==skill)P('analysis_other_skill');
 // ---- the evidence must be complete, current and above every threshold ----
 if(analysis.dataComplete!==true)P('data_incomplete');
 const gate=proposalGate({analysis:{...analysis,director_id:directorId,skill_name:skill},proposals,now});
 for(const b of gate.blockers)P(b);
 const reason=weakness?.reason;
 const rc=analysis.reasonCounts?.[reason];
 if(!reason||!(analysis.candidateReasons||[]).includes(reason))P('reason_not_a_candidate_reason');
 if(reason==='other'||PREFERENCE_SENSITIVE.includes(reason))P('reason_not_a_skill_weakness');
 if(reason&&!(REASON_HYPOTHESES[skill]||[]).includes(reason))P('reason_not_explained_by_skill');
 const n=k=>Number.isSafeInteger(analysis[k])?analysis[k]:-1;
 if(n('independentRequests')<T.minIndependentRequests)P('threshold:independent_requests');
 if(n('rated')<T.minRated)P('threshold:rated');
 if(n('rated')*100<Math.round(T.minRatedShare*100)*n('independentRequests')||n('independentRequests')<=0)P('threshold:rated_share');
 if(n('distinctWeeks')<T.minWeeks)P('threshold:weeks');
 const attributed=Number.isSafeInteger(rc?.attributed)?rc.attributed:-1;
 if(attributed<T.minPatternRequests||attributed*100<Math.round(T.minPatternShare*100)*n('rated'))P('threshold:pattern');
 if(!Number.isSafeInteger(rc?.distinctBriefs)||rc.distinctBriefs<T.minPatternBriefs)P('threshold:distinct_briefs');
 if(Number.isSafeInteger(rc?.shared)&&rc.shared>0&&rc.shared>=attributed)P('attribution_shared');
 // ---- the candidate: one skill, one segment, <= 5 lines, other layers untouched, privacy ----
 const cand=checkCandidate({candidateRoot,skill,activeRoot});
 for(const c of cand.problems)P('candidate:'+c);
 if(cand.old&&(cand.old.version!==analysis.skill_version||cand.old.contentSha256!==analysis.content_sha256))P('analysis_not_on_active_version');
 // ---- Developer text (public) ----
 for(const x of textProblems('hypothesis',weakness?.hypothesis,TEXT_LIMITS.hypothesis))P(x);
 for(const x of textProblems('expected',expected?.text,TEXT_LIMITS.expected))P(x);
 if(!Array.isArray(risks)||risks.length>TEXT_LIMITS.risks)P('risks:invalid');
 for(const [i,r] of (Array.isArray(risks)?risks:[]).entries()){
  for(const x of textProblems('risk'+(i+1),r?.risk,TEXT_LIMITS.risk))P(x);
  for(const x of textProblems('mitigation'+(i+1),r?.mitigation,TEXT_LIMITS.mitigation))P(x);
 }
 // ---- expected improvement: a hypothesis against the real baseline count ----
 const rated=n('rated');
 if(!Number.isSafeInteger(expected?.targetAtMost)||expected.targetAtMost<0||!(expected.targetAtMost<attributed))P('expected:not_below_baseline');
 // ---- deterministic reply comparison, when synthetic replies are supplied ----
 let comparison=null;
 if(replies){
  const ds=loadDataset();
  comparison=compareOutputs({cases:ds.cases,oldOutputs:replies.old,newOutputs:replies.new});
  const g=releaseGate({candidate:cand,comparison});
  for(const b of g.blockers)if(b!=='candidate_checks_failed')P('evaluation:'+b);
 }
 if(problems.length)return {ok:false,problems};
 // ---- the proposal ----
 const actCat=loadCatalog(activeRoot),newCat=loadCatalog(candidateRoot);
 const before=skillSegments(actCat.skills.get(skill)),after=skillSegments(newCat.skills.get(skill));
 const segmentId=cand.changedSegments[0];
 const diff=segmentDiff(before[segmentId],after[segmentId]);
 const diffText='--- '+skill+' v'+cand.old.version+' ('+segmentId+')\n+++ '+skill+' v'+cand.new.version+' ('+segmentId+')\n'+diff.join('\n');
 const week=weekOf(new Date(now).toISOString());
 const evidence={reason,label:REASON_LABEL[reason],attributed,shared:rc.shared||0,needsWork:n('needsWork'),rated,
  independentRequests:n('independentRequests'),distinctWeeks:n('distinctWeeks'),distinctBriefs:rc.distinctBriefs,
  model:analysis.model,surface:analysis.surface,activeDays:analysis.activeDays,analyzerVersion:analysis.analyzerVersion||null,
  thresholds:{...T}};
 const rollback={method:'git_revert_of_the_skill_pr',toVersion:cand.old.version,toContentSha256:cand.old.contentSha256,
  fromVersion:cand.new.version,fromContentSha256:cand.new.contentSha256,
  // The history row a rollback would append (append-only; not written here).
  historyEvent:{event:'rolled_back',version:cand.old.version,content_sha256:cand.old.contentSha256,
   previous_version:cand.new.version,previous_content_sha256:cand.new.contentSha256}};
 const evaluation={candidateChecks:'passed',change:cand.change,
  replyComparison:comparison?{basis:comparison.basis.kind,verdict:comparison.verdict,release:comparison.release.status,cases:comparison.cases}:null,
  status:comparison?'deterministic_checks_passed':'static_checks_only',
  next:'owner_blind_ab',note:'Οι έλεγχοι είναι ντετερμινιστικοί (μορφή και κανόνες)· δεν αποδεικνύουν ποιότητα. Η τυφλή A/B χρειάζεται ξεχωριστή άδεια κόστους.'};
 const allRisks=[...STANDARD_RISKS,...risks.map(r=>({risk:r.risk.trim(),mitigation:r.mitigation.trim()}))];
 const proposal={engineVersion:ENGINE_VERSION,author:'developer',directorId,skill,week,status:'draft',
  weakness:{reason,label:REASON_LABEL[reason],hypothesis:weakness.hypothesis.trim(),category:'skill_weakness',attribution:'attributed'},
  evidence,active:{version:cand.old.version,contentSha256:cand.old.contentSha256,activeDays:analysis.activeDays},
  candidate:{version:cand.new.version,contentSha256:cand.new.contentSha256,segment:segmentId,diff:diffText,diffSha256:sha(diffText),
   lines:cand.change.lines,limits:{...CHANGE_LIMITS}},
  evaluation,
  expected:{kind:'hypothesis',reason,baseline:{count:attributed,of:rated},targetAtMost:expected.targetAtMost,
   measuredOver:'τα επόμενα '+T.minIndependentRequests+' ανεξάρτητα αιτήματα της νέας έκδοσης',text:expected.text.trim()},
  risks:allRisks,rollback};
 return {ok:true,problems:[],proposal,row:toProposalRow(proposal),document:toDocument(proposal)};
}
// The v4 proposal row (owner_id is added by whoever writes it; nothing writes it yet).
function toProposalRow(p){
 const e=p.evidence;
 return {director_id:p.directorId,skill_name:p.skill,target_layer:'skill',week:p.week,from_version:p.active.version,
  from_content_sha256:p.active.contentSha256,to_version:p.candidate.version,to_content_sha256:p.candidate.contentSha256,
  diff_sha256:p.candidate.diffSha256,category:'skill_weakness',attribution:'attributed',
  evidence:{reason:e.reason,attributed:e.attributed,shared:e.shared,needsWork:e.needsWork,rated:e.rated,independentRequests:e.independentRequests,
   distinctWeeks:e.distinctWeeks,distinctBriefs:e.distinctBriefs,model:e.model,surface:e.surface,engine:ENGINE_VERSION},
  analysis_ids:[],status:'draft'};
}
// The public document (PR body / Town Hall card): aggregate numbers only.
function toDocument(p){
 const e=p.evidence,x=p.expected;
 return ['# Πρόταση βελτίωσης: '+p.skill+' v'+p.active.version+' → v'+p.candidate.version,'',
  '**Κατάσταση:** πρόχειρο · γραμμένο από τον Developer · δεν έχει εφαρμοστεί τίποτα.','',
  '## Αδυναμία',
  '«'+e.label+'» σε '+e.attributed+' από '+e.rated+' αξιολογημένα αιτήματα ('+e.independentRequests+' ανεξάρτητα αιτήματα, '+
   e.distinctWeeks+' εβδομάδες, '+e.distinctBriefs+' διαφορετικά αιτήματα), μοντέλο '+e.model+', '+e.surface+'.',
  'Υπόθεση: '+p.weakness.hypothesis,'',
  '## Ενεργή έκδοση','v'+p.active.version+' · content sha256 `'+p.active.contentSha256+'` · σε χρήση '+p.active.activeDays+' ημέρες.','',
  '## Αλλαγή (ένα segment, '+p.candidate.lines+' γραμμές)','```diff',p.candidate.diff,'```','diff sha256 `'+p.candidate.diffSha256+'`','',
  '## Evaluation Framework','Έλεγχοι υποψήφιας έκδοσης: πέρασαν (μία skill, ένα segment, όριο γραμμών, τα άλλα layers ίδια, ιδιωτικότητα).',
  'Σύγκριση απαντήσεων: '+(p.evaluation.replyComparison?p.evaluation.replyComparison.verdict+' · '+p.evaluation.replyComparison.release:'δεν έγινε (μόνο στατικοί έλεγχοι)')+'.',
  p.evaluation.note,'',
  '## Αναμενόμενη βελτίωση (υπόθεση)','Σήμερα '+x.baseline.count+' από '+x.baseline.of+'. Στόχος: το πολύ '+x.targetAtMost+' στα ίδια μεγέθη, μετρημένο σε '+x.measuredOver+'.',x.text,'',
  '## Κίνδυνοι',...p.risks.map(r=>'- '+r.risk+' → '+r.mitigation),'',
  '## Rollback','Revert του PR: επιστροφή σε v'+p.rollback.toVersion+' (`'+p.rollback.toContentSha256+'`). Καταγράφεται στο ιστορικό ως rolled_back με τα δύο hashes.'].join('\n');
}
module.exports=Object.freeze({buildProposal,toProposalRow,toDocument,segmentDiff,textProblems,isEnabled,STANDARD_RISKS,TEXT_LIMITS,ENGINE_VERSION});
