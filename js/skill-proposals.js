/* Paperworld Skills Engine V2, PR 6 — private skill proposal cards (Town Hall).
 * Owner-only (RLS). One card per proposal, with the evidence, the diff, the
 * evaluation (what is done and what is pending), the expected improvement, the
 * risks and the rollback. Three SEPARATE approvals, in order:
 *   1. the proposal itself: Εγκρίνω / Όχι / Άλλαξε κατηγορία / Θέλω σύγκριση A/B;
 *   2. the exact public text (by its sha256), before any pull request exists;
 *   3. applying it — only after a finished blind A/B; the database verifies
 *      the real evaluation records (runs, hashes, every choice) again.
 * Blind A/B (PR 7): prepare -> the owner's SEPARATE cost approval (8 calls)
 * -> one server request per call (never retried) -> the owner chooses A / B /
 * tie / both insufficient without knowing which is new -> finish -> reveal.
 * "Changes requested" is never a dead end: a revised text arrives as a new
 * version for a new approval, or the owner withdraws the proposal.
 * Every decision is a database RPC with the revision the owner saw (a stale
 * screen is refused, never decided twice). Nothing here merges, deploys, opens
 * a pull request, publishes or calls a model. When the database flag is off
 * (the default) there are no cards at all. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldSkillProposals=api})
(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const STATUS={presented:'Περιμένει την απόφασή σου',approved:'Η πρόταση εγκρίθηκε',rejected:'Απορρίφθηκε',withdrawn:'Άλλαξε κατηγορία (όχι skill)',
 superseded:'Αντικαταστάθηκε',draft:'Πρόχειρο'};
const CATEGORY=[['owner_preference','Προτίμησή μου'],['missing_knowledge','Έλλειψη γνώσης'],['one_off','Μεμονωμένο'],['unknown','Δεν ξέρω']];
const STEP={candidate_static_checks:'έλεγχοι υποψήφιας έκδοσης',deterministic_reply_comparison:'σύγκριση απαντήσεων',owner_blind_ab:'τυφλή A/B από εσένα'};
const RESULT={approved:'Η πρόταση εγκρίθηκε. Η εφαρμογή θέλει χωριστή έγκριση.',rejected:'Απορρίφθηκε. Το θέμα μένει κλειστό 4 εβδομάδες.',
 reclassified:'Άλλαξε κατηγορία· η πρόταση skill αποσύρθηκε.',ab_requested:'Καταγράφηκε. Η σύγκριση A/B θέλει ξεχωριστή άδεια κόστους· δεν ξεκίνησε τίποτα.',
 public_text_approved:'Εγκρίθηκε το δημόσιο κείμενο. Κανένα PR δεν ανοίγει αυτόματα.',changes_requested:'Ζητήθηκαν αλλαγές στο δημόσιο κείμενο.',
 apply_approved:'Εγκρίθηκε η εφαρμογή. Ένας άνθρωπος ανοίγει draft PR· τίποτα δεν γίνεται merge ή deploy αυτόματα.',
 stale:'Η πρόταση άλλαξε στο μεταξύ. Την ξαναφόρτωσα· δες την ξανά.',already_decided:'Έχει ήδη αποφασιστεί.',already_requested:'Έχει ήδη ζητηθεί.',
 evaluation_incomplete:'Δεν γίνεται ακόμα: η αξιολόγηση δεν έχει ολοκληρωθεί.',
 evaluation_not_connected:'Δεν γίνεται ακόμα: η εφαρμογή θέλει ολοκληρωμένη αξιολόγηση με πραγματικά αποτελέσματα (έρχεται σε επόμενο βήμα).',
 withdrawn:'Η πρόταση αποσύρθηκε. Τίποτα δεν άλλαξε.',public_text_not_approved:'Πρώτα χρειάζεται έγκριση του δημόσιου κειμένου.',
 proposal_not_approved:'Πρώτα χρειάζεται έγκριση της πρότασης.',text_changed:'Το κείμενο άλλαξε· ξαναδές το.',unverified:'Η πρόταση δεν είναι επαληθευμένη από τον server.',
 disabled:'Οι προτάσεις είναι απενεργοποιημένες.',not_found:'Δεν βρέθηκε.',bad_category:'Μη έγκυρη κατηγορία.',
 // V2 PR 7: blind A/B
 planned:'Η σύγκριση ετοιμάστηκε. Καμία κλήση ακόμα: θέλει την έγκριση κόστους σου.',cost_approved:'Εγκρίθηκε το κόστος (έως 8 κλήσεις).',
 recorded:'Καταγράφηκε μία απάντηση.',call_failed_not_retried:'Μια κλήση απέτυχε. Δεν επαναλαμβάνεται αυτόματα· η σύγκριση ακυρώθηκε.',
 not_running:'Η σύγκριση δεν τρέχει.',nothing_left:'Όλες οι κλήσεις έγιναν.',budget_exhausted:'Έφτασε το όριο των 8 κλήσεων.',
 evaluation_open:'Υπάρχει ήδη ανοιχτή σύγκριση.',ab_not_requested:'Πρώτα ζήτα σύγκριση A/B.',bad_budget:'Λάθος όριο κόστους.',
 choices_missing:'Λείπουν επιλογές.',done:'Η σύγκριση ολοκληρώθηκε. Δες ποια ήταν η νέα έκδοση.',cancelled:'Η σύγκριση ακυρώθηκε.',
 verify_github_zero_overage_budget:'Πρώτα χρειάζεται επιβεβαίωση του ορίου χρέωσης.',proposals_disabled:'Οι προτάσεις είναι απενεργοποιημένες.',
 evaluation_not_accepted:'Η σύγκριση δεν πέρασε τον κανόνα αποδοχής· η εφαρμογή δεν επιτρέπεται.',evaluation_required:'Χρειάζεται ολοκληρωμένη σύγκριση.',
 call_in_progress:'Μια κλήση είναι ήδη σε εξέλιξη.',proposal_closed:'Η πρόταση έκλεισε· καμία νέα κλήση.',settings_changed:'Οι ρυθμίσεις άλλαξαν· η σύγκριση ακυρώθηκε χωρίς κλήση.',
 rollback_stale:'Η έκδοση άλλαξε στο μεταξύ· η πρόταση επιστροφής έληξε. Τίποτα δεν έγινε.',
 rollback_approved:'Εγκρίθηκε η επιστροφή. Ένας άνθρωπος ανοίγει Git revert PR· τίποτα δεν γίνεται αυτόματα.',rollback_rejected:'Μένει η νέα έκδοση. Ίδια πρόταση ξανά μόνο μετά από 28 ημέρες και με νέα δεδομένα.',
 store_failed_not_retried:'Η απάντηση δεν αποθηκεύτηκε. Η κλήση δεν επαναλαμβάνεται· ακύρωσε τη σύγκριση.',mapping_reused:'Δοκίμασε ξανά την προετοιμασία.'};
const CHOICE=[['a','A'],['b','B'],['tie','Ισοπαλία'],['both_insufficient','Και τα δύο ανεπαρκή']];
// V2 PR 8: rollback proposals (a regression found by the monitor on comparable data).
const ROLLBACK_STATUS={proposed:'Πρόταση επιστροφής: περιμένει την απόφασή σου',approved:'Εγκρίθηκε η επιστροφή: περιμένει Git revert από άνθρωπο',
 rejected:'Απορρίφθηκε: μένει η νέα έκδοση',superseded:'Έληξε: η έκδοση άλλαξε στο μεταξύ',done:'Ολοκληρώθηκε: τρέχει ξανά η προηγούμενη έκδοση'};
const pp=x=>typeof x==='number'&&Number.isFinite(x)?(x>0?'+':'')+Math.round(x*100)+' μονάδες':'—';
function toRollbacks(data){
 if(!data||data.enabled!==true)return [];
 return (data.rollbacks||[]).map(r=>{const e=r.evidence||{},c=e.current||{},p=e.previous||{};
  return {id:r.id,status:r.status,label:ROLLBACK_STATUS[r.status]||r.status,
   title:'Πιθανή χειροτέρευση: '+r.skill_name+' v'+r.from_version+' → επιστροφή σε v'+r.to_version,
   evidence:'Ίδιο μοντέλο ('+(e.model||'—')+') και σημείο ('+(e.surface||'—')+'), κάθε έκδοση μόνο στη δική της περίοδο χρήσης. Νέα v'+c.version+': «θέλει δουλειά» '+c.needsWork+' από '+c.rated+
    ' αξιολογημένα · προηγούμενη v'+p.version+': '+p.needsWork+' από '+p.rated+'. Μεταβολή: '+pp(e.delta?.needsWorkShare)+
    (e.reason?' · ίδιος λόγος: '+pp(e.delta?.reasonShare):'')+'. Πιθανή αιτία, όχι απόδειξη.',
   target:'Στόχος: ακριβώς v'+r.to_version+' (αποτύπωμα '+String(r.to_content_sha256||'').slice(0,12)+').',
   open:r.status==='proposed'}});
}
// The same labels as the feedback buttons (js/skill-feedback.js).
const REASON={ignored_brief:'Δεν ακολούθησε το brief',wrong_style:'Λάθος ύφος/ήχος',weak_lyrics:'Αδύναμοι στίχοι',
 incomplete_package:'Μη πλήρες πακέτο',too_long:'Πολύ μεγάλο',other:'Άλλο',
 // L17: Luna's reasons (her own database taxonomy)
 unclear_task:'Ασαφής εργασία',wrong_scope:'Λάθος εύρος',missed_problem:'Έχασε το πρόβλημα',unverified_claim:'Ανεπιβεβαίωτος ισχυρισμός',
 insufficient_evidence:'Ανεπαρκή τεκμήρια',repeated_idea:'Επαναλαμβανόμενη ιδέα',not_useful:'Δεν ήταν χρήσιμο'};
const num=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const pct=x=>typeof x==='number'&&Number.isFinite(x)?Math.round(x*100)+'%':'—';
// Pure: database rows -> what each card shows.
function toCards(data){
 if(!data||data.enabled!==true)return [];
 return (data.proposals||[]).map(p=>{
  const d=Array.isArray(p.paperworld_skill_proposal_details_v1)?p.paperworld_skill_proposal_details_v1[0]:p.paperworld_skill_proposal_details_v1;
  const e=p.evidence||{},x=d?.expected||{},ev=d?.evaluation||{};
  const verified=!!d;
  // The latest version of the public text is the one under review.
  const versions=(Array.isArray(p.paperworld_skill_public_text_versions_v1)?p.paperworld_skill_public_text_versions_v1:[]).slice().sort((a,b)=>b.version-a.version);
  const text=versions[0]||null;
  const stage=!verified||!text?'unverified':p.status==='presented'?'decide':p.status!=='approved'?'closed':
   d.apply_status==='approved'?'applied':text.status==='pending_review'?'public_text':text.status==='changes_requested'?'changes_requested':'apply';
  return {id:p.id,revision:num(p.revision)??0,skill:p.skill_name,status:STATUS[p.status]||p.status,stage,
   title:p.skill_name+' v'+p.from_version+' → v'+(p.to_version||'?'),
   evidence:'«'+(REASON[e.reason]||e.reason||'—')+'» σε '+(num(e.attributed)??'—')+' από '+(num(e.rated)??'—')+' αξιολογημένα αιτήματα ('+(num(e.independentRequests)??'—')+' ανεξάρτητα, '+
    (num(e.distinctWeeks)??'—')+' εβδομάδες). Πιθανή αιτία, όχι αποδεδειγμένη.',
   active:'v'+p.from_version+' · '+String(p.from_content_sha256||'').slice(0,12),
   diff:String(d?.diff||'').split('\n').slice(0,60).map(l=>({text:l,kind:l.startsWith('+++')||l.startsWith('---')?'head':l[0]==='+'?'add':l[0]==='-'?'del':'ctx'})),
   evaluation:{done:(ev.done||[]).map(s=>STEP[s]||s),pending:(ev.pending||[]).map(s=>STEP[s]||s),complete:false},
   expected:x.baseline?'Σήμερα '+x.baseline.count+' από '+x.baseline.of+' ('+pct(x.baseline.share)+'). Στόχος: το πολύ '+pct(x.targetShareAtMost)+
    ', με το ίδιο μοντέλο και σημείο, μόνο με επαρκείς αξιολογήσεις. Υπόθεση, όχι υπόσχεση.':'—',
   risks:(Array.isArray(d?.risks)?d.risks:[]).slice(0,10).map(r=>String(r?.risk||'')+' → '+String(r?.mitigation||'')),
   rollback:d?.rollback?.toVersion?'Επιστροφή σε v'+d.rollback.toVersion+' ('+String(d.rollback.toContentSha256||'').slice(0,12)+'), με καταγραφή στο ιστορικό.':'—',
   abRequested:!!d?.ab_requested_at,publicDraft:String(text?.public_text||''),publicSha:String(text?.public_text_sha256||''),textVersion:text?.version||null,
   privateDocument:String(d?.private_document||''),ab:toAb(p,d)};
 });
}
// The latest blind A/B of a proposal: sides only; which side was new comes in `result`, when done.
function toAb(p,d){
 const evs=(Array.isArray(p.paperworld_skill_evaluations_v1)?p.paperworld_skill_evaluations_v1:[]).slice().sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
 const v=evs[0]||null;
 const open=['presented','approved'].includes(p.status)&&d?.apply_status!=='approved';
 if(!v)return {state:d?.ab_requested_at?'requested':'none',open};
 const items=(v.paperworld_skill_evaluation_items_v1||[]).slice().sort((a,b)=>String(a.case_ref).localeCompare(String(b.case_ref))).map(i=>{
  const outs=Array.isArray(i.paperworld_skill_eval_outputs_v1)?i.paperworld_skill_eval_outputs_v1:[];
  return {id:i.id,brief:String(i.brief||''),choice:i.owner_choice||null,a:String(outs.find(o=>o.side==='a')?.reply||''),b:String(outs.find(o=>o.side==='b')?.reply||'')}});
 const r=v.result||null;
 // Real usage from the SDK; unknown is said, never shown as 0.
 const kc=num(v.usage_known_calls)??0,nano=num(v.usage_nano_aiu),unk=num(v.usage_unknown_calls)??0;
 const usage=(kc?kc+' '+(kc===1?'κλήση':'κλήσεις')+' με γνωστό κόστος: '+(nano??'—')+' nano-AIU':'Καμία κλήση με γνωστό κόστος ακόμα')+
  (unk?' · '+unk+' '+(unk===1?'κλήση':'κλήσεις')+' με άγνωστη χρήση (όχι μηδέν)':'');
 const det=r?.deterministic||null;
 return {state:v.status,open,id:v.id,model:String(v.model||''),done:num(v.calls_succeeded)??0,of:num(v.cost_max_calls)??8,items,usage,
  allChosen:items.length===4&&items.every(i=>i.choice),accepted:v.accepted===true&&r?.accepted===true,
  result:r?{text:'Η νέα έκδοση προτιμήθηκε σε '+r.newWins+' από 4 · η παλιά σε '+r.oldWins+' · ισοπαλίες '+r.ties+' · και τα δύο ανεπαρκή '+r.bothInsufficient+'.',
   checks:det?'Ντετερμινιστικοί έλεγχοι της νέας έκδοσης: '+(det.newRequiredFailures?det.newRequiredFailures+' αποτυχίες':'όλοι πέρασαν')+
    ' · regressions: '+det.regressions+'.':'—',
   verdict:r.accepted===true?'Πληροί τον κανόνα αποδοχής (τουλάχιστον 3 νίκες στα 4, καμία ήττα, κανένα «και τα δύο ανεπαρκή», το πολύ 1 ισοπαλία, έλεγχοι χωρίς αποτυχία ή regression).':
     'Δεν πληροί τον κανόνα αποδοχής· η εφαρμογή δεν επιτρέπεται.',
   items:(r.items||[]).map(x=>'Η νέα ήταν η '+String(x.newWasSide||'').toUpperCase()+' · η επιλογή σου: '+(CHOICE.find(c=>c[0]===x.choice)?.[1]||x.choice))}:null};
}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
function mount(host,{load,decide,publicText,apply,ab=null,rollbackDecide=null}={}){
 const state={data:null,error:false,busy:false,message:'',confirm:null};
 async function refresh(){try{state.data=await load();state.error=false}catch(_){state.error=true}paint()}
 async function act(fn,args,key){
  if(state.busy)return;state.busy=true;state.confirm=null;paint();
  let r;try{r=await fn(args)}catch(_){r={state:'error'}}
  state.message=RESULT[r?.state]||'Δεν έγινε. Δοκίμασε ξανά.';state.busy=false;
  await refresh();
 }
 function button(label,cls,onClick){const b=el('button','pw-sp-btn '+(cls||''),label);b.type='button';b.disabled=state.busy;b.addEventListener('click',onClick);return b}
 // Two taps for every decision: the first asks, the second decides.
 function confirmable(card,key,label,cls,fn,args){
  const armed=state.confirm===card.id+':'+key;
  return button(armed?'Σίγουρα; '+label:label,cls+(armed?' pw-sp-armed':''),()=>{
   if(!armed){state.confirm=card.id+':'+key;paint();return}
   void act(fn,{...args,id:card.id,revision:card.revision},key)});
 }
 // Model calls: one request per call; stops at the first failure (never retried) or when all 8 are done.
 async function runCalls(evalId){
  if(state.busy||!ab?.next)return;state.busy=true;state.confirm=null;
  let r={state:'error'};
  for(let k=0;k<8;k++){
   try{r=await ab.next(evalId)}catch(_){r={state:'error'}}
   state.message=RESULT[r?.state]||'Δεν έγινε.';if(r?.state==='recorded')state.message='Κλήση '+r.done+' από '+r.of+' έγινε.';paint();
   if(r?.state!=='recorded'||r.done>=r.of)break;
  }
  state.busy=false;await refresh();
 }
 function abSection(c){
  const a=c.ab,box=el('div','pw-sp-ab');
  const call=(fn,arg)=>void act(()=>fn(arg),{},'');
  if(!a||a.state==='none')return null;
  if(a.state==='requested'&&a.open){
   box.append(el('p','','Ζήτησες τυφλή σύγκριση: 4 συνθετικά παραδείγματα, παλιά και νέα έκδοση, ίδιο μοντέλο και ίδιες ρυθμίσεις.'));
   if(ab?.prepare)box.append(button('Ετοίμασε τη σύγκριση','',()=>call(ab.prepare,c.id)));
  }
  if(a.state==='planned'){
   box.append(el('p','','Κόστος: έως 8 κλήσεις μοντέλου ('+a.model+'): 4 παραδείγματα × παλιά και νέα έκδοση. Καμία κλήση πριν την έγκρισή σου. Καμία αυτόματη επανάληψη.'));
   box.append(confirmable(c,'ab_cost','Εγκρίνω το κόστος (8 κλήσεις)','pw-sp-primary',()=>ab.approveCost(a.id),{}),
    confirmable(c,'ab_cancel','Ακύρωση σύγκρισης','',()=>ab.cancel(a.id),{}));
  }
  if(a.state==='running'){
   box.append(el('p','','Κλήσεις: '+a.done+' από '+a.of+'. Κάθε κλήση γίνεται μία φορά· αν αποτύχει, η σύγκριση ακυρώνεται.'),el('p','pw-sp-meta','Χρήση: '+a.usage+'.'));
   box.append(button(a.done?'Συνέχισε τις κλήσεις':'Ξεκίνα τις κλήσεις','pw-sp-primary',()=>void runCalls(a.id)),
    confirmable(c,'ab_cancel','Ακύρωση σύγκρισης','',()=>ab.cancel(a.id),{}));
  }
  if(a.state==='awaiting_owner'){
   box.append(el('p','','Διάβασε τις δύο απαντήσεις χωρίς να ξέρεις ποια είναι η νέα, και διάλεξε. Μία επιλογή ανά παράδειγμα.'));
   a.items.forEach((it,n)=>{
    const item=el('div','pw-sp-ab-item');item.append(el('p','pw-sp-meta','Παράδειγμα '+(n+1)+' από 4 · '+it.brief));
    for(const side of ['a','b']){item.append(el('h5','','Απάντηση '+side.toUpperCase()),el('pre','pw-sp-reply',side==='a'?it.a:it.b))}
    const row=el('div','pw-sp-row');
    for(const [v,l] of CHOICE){const b=button(l,it.choice===v?'pw-sp-chosen':'',()=>call(x=>ab.choose(it.id,v),null));
     if(it.choice){b.disabled=true;b.setAttribute('aria-pressed',String(it.choice===v))}row.append(b)}
    item.append(row);box.append(item);
   });
   if(a.allChosen)box.append(confirmable(c,'ab_finalize','Ολοκλήρωση σύγκρισης','pw-sp-primary',()=>ab.finalize(a.id),{}));
   else box.append(el('p','pw-sp-meta','Η ολοκλήρωση γίνεται όταν διαλέξεις και στα 4.'));
  }
  if(a.state==='done'&&a.result){box.append(el('p','',a.result.text),el('p','',a.result.checks),el('p','pw-sp-verdict',a.result.verdict));
   const ul=el('ul','pw-sp-risks');for(const t of a.result.items)ul.append(el('li','',t));box.append(ul)}
  if(['awaiting_owner','done','cancelled'].includes(a.state))box.append(el('p','pw-sp-meta','Χρήση: '+a.usage+'.'));
  // Not accepted: a new attempt is possible (a new random mapping and a new cost approval).
  if(a.state==='done'&&!a.accepted&&a.open&&ab?.prepare)box.append(button('Νέα σύγκριση','',()=>call(ab.prepare,c.id)));
  if(a.state==='cancelled'){
   box.append(el('p','','Η σύγκριση ακυρώθηκε (μια κλήση απέτυχε ή την ακύρωσες). Καμία αυτόματη επανάληψη· νέα σύγκριση θέλει νέα έγκριση κόστους.'));
   if(a.open&&ab?.prepare)box.append(button('Νέα σύγκριση','',()=>call(ab.prepare,c.id)));
  }
  return box;
 }
 function section(title,...nodes){const s=el('section','pw-sp-sec');s.append(el('h4','',title),...nodes);return s}
 function paint(){
  host.replaceChildren();
  if(state.error){host.append(el('p','pw-error','Δεν μπόρεσα να φορτώσω τις προτάσεις.'));return}
  if(!state.data){host.append(el('p','pw-section-hint','Φορτώνω…'));return}
  const cards=toCards(state.data),rbs=toRollbacks(state.data);
  if(state.message)host.append(el('p','pw-sp-msg',state.message));
  // Problems first: a rollback proposal never happens by itself.
  for(const r of rbs){
   const card=el('article','pw-sp-card pw-sp-rollback');card.dataset.status=r.status;
   card.append(el('strong','pw-sp-title',r.title),el('p','pw-sp-status',r.label+' · ιδιωτικό'),
    section('Τεκμηρίωση',el('p','',r.evidence),el('p','pw-sp-meta',r.target)));
   const acts=el('div','pw-sp-actions');
   if(r.open&&rollbackDecide){
    acts.append(el('p','pw-sp-meta','Η έγκριση μόνο καταγράφεται: ένας άνθρωπος ανοίγει Git revert PR, και ο έλεγχος επιβεβαιώνει την ακριβή προηγούμενη έκδοση. Καμία αυτόματη επιστροφή.'));
    acts.append(confirmable({id:r.id,revision:0},'rb_approve','Εγκρίνω την επιστροφή','pw-sp-primary',a=>rollbackDecide({id:a.id,decision:'approve'}),{}),
     confirmable({id:r.id,revision:0},'rb_reject','Κράτα τη νέα έκδοση','',a=>rollbackDecide({id:a.id,decision:'reject'}),{}));
   }
   card.append(acts);host.append(card);
  }
  if(!cards.length){if(!rbs.length)host.append(el('p','pw-section-hint','Καμία πρόταση.'));return}
  for(const c of cards){
   const card=el('article','pw-sp-card');card.dataset.stage=c.stage;
   card.append(el('strong','pw-sp-title',c.title),el('p','pw-sp-status',c.status+' · ιδιωτικό, μόνο για σένα'));
   card.append(section('Τεκμηρίωση',el('p','',c.evidence),el('p','pw-sp-meta','Ενεργή έκδοση '+c.active)));
   const pre=el('pre','pw-sp-diff');for(const l of c.diff){const s=el('span','pw-sp-'+l.kind,l.text);pre.append(s,document.createTextNode('\n'))}
   card.append(section('Αλλαγή (diff)',pre));
   card.append(section('Αξιολόγηση'+(c.evaluation.complete?'':' (δεν είναι ολοκληρωμένη)'),
    el('p','','Έγινε: '+(c.evaluation.done.join(', ')||'—')),el('p','','Εκκρεμεί: '+(c.evaluation.pending.join(', ')||'—'))));
   const abBox=abSection(c);if(abBox)card.append(section('Τυφλή σύγκριση A/B',abBox));
   card.append(section('Αναμενόμενη βελτίωση',el('p','',c.expected)));
   const risks=el('ul','pw-sp-risks');for(const r of c.risks)risks.append(el('li','',r));
   card.append(section('Κίνδυνοι',risks),section('Rollback',el('p','',c.rollback)));
   const acts=el('div','pw-sp-actions');
   if(c.stage==='unverified')acts.append(el('p','pw-sp-meta','Δεν είναι επαληθευμένη από τον server· δεν μπορεί να αποφασιστεί.'));
   if(c.stage==='decide'){
    acts.append(el('p','pw-sp-meta','Βήμα 1 από 3 · απόφαση για την πρόταση (όχι για την εφαρμογή της).'));
    acts.append(confirmable(c,'approve','Εγκρίνω την πρόταση','pw-sp-primary',decide,{decision:'approve'}),
     confirmable(c,'reject','Όχι','',decide,{decision:'reject'}));
    const sel=el('select','pw-sp-select');sel.setAttribute('aria-label','Νέα κατηγορία');
    for(const [v,l] of CATEGORY){const o=el('option','',l);o.value=v;sel.append(o)}
    const re=button('Άλλαξε κατηγορία','',()=>{const key='reclassify:'+sel.value;
     if(state.confirm!==c.id+':'+key){state.confirm=c.id+':'+key;re.textContent='Σίγουρα; Άλλαξε κατηγορία';re.classList.add('pw-sp-armed');return}
     void act(decide,{decision:'reclassify',category:sel.value,id:c.id,revision:c.revision})});
    const row=el('div','pw-sp-row');row.append(sel,re);acts.append(row);
    if(c.abRequested)acts.append(el('p','pw-sp-meta','Η σύγκριση A/B έχει ζητηθεί· περιμένει άδεια κόστους.'));
    else acts.append(confirmable(c,'request_ab','Θέλω σύγκριση A/B πρώτα','',decide,{decision:'request_ab'}));
   }
   if(c.stage==='public_text'){
    acts.append(el('p','pw-sp-meta','Βήμα 2 από 3 · έλεγχος του ΔΗΜΟΣΙΟΥ κειμένου (έκδοση '+c.textVersion+'), πριν δημιουργηθεί οποιοδήποτε PR.'));
    acts.append(el('pre','pw-sp-public',c.publicDraft));
    acts.append(confirmable(c,'public_approve','Εγκρίνω αυτό το δημόσιο κείμενο','pw-sp-primary',publicText,{decision:'approve',sha256:c.publicSha}),
     confirmable(c,'public_changes','Θέλει αλλαγές','',publicText,{decision:'changes',sha256:c.publicSha}));
   }
   if(c.stage==='changes_requested')acts.append(el('p','pw-sp-meta','Ζήτησες αλλαγές στο δημόσιο κείμενο. Το αναθεωρημένο κείμενο θα έρθει ως νέα έκδοση για νέα έγκριση, ή μπορείς να αποσύρεις την πρόταση.'));
   if(c.stage==='apply'){
    acts.append(el('p','pw-sp-meta','Βήμα 3 από 3 · έγκριση εφαρμογής. Ούτε τότε γίνεται merge ή deploy αυτόματα.'));
    // Only after a finished blind A/B (the database verifies every record again).
    // Only an ACCEPTED, finished A/B — this exact evaluation is named and re-verified by the database.
    if(c.ab?.state==='done'&&c.ab.accepted)acts.append(confirmable(c,'apply','Εγκρίνω την εφαρμογή','pw-sp-primary',apply,{evaluationId:c.ab.id}));
    else if(c.ab?.state==='done')acts.append(el('p','pw-sp-meta','Η σύγκριση δεν πέρασε τον κανόνα αποδοχής· η εφαρμογή δεν επιτρέπεται.'));
    else acts.append(el('p','pw-sp-meta','Δεν γίνεται ακόμα: θέλει ολοκληρωμένη τυφλή σύγκριση A/B.'));
   }
   // Withdraw: possible until an application is approved — also after "changes requested".
   if(['decide','public_text','changes_requested','apply'].includes(c.stage))acts.append(confirmable(c,'withdraw','Απόσυρση πρότασης','',decide,{decision:'withdraw'}));
   if(c.stage==='applied')acts.append(el('p','pw-sp-meta','Εγκρίθηκε η εφαρμογή. Ο Developer ανοίγει draft PR χειροκίνητα· τίποτα δεν γίνεται merge ή deploy αυτόματα.'));
   card.append(acts);
   const full=el('details','pw-sp-full');full.append(el('summary','','Πλήρες ιδιωτικό κείμενο'),el('pre','pw-sp-private',c.privateDocument));card.append(full);
   host.append(card);
  }
 }
 paint();void refresh();
 return Object.freeze({refresh,state:()=>({...state})});
}
return Object.freeze({toCards,toRollbacks,mount,RESULT,CATEGORY,CHOICE});
});
