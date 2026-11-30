/* Paperworld Skills Engine V2, PR 6 — private skill proposal cards (Town Hall).
 * Owner-only (RLS). One card per proposal, with the evidence, the diff, the
 * evaluation (what is done and what is pending), the expected improvement, the
 * risks and the rollback. Three SEPARATE approvals, in order:
 *   1. the proposal itself: Εγκρίνω / Όχι / Άλλαξε κατηγορία / Θέλω σύγκριση A/B;
 *   2. the exact public text (by its sha256), before any pull request exists;
 *   3. applying it — IMPOSSIBLE until PR 7 connects real evaluation records.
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
 disabled:'Οι προτάσεις είναι απενεργοποιημένες.',not_found:'Δεν βρέθηκε.',bad_category:'Μη έγκυρη κατηγορία.'};
// The same labels as the feedback buttons (js/skill-feedback.js).
const REASON={ignored_brief:'Δεν ακολούθησε το brief',wrong_style:'Λάθος ύφος/ήχος',weak_lyrics:'Αδύναμοι στίχοι',
 incomplete_package:'Μη πλήρες πακέτο',too_long:'Πολύ μεγάλο',other:'Άλλο'};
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
   privateDocument:String(d?.private_document||'')};
 });
}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
function mount(host,{load,decide,publicText,apply}={}){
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
 function section(title,...nodes){const s=el('section','pw-sp-sec');s.append(el('h4','',title),...nodes);return s}
 function paint(){
  host.replaceChildren();
  if(state.error){host.append(el('p','pw-error','Δεν μπόρεσα να φορτώσω τις προτάσεις.'));return}
  if(!state.data){host.append(el('p','pw-section-hint','Φορτώνω…'));return}
  const cards=toCards(state.data);
  if(state.message)host.append(el('p','pw-sp-msg',state.message));
  if(!cards.length){host.append(el('p','pw-section-hint','Καμία πρόταση.'));return}
  for(const c of cards){
   const card=el('article','pw-sp-card');card.dataset.stage=c.stage;
   card.append(el('strong','pw-sp-title',c.title),el('p','pw-sp-status',c.status+' · ιδιωτικό, μόνο για σένα'));
   card.append(section('Τεκμηρίωση',el('p','',c.evidence),el('p','pw-sp-meta','Ενεργή έκδοση '+c.active)));
   const pre=el('pre','pw-sp-diff');for(const l of c.diff){const s=el('span','pw-sp-'+l.kind,l.text);pre.append(s,document.createTextNode('\n'))}
   card.append(section('Αλλαγή (diff)',pre));
   card.append(section('Αξιολόγηση'+(c.evaluation.complete?'':' (δεν είναι ολοκληρωμένη)'),
    el('p','','Έγινε: '+(c.evaluation.done.join(', ')||'—')),el('p','','Εκκρεμεί: '+(c.evaluation.pending.join(', ')||'—'))));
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
    // No apply button at all: it needs real evaluation records (a later, separately approved step).
    acts.append(el('p','pw-sp-meta','Δεν γίνεται ακόμα: η εφαρμογή θέλει ολοκληρωμένη αξιολόγηση με πραγματικά αποτελέσματα (εκκρεμεί: '+c.evaluation.pending.join(', ')+').'));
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
return Object.freeze({toCards,mount,RESULT,CATEGORY});
});
