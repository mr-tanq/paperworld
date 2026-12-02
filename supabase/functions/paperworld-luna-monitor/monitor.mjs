/* Luna L6 — deterministic monitoring rules (pure; no network, no AI, no clock of its own).
 * detect(): compares the findings Luna last saw with the current ones.
 *   new        a finding not seen before, not resolved
 *   regressed  was resolved, now open / regressed again
 *   resolved   was not resolved, now resolved (only verified reports resolve, see L4)
 *   worsened   still unresolved and its severity rose (stale < warning < fail)
 * Owner triage (acknowledged / in_progress) and unchanged findings are never events.
 * plan(): which pending events one notification carries, and its exact text.
 * freshness(): whether the CURRENT reports (L4 watermarks) are recent and verified enough to judge.
 * attachEvidence(): evidence per event + an honest evidence_status (complete / missing / unavailable). */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RANK=Object.freeze({stale:0,warning:1,fail:2});
const UNRESOLVED=new Set(['open','acknowledged','in_progress','regressed']);
const PRIORITY=Object.freeze({regressed:0,new_fail:1,worsened:2,new:3,resolved:4});
const MAX_PER_NOTIFICATION=5,TEXT_LIMIT=1500,FRESH_HOURS=48;
const KINDS=Object.freeze(['data_health','app_inspection']);
// Bounded evidence read (the Edge Function uses exactly these limits).
const EVIDENCE_LIMITS=Object.freeze({inspections:100,checkIds:200,checks:1000,derived:100});
const APPS=Object.freeze({concerts:'Listening Mirror',friends:'Friends Edition','*':'Listening Mirror'});
const VIEWS=Object.freeze({concerts:'Live',archive:'Archive',mirror:'Mirror',identity:'Self',realm:'Realm',tonight:'Tonight'});
const VIEWPORTS=Object.freeze({mobile:'Κινητό',desktop:'Υπολογιστής'});
const EVENT=Object.freeze({new:'Νέο πρόβλημα',worsened:'Επιδεινώθηκε',resolved:'Λύθηκε',regressed:'Επανεμφανίστηκε'});
const SEVERITY=Object.freeze({fail:'βλάβη',warning:'προειδοποίηση',stale:'παλιά δεδομένα'});

