/* Dave chat drafts: strict JSON, no model-side writes, explicit owner review. */
(function(root,factory){'use strict';const api=factory(typeof module==='object'&&module.exports?require('./dave-training-log.js'):root.PaperworldDaveLog);if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldDaveDraft=api})(typeof globalThis!=='undefined'?globalThis:this,function(log){'use strict';
const MARKER='DRAFT_TRAINING_LOG';
const PROMPT='For actual workouts only, when the owner explicitly requests logging or reports a completed/partial/skipped workout to record, you may prepare ONE private training draft. Never turn a plan or recommendation into a completed session. Ask for the actual date, status, exercise names, sides, sets and reps or hold seconds when unclear; never copy prescribed values as actual unless the owner explicitly confirms doing them. Use the calendar date for today/yesterday; if unavailable ask for a date. Unknown optional numbers are null, never zero; distinguish pain before, after and next day. If only a session outcome is known and the owner wants it recorded without exercise detail, use an empty exercises array and describe confirmed details in notes. For a new session end with one line DRAFT_TRAINING_LOG: {"mode":"new","session_date":"YYYY-MM-DD","status":"completed|partial|skipped","exercises":[{"name":"actual exercise","side":"left|right|both|unspecified","sets":3,"reps":10,"seconds":null,"kg":null,"rpe":null}],"pain_before":null,"pain_after":null,"pain_next_day":null,"swelling_next_day":null,"notes":""}. For a next-day follow-up of a specific previously saved session use DRAFT_TRAINING_LOG: {"mode":"followup","session_date":"YYYY-MM-DD","pain_next_day":2,"swelling_next_day":false} with only explicitly reported follow-up fields. Never include a follow-up for today, never overwrite a workout through a new draft, and never output any other action in the same reply as a training draft. The app shows the exact draft and requires a separate owner confirmation before any write; say it is a proposal, never that you saved it. For edits other than next-day follow-up, direct the owner to the Training Log. ';
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const keys=(o,allowed)=>plain(o)&&Object.keys(o).every(k=>allowed.includes(k));
const numeric=(v,lo,hi,integer=false)=>v===null||(typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi&&(!integer||Number.isInteger(v)));
const dateOK=(d,today)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&d>='2000-01-01'&&d<=today&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
function normalizeDraft(v,date=log.today()){
 if(!plain(v)||!dateOK(v.session_date,date))throw Error('invalid_draft_date');
 if(v.mode==='followup'){
  if(!keys(v,['mode','session_date','pain_next_day','swelling_next_day'])||v.session_date>=date)throw Error('invalid_followup');
  const out={mode:v.mode,session_date:v.session_date};
  if(own(v,'pain_next_day')){if(!numeric(v.pain_next_day,0,10,true)||v.pain_next_day===null)throw Error('invalid_pain');out.pain_next_day=v.pain_next_day}
  if(own(v,'swelling_next_day')){if(typeof v.swelling_next_day!=='boolean')throw Error('invalid_swelling');out.swelling_next_day=v.swelling_next_day}
  if(Object.keys(out).length<3)throw Error('missing_followup');
  return out;
 }
 if(v.mode!=='new'||!keys(v,['mode','session_date','status','exercises','pain_before','pain_after','pain_next_day','swelling_next_day','notes'])||
  !Array.isArray(v.exercises)||v.exercises.length>24||typeof v.notes!=='string'||v.notes.length>1500)throw Error('invalid_new_draft');
 for(const k of ['pain_before','pain_after','pain_next_day'])if(!numeric(v[k]??null,0,10,true))throw Error('invalid_pain');
 if(v.swelling_next_day!=null&&typeof v.swelling_next_day!=='boolean')throw Error('invalid_swelling');
 for(const e of v.exercises){
  if(!keys(e,['name','side','sets','reps','seconds','kg','rpe'])||typeof e.name!=='string'||!e.name.trim()||e.name.length>100||
   typeof e.sets!=='number'||!numeric(e.sets,1,30,true)||
   !numeric(e.reps??null,1,300,true)||!numeric(e.seconds??null,1,3600,true)||
   !numeric(e.kg??null,0,500)||!numeric(e.rpe??null,0,10))throw Error('invalid_exercise');
 }
 const {mode,...fields}=v;
 return {mode,...log.normalize({...fields,swelling_next_day:v.swelling_next_day??null},date)};
}
function parse(line,date){
 if(typeof line!=='string'||line.length>12000)throw Error('invalid_draft');
 const m=line.match(/^DRAFT_TRAINING_LOG\s*:\s*(\{.*\})$/i);
 if(!m)throw Error('invalid_draft');
 return normalizeDraft(JSON.parse(m[1]),date);
}
const statuses={completed:'Ολοκληρώθηκε',partial:'Μερική',skipped:'Δεν έγινε'};
const sides={left:'Αριστερά',right:'Δεξιά',both:'Και οι δύο',unspecified:'Δεν ορίστηκε'};
const show=v=>v==null?'Δεν καταγράφηκε':String(v);
const swell=v=>v==null?'Δεν καταγράφηκε':v?'Ναι':'Όχι';
function preview(draft,existing=null){
 const follow=draft.mode==='followup';
 const lines=[follow?'Ενημέρωση αντίδρασης επόμενης ημέρας':'Νέα καταχώριση προπόνησης','Ημερομηνία συνεδρίας: '+draft.session_date];
 if(follow){
  if(own(draft,'pain_next_day'))lines.push('Πόνος επόμενη ημέρα: '+show(existing?.pain_next_day)+' → '+draft.pain_next_day+'/10');
  if(own(draft,'swelling_next_day'))lines.push('Πρήξιμο επόμενη ημέρα: '+swell(existing?.swelling_next_day)+' → '+swell(draft.swelling_next_day));
  lines.push('Όλα τα υπόλοιπα πεδία μένουν ίδια.');
 }else{
  lines.push('Κατάσταση: '+statuses[draft.status]);
  for(const e of draft.exercises)lines.push(e.name+' · '+sides[e.side]+' · '+e.sets+' × '+(e.reps!==null?e.reps+' επαναλήψεις':e.seconds+' δευτ.')+' · κιλά: '+show(e.kg)+' · RPE: '+show(e.rpe));
  if(!draft.exercises.length)lines.push('Χωρίς αναλυτικές ασκήσεις.');
  lines.push('Πόνος πριν: '+show(draft.pain_before),'Πόνος μετά: '+show(draft.pain_after),'Πόνος επόμενη ημέρα: '+show(draft.pain_next_day),'Πρήξιμο επόμενη ημέρα: '+swell(draft.swelling_next_day),'Σημειώσεις: '+(draft.notes||'—'));
 }
 return lines.join('\n');
}
// Browser only. Modal uses textContent, no raw HTML, no stored private drafts.
function review(doc,text){
 return new Promise(resolve=>{
  const dialog=doc.createElement('dialog');dialog.className='pw-dave-draft-dialog';
  const heading=doc.createElement('h2');heading.id='pw-dave-draft-heading';heading.textContent='Έλεγχος καταχώρισης Dave';dialog.setAttribute('aria-labelledby',heading.id);
  const p=doc.createElement('p');p.textContent='Έλεγξε ότι όλα είναι ακριβή. Τίποτα δεν αποθηκεύεται χωρίς την έγκρισή σου.';
  const pre=doc.createElement('pre');pre.textContent=text;pre.tabIndex=0;
  const actions=doc.createElement('div');actions.className='pw-dave-draft-actions';
  const cancel=doc.createElement('button');cancel.type='button';cancel.textContent='Ακύρωση / διόρθωση';
  const save=doc.createElement('button');save.type='button';save.textContent='Επιβεβαίωση αποθήκευσης';
  actions.append(cancel,save);dialog.append(heading,p,pre,actions);
  let settled=false;const finish=ok=>{if(settled)return;settled=true;dialog.remove();resolve(ok)};
  cancel.addEventListener('click',()=>finish(false));save.addEventListener('click',()=>finish(true));
  dialog.addEventListener('cancel',e=>{e.preventDefault();finish(false)});
  dialog.addEventListener('close',()=>finish(false));
  doc.body.append(dialog);
  try{dialog.showModal();cancel.focus()}catch(_){finish(false)}
 });
}
return Object.freeze({MARKER,PROMPT,normalizeDraft,parse,preview,review});
});
