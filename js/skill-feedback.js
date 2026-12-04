/* Paperworld Skills Engine V1.1, PR 4 — owner feedback on a result.
 * Generic: under ANY agent message that the Outcome Ledger has linked to a
 * finished run (today only Crow's), the owner can say «Χρήσιμο» or
 * «Θέλει δουλειά», optionally pick reasons from a fixed list and add a private
 * note (<=280). Changing one's mind is allowed; the database keeps the full
 * history and the latest choice is the truth (RPC paperworld_skill_run_feedback).
 * It ONLY records: no skill, prompt, memory or registry changes, and nothing
 * here is ever sent to a model. Messages without a linked run show nothing.
 * L17: Director-specific. Luna's own results (a chat reply, a daily idea, a task specification, an investigation
 * review) take HER reasons (the database's v9 taxonomy) and no note. Optional and quiet: no prompt, no reminder,
 * nothing mandatory. Matt's summary of a Luna report never gets these buttons (it is Matt's text, not Luna's work);
 * the lookup asks only for runs whose result Luna wrote (result_author 'director'). A task specification is rated
 * as Luna's PLAN, never as the Developer's later work. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldSkillFeedback=api})
(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const VERDICTS=Object.freeze([['useful','Χρήσιμο'],['needs_work','Θέλει δουλειά']]);
const REASONS=Object.freeze([['ignored_brief','Δεν ακολούθησε το brief'],['wrong_style','Λάθος ύφος/ήχος'],['weak_lyrics','Αδύναμοι στίχοι'],
 ['incomplete_package','Μη πλήρες πακέτο'],['too_long','Πολύ μεγάλο'],['other','Άλλο']]);
const LUNA_REASONS=Object.freeze([['unclear_task','Ασαφής εργασία'],['wrong_scope','Λάθος εύρος'],['missed_problem','Έχασε το πρόβλημα'],
 ['unverified_claim','Ανεπιβεβαίωτος ισχυρισμός'],['insufficient_evidence','Ανεπαρκή τεκμήρια'],['repeated_idea','Επαναλαμβανόμενη ιδέα'],
 ['not_useful','Δεν ήταν χρήσιμο'],['other','Άλλο']]);
const LUNA='listening-director';
// What exactly is being rated, per Luna result (never Matt's summary, never the Developer's work).
const LUNA_SUBJECT=Object.freeze({reply:'Η απάντηση της Luna',idea:'Η ιδέα της Luna',task_spec:'Το σχέδιο εργασίας της Luna (όχι η δουλειά του Developer)',
 investigation_review:'Η διάγνωση της Luna'});
const LUNA_TURNS=Object.freeze(Object.keys(LUNA_SUBJECT));
const reasonsFor=director=>director===LUNA?LUNA_REASONS:REASONS;
const NOTE_MAX=280;
// Pure: validate what is sent (mirrors the database checks).
function payload({runId,verdict,reasons=[],note='',director=null}={}){
 if(!UUID.test(runId||''))return null;
 if(!VERDICTS.some(([v])=>v===verdict))return null;
 const keys=new Set(reasonsFor(director).map(([k])=>k));
 const r=[...new Set((reasons||[]).filter(x=>keys.has(x)))];
 const n=String(note||'').trim();
 if(n.length>NOTE_MAX)return null;
 // Luna: no free-text note at all (the database refuses one).
 if(director===LUNA){if(n)return null;return {runId,verdict,reasons:verdict==='useful'?[]:r,note:null}}
 return {runId,verdict,reasons:r,note:n||null};
}
// What the owner is typing survives a Messenger repaint (the chat rebuilds its
// bubbles): open state, chosen verdict, reasons and the note, per run, until
// saved or cancelled. Memory only, this page only (never stored or sent).
const DRAFTS=new Map();
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
function control(run,{send,director=null,subject=null}={}){
 const luna=director===LUNA;
 const box=el('div','pw-fb');box.dataset.runId=run.run_id;if(luna)box.dataset.director=LUNA;
 const draft=DRAFTS.get(run.run_id);
 const state={verdict:run.latest_verdict||null,reasons:new Set(draft?draft.reasons:(run.latest_reasons||[])),open:!!draft,pending:draft?.pending,
  note:draft?.note||'',busy:false,changes:run.feedback_changes||0};
 let focusNext=false;
 const keep=()=>{if(state.open)DRAFTS.set(run.run_id,{pending:state.pending,reasons:[...state.reasons],note:state.note});else DRAFTS.delete(run.run_id)};
 const paint=()=>{
  box.replaceChildren();
  const row=el('div','pw-fb-row');
  if(subject)row.append(el('span','pw-fb-subject',subject+' · προαιρετικό'));
  for(const [v,label] of VERDICTS){const b=el('button','pw-chip pw-fb-verdict',(v==='useful'?'👍 ':'👎 ')+label);b.type='button';
   b.setAttribute('aria-pressed',String(state.verdict===v&&!state.open));b.disabled=state.busy;
   b.addEventListener('click',()=>{state.open=true;state.pending=v;if(v==='useful')state.reasons.clear();focusNext=true;keep();paint()});row.append(b)}
  if(state.verdict&&!state.open)row.append(el('span','pw-fb-saved','Αποθηκεύτηκε'+(state.changes>1?' · '+state.changes+' αλλαγές':'')));
  box.append(row);
  if(!state.open)return;
  const form=el('div','pw-fb-form');
  if(state.pending==='needs_work'){
   const chips=el('div','pw-fb-reasons');
   for(const [k,label] of reasonsFor(director)){const c=el('button','pw-chip pw-fb-reason',label);c.type='button';
    c.setAttribute('aria-pressed',String(state.reasons.has(k)));
    c.addEventListener('click',()=>{state.reasons.has(k)?state.reasons.delete(k):state.reasons.add(k);c.setAttribute('aria-pressed',String(state.reasons.has(k)));keep()});
    chips.append(c)}
   form.append(el('p','pw-fb-hint','Γιατί; (προαιρετικό)'),chips);
  }
  // Luna: no note field (no feedback text is stored for her runs).
  const note=luna?{value:'',focus(){}}:el('textarea','pw-fb-note');
  const count=el('span','pw-fb-count',luna?'':state.note.length+'/'+NOTE_MAX);
  if(!luna){note.maxLength=NOTE_MAX;note.rows=2;
   note.placeholder='Σημείωση (προαιρετική, μόνο εσύ τη βλέπεις)';note.setAttribute('aria-label','Ιδιωτική σημείωση');
   note.value=state.note;
   note.addEventListener('input',()=>{state.note=note.value;count.textContent=note.value.length+'/'+NOTE_MAX;keep()})}
  const msg=el('p','pw-fb-hint','Καταγράφεται μόνο. Δεν αλλάζει αυτόματα τον Director, τις skills ή τη μνήμη.');msg.setAttribute('role','status');
  const save=el('button','pw-chip pw-chip-accent','Αποθήκευση');save.type='button';
  const cancel=el('button','pw-chip','Άκυρο');cancel.type='button';
  cancel.addEventListener('click',()=>{state.open=false;state.note='';keep();paint()});
  save.addEventListener('click',async()=>{
   const p=payload({runId:run.run_id,verdict:state.pending,reasons:[...state.reasons],note:note.value,director});
   if(!p){msg.textContent='Μη έγκυρη επιλογή.';return}
   state.busy=true;save.disabled=cancel.disabled=true;msg.textContent='Αποθήκευση…';
   try{const r=await send(p);
    state.verdict=p.verdict;state.changes=Number.isSafeInteger(r?.changes)?r.changes:state.changes+1;state.open=false;state.busy=false;state.note='';keep();paint();
   }catch(e){state.busy=false;save.disabled=cancel.disabled=false;
    msg.textContent=/not_linked|not_open/.test(String(e?.message))?'Δεν μπορεί να αξιολογηθεί ακόμα. Δοκίμασε σε λίγο.':'Δεν αποθηκεύτηκε. Δοκίμασε ξανά.'}
  });
  const actions=el('div','pw-fb-actions');actions.append(count,cancel,save);
  if(luna)form.append(actions,msg);else form.append(note,actions,msg);box.append(form);
  if(focusNext){focusNext=false;note.focus?.()}
 };
 paint();return box;
}
// Luna's lookup row -> the control's run shape (her own result only; anything else shows nothing).
function lunaRun(r){
 if(!r||!UUID.test(r.run_id||'')||!LUNA_TURNS.includes(r.turn_kind))return null;
 return {run_id:r.run_id,latest_verdict:['useful','needs_work'].includes(r.owner_satisfaction)?r.owner_satisfaction:null,
  latest_reasons:Array.isArray(r.owner_reasons)?r.owner_reasons:[],feedback_changes:0,turn_kind:r.turn_kind};
}
const lunaControl=(r,client)=>control(r,{director:LUNA,subject:LUNA_SUBJECT[r.turn_kind],send:p=>client.skillRunFeedback(p)});
/* hydrateLunaResults(container, client): Luna's results shown OUTSIDE her chat - a daily idea (proposal card), a task
 * specification (its planned task) and an investigation (its read-only job) - carry data-luna-ref="<kind>:<uuid>".
 * One read (owner token, RLS) finds the runs whose result is exactly that row; nothing else gets a control. */
