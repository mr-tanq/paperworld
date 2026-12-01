/* Private owner-entered training journal. No AI, no automatic completion. */
(function(root,factory){'use strict';const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldDaveLog=api})(typeof globalThis!=='undefined'?globalThis:this,function(){'use strict';
const today=(now=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const number=(s,min,max,integer=false)=>{
 if(s===null||s===undefined||String(s).trim()==='')return null;
 const n=Number(s);if(!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n)))throw Error('Ελέγξε τις αριθμητικές τιμές.');return n;
};
function normalize(v,date=today()){
 const d=v.session_date;
 if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d||d<'2000-01-01'||d>date)throw Error('Επίλεξε έγκυρη ημερομηνία έως σήμερα.');
 if(!['completed','partial','skipped'].includes(v.status))throw Error('Επίλεξε κατάσταση.');
 if(!Array.isArray(v.exercises)||v.exercises.length>24)throw Error('Μέχρι 24 καταχωρίσεις ασκήσεων.');
 const exercises=v.exercises.map(e=>{
  const name=String(e.name||'').trim();if(!name||name.length>100)throw Error('Συμπλήρωσε το όνομα κάθε άσκησης.');
  if(!['left','right','both','unspecified'].includes(e.side))throw Error('Επίλεξε πλευρά.');
  const sets=number(e.sets,1,30,true),reps=number(e.reps,1,300,true),seconds=number(e.seconds,1,3600,true);
  if(sets===null||(reps===null)===(seconds===null))throw Error('Συμπλήρωσε σετ και είτε επαναλήψεις είτε δευτερόλεπτα.');
  return {name,side:e.side,sets,reps,seconds,kg:number(e.kg,0,500),rpe:number(e.rpe,0,10)};
 });
 if(v.status==='skipped'&&exercises.length)throw Error('Η χαμένη προπόνηση δεν μπορεί να έχει ασκήσεις.');
 const notes=String(v.notes||'').trim();if(notes.length>1500)throw Error('Οι σημειώσεις είναι πολύ μεγάλες.');
 if(v.swelling_next_day!==null&&typeof v.swelling_next_day!=='boolean')throw Error('Επίλεξε αν υπήρξε πρήξιμο.');
 const pain_next_day=number(v.pain_next_day,0,10,true);
 if(d===date&&(pain_next_day!==null||v.swelling_next_day!==null))throw Error('Ο έλεγχος επόμενης ημέρας συμπληρώνεται αργότερα.');
 return {session_date:d,status:v.status,exercises,pain_before:number(v.pain_before,0,10,true),pain_after:number(v.pain_after,0,10,true),pain_next_day,swelling_next_day:v.swelling_next_day,notes};
}
function mount(host,ui,{onRows=()=>{}}={}){
 const doc=host.ownerDocument,el=(tag,txt)=>{const n=doc.createElement(tag);if(txt!==undefined)n.textContent=txt;return n};
 const btn=(txt,fn)=>{const b=el('button',txt);b.type='button';b.className='pw-btn-secondary';b.addEventListener('click',fn);return b};
 const owner=ui?.ownerId?.();if(!owner||typeof ui.listDaveTraining!=='function'||typeof ui.saveDaveTraining!=='function'){host.append(el('p','Σύνδεση απαιτείται.'));return}
 const same=()=>host.isConnected&&ui.ownerId()===owner;
 let rows=[],loaded=false,busy=false,editing=null;
 const msg=el('p');msg.setAttribute('role','status');
 const list=el('div'),form=el('form');form.className='pw-ask';
 const field=(parent,label,type,opts={})=>{
  const l=el('label',label+' '),n=el(type==='select'?'select':type==='textarea'?'textarea':'input');
  if(type==='select'){for(const [v,t] of opts.options){const o=el('option',t);o.value=v;n.append(o)}}
  else if(type!=='textarea')n.type=type;
  for(const [k,v] of Object.entries(opts))if(k!=='options')n[k]=v;
  l.append(n);parent.append(l);return n;
 };
 const date=field(form,'Ημερομηνία','date',{required:true,max:today()});
 const status=field(form,'Κατάσταση','select',{options:[['completed','Ολοκληρώθηκε'],['partial','Μερική'],['skipped','Δεν έγινε']]});
 const exerciseList=el('div');form.append(exerciseList);
 let exerciseFields=[];
 function addExercise(e={}){
  if(exerciseFields.length>=24)return;
  const box=el('fieldset');box.append(el('legend','Άσκηση'));
  const name=field(box,'Όνομα','text',{maxLength:100,required:true,value:e.name||''});
  const side=field(box,'Πλευρά','select',{options:[['unspecified','Δεν ορίστηκε'],['left','Αριστερά'],['right','Δεξιά'],['both','Και οι δύο']]});side.value=e.side||'unspecified';
  const ns=(label,key,min,max,step='1')=>field(box,label,'number',{min:String(min),max:String(max),step,value:e[key]??''});
  const row={box,name,side,sets:ns('Σετ','sets',1,30),reps:ns('Επαναλήψεις ανά σετ','reps',1,300),seconds:ns('Δευτερόλεπτα ανά σετ','seconds',1,3600),kg:ns('Κιλά (αν γνωστά)','kg',0,500,'any'),rpe:ns('RPE (προαιρετικό)','rpe',0,10,'any')};
  box.append(btn('Αφαίρεση άσκησης',()=>{exerciseFields=exerciseFields.filter(x=>x!==row);box.remove()}));exerciseFields.push(row);exerciseList.append(box);
 }
 form.append(btn('+ Άσκηση',()=>addExercise()));
 const pain=(label)=>field(form,label,'number',{min:'0',max:'10',step:'1'});
 const before=pain('Πόνος πριν (0–10)'),after=pain('Πόνος μετά (0–10)'),next=pain('Πόνος επόμενη ημέρα (0–10)');
 const swelling=field(form,'Πρήξιμο επόμενη ημέρα','select',{options:[['','Δεν καταγράφηκε'],['yes','Ναι'],['no','Όχι']]});
 const notes=field(form,'Σημειώσεις','textarea',{maxLength:1500,rows:3});
 const save=el('button','Αποθήκευση');save.type='submit';save.className='pw-btn-primary';
 form.append(save,btn('Νέα καταχώριση',()=>edit(null)));
 function edit(row){
  editing=row;date.value=row?.session_date||today();date.disabled=!!row;status.value=row?.status||'completed';
  exerciseFields=[];exerciseList.replaceChildren();for(const e of row?.exercises||[])addExercise(e);
  before.value=row?.pain_before??'';after.value=row?.pain_after??'';next.value=row?.pain_next_day??'';
  swelling.value=row?.swelling_next_day===true?'yes':row?.swelling_next_day===false?'no':'';
  notes.value=row?.notes||'';msg.textContent=row?'Επεξεργασία '+row.session_date:'Νέα καταχώριση — μόνο όσα έκανες.';
 }
 const statusLabel={completed:'Ολοκληρώθηκε',partial:'Μερική',skipped:'Δεν έγινε'};
 function paint(){
  list.replaceChildren(el('h3','Ιστορικό (έως 90 ημέρες με εγγραφή)'));
  if(!rows.length)list.append(el('p','Δεν υπάρχουν καταχωρίσεις.'));
  for(const r of rows){
   const item=el('article');item.className='pw-item';
   item.append(el('strong',r.session_date+' · '+(statusLabel[r.status]||r.status)),el('p',(r.exercises||[]).length+' γραμμές ασκήσεων · Πόνος πριν/μετά/επόμενη: '+[r.pain_before,r.pain_after,r.pain_next_day].map(x=>x??'—').join(' / ')),
    btn('Προβολή / ενημέρωση',()=>edit(r)));list.append(item);
  }
 }
 async function load(){
  if(!same()||busy)return;busy=true;save.disabled=true;
  try{const x=await ui.listDaveTraining();if(!same())return;rows=x;loaded=true;paint();onRows(rows);msg.textContent='Το ιστορικό φορτώθηκε.'}
  catch(_){if(same()){loaded=false;onRows(null);msg.textContent='Δεν φορτώθηκε το ιστορικό. Ανανέωσε πριν αποθηκεύσεις.'}}
  finally{busy=false;save.disabled=!loaded}
 }
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(busy||!loaded||!same())return;
  let v;try{v=normalize({session_date:date.value,status:status.value,exercises:exerciseFields.map(r=>Object.fromEntries(['name','side','sets','reps','seconds','kg','rpe'].map(k=>[k,r[k].value]))),pain_before:before.value,pain_after:after.value,pain_next_day:next.value,swelling_next_day:swelling.value===''?null:swelling.value==='yes',notes:notes.value})}
  catch(err){msg.textContent=err.message;return}
  if(!editing&&rows.some(r=>r.session_date===v.session_date)){msg.textContent='Υπάρχει εγγραφή γι’ αυτή την ημέρα. Άνοιξέ την από το ιστορικό.';return}
  busy=true;save.disabled=true;
  try{const row=await ui.saveDaveTraining(v,{existing:!!editing,expectedUpdatedAt:editing?.updated_at});if(!same())return;
   rows=[row,...rows.filter(r=>r.session_date!==row.session_date)].sort((a,b)=>b.session_date.localeCompare(a.session_date));paint();onRows(rows);edit(row);msg.textContent='Αποθηκεύτηκε στη βάση.';
  }catch(_){if(same())msg.textContent='Δεν επιβεβαιώθηκε η αποθήκευση. Φόρτωσε ξανά το ιστορικό πριν δοκιμάσεις.'}
  finally{busy=false;save.disabled=false}
 });
 host.append(el('p','Ιδιωτικό ημερολόγιο · μία εγγραφή ανά ημέρα. Άφησε κενό ό,τι δεν μέτρησες.'),msg,btn('Φόρτωση ιστορικού',()=>void load()),form,list);
 save.disabled=true;edit(null);void load();
}
return Object.freeze({normalize,today,mount});
});