function checkLabel(checkId,repo){
 const m=/^inspect\.(concerts|friends)\.(mobile|desktop)\.(?:view\.([a-z]{2,20})|([a-z_]+))$/.exec(checkId||'');
 if(m)return APPS[m[1]]+' · '+(m[3]?'Καρτέλα '+(VIEWS[m[3]]||m[3]):m[4])+' · '+VIEWPORTS[m[2]];
 const d=/^deployment\.(concerts|friends)$/.exec(checkId||'');
 if(d)return APPS[d[1]]+' · έκδοση σε λειτουργία';
 return (APPS[repo]||'Listening Mirror')+' · '+String(checkId||'').replace(/[_.]+/g,' ');
}
async function sha256hex(text){
 const b=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
 return Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
}
// seen: [{finding_id,status,state,last_inspection_id}]  findings: L4 rows (complete set)
function detect(seen,findings){
 const before=new Map((Array.isArray(seen)?seen:[]).map(s=>[s.finding_id,s]));
 const out=[];
 for(const f of Array.isArray(findings)?findings:[]){
  const p=before.get(f.id);let event=null;
  if(!p){if(UNRESOLVED.has(f.status))event='new'}
  else if(p.status!=='resolved'&&f.status==='resolved')event='resolved';
  else if(p.status==='resolved'&&UNRESOLVED.has(f.status))event='regressed';
  else if(UNRESOLVED.has(f.status)&&UNRESOLVED.has(p.status)&&(RANK[f.state]??-1)>(RANK[p.state]??-1))event='worsened';
  if(event)out.push({event,finding:f,from:p||null});
 }
 return out;
}
// The identity of ONE event: the same transition seen in the same report, in the same activation
// epoch, is never recorded twice. A new epoch (new dry-run approval) never collides with an old one.
async function dedupeKey(e,epoch=0){
 const f=e.finding;
 return sha256hex(['luna-l6',String(epoch),e.event,f.id,f.status,f.state,f.last_inspection_id||'',e.from?.status||'',e.from?.state||''].join('|'));
}
// watermarks: [{kind,inspection_id}]  inspections: [{id,kind,applied,artifact_digest_verified,generated_at}]
// Both kinds must point at an applied, digest-verified report generated within 48 h (not in the future).
function freshness(watermarks,inspections,at,hours=FRESH_HOURS){
 const now=Date.parse(at||'');const byId=new Map((Array.isArray(inspections)?inspections:[]).map(i=>[i.id,i]));
 const kinds={};
 for(const k of KINDS){
  const w=(Array.isArray(watermarks)?watermarks:[]).find(x=>x?.kind===k),i=w&&byId.get(w.inspection_id);
  const t=Date.parse(i?.generated_at||'');
  const state=!i||i.kind!==k?'missing':i.applied!==true||i.artifact_digest_verified!==true?'unverified':
   !Number.isFinite(now)||!Number.isFinite(t)||t>now+5*60000||t<now-hours*3600000?'stale':'fresh';
  kinds[k]={state,inspection_id:i?.id||null,generated_at:i?.generated_at||null};
 }
 return {fresh:KINDS.every(k=>kinds[k].state==='fresh'),kinds};
}
// What the bounded evidence read can prove for each event. fetched = {insIds,checkIds,checks,derived,inspections}.
function attachEvidence(events,fetched={}){
 const ins=new Set(fetched.insIds||[]),ids=new Set(fetched.checkIds||[]);
 const checks=Array.isArray(fetched.checks)?fetched.checks:[],derived=Array.isArray(fetched.derived)?fetched.derived:[];
 const checksFull=checks.length<EVIDENCE_LIMITS.checks,derivedFull=derived.length<EVIDENCE_LIMITS.derived;
 const evidenceOf=new Map([...derived,...checks].map(c=>[c.inspection_id+'|'+c.check_id,c.evidence]));
 const inspectionOf=new Map((Array.isArray(fetched.inspections)?fetched.inspections:[]).map(i=>[i.id,i]));
 return (Array.isArray(events)?events:[]).map(e=>{
  const f=e.finding,key=f.last_inspection_id+'|'+f.check_id;
  const inspection=inspectionOf.get(f.last_inspection_id)||null,found=evidenceOf.has(key);
  let status;
  if(found&&inspection&&inspection.run_id)status='complete';
  else if(!UUID.test(f.last_inspection_id||''))status='missing';
  else if(!ins.has(f.last_inspection_id)||!ids.has(f.check_id)||(!found&&(!checksFull||!derivedFull)))status='unavailable';
  else status='missing';
  return {event:e,evidence:found?evidenceOf.get(key)||{}:{},inspection,evidence_status:status};
 });
}
function snapshot(findings){
 return (Array.isArray(findings)?findings:[]).map(f=>({finding_id:f.id,status:f.status,state:f.state,last_inspection_id:f.last_inspection_id||''}));
}
// Evidence: only flat, bounded values from the check that last saw the finding.
function cleanEvidence(e){
 const out={};let n=0;
 for(const [k,v] of Object.entries(e&&typeof e==='object'&&!Array.isArray(e)?e:{})){
  if(n>=8||!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k))continue;
  if(v===null||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))out[k]=v;
  else if(typeof v==='string'&&/^[A-Za-z0-9_.:\-]{1,64}$/.test(v))out[k]=/^[0-9a-f]{40}$/.test(v)?v.slice(0,7):v;
  else continue;
  n++;
 }
 return out;
}
async function eventRow(e,{evidence={},inspection=null,evidence_status='missing',epoch=0}={}){
 const f=e.finding;
 const status=['complete','missing','unavailable'].includes(evidence_status)?evidence_status:'missing';
 return {dedupe_key:await dedupeKey(e,epoch),evidence_status:status,finding_id:f.id,event:e.event,kind:f.kind,check_id:f.check_id,area:f.area,repo:f.repo,
  from_status:e.from?.status||'',to_status:f.status,from_state:e.from?.state||'',to_state:f.state,reason:f.reason,
  evidence:status==='complete'?cleanEvidence(evidence):{},inspection_id:f.last_inspection_id||'',run_id:inspection?.run_id??'',report_generated_at:inspection?.generated_at||''};
}
const priority=e=>e.event==='new'&&e.to_state==='fail'?PRIORITY.new_fail:PRIORITY[e.event]??9;
const pad=n=>String(n).padStart(2,'0');
function amsterdam(at){
 const t=Date.parse(at||'');if(!Number.isFinite(t))return null;
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  .formatToParts(new Date(t)).map(x=>[x.type,x.value]));
 return {day:p.year+'-'+p.month+'-'+p.day,hour:Number(p.hour),label:p.day+'/'+p.month+' '+p.hour+':'+p.minute};
}
const isQuiet=at=>{const a=amsterdam(at);return !!a&&(a.hour>=22||a.hour<8)};
// Only an event whose exact check and report were read is shown with evidence; the others say so.
const EVIDENCE_GAP=Object.freeze({missing:'τεκμήρια: δεν βρέθηκαν — μη τεκμηριωμένο',unavailable:'τεκμήρια: δεν ανακτήθηκαν (όριο ανάγνωσης) — μη τεκμηριωμένο'});
function line(e,{trimmed=false}={}){
 const sev=e.event==='worsened'&&e.from_state?SEVERITY[e.from_state]+' → '+SEVERITY[e.to_state]:SEVERITY[e.to_state];
 const complete=e.evidence_status==='complete';
 const ev=complete?Object.entries(e.evidence||{}).slice(0,4).map(([k,v])=>k+'='+(v===null?'—':String(v))).join(', '):'';
 const when=amsterdam(e.report_generated_at);
 const proof=!complete?' · '+(EVIDENCE_GAP[e.evidence_status]||EVIDENCE_GAP.missing):trimmed?' · τεκμήρια στον πίνακα της Luna':ev?' · τεκμήρια: '+ev:'';
 return '• '+EVENT[e.event]+' · '+checkLabel(e.check_id,e.repo)+' · '+sev+' · αιτία: '+e.reason+
  proof+(complete&&e.run_id?' · run '+e.run_id:'')+(when?' · '+when.label:'');
}
// pending: event rows from the DB (delivery = pending). Returns null when there is nothing to send.
function plan(pending){
 const list=(Array.isArray(pending)?pending:[]).slice().sort((a,b)=>priority(a)-priority(b)||String(a.detected_at).localeCompare(String(b.detected_at))||String(a.id).localeCompare(String(b.id)));
 if(!list.length)return null;
 const head='Luna · Listening Health — αλλαγές από επαληθευμένα reports:';
 const foot='Καμία εργασία δεν ανατέθηκε. Λεπτομέρειες στον πίνακα της Luna.';
 const chosen=[];let text='';
 for(const e of list){
  if(chosen.length>=MAX_PER_NOTIFICATION)break;
  const next=[head,...[...chosen,e].map(line)].join('\n');
  const more=list.length-chosen.length-1;
  if((next+'\n'+(more?'+'+more+' ακόμη σε αναμονή.\n':'')+foot).length>TEXT_LIMIT){if(!chosen.length)chosen.push({...e,evidence:{}});break}
  chosen.push(e);
 }
 const held=list.length-chosen.length;
 text=[head,...chosen.map(e=>line(e,{trimmed:e.trimmed===true})),...(held?['+'+held+' ακόμη σε αναμονή.']:[]),foot].join('\n').slice(0,TEXT_LIMIT);
 return {ids:chosen.map(e=>e.id),text,held};
}
export {detect,dedupeKey,snapshot,cleanEvidence,eventRow,plan,line,checkLabel,amsterdam,isQuiet,sha256hex,freshness,attachEvidence,
 MAX_PER_NOTIFICATION,TEXT_LIMIT,FRESH_HOURS,EVIDENCE_LIMITS};