const REF_KIND=Object.freeze({proposal:'proposal',mission:'mission',job:'agent_job'});
async function hydrateLunaResults(container,client){
 if(!container||typeof client?.lunaRunsForResults!=='function'||typeof client?.skillRunFeedback!=='function')return 0;
 const nodes=[...container.querySelectorAll('[data-luna-ref]')].filter(n=>!n.querySelector('.pw-fb'));
 const refs=nodes.map(n=>{const m=String(n.dataset.lunaRef||'').match(/^(proposal|mission|job):([0-9a-f-]{36})$/i);
  return m&&UUID.test(m[2])?{node:n,kind:REF_KIND[m[1]],id:m[2].toLowerCase()}:null}).filter(Boolean);
 if(!refs.length)return 0;
 let rows=[];
 try{rows=await client.lunaRunsForResults({refIds:refs.map(r=>r.id).slice(-50)})}catch(_){return 0}
 let added=0;
 for(const ref of refs){
  // exactly one owner-facing run for the row (the scope step of an investigation is never offered)
  const match=(rows||[]).filter(r=>r.result_ref_id===ref.id&&r.result_ref_kind===ref.kind).map(lunaRun).filter(Boolean);
  if(match.length!==1||!ref.node.isConnected||ref.node.querySelector('.pw-fb'))continue;
  ref.node.append(lunaControl(match[0],client));added++;
 }
 return added;
}
// Find the agent messages in `container` that have a linked run, and add the control.
async function hydrate(container,client,{retryMs=4000}={}){
 if(!container||typeof client?.skillRunsForMessages!=='function'||typeof client?.skillRunFeedback!=='function')return 0;
 const nodes=[...container.querySelectorAll('[data-message-id]')].filter(n=>!n.querySelector('.pw-fb')&&UUID.test(n.dataset.messageId));
 if(!nodes.length)return 0;
 let runs=[];
 try{runs=await client.skillRunsForMessages(nodes.map(n=>n.dataset.messageId).slice(-50))}catch(_){return 0}
 const byMessage=new Map((runs||[]).map(r=>[r.result_message_id,r]));
 let added=0;
 // Re-check after the wait: a parallel hydrate may already have added it (never two controls).
 for(const n of nodes){const run=byMessage.get(n.dataset.messageId);if(!run||!n.isConnected||n.querySelector('.pw-fb'))continue;
  n.append(control(run,{send:p=>client.skillRunFeedback(p)}));added++}
 // Luna's own chat replies (her runs are not in Crow's facts view).
 if(typeof client.lunaRunsForResults==='function'){
  const rest=nodes.filter(n=>!byMessage.has(n.dataset.messageId)&&n.isConnected&&!n.querySelector('.pw-fb'));
  let luna=[];
  if(rest.length)try{luna=await client.lunaRunsForResults({messageIds:rest.map(n=>n.dataset.messageId).slice(-50)})}catch(_){luna=[]}
  for(const r of luna||[]){const run=lunaRun(r);if(!run||run.turn_kind!=='reply')continue;
   const n=rest.find(x=>x.dataset.messageId===r.result_message_id);
   if(!n||!n.isConnected||n.querySelector('.pw-fb'))continue;
   n.append(lunaControl(run,client));byMessage.set(r.result_message_id,run);added++}
 }
 // A brand-new reply is linked a moment after it is stored: look once more.
 const missing=nodes.filter(n=>!byMessage.has(n.dataset.messageId)&&n.dataset.fbRetried!=='1');
 if(retryMs&&missing.length){missing.forEach(n=>{n.dataset.fbRetried='1'});setTimeout(()=>{void hydrate(container,client,{retryMs:0})},retryMs)}
 return added;
}
return Object.freeze({hydrate,hydrateLunaResults,payload,lunaRun,VERDICTS,REASONS,LUNA_REASONS,LUNA_SUBJECT,NOTE_MAX,_drafts:DRAFTS});
});
