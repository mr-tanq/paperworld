/* Dave dashboard: private owner data, no model calls and no inferred measurements. */
(function(root,factory){'use strict';const api=factory(typeof module==='object'&&module.exports?require('./dave-training-calendar.js'):root.PaperworldDaveCalendar);if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldDaveDashboard=api})(typeof globalThis!=='undefined'?globalThis:this,function(calendar){'use strict';
const MUSCLES={quadriceps:'Τετρακέφαλος',hamstrings:'Οπίσθιοι μηριαίοι',hip_abductors:'Απαγωγοί ισχίου'};
const METHODS={vald_dynamo_isometric_peak:'VALD DynaMo · ισομετρική μέγιστη δύναμη',other_isometric_peak:'Άλλη ισομετρική μέτρηση'};
const SIDES={left:'Αριστερά',right:'Δεξιά',both:'Και οι δύο',unspecified:'Χωρίς πλευρά'};
const DAY=86400000;
const offset=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
const today=(now=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const fmt=(n,d=0)=>Number(n).toLocaleString('el-GR',{maximumFractionDigits:d});
const dateLabel=d=>d.slice(8,10)+'/'+d.slice(5,7);
const valid=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
function planPreview(row,instant){
 if(!row)return null;
 const plan={anchorDate:row.anchor_date,anchorDay:row.anchor_day,timezone:row.timezone,days:row.days};
 const s=calendar.calendarStatus(plan,instant);
 return {...s,paused:row.paused===true,length:plan.days.length,next:row.paused?null:s.next,
  upcoming:Array.from({length:Math.min(plan.days.length,14)},(_,i)=>calendar.cycleOn(plan,offset(s.today.date,i)))};
}
function summarize(rows,date){
 const recent=rows.filter(r=>r.session_date>=offset(date,-29)&&r.session_date<=date).sort((a,b)=>a.session_date.localeCompare(b.session_date));
 const counts={completed:0,partial:0,skipped:0};
 for(const r of recent)if(Object.hasOwn(counts,r.status))counts[r.status]++;
 const pain=recent.filter(r=>['pain_before','pain_after','pain_next_day'].some(k=>valid(r[k],0,10))).slice(-14);
 const loads=new Map();
 for(const r of recent){
  for(const e of r.exercises||[]){
   if(!valid(e.kg,0,500)||!e.name||!Object.hasOwn(SIDES,e.side))continue;
   const key=JSON.stringify([e.name,e.side]);
   if(!loads.has(key))loads.set(key,{name:e.name,side:e.side,points:new Map()});
   const series=loads.get(key).points;
   series.set(r.session_date,Math.max(series.get(r.session_date)??0,e.kg));
  }
 }
 return {counts,pain,loads:Array.from(loads,([key,s])=>({key,name:s.name,side:s.side,points:Array.from(s.points,([date,kg])=>({date,kg}))}))};
}
function compareStrength(rows){
 const groups=new Map();
 for(const r of rows){
  if(!Object.hasOwn(MUSCLES,r.muscle)||!Object.hasOwn(METHODS,r.method)||!valid(r.left_n,0.01,10000)||!valid(r.right_n,0.01,10000))continue;
  const key=r.muscle+'|'+r.method;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(r);
 }
 return Array.from(groups.values(),g=>{
  g.sort((a,b)=>a.measured_on.localeCompare(b.measured_on));
  const baseline=g[0],latest=g.at(-1),comparable=g.length>1&&latest.method==='vald_dynamo_isometric_peak';
  return {baseline,latest,lsi:100*latest.left_n/latest.right_n,baselineLsi:100*baseline.left_n/baseline.right_n,
   delta:comparable?100*(latest.left_n-baseline.left_n)/baseline.left_n:null};
 });
}
function assessment(v,date=today()){
 const d=v.measured_on;
 if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d||d<'2000-01-01'||d>date)throw Error('Επίλεξε έγκυρη ημερομηνία.');
 if(!Object.hasOwn(MUSCLES,v.muscle)||!Object.hasOwn(METHODS,v.method))throw Error('Επίλεξε μυϊκή ομάδα και μέθοδο.');
 const force=(x,optional=false)=>{if(x===null||x===undefined||String(x).trim()===''){if(optional)return null;throw Error('Συμπλήρωσε και τις δύο μετρήσεις.')}
  const n=Number(x);if(!valid(n,0.01,10000)||Math.abs(n*100-Math.round(n*100))>1e-6)throw Error('Δύναμη σε N, έως δύο δεκαδικά.');return n};
 const notes=String(v.notes||'').trim();if(notes.length>1000)throw Error('Οι σημειώσεις είναι πολύ μεγάλες.');
 return {measured_on:d,muscle:v.muscle,method:v.method,left_n:force(v.left_n),right_n:force(v.right_n),target_left_n:force(v.target_left_n,true),notes};
}
function mount(host,ui){
 const doc=host.ownerDocument,el=(tag,cls,txt)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n};
 const btn=(txt,fn)=>{const n=el('button','pw-btn-secondary',txt);n.type='button';n.addEventListener('click',fn);return n};
 const owner=ui?.ownerId?.();if(!owner||!calendar){host.append(el('p','pw-empty','Το ιδιωτικό κέντρο δεν είναι διαθέσιμο.'));return null}
 const same=()=>host.isConnected&&ui.ownerId()===owner;
 host.dataset.agent='wellbeing-director';
 const block=(name,caption)=>{const b=el('section','pw-dave-card');b.append(el('h3','pw-dave-heading',name));if(caption)b.append(el('p','pw-section-hint',caption));const out=el('div','pw-dave-content');b.append(out);host.append(b);return out};
 const header=el('div','pw-dave-header');header.append(el('span','pw-hero-kicker','ΙΔΙΩΤΙΚΟ · DAVE'),el('h2','pw-hero-title','Training & Recovery'),el('p','pw-section-hint','Το πλάνο και όσα πραγματικά καταγράφεις.'));host.append(header);
 const calendarOut=block('Ο κύκλος σου','Τοπική ώρα του αποθηκευμένου προγράμματος.');
 const logOut=block('Προπονήσεις & πόνος','Τελευταίες 30 ημερολογιακές ημέρες · μόνο καταχωρισμένα δεδομένα.');
 const loadOut=block('Επιβάρυνση ανά άσκηση','Μέγιστα καταχωρισμένα κιλά ανά ημέρα, για την ίδια ονομασία και πλευρά. Δεν είναι μέτρηση δύναμης.');
 const strengthOut=block('Μετρήσεις δύναμης','Έως 180 διαθέσιμες μετρήσεις · Νιούτον (N) · LSI = αριστερά / δεξιά × 100. Συγκρίνεις μόνο με ίδιο πρωτόκολλο και θέση μέτρησης.');
 const memoryOut=block('Εγκεκριμένο πρόγραμμα & στόχοι','Ακριβές κείμενο από την ιδιωτική μνήμη του Dave — όχι νέα συνταγογράφηση.');
 const status=el('p','pw-section-hint');status.setAttribute('role','status');
 const refresh=btn('Ανανέωση ημερολογίου και μετρήσεων',()=>void refreshPrivate());host.append(refresh,status);
 let logged=null,measurements=null,selectedLoad='',busy=false,editing=null;
 const value=(n)=>n===null||n===undefined?'—':fmt(n,2);
 function meter(container,label,n,max,cls=''){
  const r=el('div','pw-dave-meter '+cls);r.append(el('span','',label));
  const track=el('div','pw-dave-track');
  if(n!==null&&n!==undefined){const fill=el('span','pw-dave-fill');fill.style.width=Math.max(0,Math.min(100,n/max*100))+'%';track.append(fill)}
  r.append(track,el('b','',value(n)));container.append(r);
 }
 function paintCalendar(data){
  calendarOut.replaceChildren();
  if(!data?.plan){calendarOut.append(el('p','pw-empty',data?'Δεν έχει οριστεί κύκλος.':'Το ημερολόγιο δεν φορτώθηκε.'));return}
  let s;try{s=planPreview(data.plan,new Date())}catch(_){calendarOut.append(el('p','pw-empty','Μη έγκυρο ημερολόγιο.'));return}
  const top=el('div','pw-dave-today');top.append(el('strong','','Ημέρα '+s.today.cycleDay+'/'+s.length),el('span','',s.today.date+' · '+s.today.label));
  top.append(el('p','',s.paused?'Το πρόγραμμα είναι σε παύση.':s.today.training?'Προγραμματισμένη προπόνηση · '+(s.today.time||'ώρα εκκρεμεί'):'Ημέρα ξεκούρασης από το πλάνο.'));
  calendarOut.append(top,el('p','',s.next?'Επόμενη: '+s.next.date+' · '+(s.next.time||'ώρα εκκρεμεί'):s.paused?'Σε παύση':'Δεν βρέθηκε επόμενη συνεδρία.'));
  const rem=data.reminder;
  calendarOut.append(el('p','pw-section-hint',s.paused?'Οι κυλιόμενες ειδοποιήσεις είναι σε παύση.':rem===null?'Κατάσταση ειδοποιήσεων άγνωστη.':rem.enabled?'Ειδοποιήσεις ενεργές · '+rem.lead_minutes+' λεπτά πριν (όπου υπάρχει ώρα).':'Ειδοποιήσεις ανενεργές.'));
  const grid=el('div','pw-dave-cycle');
  for(const d of s.upcoming){const cell=el('div','pw-dave-day');cell.dataset.training=String(d.training&&!s.paused);cell.dataset.today=String(d.date===s.today.date);
   cell.append(el('b','',dateLabel(d.date)),el('span','',String(d.cycleDay)),el('small','',s.paused?'Παύση':d.training?(d.time||'Ώρα —'):'Ρεπό'));grid.append(cell)}
  calendarOut.append(grid);
 }
 function paintLogs(){
  logOut.replaceChildren();loadOut.replaceChildren();
  if(logged===null){for(const x of [logOut,loadOut])x.append(el('p','pw-empty','Ιστορικό μη διαθέσιμο ή υπό φόρτωση.'));return}
  const s=summarize(logged,today()),counts=el('div','pw-dave-stats');
  for(const [k,l] of [['completed','Πλήρεις'],['partial','Μερικές'],['skipped','Δεν έγιναν']]){
   const x=el('div','pw-dave-stat');x.append(el('strong','',String(s.counts[k])),el('span','',l));counts.append(x)}
  logOut.append(counts,el('p','pw-section-hint','Χωρίς εγγραφή δεν σημαίνει χαμένη προπόνηση.'));
  if(!s.pain.length)logOut.append(el('p','pw-empty','Δεν υπάρχουν μετρήσεις πόνου.'));
  for(const r of s.pain){const x=el('div','pw-dave-point');x.append(el('b','',dateLabel(r.session_date)));
   meter(x,'Πριν',r.pain_before,10,'before');meter(x,'Μετά',r.pain_after,10,'after');meter(x,'Επόμενη',r.pain_next_day,10,'next');logOut.append(x)}
  if(!s.loads.length){loadOut.append(el('p','pw-empty','Δεν έχουν καταγραφεί κιλά ακόμη.'));return}
  const picker=el('select');picker.setAttribute('aria-label','Άσκηση και πλευρά');
  for(const x of s.loads){const o=el('option','',x.name+' · '+SIDES[x.side]);o.value=x.key;picker.append(o)}
  if(!s.loads.some(x=>x.key===selectedLoad))selectedLoad=s.loads[0].key;
  picker.value=selectedLoad;
  const chart=el('div','pw-dave-content');
  const draw=()=>{selectedLoad=picker.value;chart.replaceChildren();const series=s.loads.find(x=>x.key===selectedLoad);if(!series)return;
   const max=Math.max(1,...series.points.map(p=>p.kg));
   for(const p of series.points.slice(-14))meter(chart,dateLabel(p.date),p.kg,max)};
  picker.addEventListener('change',draw);loadOut.append(picker,chart);draw();
 }
 const strengthList=el('div','pw-dave-content'),form=el('form','pw-dave-form');
 const field=(label,type,options={})=>{const l=el('label','',label),n=el(type==='select'?'select':type==='textarea'?'textarea':'input');
  if(type==='select')for(const [v,t] of Object.entries(options.choices)){const o=el('option','',t);o.value=v;n.append(o)}
  else if(type!=='textarea')n.type=type;
  for(const [k,v] of Object.entries(options))if(k!=='choices')n[k]=v;
  l.append(n);form.append(l);return n};
 const measured=field('Ημερομηνία μέτρησης','date',{required:true,max:today()});
 const muscle=field('Μυϊκή ομάδα','select',{choices:MUSCLES}),method=field('Μέθοδος','select',{choices:METHODS});
 const force=(name)=>field(name,'number',{min:'0.01',max:'10000',step:'0.01'});
 const left=force('Αριστερά (N)'),right=force('Δεξιά (N)'),target=force('Στόχος αριστερά (N) · προαιρετικός');
 const notes=field('Σημειώσεις πρωτοκόλλου / πηγή','textarea',{rows:3,maxLength:1000});
 const submit=el('button','pw-btn-primary','Αποθήκευση μέτρησης');submit.type='submit';submit.disabled=true;
 const formMsg=el('p','pw-section-hint');formMsg.setAttribute('role','status');
 function edit(r=null){editing=r;measured.value=r?.measured_on||today();muscle.value=r?.muscle||'quadriceps';method.value=r?.method||'vald_dynamo_isometric_peak';
  measured.disabled=muscle.disabled=method.disabled=!!r;left.value=r?.left_n??'';right.value=r?.right_n??'';target.value=r?.target_left_n??'';notes.value=r?.notes||'';
  formMsg.textContent=r?'Επεξεργασία αποθηκευμένης μέτρησης.':'Νέα πραγματική μέτρηση.'}
 form.append(submit,btn('Νέα μέτρηση',()=>edit()),formMsg);
 const details=el('details','pw-dave-details');details.append(el('summary','','Καταχώριση / διόρθωση μέτρησης'),form);
 strengthOut.append(strengthList,details);edit();
 function paintStrength(){
  strengthList.replaceChildren();
  if(measurements===null){strengthList.append(el('p','pw-empty','Μετρήσεις μη διαθέσιμες ή υπό φόρτωση.'));submit.disabled=true;return}
  submit.disabled=busy;
  if(!measurements.length)strengthList.append(el('p','pw-empty','Δεν έχουν καταχωριστεί αριθμητικές μετρήσεις.'));
  for(const x of compareStrength(measurements)){
   const r=x.latest,b=x.baseline,card=el('article','pw-dave-point');
   card.append(el('h4','',MUSCLES[r.muscle]),el('p','pw-section-hint',METHODS[r.method]+' · '+r.measured_on));
   const max=Math.max(r.left_n,r.right_n,b.left_n,b.right_n,b.target_left_n||0,r.target_left_n||0,1);
   meter(card,'Αριστερά',r.left_n,max,'before');meter(card,'Δεξιά',r.right_n,max,'next');
   const goal=r.target_left_n??b.target_left_n;
   if(goal!==null&&goal!==undefined)meter(card,'Στόχος',goal,max,'goal');
   card.append(el('p','','LSI '+fmt(x.lsi,1)+'%'));
   if(x.delta!==null)card.append(el('p','pw-section-hint','Πρώτη διαθέσιμη '+b.measured_on+': '+value(b.left_n)+' N / '+value(b.right_n)+' N · Μεταβολή αριστερά '+(x.delta>=0?'+':'')+fmt(x.delta,1)+'% (αν ίδιο πρωτόκολλο).'));
   strengthList.append(card);
  }
  for(const r of measurements){const item=el('div','pw-dave-history');item.append(el('span','',r.measured_on+' · '+MUSCLES[r.muscle]+' · '+value(r.left_n)+' / '+value(r.right_n)+' N'),btn('Διόρθωση',()=>{edit(r);details.open=true}));strengthList.append(item)}
 }
 form.addEventListener('submit',async e=>{e.preventDefault();if(!same()||busy||measurements===null)return;
  let v;try{v=assessment({measured_on:measured.value,muscle:muscle.value,method:method.value,left_n:left.value,right_n:right.value,target_left_n:target.value,notes:notes.value})}catch(err){formMsg.textContent=err.message;return}
  if(!editing&&measurements.some(r=>r.measured_on===v.measured_on&&r.muscle===v.muscle&&r.method===v.method)){formMsg.textContent='Υπάρχει ήδη μέτρηση. Χρησιμοποίησε τη διόρθωση.';return}
  busy=true;submit.disabled=true;
  try{const row=await ui.saveDaveStrength(v,{existing:!!editing,expectedUpdatedAt:editing?.updated_at});if(!same())return;
   measurements=[row,...measurements.filter(r=>!(r.measured_on===row.measured_on&&r.muscle===row.muscle&&r.method===row.method))].sort((a,b)=>b.measured_on.localeCompare(a.measured_on));edit(row);formMsg.textContent='Η μέτρηση αποθηκεύτηκε.'}
  catch(_){if(same())formMsg.textContent='Η αποθήκευση δεν επιβεβαιώθηκε. Ανανέωσε πριν επαναλάβεις.'}
  finally{busy=false;if(same())paintStrength()}
 });
 function paintMemory(rows){
  memoryOut.replaceChildren();if(!rows){memoryOut.append(el('p','pw-empty','Η μνήμη δεν φορτώθηκε.'));return}
  const approved=rows.filter(r=>r.project_id==='wellbeing'&&r.status==='approved'&&r.sensitivity==='private'&&/:rehab:(assessment|exercises|prescription|targets)$/.test(r.source_ref||''));
  if(!approved.length)memoryOut.append(el('p','pw-empty','Δεν βρέθηκε εγκεκριμένο πρόγραμμα αποκατάστασης.'));
  for(const r of approved){const d=el('details','pw-dave-details');d.append(el('summary','',r.title),el('p','pw-dave-memory',r.body));memoryOut.append(d)}
 }
 async function refreshPrivate(){
  if(!same()||busy)return;busy=true;refresh.disabled=true;submit.disabled=true;status.textContent='Φόρτωση…';
  const safe=fn=>Promise.resolve().then(fn).catch(()=>null);
  try{const [cal,rows,memory]=await Promise.all([safe(()=>ui.daveCalendarDetails()),safe(()=>ui.listDaveStrength()),safe(()=>ui.listDirectorMemory('wellbeing'))]);
   if(!same())return;measurements=Array.isArray(rows)?rows:null;paintCalendar(cal);paintMemory(memory);if(editing){edit(null);formMsg.textContent='Ανανέωση: επίλεξε ξανά τη μέτρηση για διόρθωση.'}
   status.textContent=cal&&rows&&memory?'Ενημερώθηκε.':'Κάποια ιδιωτικά δεδομένα δεν φορτώθηκαν.'}
  finally{busy=false;if(same()){refresh.disabled=false;paintStrength()}}
 }
 paintLogs();paintStrength();void refreshPrivate();
 return Object.freeze({updateLogs(rows){if(same()){logged=Array.isArray(rows)?rows:null;paintLogs()}}});
}
return Object.freeze({planPreview,summarize,compareStrength,assessment,mount});
});
