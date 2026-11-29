/* Paperworld Skills Engine V1.1, PR 3 — Skill Passport screen.
 * Shows what each Director's skills are and what really happened, from the
 * Passport API (server/skills/skill-passport.cjs). Generic for every Director;
 * those without skills say so. Read-only: no buttons that change anything.
 * Truthful display: unknown is "—" (never 0); a percentage only next to its
 * counts and only from 3 runs; usage per skill is labelled as the run's SHARED
 * usage; feedback per skill as the run's feedback; no scores, XP or levels. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldSkillPassport=api})
(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const WINDOWS=[['7d','7 ημέρες'],['30d','30 ημέρες'],['all','Συνολικά']];
const DASH='—';
const num=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const fmt=v=>num(v)===null?DASH:num(v).toLocaleString('el-GR');
// "3 από 4 (75%)": a share only with its counts, and only from 3 runs.
function share(part,total){
 if(num(part)===null||num(total)===null||total===0)return DASH;
 const base=fmt(part)+' από '+fmt(total);
 return total>=3?base+' ('+Math.round(part*100/total)+'%)':base;
}
const title=name=>String(name||'').split('-').map(w=>w==='suno'?'Suno':w.charAt(0).toUpperCase()+w.slice(1)).join(' ');
const ICON={songwriting:'♫','suno-prompting':'〰'};
const SURFACE={chat:'συνομιλία',delegation:'μέσω Matt','thursday-song':'τραγούδι Πέμπτης','daily-idea':'ιδέα ημέρας','weekly-shop':'εβδομαδιαίο shop'};
const LAYER={'skill:songwriting':'Skill · Songwriting','skill:suno-prompting':'Skill · Suno Prompting','knowledge:lost-wanderer':'Γνώση project',
 'owner:crow':'Προτιμήσεις σου','safety:crow':'Κανόνες ασφαλείας'};
// Checked results only; the unchecked are counted apart, never as failures.
function verifiedText(v){
 const ok=num(v?.verified)??0,bad=num(v?.notVerified)??0,un=num(v?.notChecked)??0;
 const checked=ok+bad;
 if(!checked)return un?fmt(un)+' χωρίς έλεγχο':DASH;
 return share(ok,checked)+(un?' · '+fmt(un)+' χωρίς έλεγχο':'');
}
function credits(u){
 if(!u||num(u.nanoAiu)===null)return DASH;
 return fmt(u.nanoAiu)+' nano-AIU'+(u.status==='partial'?' (μερικό)':'');
}
function calls(u){
 if(!u||num(u.modelCalls)===null)return DASH;
 return fmt(u.modelCalls)+(num(u.runsWithUnknownCalls)?' (+'+u.runsWithUnknownCalls+' άγνωστα)':'');
}
// Pure: API answer -> what the screen shows (testable without a browser).
function toView(p){
 if(!p||typeof p!=='object')return {state:'error'};
 if(!p.enabled)return {state:'no_skills'};
 const d=p.director||{};const runs=num(d.runs)??0;
 const director=[
  ['Εκτελέσεις',fmt(d.runs)],
  ['Τεχνική επιτυχία',share(d.technical?.succeeded,runs)],
  ['Επαληθευμένα αποτελέσματα',verifiedText(d.verified)],
  ['Χρήσιμο (δική σου αξιολόγηση)',share(d.feedback?.useful,runs)],
  ['Θέλει δουλειά (δική σου αξιολόγηση)',share(d.feedback?.needsWork,runs)],
  ['Κλήσεις στο μοντέλο',calls(d.usage)],
  ['AI credits',credits(d.usage)],
  ['Legacy fallback',fmt(d.fallbacks)]
 ].map(([label,value])=>({label,value}));
 const skills=(p.skills||[]).map(s=>{const n=num(s.runs)??0;
  return {name:s.name,title:title(s.name),icon:ICON[s.name]||'✦',version:s.currentVersion?'v'+s.currentVersion:DASH,
   sha:s.currentSha256?String(s.currentSha256).slice(0,8):DASH,description:s.description||'',loaded:s.loaded!==false,
   surfaces:(s.surfaces||[]).map(x=>SURFACE[x]||x).join(' · '),
   rows:[
    {label:'Εκτελέσεις',value:fmt(s.runs)},
    {label:'Τεχνική επιτυχία',value:share(s.technical?.succeeded,n)},
    {label:'Επαληθευμένα αποτελέσματα',value:verifiedText(s.verified)},
    {label:'Χρήσιμο',value:share(s.feedback?.useful,n),hint:'αφορά όλη την απάντηση, όχι μόνο αυτή τη skill'},
    {label:'Θέλει δουλειά',value:share(s.feedback?.needsWork,n),hint:'αφορά όλη την απάντηση, όχι μόνο αυτή τη skill'},
    {label:'Κλήσεις μοντέλου (κοινές του run)',value:calls(s.sharedRunUsage),
     hint:num(s.sharedRunUsage?.runsSharedWithOtherSkills)?'μοιράζονται με άλλη skill σε '+s.sharedRunUsage.runsSharedWithOtherSkills+' runs':''},
    {label:'AI credits (κοινά του run)',value:credits(s.sharedRunUsage)}
   ],
   versions:(s.versions||[]).map(v=>({label:'v'+(v.version||'?')+' · '+String(v.contentSha256||'').slice(0,8),
    runs:fmt(v.runs),first:v.firstUsed||null,last:v.lastUsed||null,fallback:(v.source||[]).includes('legacy-fallback')}))};
 });
 const layers=(p.layers||[]).map(l=>({label:LAYER[l.layer]||l.layer,lines:fmt(l.lines)}));
 return {state:'ok',window:p.window,director,skills,layers,truncated:p.truncated===true};
}
// ---------- DOM ----------
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
const day=iso=>{const t=Date.parse(iso||'');return Number.isFinite(t)?new Date(t).toLocaleDateString('el-GR',{day:'numeric',month:'short'}):DASH};
function rowsList(rows){
 const list=el('dl','pw-pp-rows');
 for(const r of rows){const line=el('div','pw-pp-row');
  const dt=el('dt','',r.label);if(r.hint)dt.append(el('small','',r.hint));
  line.append(dt,el('dd',r.value===DASH?'pw-pp-unknown':'',r.value));list.append(line)}
 return list;
}
function skillCard(s){
 const card=el('article','pw-pp-card');
 const head=el('div','pw-pp-head');
 head.append(el('span','pw-pp-icon',s.icon),el('strong','pw-pp-name',s.title),el('span','pw-pp-version',s.version));
 card.append(head);
 if(s.description)card.append(el('p','pw-pp-desc',s.description));
 card.append(el('p','pw-pp-meta',(s.surfaces?'Χρησιμοποιείται σε: '+s.surfaces+' · ':'')+'αποτύπωμα '+s.sha+(s.loaded?'':' · δεν φορτώθηκε (legacy fallback)')));
 card.append(rowsList(s.rows));
 if(s.versions.length){const d=el('details','pw-pp-versions');d.append(el('summary','','Ιστορικό εκδόσεων ('+s.versions.length+')'));
  for(const v of s.versions)d.append(el('p','pw-pp-meta',v.label+' · '+v.runs+' runs · '+day(v.first)+' → '+day(v.last)+(v.fallback?' · με fallback':'')));
  card.append(d)}
 return card;
}
function mount(host,{load,directors,directorId,window:win='7d',onSelect}={}){
 const state={director:directorId||directors?.[0]?.id,window:win,data:null,error:false,busy:false};
 let seq=0;
 async function refresh(){
  const my=++seq;state.busy=true;state.error=false;paint();
  try{const d=await load(state.director,state.window);if(my===seq){state.data=d;state.error=false}}
  catch(_){if(my===seq)state.error=true}
  finally{if(my===seq){state.busy=false;paint()}}
 }
 function paint(){
  host.replaceChildren();
  const who=el('div','pw-mem-who');who.setAttribute('role','tablist');who.setAttribute('aria-label','Director');
  for(const d of directors||[]){const b=el('button','pw-mem-person');b.type='button';b.setAttribute('role','tab');
   b.setAttribute('aria-selected',String(state.director===d.id));
   if(d.portrait)b.append(d.portrait());b.append(el('span','',d.name));
   b.addEventListener('click',()=>{if(state.director===d.id)return;state.director=d.id;state.data=null;onSelect?.(d.id);void refresh()});who.append(b)}
  host.append(who);
  const tabs=el('div','pw-pp-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Περίοδος');
  for(const [id,label] of WINDOWS){const b=el('button','pw-pp-tab',label);b.type='button';b.setAttribute('role','tab');
   b.setAttribute('aria-selected',String(state.window===id));
   b.addEventListener('click',()=>{if(state.window===id)return;state.window=id;void refresh()});tabs.append(b)}
  host.append(tabs);
  host.dataset.agent=state.director||'';
  if(state.error){host.append(el('p','pw-error','Δεν μπόρεσα να φορτώσω το Passport. Δοκίμασε ξανά σε λίγο.'));return}
  if(!state.data){host.append(el('p','pw-section-hint',state.busy?'Φορτώνω…':DASH));return}
  const v=toView(state.data);
  if(v.state==='no_skills'){host.append(el('p','pw-section-hint','Δεν έχει ακόμα skills. Θα εμφανιστούν εδώ όταν προστεθούν, με έγκρισή σου.'));return}
  if(v.state!=='ok'){host.append(el('p','pw-error','Μη αναμενόμενη απάντηση.'));return}
  const sum=el('section','pw-pp-card pw-pp-summary');
  sum.append(el('strong','pw-pp-name','Σύνολο του Director'),el('p','pw-pp-meta','Κάθε εκτέλεση μετράει μία φορά.'),rowsList(v.director));
  host.append(sum,...v.skills.map(skillCard));
  if(v.layers.length){const d=el('details','pw-pp-versions');d.append(el('summary','','Από τι αποτελείται το prompt (γραμμές)'));
   for(const l of v.layers)d.append(el('p','pw-pp-meta',l.label+': '+l.lines));host.append(d)}
  host.append(el('p','pw-pp-foot','Μόνο πραγματικά στοιχεία από τις εκτελέσεις. «—» σημαίνει άγνωστο, όχι μηδέν. '+
   'Οι κλήσεις και τα credits μιας εκτέλεσης είναι κοινά για όλες τις skills της, και η αξιολόγησή σου αφορά όλη την απάντηση. '+
   'Τίποτα εδώ δεν αλλάζει αυτόματα skills ή prompts.'+(v.truncated?' Εμφανίζονται οι 2000 πιο πρόσφατες εκτελέσεις.':'')));
 }
 paint();void refresh();
 return Object.freeze({refresh,state:()=>({...state})});
}
return Object.freeze({toView,mount,share,WINDOWS});
});
