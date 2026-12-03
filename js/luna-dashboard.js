/* Luna dashboard (L5): the owner's own verified Listening Mirror health records.
   Read-only view of Supabase rows (owner RLS) + a manual, server-rate-limited sync.
   No model calls, no mock data, no notifications, no automatic tasks.
   Rule: only a verified pass/ok is success and only a finding is a problem;
   not tested, blocked, unknown and Inspector errors are shown as limitations. */
(function(root,factory){'use strict';const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldLunaDashboard=api})(typeof globalThis!=='undefined'?globalThis:this,function(){'use strict';
const APPS=Object.freeze({concerts:'Listening Mirror',friends:'Friends Edition'});
const VIEWS=Object.freeze({concerts:Object.freeze({concerts:'Live',archive:'Archive',mirror:'Mirror',identity:'Self',realm:'Realm'}),
 friends:Object.freeze({tonight:'Tonight',archive:'Archive'})});
const VIEWPORTS=Object.freeze({mobile:'Κινητό',desktop:'Υπολογιστής'});
const STEPS=Object.freeze({load:'Φόρτωση',onboarding:'Πρώτη οθόνη',settings:'Ρυθμίσεις',back:'Επιστροφή',errors:'Σφάλματα σελίδας',images:'Εικόνες',network:'Δίκτυο',coverage:'Κάλυψη καρτελών'});
const AREAS=Object.freeze({actions:'GitHub Actions',data:'Αρχεία δεδομένων',discovery:'Ανακάλυψη συναυλιών',friends:'Friends',knowledge:'Γνώση έργου',lastfm:'Last.fm',setlists:'Setlists',tickets:'Εισιτήρια'});
const STATUS=Object.freeze({regressed:'Επανεμφανίστηκε',open:'Ανοιχτό',in_progress:'Σε εξέλιξη',acknowledged:'Το είδες',resolved:'Λύθηκε'});
const STATUS_ORDER=Object.freeze(['regressed','open','in_progress','acknowledged']);
const SEVERITY=Object.freeze({fail:'Βλάβη',warning:'Προειδοποίηση',stale:'Παλιά δεδομένα'});
const SEVERITY_RANK=Object.freeze({fail:0,warning:1,stale:2});
// Tones: ok (verified success), fail/warning/stale (real problem), and the limitations,
// which are never counted as success or failure.
const TONES=Object.freeze({ok:'Εντάξει',fail:'Βλάβη',warning:'Προειδοποίηση',stale:'Παλιά δεδομένα',limit:'Μη επιβεβαιωμένο',
 unknown:'Άγνωστο',not_tested:'Δεν ελέγχθηκε',blocked:'Μπλοκαρισμένο',inspector:'Σφάλμα Inspector',none:'Χωρίς έλεγχο'});
// Short forms for the narrow mobile grid; the full wording stays in the legend and aria-label.
const SHORT=Object.freeze({limit:'Ανεπιβεβ.',blocked:'Μπλοκ.',inspector:'Σφάλμα Inspector',none:'—'});
const LIMIT_TONES=Object.freeze(['limit','unknown','not_tested','blocked','inspector']);
const USE_REASONS=Object.freeze({older_than_current:'Παλαιότερο από το τρέχον report',unknown_state:'Άγνωστη κατάσταση',
 version_unverified:'Η έκδοση που ελέγχθηκε δεν επαληθεύτηκε',policy_bypass_detected:'Εντοπίστηκε παράκαμψη της πολιτικής δικτύου',
 network_not_judged:'Το δίκτυο δεν κρίθηκε',inspector_error_in_viewport:'Σφάλμα του Inspector στην ίδια οθόνη',
 passed_on_recheck:'Πέρασε στον επανέλεγχο',deployment_unverified:'Η ανάπτυξη δεν επαληθεύτηκε',partial_coverage:'Μερική κάλυψη'});
const REASONS=Object.freeze({document_http_error:'Η σελίδα απάντησε με σφάλμα',navigation_timeout:'Η σελίδα άργησε να φορτώσει',site_unreachable:'Ο ιστότοπος δεν ήταν προσβάσιμος',
 browser_unavailable:'Ο browser του Inspector δεν ξεκίνησε',inspector_exception:'Εσωτερικό σφάλμα Inspector',onboarding_empty:'Κενή πρώτη οθόνη',dependency_blocked:'Εξωτερική εξάρτηση μπλοκαρίστηκε',
 behind_onboarding:'Πίσω από την πρώτη οθόνη',view_not_reachable:'Η καρτέλα δεν είναι προσβάσιμη',view_not_opened:'Η καρτέλα δεν άνοιξε',view_not_shown:'Η καρτέλα δεν εμφανίστηκε',
 view_content_missing:'Λείπει περιεχόμενο',loading_stuck:'Κόλλησε στη φόρτωση',view_empty:'Κενή καρτέλα',horizontal_overflow:'Οριζόντια υπερχείλιση',broken_images:'Χαλασμένες εικόνες',
 no_settings_button:'Δεν βρέθηκε κουμπί ρυθμίσεων',settings_not_opened:'Οι ρυθμίσεις δεν άνοιξαν',settings_not_closed:'Οι ρυθμίσεις δεν έκλεισαν',back_not_tested:'Η επιστροφή δεν ελέγχθηκε',
 back_did_not_return:'Η επιστροφή δεν λειτούργησε',page_errors:'Σφάλματα JavaScript',console_errors:'Σφάλματα κονσόλας',images_not_allowed:'Οι εικόνες δεν επιτράπηκαν',
 no_view_checked:'Καμία καρτέλα δεν ελέγχθηκε',policy_bypass_detected:'Παράκαμψη πολιτικής δικτύου',partial_coverage:'Μερική κάλυψη',failure_not_confirmed:'Η αποτυχία δεν επιβεβαιώθηκε',
 failure_reason_changed:'Η αιτία άλλαξε στον επανέλεγχο',evidence_not_comparable:'Μη συγκρίσιμα τεκμήρια',passed_on_recheck:'Πέρασε στον επανέλεγχο',
 deployed_version_unknown:'Άγνωστη έκδοση σε λειτουργία',deployment_changed_during_inspection:'Η έκδοση άλλαξε κατά τον έλεγχο',deployment_in_progress:'Ανάπτυξη σε εξέλιξη',
 latest_main_unknown:'Άγνωστο τελευταίο commit',deployed_differs_from_main:'Η έκδοση διαφέρει από το main',inventory_version_unknown:'Άγνωστη έκδοση απογραφής',
 deployed_differs_from_inventory:'Η έκδοση διαφέρει από την απογραφή',content_differs_from_main:'Το περιεχόμενο διαφέρει από το main',
 coverage_stable:'Σταθερή κάλυψη',coverage_dropped:'Η κάλυψη έπεσε',coverage_recovered:'Η κάλυψη ανέκαμψε',owner_triage:'Δική σου ενέργεια'});
const SNAP=Object.freeze({not_tested:'Χωρίς σύγκριση',stable:'Σταθερή',dropped:'Πτώση',recovered:'Ανάκαμψη'});
const SYNC=Object.freeze({applied:'Εφαρμόστηκαν',duplicate:'Ίδιο report υπάρχει ήδη',stored_not_applied:'Κρατήθηκαν ως ιστορικό (παλαιότερα)',
 already_stored:'Ήδη αποθηκευμένα',deferred:'Αναβλήθηκαν (όριο χρόνου)',rejected:'Απορρίφθηκαν'});
const KINDS=Object.freeze({data_health:'Data Health',app_inspection:'App Inspector'});
const SYNC_COOLDOWN_MS=60000;
const arr=v=>Array.isArray(v)?v:[];
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
const SHA=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const human=code=>String(code||'').replace(/[_.]+/g,' ').trim();
const reasonLabel=r=>REASONS[r]||human(r);
const byTimeDesc=k=>(a,b)=>String(b[k]||'').localeCompare(String(a[k]||''));

function parseCheckId(id){
 const m=/^inspect\.(concerts|friends)\.(mobile|desktop)\.(?:view\.([a-z]{2,20})|([a-z_]+))$/.exec(id||'');
 if(m)return {app:m[1],viewport:m[2],view:m[3]||null,step:m[4]||null};
 const d=/^deployment\.(concerts|friends)$/.exec(id||'');
 return d?{app:d[1],deployment:true}:null;
}
function checkLabel(id,area){
 const p=parseCheckId(id);
 if(!p)return (AREAS[area]?AREAS[area]+' · ':'')+human(id);
 if(p.deployment)return APPS[p.app]+' · Έκδοση σε λειτουργία';
 return APPS[p.app]+' · '+(p.view?'Καρτέλα '+(VIEWS[p.app][p.view]||p.view):STEPS[p.step]||human(p.step))+' · '+VIEWPORTS[p.viewport];
}
// One check -> how it may be presented. Only a check that may open or resolve a finding can be
// success or failure; everything else is a limitation, whatever its raw status.
function tone(c){
 if(!c)return 'none';
 const usable=c.finding_use==='open_or_resolve';
 if(c.status==='not_tested')return 'not_tested';
 if(c.status==='blocked')return 'blocked';
 if(c.status==='inspector_error')return 'inspector';
 if(c.state==='unknown')return 'unknown';
 if(!usable)return 'limit';
 if(c.state==='ok')return 'ok';
 return ['fail','warning','stale'].includes(c.state)?c.state:'unknown';
}
function verifiedVersion(inspections,app){
 for(const i of arr(inspections).filter(x=>x.kind==='app_inspection').sort(byTimeDesc('generated_at'))){
  const s=obj(obj(i.sources)[app]);
  if(SHA(s.inspectedSha)&&s.inspectedSha===s.latestMainSha&&s.inspectedSha===s.inventorySha)return {sha:s.inspectedSha,at:i.generated_at,runId:i.run_id};
 }
 return null;
}
function versionNow(inspection,app,currentState='ok'){
 if(currentState==='unavailable')return {state:'limit',label:'Η τρέχουσα επιθεώρηση εφαρμογής δεν είναι διαθέσιμη.'};
 if(!inspection)return {state:'none',label:'Δεν υπάρχει ακόμη επιθεώρηση εφαρμογής.'};
 const s=obj(inspection.sources)[app];
 if(!s)return {state:'none',label:'Η τελευταία επιθεώρηση δεν κάλυψε αυτή την εφαρμογή.'};
 if(s.deploymentPending===true)return {state:'limit',label:'Νέα ανάπτυξη σε εξέλιξη· η έκδοση δεν κρίθηκε.'};
 if(s.contentMatchesMain===false)return {state:'limit',label:'Το περιεχόμενο σε λειτουργία δεν ταιριάζει με το main.'};
 if(!SHA(s.inspectedSha))return {state:'limit',label:'Η έκδοση δεν επαληθεύτηκε σε αυτή την επιθεώρηση.'};
 if(s.inspectedSha!==s.latestMainSha||s.inspectedSha!==s.inventorySha)return {state:'limit',label:'Ελέγχθηκε έκδοση διαφορετική από το τελευταίο main.'};
 return {state:'ok',label:'Ελέγχθηκε η τελευταία έκδοση του main.'};
}
// The current report per kind is ONLY the one its watermark names, fetched by exact id.
// state: ok | none (nothing applied yet) | unavailable (watermark unreadable, or its report missing)
function currentInspection(data,kind){
 const d=obj(data),failed=arr(d.failed);
 if(failed.includes('watermarks')||!Array.isArray(d.watermarks))return {state:'unavailable',inspection:null};
 const w=d.watermarks.find(x=>x&&x.kind===kind);
 if(!w)return {state:'none',inspection:null};
 const pool=[...arr(d.current),...arr(d.inspections)];
 const i=pool.find(x=>x&&x.id===w.inspection_id&&x.kind===kind);
 return i?{state:'ok',inspection:i}:{state:'unavailable',inspection:null};
}
// Gaps: why a result may not be shown as complete. Any gap blocks a green verdict.
const GAPS=Object.freeze({app_report_none:'Δεν υπάρχει ακόμη επιθεώρηση εφαρμογής',app_report_unavailable:'Η τρέχουσα επιθεώρηση εφαρμογής δεν είναι διαθέσιμη',
 app_not_inspected:'Η τελευταία επιθεώρηση δεν κάλυψε αυτή την εφαρμογή',health_report_none:'Δεν υπάρχει ακόμη report Data Health',
 health_report_unavailable:'Το τρέχον report Data Health δεν είναι διαθέσιμο',app_checks_incomplete:'Οι έλεγχοι της επιθεώρησης φορτώθηκαν ελλιπώς',
 health_checks_incomplete:'Οι έλεγχοι του Data Health φορτώθηκαν ελλιπώς',findings_unavailable:'Τα προβλήματα δεν φορτώθηκαν',
 findings_incomplete:'Τα προβλήματα φορτώθηκαν ελλιπώς',views_untested:'Καρτέλες χωρίς επαληθευμένο έλεγχο',inspector_limits:'Περιορισμοί του Inspector',
 coverage_not_compared:'Η κάλυψη Friends δεν συγκρίθηκε ακόμη',coverage_unavailable:'Οι παράγωγοι έλεγχοι κάλυψης δεν φορτώθηκαν πλήρως'});
function model(data,now=new Date()){
 const d=obj(data),failed=arr(d.failed),complete=obj(d.complete);
 const cur0={data_health:currentInspection(d,'data_health'),app_inspection:currentInspection(d,'app_inspection')};
 const cur={data_health:cur0.data_health.inspection,app_inspection:cur0.app_inspection.inspection};
 const seenIds=new Set();
 const inspections=[...arr(d.inspections),...arr(d.current)].filter(i=>i&&!seenIds.has(i.id)&&seenIds.add(i.id)).sort(byTimeDesc('generated_at'));
 const findings=arr(d.findings),checks=arr(d.checks),derived=arr(d.derived);
 const findingsOk=!failed.includes('findings')&&Array.isArray(d.findings);
 const empty=inspections.length===0&&findings.length===0&&findingsOk&&cur0.data_health.state==='none'&&cur0.app_inspection.state==='none'&&!failed.length;
 const currentChecks=k=>cur[k]?checks.filter(c=>c.inspection_id===cur[k].id):[];
 const appChecks=currentChecks('app_inspection'),healthChecks=currentChecks('data_health');
 // Completeness: the stored count of checks (and of derived checks) must all be loaded.
 const checksLoaded=!failed.includes('checks')&&Array.isArray(d.checks);
 const derivedLoaded=!failed.includes('derived')&&Array.isArray(d.derived);
 const expectedDerived=i=>Object.values(obj(i.derived_summary)).reduce((n,v)=>n+(Number.isSafeInteger(v)?v:0),0);
 const incomplete={
  app_inspection:!!cur.app_inspection&&(!checksLoaded||appChecks.length!==cur.app_inspection.checks_count),
  data_health:!!cur.data_health&&(!checksLoaded||healthChecks.length!==cur.data_health.checks_count)};
 const healthDerived=cur.data_health?derived.filter(x=>x.inspection_id===cur.data_health.id):[];
 const derivedIncomplete=!!cur.data_health&&(!derivedLoaded||healthDerived.length!==expectedDerived(cur.data_health));
 const evidenceOf=new Map(checks.map(c=>[c.inspection_id+'|'+c.check_id,obj(c.evidence)]));
 const live=findings.filter(f=>f.status!=='resolved');
 const problems=live.map(f=>({...f,label:checkLabel(f.check_id,f.area),evidence:evidenceOf.get(f.last_inspection_id+'|'+f.check_id)||null}))
  .sort((a,b)=>(SEVERITY_RANK[a.state]??9)-(SEVERITY_RANK[b.state]??9)||String(b.last_seen_at).localeCompare(String(a.last_seen_at)));
 const byStatus=Object.fromEntries(STATUS_ORDER.map(s=>[s,problems.filter(f=>f.status===s)]));
 const resolved=findings.filter(f=>f.status==='resolved').sort(byTimeDesc('resolved_at')).slice(0,15).map(f=>({...f,label:checkLabel(f.check_id,f.area)}));
 const coverageNow=healthDerived.find(x=>x.check_id==='friends.coverage_history')||null;
 const apps=Object.keys(APPS).map(app=>{
  const mine=[...appChecks,...healthChecks].filter(c=>c.repo===app),tones=mine.map(tone);
  const open=problems.filter(f=>f.repo===app);
  const count=t=>tones.filter(x=>x===t).length;
  const limited=tones.filter(t=>LIMIT_TONES.includes(t)).length;
  const grid=v=>Object.keys(VIEWPORTS).map(vp=>{const c=appChecks.find(x=>x.check_id==='inspect.'+app+'.'+vp+'.'+v);return {viewport:vp,tone:tone(c),check:c||null}});
  const seen=new Set(appChecks.map(c=>parseCheckId(c.check_id)).filter(p=>p&&p.app===app&&p.view).map(p=>p.view));
  const views=[...new Set([...Object.keys(VIEWS[app]),...seen])].map(v=>({id:v,label:VIEWS[app][v]||v,cells:grid('view.'+v)}));
  const steps=Object.keys(STEPS).map(s=>({id:s,label:STEPS[s],cells:grid(s)}));
  const tested=appChecks.some(c=>c.repo===app);
  const gaps=[];
  const st=cur0.app_inspection.state;
  if(st!=='ok')gaps.push(st==='none'?'app_report_none':'app_report_unavailable');
  else if(!tested)gaps.push('app_not_inspected');
  if(cur0.data_health.state!=='ok')gaps.push(cur0.data_health.state==='none'?'health_report_none':'health_report_unavailable');
  if(incomplete.app_inspection)gaps.push('app_checks_incomplete');
  if(incomplete.data_health)gaps.push('health_checks_incomplete');
  if(!findingsOk)gaps.push('findings_unavailable');else if(complete.findings===false)gaps.push('findings_incomplete');
  if(views.some(v=>v.cells.some(c=>c.tone!=='ok'&&c.tone!=='fail')))gaps.push('views_untested');
  if(limited)gaps.push('inspector_limits');
  if(app==='friends'&&cur.data_health){if(derivedIncomplete)gaps.push('coverage_unavailable');else if(!coverageNow)gaps.push('coverage_not_compared')}
  const failCheck=mine.some(c=>tone(c)==='fail');
  const warnCheck=mine.some(c=>['warning','stale'].includes(tone(c)))||(app==='friends'&&coverageNow?.state==='warning');
  let verdict;
  if(open.some(f=>f.state==='fail')||failCheck)verdict='fail';
  else if(open.length||warnCheck)verdict='warning';
  else if(!findingsOk||(!mine.length&&gaps.length))verdict=mine.length?'unknown':'none';
  else if(gaps.length)verdict=count('ok')?'partial':'unknown';
  else verdict='ok';
  return {app,name:APPS[app],verdict,gaps,openCount:open.length,ok:count('ok'),limited,
   tested,views,steps,deployment:appChecks.find(c=>c.check_id==='deployment.'+app)||null,
   version:{verified:verifiedVersion(inspections,app),now:versionNow(cur.app_inspection,app,cur0.app_inspection.state)}};
 });
 const areas=[...new Set([...Object.keys(AREAS),...healthChecks.map(c=>c.area)])].map(a=>{
  const list=healthChecks.filter(c=>c.area===a).map(c=>({...c,tone:tone(c),label:checkLabel(c.check_id,c.area)}));
  const has=t=>list.some(c=>c.tone===t);
  const counts=Object.fromEntries(['ok','fail','warning','stale'].map(t=>[t,list.filter(c=>c.tone===t).length]));
  counts.limited=list.filter(c=>LIMIT_TONES.includes(c.tone)).length;
  let verdict=!list.length?'none':has('fail')?'fail':has('warning')||has('stale')?'warning':counts.limited?(counts.ok?'partial':'unknown'):'ok';
  if(incomplete.data_health&&verdict==='ok')verdict='partial';   // never a full OK on truncated data
  return {area:a,label:AREAS[a]||human(a),verdict,counts,checks:list};
 });
 const limitations=[...appChecks,...healthChecks].map(c=>({...c,tone:tone(c)})).filter(c=>LIMIT_TONES.includes(c.tone))
  .map(c=>({...c,label:checkLabel(c.check_id,c.area),why:obj(c.evidence).why||null}));
 const findingLabel=new Map(findings.map(f=>[f.id,checkLabel(f.check_id,f.area)]));
 const transitions=arr(d.transitions).slice().sort(byTimeDesc('observed_at')).slice(0,60).map(t=>({...t,label:findingLabel.get(t.finding_id)||'Πρόβλημα εκτός προβολής'}));
 const snapshots=arr(d.snapshots).slice().sort((a,b)=>String(a.generated_at).localeCompare(String(b.generated_at)));
 return {empty,generatedAt:now.toISOString(),current:cur,currentState:{data_health:cur0.data_health.state,app_inspection:cur0.app_inspection.state},
  incomplete:{...incomplete,derived:derivedIncomplete,findings:!findingsOk||complete.findings===false},failed:failed.slice(),
  apps,areas,problems,byStatus,resolved,limitations,
  inspections:inspections.slice(0,30),transitions,causes:arr(d.causes).slice(0,20),snapshots,coverageNow};
}
function evidenceLines(e){
 const out=[];
 for(const [k,v] of Object.entries(obj(e))){
  if(out.length>=14)break;
  let s;
  if(v===null)s='—';else if(typeof v==='boolean')s=v?'ναι':'όχι';else if(typeof v==='number'&&Number.isFinite(v))s=String(v);
  else if(typeof v==='string')s=SHA(v)?v.slice(0,7):v.slice(0,80);
  else if(Array.isArray(v)&&v.every(x=>['string','number'].includes(typeof x)))s=v.slice(0,8).join(', ');
  else continue;
  out.push([k,s]);
 }
 return out;
}
const SERVER=Object.freeze({owner_not_configured:'Ο server δεν έχει ρυθμισμένο ιδιοκτήτη (PAPERWORLD_OWNER_ID). Δεν άλλαξε τίποτα.',
 credentials_unavailable:'Ο server δεν έχει τα διαπιστευτήρια που χρειάζεται (GitHub / Supabase). Δεν άλλαξε τίποτα.',
 ingest_unavailable:'Η εισαγωγή διακόπηκε στον server. Ανανέωσε για να δεις τι αποθηκεύτηκε.'});
function syncSummary(r){
 if(!r)return 'Ο συγχρονισμός απέτυχε.';
 if(r.state==='rate_limited')return 'Πολλές προσπάθειες. Δοκίμασε ξανά σε λίγο (όριο: 1 ανά λεπτό, 12 ανά ώρα).';
 if(r.state==='forbidden')return 'Ο συγχρονισμός επιτρέπεται μόνο στον ιδιοκτήτη.';
 if(r.state==='session')return 'Η σύνδεσή σου έληξε. Συνδέσου ξανά· δεν έγινε δεύτερη προσπάθεια.';
 if(r.state==='owner_changed')return 'Ο λογαριασμός άλλαξε. Ο συγχρονισμός δεν στάλθηκε.';
 if(r.state==='unavailable')return SERVER[r.error]||'Ο συγχρονισμός δεν είναι διαθέσιμος τώρα ('+(r.error||'χωρίς κωδικό')+'). Δεν άλλαξε τίποτα.';
 if(r.state==='network')return 'Δεν υπάρχει σύνδεση. Δεν άλλαξε τίποτα.';
 if(r.state!=='done')return 'Ο συγχρονισμός απέτυχε. Δεν άλλαξε τίποτα.';
 if(!r.results.length)return 'Δεν βρέθηκαν νέα ολοκληρωμένα runs.';
 const counts=new Map();for(const x of r.results)counts.set(x.state,(counts.get(x.state)||0)+1);
 return 'Συγχρονισμός: '+[...counts].map(([s,n])=>(SYNC[s]||s)+' '+n).join(' · ')+'.';
}
// One line per run: what happened, which workflow and run, and the server's exact reason code.
// Rejected and deferred runs first, so a problem is never hidden behind a count.
const SYNC_SHORT=Object.freeze({applied:'Εφαρμόστηκε',duplicate:'Διπλό',stored_not_applied:'Ιστορικό',already_stored:'Υπάρχει ήδη',deferred:'Αναβλήθηκε',rejected:'Απορρίφθηκε'});
const SYNC_ORDER=Object.freeze({rejected:0,deferred:1,stored_not_applied:2,applied:3,duplicate:4,already_stored:5});
function syncDetails(r){
 if(!r||r.state!=='done')return [];
 return r.results.slice().sort((a,b)=>(SYNC_ORDER[a.state]??9)-(SYNC_ORDER[b.state]??9)).map(x=>({state:x.state,
  tone:x.state==='rejected'?'fail':x.state==='deferred'?'warning':x.state==='applied'?'ok':'none',
  text:(SYNC[x.state]||x.state)+' · '+(KINDS[x.workflow==='luna-data-health.yml'?'data_health':x.workflow==='luna-app-inspector.yml'?'app_inspection':'']||x.workflow)+
   ' · run '+(x.runId??'—')+(x.error?' · '+x.error:'')}));
}
// L6 monitoring status (read-only view; approvals are never offered here).
const MON_MODE=Object.freeze({off:'Ανενεργή',dry_run:'Δοκιμαστική λειτουργία (dry run)',live:'Ενεργή · μηνύματα στη συνομιλία του Matt (όχι push)'});
const MON_OUTCOME=Object.freeze({baseline:'Αρχική καταγραφή',delivered:'Ειδοποίηση',nothing:'Καμία αλλαγή',paused:'Σε παύση',quiet:'Ώρες σιγής',
 daily_cap:'Όριο ημέρας (3)',incomplete:'Ελλιπή δεδομένα · χωρίς κρίση',stale_reports:'Παλιά reports (>48 ώρες) · χωρίς κρίση',
 stale_run:'Παλιότερη εκτέλεση · απορρίφθηκε',error:'Σφάλμα'});
const DAILY_LIMIT=3,DRY_RUN_REPORTS=3;
const MON_KINDS=Object.freeze([['data_health','Data health (L2)'],['app_inspection','App inspection (L3)']]);
function monitorModel(m,now=new Date()){
 if(!m||typeof m!=='object')return {state:'unavailable'};
 const s=m.settings||null,today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam'}).format(now);
 const notes=arr(m.notifications),epoch=Number(s?.epoch)||0;
 const mode=s?.killed?'killed':s?.mode||'off';
 const left=s?.mode==='dry_run'&&s.dry_run_until?Math.max(0,Math.ceil((Date.parse(s.dry_run_until)-now.getTime())/864e5)):null;
 // Dry-run validity: NEW reports (generated after the approval) judged in this epoch, per kind, on distinct days.
 const since=Date.parse(s?.dry_run_approved_at||'');
 const fresh=arr(m.evaluations).filter(e=>Number(e.epoch)===epoch&&epoch>0&&Number.isFinite(since)&&Date.parse(e.generated_at)>=since);
 const dayOf=v=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam'}).format(new Date(v));
 const newReports=MON_KINDS.map(([kind,label])=>{const list=fresh.filter(e=>e.kind===kind);
  const days=new Set(list.map(e=>dayOf(e.generated_at))).size;
  return {kind,label,reports:new Set(list.map(e=>e.inspection_id)).size,days,needed:DRY_RUN_REPORTS,ok:list.length>=DRY_RUN_REPORTS&&days>=DRY_RUN_REPORTS}});
 const pending=arr(m.pending).filter(p=>Number(p.epoch)===epoch);
 return {state:'ok',mode,paused:s?.paused===true,killed:s?.killed===true,dryRunUntil:s?.dry_run_until||null,daysLeft:left,
  dryRunComplete:s?.mode==='dry_run'&&left===0,today:notes.filter(n=>n.day===today).length,limit:DAILY_LIMIT,
  pending:pending.length,unproven:pending.filter(p=>p.evidence_status!=='complete').length,newReports,
  lastOutcome:arr(m.runs)[0]?.outcome||null,notifications:notes.slice(0,10),runs:arr(m.runs).slice(0,14)};
}
// L6.1 automatic report pipeline (read-only view; enabling it is never offered here).
// Times are UTC (GitHub cron); GitHub may start a scheduled run later than planned.
const PIPE_SCHEDULE=Object.freeze([['data_health','Data health (L2)',5,17],['app_inspection','App inspection (L3)',5,47]]);
const PIPE_SYNC=Object.freeze({first:[6,7],deadline:[10,0]});
const PIPE_STALE_HOURS=26;
const PIPE_KIND=Object.freeze({not_started:'Δεν ξεκίνησε ακόμη',running:'Σε εξέλιξη',stored:'Αποθηκεύτηκε',failed:'Το workflow απέτυχε',
 skipped:'Παραλείφθηκε (μεταβλητή GitHub ανενεργή)',rejected:'Απορρίφθηκε στον έλεγχο',error:'Σφάλμα · νέα προσπάθεια',
 not_observed:'Δεν παρατηρήθηκε run στις προσπάθειες'});
// L11.1: a day that ended 'late' while a kind was still not_started proves ONLY that no matching scheduled run
// was observed during that day's ingestion attempts. It does not prove GitHub never created one later (a run
// created after the window is not looked for). Said exactly that way; the diagnosis script tells the cases apart.
const notObserved=(d,kind)=>d?.state==='late'&&d[kind]==='not_started';
const PIPE_DAY=Object.freeze({waiting:'Σε αναμονή',done:'Ολοκληρώθηκε',failed:'Ολοκληρώθηκε με αποτυχία',late:'Καθυστέρηση'});
// The pipeline's emergency stop: exactly what it does — and what it does NOT — said plainly BEFORE it is pressed.
// It stops the scheduled automatic INGESTION only (the pipeline's claims are refused; an attempt already running
// records nothing). The GitHub scheduled workflows, the manual sync and the separate monitoring dry run go on.
const EMERGENCY=Object.freeze({label:'Διακοπή έκτακτης ανάγκης',confirm:'Πάτα ξανά για οριστική διακοπή',
 warning:'Προειδοποίηση: σταματά αμέσως ΜΟΝΟ τον προγραμματισμένο αυτόματο συγχρονισμό (εισαγωγή) των reports της Luna· μια προσπάθεια που τρέχει ήδη δεν καταγράφεται. '+
  'ΔΕΝ σταματά: τους προγραμματισμένους ελέγχους στο GitHub (ρυθμίζονται χωριστά, μεταβλητή LUNA_SCHEDULED_REPORTS), τον χειροκίνητο «Συγχρονισμό αποτελεσμάτων» '+
  'ούτε το ξεχωριστό dry run παρακολούθησης (έχει δικό του διακόπτη). Δεν αναιρείται από εδώ: η επανενεργοποίηση χρειάζεται ξεχωριστή έγκριση. Χρησιμοποίησέ το μόνο σε έκτακτη ανάγκη.',
 armed:'Είσαι σίγουρος; Το δεύτερο πάτημα σταματά οριστικά τον αυτόματο συγχρονισμό.',
 done:'Ο αυτόματος συγχρονισμός σταμάτησε (διακοπή έκτακτης ανάγκης). Οι έλεγχοι στο GitHub, ο χειροκίνητος συγχρονισμός και το dry run δεν επηρεάζονται.'});
const PIPE_ERR=Object.freeze({cancelled:'ακυρώθηκε (απενεργοποίηση ή διακοπή έκτακτης ανάγκης του συγχρονισμού)',attempts_exhausted:'εξαντλήθηκαν οι προσπάθειες',
 window_expired:'έληξε το παράθυρο 10:00 UTC',day_ended:'η ημέρα τελείωσε χωρίς ολοκλήρωση',stored_record_mismatch:'η αποθηκευμένη εγγραφή δεν ταίριαξε'});
function nextUtc(now,h,m){const t=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate(),h,m));if(t<=now)t.setUTCDate(t.getUTCDate()+1);return t.toISOString()}
function pipelineModel(p,now=new Date()){
 if(!p||typeof p!=='object')return {state:'unavailable'};
 const s=p.settings||null,mode=s?.killed?'killed':s?.mode==='on'?'on':'off',on=mode==='on';
 const days=arr(p.days).slice(0,7),today=now.toISOString().slice(0,10),day=days.find(d=>d.day===today)||null;
 // Last SUCCESSFUL automatic check = a scheduled report that L4 applied and digest-verified.
 const last=PIPE_SCHEDULE.map(([kind,label])=>{const r=arr(p.scheduled).filter(x=>x.kind===kind&&x.applied===true&&x.artifact_digest_verified===true).sort(byTimeDesc('generated_at'))[0]||null;
  return {kind,label,at:r?.generated_at||null,runId:r?.run_id??null}});
 const next=on?PIPE_SCHEDULE.map(([kind,label,h,m])=>({kind,label,at:nextUtc(now,h,m)})):[];
 const delays=[];
 if(on){
  const enabled=Date.parse(s.enabled_at||'');
  const minutes=now.getUTCHours()*60+now.getUTCMinutes(),deadline=PIPE_SYNC.deadline[0]*60+PIPE_SYNC.deadline[1];
  const enabledBeforeToday=Number.isFinite(enabled)&&new Date(enabled).toISOString().slice(0,10)<today;
  if(day?.state==='late')delays.push({tone:'warning',code:'day_late',text:'Σήμερα: οι έλεγχοι δεν ολοκληρώθηκαν ('+(PIPE_ERR[day.last_error]||day.attempts+' προσπάθειες')+').'});
  else if(minutes>=deadline&&enabledBeforeToday&&(!day||day.state==='waiting'))delays.push({tone:'warning',code:'no_attempt',text:'Σήμερα: καμία ολοκληρωμένη προσπάθεια ως τις '+pad(PIPE_SYNC.deadline[0])+':00 UTC.'});
  if(day)for(const [kind,label] of PIPE_SCHEDULE)if(notObserved(day,kind))delays.push({tone:'warning',code:kind+'_not_observed',
   text:label+': σε καμία από τις προσπάθειες συγχρονισμού σήμερα δεν βρέθηκε προγραμματισμένο run. Αυτό δεν αποδεικνύει ότι το GitHub '+
    'δεν το δημιούργησε αργότερα. Διάγνωση: scripts/luna-schedule-diagnose.cjs· χειροκίνητος έλεγχος: Data Health ή App Inspector στο GitHub.'});
  if(day&&day.state!=='done')for(const [kind,label] of PIPE_SCHEDULE){const k=day[kind];
   if(['failed','skipped','rejected'].includes(k))delays.push({tone:k==='skipped'?'limit':'fail',code:kind+'_'+k,text:label+': '+PIPE_KIND[k]+'.'})}
  // stored is not the same as usable: applied as current, digest-verified and fresh
  if(day)for(const [kind,label] of PIPE_SCHEDULE)if(day[kind]==='stored'&&day[kind+'_usable']!==true)
   delays.push({tone:'limit',code:kind+'_not_usable',text:label+': αποθηκεύτηκε σήμερα, αλλά δεν είναι χρησιμοποιήσιμο (όχι τρέχον, χωρίς επαληθευμένο digest ή παλιό).'});
  for(const l of last){const t=Date.parse(l.at||'');
   if(Number.isFinite(enabled)&&now-enabled>PIPE_STALE_HOURS*36e5&&(!Number.isFinite(t)||now-t>PIPE_STALE_HOURS*36e5))
    delays.push({tone:'stale',code:l.kind+'_stale',text:l.label+': κανένας επιτυχημένος αυτόματος έλεγχος τις τελευταίες '+PIPE_STALE_HOURS+' ώρες.'})}
 }
 return {state:'ok',mode,enabledAt:s?.enabled_at||null,last,next,delays,today:day,
  days:days.map(d=>({day:d.day,state:d.state,attempts:d.attempts,
   data_health:notObserved(d,'data_health')?'not_observed':d.data_health,app_inspection:notObserved(d,'app_inspection')?'not_observed':d.app_inspection,
   data_health_usable:d.data_health_usable??null,app_inspection_usable:d.app_inspection_usable??null,error:d.last_error||null}))};
}
const pad=n=>String(n).padStart(2,'0');
function when(v){
 const t=Date.parse(v||'');if(!Number.isFinite(t))return '—';
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  .formatToParts(new Date(t)).map(x=>[x.type,x.value]));
 return p.day+'/'+p.month+'/'+p.year+' '+p.hour+':'+p.minute;
}
// ---------- L8: finding -> Developer task (preview + explicit confirmation) ----------
// The database decides; these helpers only shape what the owner sees and never widen anything.
const TASK_ACTIVE=['open','acknowledged','in_progress','regressed'];
const TASK_DONE=['completed','failed','cancelled'];
const TASK_STATUS={draft:'Πρόχειρη',planned:'Σχεδιασμένη · δεν έχει ανατεθεί',queued:'Σε ουρά',running:'Σε εκτέλεση',working:'Σε εξέλιξη',
 verifying:'Σε επαλήθευση',needs_you:'Χρειάζεται εσένα',paused_budget:'Σε παύση (όριο)',completed:'Ολοκληρώθηκε',failed:'Απέτυχε',cancelled:'Ακυρώθηκε'};
const TASK_REFUSALS={finding_not_active:'Το εύρημα δεν είναι πλέον ενεργό.',
 friends_monitor_only:'Friends Edition: μόνο παρακολούθηση. Δεν δημιουργούνται εργασίες χωρίς ξεχωριστή έγκριση.',
 repo_not_task_shaped:'Το εύρημα δεν αφορά μία συγκεκριμένη εφαρμογή.',finding_superseded:'Αυτή η αιτία αντικαταστάθηκε από νεότερη.',
 provenance_unverified:'Η προέλευση του ευρήματος δεν επαληθεύεται πια (λείπει το επαληθευμένο report).',
 no_director_thread:'Δεν υπάρχει συνομιλία με τον Listening Director.',task_exists:'Υπάρχει ήδη ενεργή εργασία για αυτό το εύρημα.',
 luna_task_preview_stale:'Το εύρημα άλλαξε μετά την προεπισκόπηση. Δες την ξανά πριν επιβεβαιώσεις.',
 luna_task_digest_invalid:'Η προεπισκόπηση δεν είναι έγκυρη. Δες την ξανά.',luna_finding_not_found:'Το εύρημα δεν βρέθηκε.',
 luna_not_signed_in:'Χρειάζεται σύνδεση.',luna_task_plan_refused:'Ο Task Engine δεν δέχτηκε την προδιαγραφή.',
 invalid:'Η απάντηση δεν ήταν έγκυρη. Τίποτα δεν δημιουργήθηκε.',unavailable:'Η υπηρεσία δεν είναι διαθέσιμη. Τίποτα δεν δημιουργήθηκε.'};
const SPEC_KEYS='acceptance,allowedPaths,directorId,maxFiles,noAutoDeploy,noAutoMerge,projectId,repository,requiredTests,summary,title';
const DIGEST=/^[0-9a-f]{64}$/;
const refusalLabel=code=>{const c=String(code||'').replace(/^luna_task_refused:/,'');return TASK_REFUSALS[c]||TASK_REFUSALS.unavailable};
// What the card offers before asking the server. The server re-checks everything.
function taskOffer(f,task){
 if(task&&!TASK_DONE.includes(task.status))return {state:'exists',label:'Εργασία Developer: '+(TASK_STATUS[task.status]||task.status),task};
 if(!f||!TASK_ACTIVE.includes(f.status))return {state:'none'};
 if(f.repo==='friends')return {state:'monitor_only',label:TASK_REFUSALS.friends_monitor_only};
 if(f.repo!=='concerts'||f.is_current_cause!==true)return {state:'none'};
 return {state:'offer'};
}
// The active task of each finding (the newest link whose mission is not finished).
function tasksByFinding(rows){
 const map=new Map();
 for(const r of Array.isArray(rows)?rows:[])if(r&&typeof r.findingId==='string'&&!TASK_DONE.includes(r.status)&&!map.has(r.findingId))map.set(r.findingId,r);
 return map;
}
// Strict reading of the preview: only an engine-shaped, merge/deploy-free spec with a digest is shown.
function taskPreviewModel(p){
 if(!p||typeof p!=='object')return {state:'refused',reason:'invalid',label:TASK_REFUSALS.invalid};
 if(p.state==='error')return {state:'refused',reason:p.code,label:refusalLabel(p.code)};
 if(p.eligible!==true){const r=typeof p.refusal==='string'?p.refusal:'invalid';
  return {state:'refused',reason:r,label:refusalLabel(r),task:p.task&&typeof p.task.missionId==='string'?p.task:null}}
 const s=p.spec;
 const list=(v,n)=>Array.isArray(v)&&v.length>=1&&v.length<=n&&v.every(x=>typeof x==='string'&&x.length>0);
 if(!s||typeof s!=='object'||Object.keys(s).sort().join(',')!==SPEC_KEYS||!DIGEST.test(p.digest||'')||
   s.repository!=='mr-tanq/concerts'||s.projectId!=='listening'||s.noAutoMerge!==true||s.noAutoDeploy!==true||
   typeof s.title!=='string'||typeof s.summary!=='string'||!list(s.acceptance,5)||!list(s.allowedPaths,8)||!list(s.requiredTests,10)||
   !Number.isInteger(s.maxFiles)||s.maxFiles<1||s.maxFiles>10||!['fix','investigate'].includes(p.mode)||
   (p.mode==='investigate'&&(s.maxFiles!==1||s.allowedPaths.some(x=>!['tests/','scripts/'].includes(x)))))
  return {state:'refused',reason:'invalid',label:TASK_REFUSALS.invalid};
 return {state:'ready',digest:p.digest,mode:p.mode,
  modeLabel:p.mode==='fix'?'Διόρθωση κώδικα: σφάλμα της εφαρμογής που φάνηκε στο πραγματικό UI.':
   'Μόνο διερεύνηση: η αιτία είναι λειτουργική ή άγνωστη (π.χ. schedule workflow, ανανέωση δεδομένων). Καμία διόρθωση· μόνο η αιτία και η ακριβής αλλαγή που θα κάνεις εσύ.',
  title:s.title,summary:s.summary.split('\n'),acceptance:[...s.acceptance],
  scope:'Αποθετήριο '+s.repository+' · διαδρομές '+s.allowedPaths.join(' ')+' · έως '+s.maxFiles+' αρχεία · tests: '+s.requiredTests.join(', '),
  guard:'Χωρίς αυτόματο merge, χωρίς deploy. Η εργασία μένει «Σχεδιασμένη»: καμία ανάθεση και καμία κλήση AI.'};
}
// Only an explicit database refusal is a definite "not created". Anything else (a network error, a
// timeout, a server error, an answer we cannot read) is UNCERTAIN: the request may have committed.
function taskCreateModel(r){
 if(r&&r.state==='planned'&&typeof r.missionId==='string')return {state:'planned',label:'Η εργασία δημιουργήθηκε ως «Σχεδιασμένη». Δεν ανατέθηκε σε κανέναν.'};
 if(r&&r.state==='task_exists')return {state:'exists',label:TASK_REFUSALS.task_exists};
 if(r&&r.state==='error'&&typeof r.code==='string'&&/^luna_/.test(r.code))return {state:'error',reason:r.code,label:refusalLabel(r.code)};
 return {state:'uncertain',label:'Η απάντηση χάθηκε. Ελέγχω στη βάση αν δημιουργήθηκε η εργασία…'};
}
// After an uncertain create: what the database says now, from an EXACT lookup for this one finding
// (lunaFindingTaskFor). Absence from a bounded list proves nothing, so lists are never used here.
// Anything unreadable is `unknown`, and then no new attempt is offered.
const RECONCILE={created:'Η σύνδεση διακόπηκε, αλλά η εργασία δημιουργήθηκε ως «Σχεδιασμένη». Δεν ανατέθηκε σε κανέναν.',
 not_created:'Η σύνδεση διακόπηκε. Η βάση δείχνει ότι δεν δημιουργήθηκε εργασία· μπορείς να ξαναδοκιμάσεις με νέα προεπισκόπηση.',
 unknown:'Δεν είναι γνωστό αν δημιουργήθηκε η εργασία. Δεν προσφέρεται νέα προσπάθεια μέχρι να το επιβεβαιώσει η βάση — πάτησε «Ανανέωση προβολής».'};
function reconcileModel(r,findingId){
 if(r&&r.state==='found'&&r.task&&r.task.findingId===findingId&&typeof r.task.missionId==='string'&&!TASK_DONE.includes(r.task.status))
  return {state:'created',label:RECONCILE.created,task:r.task};
 if(r&&r.state==='none')return {state:'not_created',label:RECONCILE.not_created};
 return {state:'unknown',label:RECONCILE.unknown};
}
// ---------- L9: trusted verification (finding -> task -> PR -> merge -> production -> resolution) ----------
// Only the database decides a stage, and only a newer trusted Luna report resolves a finding. These
// helpers shape what the owner sees; a merged PR or green CI is never shown as "fixed".
const STAGES=Object.freeze({
 pr_unverified:['limit','Το PR δεν είναι επαληθευμένο'],
 merged_verified:['limit','Συγχωνεύτηκε στο main με έμπιστο CI στο ακριβές head · δεν έχει αποδειχθεί ότι έφτασε κάπου'],
 source_verified:['warning','Στον κώδικα (checkout του repository, ΟΧΙ παραγωγή): περιέχει το merge · το πρόβλημα ΔΕΝ έχει αποδειχθεί λυμένο'],
 deployed_verified:['warning','Στην παραγωγή: η έκδοση που έλεγξε η Luna περιέχει το merge · το πρόβλημα ΔΕΝ έχει αποδειχθεί λυμένο'],
 resolved_verified:['ok','Λύθηκε: νεότερο έμπιστο report το έλεγξε επιτυχώς · το PR το παρήγαγε η ίδια η εργασία'],
 resolved_candidate:['ok','Λύθηκε από νεότερο έμπιστο report · το PR είναι υποψήφιο (το συνέδεσε ο ιδιοκτήτης), όχι απόδειξη ότι το έλυσε'],
 resolved_unattributed:['none','Λύθηκε, αλλά όχι αποδεδειγμένα από αυτό το PR'],
 regressed:['fail','Επανεμφανίστηκε μετά το merge']});
const STAGE_REASONS=Object.freeze({pr_not_merged:'το PR δεν έχει συγχωνευτεί',pr_base_not_main:'δεν συγχωνεύτηκε στο main',
 merged_before_finding:'συγχωνεύτηκε πριν εμφανιστεί το πρόβλημα',
 ci_missing:'δεν υπάρχει run του έμπιστου ελέγχου (paperworld-verify) για το ακριβές head',
 ci_incomplete:'η λίστα runs του GitHub ήταν ελλιπής ή σε σελίδες · δεν αποδεικνύεται ότι υπάρχει μόνο ένα run',
 ci_ambiguous:'βρέθηκαν περισσότερα από ένα run του έμπιστου ελέγχου για το ίδιο head · δεν επιλέγεται κανένα',
 ci_untrusted_workflow:'το run δεν εκτελέστηκε από την εγκεκριμένη έκδοση του paperworld-verify',
 ci_untrusted_run:'το run δεν είναι η πρώτη χειροκίνητη (dispatch) εκτέλεση του έμπιστου ελέγχου',
 ci_not_exact_head:'ο έλεγχος δεν δοκίμασε το ακριβές head του PR',
 ci_unattested:'το αποτέλεσμα του έμπιστου ελέγχου (paperworld-result) λείπει ή δεν επιβεβαιώνει το head, την εργασία και τα tests',
 ci_mission_unknown:'η εργασία του ελέγχου δεν είναι δική σου εργασία Listening Mirror με ακριβώς αυτά τα απαιτούμενα tests',
 ci_failed:'ο έμπιστος έλεγχος απέτυχε στο ακριβές head',ci_pending:'ο έμπιστος έλεγχος δεν έχει τελειώσει στο ακριβές head',
 ci_unknown:'άγνωστο ή παραλειμμένο αποτέλεσμα του έμπιστου ελέγχου',
 deploy_not_proven:'κανένα νεότερο έμπιστο report δεν έλεγξε έκδοση παραγωγής που περιέχει το merge',
 source_not_proven:'κανένα νεότερο έμπιστο report δεν έλεγξε checkout που περιέχει το merge',
 still_failing_after_merge:'το νεότερο έμπιστο report βλέπει ακόμη το πρόβλημα',awaiting_trusted_check:'αναμονή για νεότερο έμπιστο έλεγχο του ίδιου προβλήματος',
 resolved_by_newer_trusted_report:'το έκλεισε νεότερο έμπιστο report με πλήρη κάλυψη στην παραγωγή',
 resolved_by_newer_report_on_source:'το έκλεισε νεότερο έμπιστο report στον κώδικα (checkout, όχι παραγωγή)',
 resolved_before_merge:'είχε λυθεί πριν από το merge',
 resolving_report_not_proven:'το report που το έκλεισε δεν αποδεικνύει ότι περιείχε το merge',problem_seen_again_after_merge:'το πρόβλημα ξαναφάνηκε μετά το merge'});
const ATTRIBUTION=Object.freeze({owner_linked:'υποψήφιο: το συνέδεσε ο ιδιοκτήτης',task_produced:'το παρήγαγε η εργασία (επαληθευμένο head)'});
const REFUSAL_REASONS=Object.freeze({no_report:'χωρίς report',report_mismatch:'report άλλου είδους',report_not_current:'όχι το τρέχον report',
 report_unverified:'report χωρίς επαληθευμένο artifact',report_not_newer:'όχι νεότερο report',identity_changed:'άλλαξε η ταυτότητα του προβλήματος',
 check_not_tested:'ο έλεγχος δεν έγινε',check_not_healthy:'ο έλεγχος δεν πέρασε',check_not_trusted:'ο έλεγχος δεν είναι έμπιστος',
 deployment_unverified:'μη επαληθευμένη έκδοση στην παραγωγή',partial_coverage:'ελλιπής κάλυψη'});
const VERIFY_MSG=Object.freeze({session:'Χρειάζεται ξανά σύνδεση.',owner_changed:'Άλλαξε ο λογαριασμός. Τίποτα δεν καταγράφηκε.',
 network:'Η σύνδεση διακόπηκε. Δες το ιστορικό πριν ξαναδοκιμάσεις.',rate_limited:'Πολλές επαληθεύσεις. Δοκίμασε ξανά σε λίγο.',
 forbidden:'Μόνο ο ιδιοκτήτης μπορεί να επαληθεύσει.',not_found:'Το PR δεν βρέθηκε στο mr-tanq/concerts.',
 unavailable:'Η επαλήθευση δεν είναι διαθέσιμη. Τίποτα δεν άλλαξε στο εύρημα.',
 luna_friends_monitor_only:'Friends Edition: μόνο παρακολούθηση.',luna_no_task:'Το εύρημα δεν έχει εργασία Developer.',
 luna_task_cancelled:'Η εργασία ακυρώθηκε.',luna_finding_not_found:'Το εύρημα δεν βρέθηκε.',luna_finding_not_task_shaped:'Το εύρημα δεν αφορά μία εφαρμογή.',
 luna_evidence_stale:'Τα reports άλλαξαν στο μεταξύ. Δοκίμασε ξανά.',refused:'Η βάση αρνήθηκε την καταγραφή.'});
const SHA7=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v)?v.slice(0,7):'—';
function stageView(v){const [tone,label]=STAGES[v.stage];return {stage:v.stage,tone,label,reason:STAGE_REASONS[v.reason]||v.reason,
 attribution:v.attribution==='task_produced'?'task_produced':'owner_linked'}}
// Strict reading of the owner's chain. Anything unexpected is "unavailable", never a guess.
function chainModel(c,findingId){
 const bad={state:'unavailable',label:'Η αλυσίδα επαλήθευσης δεν φορτώθηκε. Δεν σημαίνει ότι το πρόβλημα λύθηκε.'};
 if(!c||typeof c!=='object'||c.state==='error'||c.finding?.id!==findingId||!Array.isArray(c.tasks)||!Array.isArray(c.verifications)||
  !Array.isArray(c.transitions)||!Array.isArray(c.refusals))return bad;
 const ver=c.verifications.filter(v=>v&&Object.hasOwn(STAGES,v.stage)&&Number.isSafeInteger(v.prNumber)&&Object.hasOwn(ATTRIBUTION,v.attribution)&&
  [null,undefined,'deployed_commit','source_checkout'].includes(v.evidenceKind));
 if(ver.length!==c.verifications.length)return bad;
 const latest=ver[0]||null,status=c.finding.status;
 const task=c.tasks[0]||null;
 // the steps describe the LATEST verification; older ones stay in the history below
 const merged=latest&&latest.stage!=='pr_unverified'?latest:null;
 // where the merge was proven: a DEPLOYED commit (App Inspector) or only a source CHECKOUT (Data Health) — never confused
 const proven=latest&&latest.evidenceKind?latest:null;
 const source=proven?proven.evidenceKind==='source_checkout':c.finding.kind==='data_health';
 const resolvedStage=['resolved_verified','resolved_candidate'];
 const steps=[
  {key:'finding',done:true,label:'Εύρημα από επαληθευμένο report'},
  {key:'task',done:!!task,label:task?'Εργασία Developer: '+(TASK_STATUS[task.status]||task.status):'Χωρίς εργασία Developer'},
  {key:'pr',done:latest?.attribution==='task_produced',
   label:latest?'PR #'+latest.prNumber+' · head '+SHA7(latest.prHeadSha)+' · '+ATTRIBUTION[latest.attribution]:'Κανένα PR συνδεδεμένο'},
  {key:'merge',done:!!merged,label:merged?'Merge '+SHA7(merged.mergeCommitSha)+' στο main · έμπιστος έλεγχος (paperworld-verify) πράσινος στο ακριβές head':'Χωρίς επαληθευμένο merge'},
  source?{key:'source',done:!!proven,label:proven?'Κώδικας (checkout, όχι παραγωγή): '+SHA7(proven.evidenceSha)+' περιέχει το merge':'Δεν έχει αποδειχθεί στον κώδικα'}
   :{key:'deploy',done:!!proven,label:proven?'Παραγωγή: '+SHA7(proven.evidenceSha)+' περιέχει το merge':'Δεν έχει αποδειχθεί στην παραγωγή'},
  {key:'resolved',done:status==='resolved'&&latest?.stage==='resolved_verified',
   label:status==='resolved'?(latest?.stage==='resolved_verified'?'Λύθηκε από νεότερο έμπιστο report · PR της εργασίας':
    latest?.stage==='resolved_candidate'?'Λύθηκε από νεότερο έμπιστο report · το PR είναι μόνο υποψήφιο':'Λύθηκε (χωρίς απόδειξη ότι το έλυσε αυτό το PR)'):'Ανοιχτό: μόνο νεότερο έμπιστο report μπορεί να το κλείσει'}];
 // a regression after a verified resolution is called out, whatever the latest record says
 const regressed=status!=='resolved'&&ver.some(v=>resolvedStage.includes(v.stage))||latest?.stage==='regressed';
 return {state:'ok',steps,latest:latest?{...stageView(latest),prNumber:latest.prNumber,at:latest.recordedAt}:null,regressed,
  history:ver.map(v=>({...stageView(v),prNumber:v.prNumber,at:v.recordedAt})),
  refusals:c.refusals.slice(0,10).map(r=>({label:REFUSAL_REASONS[r?.reason]||String(r?.reason||''),at:r?.createdAt}))};
}
function verifyModel(r){
 if(r&&r.state==='recorded'&&Object.hasOwn(STAGES,r.stage)){const v=stageView(r);return {state:'recorded',tone:v.tone,label:'Καταγράφηκε: '+v.label+' — '+v.reason+'.'}}
 if(r&&r.state==='refused')return {state:'refused',label:VERIFY_MSG[r.code]||VERIFY_MSG.refused};
 return {state:r?.state&&VERIFY_MSG[r.state]?r.state:'unavailable',label:VERIFY_MSG[r?.state]||VERIFY_MSG.unavailable};
}
const SYNC_KEY='paperworld-luna-sync-at-v1';
function mount(host,ui){
 const doc=host.ownerDocument,el=(tag,cls,txt)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n};
 const btn=(txt,fn,cls='pw-btn-secondary')=>{const n=el('button',cls,txt);n.type='button';n.addEventListener('click',fn);return n};
 const owner=ui?.ownerId?.();if(!owner||typeof ui.lunaHealth!=='function'){host.append(el('p','pw-empty','Ο ιδιωτικός πίνακας της Luna δεν είναι διαθέσιμος.'));return null}
 const same=()=>host.isConnected&&ui.ownerId()===owner;
 host.dataset.agent='listening-director';host.classList.add('pw-luna');
 const header=el('div','pw-dave-header');
 header.append(el('span','pw-hero-kicker','ΙΔΙΩΤΙΚΟ · LUNA'),el('h2','pw-hero-title','Listening Health'),
  el('p','pw-section-hint','Μόνο επαληθευμένα reports από τα workflows της Luna. Ό,τι δεν ελέγχθηκε φαίνεται ως περιορισμός — ποτέ ως επιτυχία ή βλάβη.'));
 const status=el('p','pw-section-hint');status.setAttribute('role','status');
 const syncBtn=btn('Συγχρονισμός αποτελεσμάτων',()=>void sync(),'pw-btn-primary');syncBtn.dataset.lunaSync='';
 const reload=btn('Ανανέωση προβολής',()=>void load());
 const actions=el('div','pw-luna-actions');actions.append(syncBtn,reload);
 const syncLog=el('div','pw-luna-list pw-luna-sync');syncLog.hidden=true;
 const out=el('div','pw-luna-body');
 host.append(header,actions,status,syncLog,out);
 let busy=false,last=null,cooldownTimer=null,generation=0;
 let tasks=new Map();      // L8: the active Developer task of each finding (unknown -> the server still dedupes)
 let uncertain=new Set();  // L8: creates whose outcome the database has not confirmed yet (no new attempt offered)
 let lastSync=0;try{lastSync=Number(host.ownerDocument.defaultView.localStorage.getItem(SYNC_KEY))||0}catch(_){}
 const card=(title,hint)=>{const b=el('section','pw-dave-card pw-luna-card');b.append(el('h3','pw-dave-heading',title));if(hint)b.append(el('p','pw-section-hint',hint));out.append(b);return b};
 const chip=(t,text)=>{const c=el('span','pw-luna-chip',text||TONES[t]||t);c.dataset.tone=t;return c};
 const VERDICT={fail:['fail','Ανοιχτά προβλήματα'],warning:['warning','Θέλει προσοχή'],ok:['ok','Χωρίς ανοιχτά προβλήματα'],
  partial:['limit','Ελλιπής κάλυψη · όχι πλήρες OK'],unknown:['unknown','Δεν κρίθηκε'],none:['none','Χωρίς δεδομένα']};
 function cooldownLeft(){return Math.max(0,lastSync+SYNC_COOLDOWN_MS-Date.now())}
 function paintSync(){
  clearTimeout(cooldownTimer);const left=cooldownLeft();
  syncBtn.disabled=busy||left>0;
  syncBtn.textContent=left>0?'Συγχρονισμός σε '+Math.ceil(left/1000)+'″':'Συγχρονισμός αποτελεσμάτων';
  if(left>0)cooldownTimer=setTimeout(()=>{if(same())paintSync()},Math.min(left,1000));
 }
 function paintEmpty(){
  const b=card('Δεν υπάρχουν ακόμη reports');b.classList.add('pw-luna-empty');
  b.append(el('p','pw-empty','Η Luna δεν έχει εισαγάγει ακόμη κανένα πραγματικό report. Μόλις ολοκληρωθεί χειροκίνητα ένα run του Data Health ή του App Inspector, πάτησε «Συγχρονισμός αποτελεσμάτων».'),
   el('p','pw-section-hint','Μέχρι τότε δεν εμφανίζεται καμία κατάσταση, ούτε επιτυχία ούτε βλάβη.'));
 }
 function cellRow(label,cells){
  const row=el('div','pw-luna-row');row.append(el('span','pw-luna-row-label',label));
  for(const c of cells){const x=chip(c.tone,SHORT[c.tone]||TONES[c.tone]);x.dataset.viewport=c.viewport;
   const why=c.check?[reasonLabel(c.check.reason),c.check.finding_use_reason?USE_REASONS[c.check.finding_use_reason]:''].filter(Boolean).join(' · '):'Δεν υπάρχει έλεγχος στο τρέχον report';
   x.title=VIEWPORTS[c.viewport]+': '+why;x.setAttribute('aria-label',label+' · '+VIEWPORTS[c.viewport]+': '+(TONES[c.tone]||c.tone)+' — '+why);row.append(x)}
  return row;
 }
 function paintApps(m){
  const b=card('Συνολική κατάσταση','Κάθε εφαρμογή χωριστά · τελευταίο εφαρμοσμένο report ανά είδος.');
  const grid=el('div','pw-luna-apps');b.append(grid);
  for(const a of m.apps){
   const x=el('article','pw-luna-app');x.dataset.app=a.app;x.dataset.verdict=a.verdict;
   const [t,text]=VERDICT[a.verdict];
   const head=el('div','pw-luna-app-head');head.append(el('h4','',a.name),chip(t,text));x.append(head);
   const stats=el('div','pw-dave-stats');
   for(const [n,l] of [[a.openCount,'Προβλήματα'],[a.ok,'OK'],[a.limited,'Περιορισμοί']]){
    const s=el('div','pw-dave-stat');s.append(el('strong','',String(n)),el('span','',l));stats.append(s)}
   x.append(stats);
   if(a.gaps.length){const g=el('ul','pw-luna-gaps');g.setAttribute('aria-label','Γιατί δεν είναι πλήρες');for(const k of a.gaps){const li=el('li','',GAPS[k]||k);li.dataset.gap=k;g.append(li)}x.append(g)}
   const v=a.version;
   x.append(el('p','pw-section-hint',v.verified?'Τελευταία επαληθευμένη έκδοση: '+v.verified.sha.slice(0,7)+' · '+when(v.verified.at):'Καμία επαληθευμένη έκδοση ακόμη.'));
   const now=el('p','pw-luna-version');now.append(chip(v.now.state==='ok'?'ok':v.now.state==='none'?'none':'limit',v.now.state==='ok'?'Έκδοση OK':v.now.state==='none'?'Χωρίς έλεγχο':'Έκδοση μη επαληθευμένη'),doc.createTextNode(' '+v.now.label));
   x.append(now);grid.append(x);
  }
  const meta=el('p','pw-section-hint');
  const at=k=>m.current[k]?when(m.current[k].generated_at):m.currentState[k]==='unavailable'?'μη διαθέσιμο':'—';
  meta.textContent='Data Health: '+at('data_health')+' · App Inspector: '+at('app_inspection');
  b.append(meta);
 }
 function paintTabs(m){
  const b=card('Καρτέλες σε κινητό και υπολογιστή','Από την τελευταία εφαρμοσμένη επιθεώρηση εφαρμογής.');
  const legend=el('div','pw-luna-legend');for(const t of ['ok','fail','limit','not_tested','blocked','inspector','none'])legend.append(chip(t));b.append(legend);
  for(const a of m.apps){
   const sec=el('div','pw-luna-tabs');sec.dataset.app=a.app;sec.append(el('h4','',a.name));
   if(m.currentState.app_inspection==='unavailable')sec.append(el('p','pw-empty','Η τρέχουσα επιθεώρηση δεν είναι διαθέσιμη. Δεν εμφανίζεται παλαιότερη στη θέση της.'));
   else if(!a.tested)sec.append(el('p','pw-empty','Δεν υπάρχει ακόμη επιθεώρηση για αυτή την εφαρμογή.'));
   else if(m.incomplete.app_inspection)sec.append(el('p','pw-section-hint','Οι έλεγχοι φορτώθηκαν ελλιπώς.'));
   const head=el('div','pw-luna-row pw-luna-row-head');head.append(el('span','pw-luna-row-label','Καρτέλα'),el('span','',VIEWPORTS.mobile),el('span','',VIEWPORTS.desktop));
   sec.append(head);for(const v of a.views)sec.append(cellRow(v.label,v.cells));
   const more=el('details','pw-dave-details');more.append(el('summary','','Γενικοί έλεγχοι'));
   for(const s of a.steps)more.append(cellRow(s.label,s.cells));
   sec.append(more);b.append(sec);
  }
 }
 function paintAreas(m){
  const b=card('Data Health ανά κατηγορία','Από το τελευταίο εφαρμοσμένο report Data Health.');
  if(!m.current.data_health)b.append(el('p','pw-empty',m.currentState.data_health==='unavailable'?'Το τρέχον report Data Health δεν είναι διαθέσιμο. Δεν εμφανίζεται παλαιότερο στη θέση του.':'Δεν υπάρχει ακόμη report Data Health.'));
  else if(m.incomplete.data_health)b.append(el('p','pw-section-hint','Οι έλεγχοι φορτώθηκαν ελλιπώς· καμία κατηγορία δεν εμφανίζεται ως πλήρες OK.'));
  const list=el('div','pw-luna-areas');b.append(list);
  for(const a of m.areas){
   const d=el('details','pw-luna-area');d.dataset.area=a.area;const s=el('summary');const [t,text]=VERDICT[a.verdict];
   s.append(el('span','pw-luna-row-label',a.label),chip(t,a.verdict==='none'?'Χωρίς έλεγχο':text));d.append(s);
   d.append(el('p','pw-section-hint','OK '+a.counts.ok+' · Βλάβες '+a.counts.fail+' · Προειδοποιήσεις '+(a.counts.warning+a.counts.stale)+' · Περιορισμοί '+a.counts.limited));
   for(const c of a.checks){const r=el('div','pw-luna-line');r.append(chip(c.tone),el('span','',c.label+' — '+reasonLabel(c.reason)));d.append(r)}
   list.append(d);
  }
 }
 async function previewTask(f,box,button){
  if(!same()||busy)return;busy=true;button.disabled=true;status.textContent='Προεπισκόπηση εργασίας…';
  let p=null;try{p=await ui.lunaTaskPreview(owner,f.id)}catch(_){p=null}
  busy=false;if(!same())return;button.disabled=false;
  const v=taskPreviewModel(p);
  box.querySelector('.pw-luna-task-preview')?.remove();
  const panel=el('div','pw-luna-task-preview');panel.dataset.state=v.state;box.append(panel);
  if(v.state!=='ready'){panel.append(el('p','pw-empty',v.label));status.textContent=v.label;return}
  panel.dataset.mode=v.mode;
  panel.append(el('h5','pw-luna-task-title',v.title),el('p','pw-luna-task-mode',v.modeLabel));
  const sum=el('div','pw-luna-task-summary');for(const line of v.summary)sum.append(el('p','',line));
  const acc=el('ol','pw-luna-task-acceptance');for(const a of v.acceptance)acc.append(el('li','',a));
  panel.append(sum,el('p','pw-section-hint','Κριτήρια αποδοχής'),acc,el('p','pw-section-hint pw-luna-task-scope',v.scope),el('p','pw-luna-task-guard',v.guard));
  const label=el('label','pw-luna-task-confirm');const cb=el('input');cb.type='checkbox';cb.dataset.lunaTaskCheck='';
  label.append(cb,doc.createTextNode(' Το είδα και επιβεβαιώνω τη δημιουργία αυτής της εργασίας.'));
  const ok=btn('Επιβεβαίωση δημιουργίας',()=>void createTask(f,v.digest,ok,panel),'pw-btn-primary');ok.disabled=true;ok.dataset.lunaTaskConfirm='';
  cb.addEventListener('change',()=>{ok.disabled=!cb.checked});
  const cancel=btn('Άκυρο',()=>{panel.remove();if(same())status.textContent='Δεν δημιουργήθηκε εργασία.'});cancel.dataset.lunaTaskCancel='';
  const row=el('div','pw-luna-actions');row.append(ok,cancel);panel.append(label,row);
  status.textContent='Έλεγξε την προεπισκόπηση και επιβεβαίωσε ρητά.';
 }
 async function createTask(f,digest,button,panel){
  if(!same()||busy||!button.isConnected)return;busy=true;button.disabled=true;status.textContent='Δημιουργία εργασίας…';
  let r=null;try{r=await ui.lunaCreateTask(owner,f.id,digest)}catch(_){r=null}
  busy=false;if(!same())return;
  const v=taskCreateModel(r);
  if(v.state==='error'){panel.dataset.state='error';panel.replaceChildren(el('p','pw-empty',v.label));status.textContent=v.label;return}
  if(v.state==='uncertain'){
   // Settle it with an exact database lookup for this finding BEFORE offering anything else (load()
   // does that for every uncertain finding). A second create could not duplicate anyway: the
   // database dedupes under the finding's row lock.
   panel.dataset.state='uncertain';panel.replaceChildren(el('p','pw-empty',v.label));status.textContent=v.label;
   uncertain.add(f.id);
   await load();if(!same())return;
   status.textContent=uncertain.has(f.id)?RECONCILE.unknown:tasks.has(f.id)?RECONCILE.created:RECONCILE.not_created;
   return;
  }
  await load();if(same())status.textContent=v.label;
 }
 async function triage(f,next,button){
  if(!same()||busy)return;busy=true;button.disabled=true;status.textContent='Αποθήκευση…';
  try{await ui.lunaSetFindingStatus(owner,f.id,next);if(same())status.textContent='Η κατάσταση άλλαξε σε «'+STATUS[next]+'».'}
  catch(_){if(same())status.textContent='Η αλλαγή δεν επιβεβαιώθηκε. Ανανέωσε την προβολή.'}
  finally{busy=false;if(same())void load()}
 }
 // L9: the verification chain of a finding with a Developer task, and the owner's PR verification.
 async function paintChain(f,box){
  if(typeof ui.lunaFindingChain!=='function')return;
  box.querySelector('.pw-luna-chain-body')?.remove();
  const body=el('div','pw-luna-chain-body');box.append(body);body.append(el('p','pw-section-hint','Φόρτωση…'));
  let c=null;try{c=await ui.lunaFindingChain(owner,f.id)}catch(_){c=null}
  if(!same()||!body.isConnected)return;
  const v=chainModel(c,f.id);body.replaceChildren();body.dataset.state=v.state;
  if(v.state!=='ok'){body.append(el('p','pw-empty',v.label));return}
  body.append(el('p','pw-section-hint','Ένα πράσινο CI ή μια ολοκληρωμένη εργασία δεν κλείνουν το εύρημα. Το κλείνει μόνο νεότερο έμπιστο report της Luna που έλεγξε επιτυχώς το ίδιο πρόβλημα με πλήρη κάλυψη.'));
  if(v.regressed){const r=el('p','pw-luna-chain-regressed');r.dataset.lunaChainRegressed='';r.append(chip('fail','Επανεμφανίστηκε'),doc.createTextNode(' Το πρόβλημα ξαναφάνηκε αφού το είχε κλείσει έμπιστο report.'));body.append(r)}
  const ol=el('ol','pw-luna-chain-steps');
  for(const s of v.steps){const li=el('li','');li.dataset.step=s.key;li.dataset.done=String(s.done);li.append(chip(s.done?'ok':'none',s.done?'✓':'—'),doc.createTextNode(' '+s.label));ol.append(li)}
  body.append(ol);
  if(v.latest){const l=el('p','pw-luna-chain-latest');l.dataset.stage=v.latest.stage;
   l.append(chip(v.latest.tone,'PR #'+v.latest.prNumber),doc.createTextNode(' '+v.latest.label+' — '+v.latest.reason+' · '+when(v.latest.at)));body.append(l)}
  if(v.history.length>1||v.refusals.length){const h=el('details','pw-dave-details');h.append(el('summary','','Ιστορικό επαληθεύσεων · '+v.history.length));
   for(const x of v.history)h.append(el('div','pw-luna-line',when(x.at)+' · PR #'+x.prNumber+' · '+x.label));
   for(const x of v.refusals)h.append(el('div','pw-luna-line',when(x.at)+' · Απορρίφθηκε κλείσιμο: '+x.label));
   body.append(h)}
  if(typeof ui.lunaVerifyFix==='function'&&f.repo==='concerts'){
   const row=el('div','pw-luna-actions');const input=el('input','pw-luna-pr-input');input.type='number';input.min='1';input.inputMode='numeric';
   input.placeholder='Αριθμός PR';input.setAttribute('aria-label','Αριθμός PR');input.dataset.lunaPr='';
   const go=btn('Επαλήθευση',()=>void verifyFix(f,input,go,box));go.dataset.lunaVerify='';
   row.append(input,go);body.append(row);
  }
 }
 async function verifyFix(f,input,button,box){
  const n=Number(input.value);
  if(!Number.isSafeInteger(n)||n<1){status.textContent='Γράψε τον αριθμό του PR.';return}
  if(!same()||busy)return;busy=true;button.disabled=true;status.textContent='Επαλήθευση PR #'+n+'…';
  let r=null;try{r=await ui.lunaVerifyFix(owner,f.id,n)}catch(_){r=null}
  busy=false;if(!same())return;button.disabled=false;
  const v=verifyModel(r);status.textContent=v.label;
  await paintChain(f,box);if(same())status.textContent=v.label;
 }
 function chainBox(f){
  const d=el('details','pw-dave-details pw-luna-chain');d.dataset.lunaChain='';d.append(el('summary','','Επαλήθευση διόρθωσης'));
  d.addEventListener('toggle',()=>{if(d.open)void paintChain(f,d)});return d;
 }
 function findingCard(f,withActions){
  const x=el('article','pw-dave-point pw-luna-finding');x.dataset.status=f.status;x.dataset.severity=f.state;
  const head=el('div','pw-luna-app-head');head.append(el('h4','',f.label),chip(f.status==='resolved'?'ok':f.state,f.status==='resolved'?STATUS.resolved:SEVERITY[f.state]));x.append(head);
  const st=el('span','pw-luna-status',STATUS[f.status]||f.status);st.dataset.status=f.status;
  const meta=el('p','pw-section-hint');meta.append(st,doc.createTextNode(' · '+(KINDS[f.kind]||f.kind)+' · Αιτία: '+reasonLabel(f.reason)+(f.is_current_cause?'':' (παλαιότερη αιτία)')));x.append(meta);
  x.append(el('p','pw-section-hint','Πρώτη φορά '+when(f.first_seen_at)+' · Τελευταία '+when(f.last_seen_at)+' · Εμφανίσεις '+f.occurrences+(f.resolved_at?' · Λύθηκε '+when(f.resolved_at):'')));
  if(withActions){
   const ev=el('details','pw-dave-details');ev.append(el('summary','','Τεκμήρια'));
   const lines=f.evidence?evidenceLines(f.evidence):[];
   if(!lines.length)ev.append(el('p','pw-empty',f.evidence?'Χωρίς επιπλέον τεκμήρια.':'Τα τεκμήρια δεν είναι σε αυτή την προβολή.'));
   else{const dl=el('dl','pw-luna-evidence');for(const [k,v] of lines)dl.append(el('dt','',k),el('dd','',v));ev.append(dl)}
   x.append(ev);
   const acts=el('div','pw-luna-actions');
   for(const [s,l] of [['acknowledged','Το είδα'],['in_progress','Σε εξέλιξη']])if(f.status!==s){const b=btn(l,()=>void triage(f,s,b));acts.append(b)}
   // L8: one Developer task per verified, active Listening Mirror finding (preview, then explicit confirmation)
   if(typeof ui.lunaTaskPreview==='function'&&typeof ui.lunaCreateTask==='function'){
    const offer=uncertain.has(f.id)?{state:'uncertain'}:taskOffer(f,tasks.get(f.id));
    if(offer.state==='uncertain'){const t=el('p','pw-section-hint pw-luna-task',RECONCILE.unknown);t.dataset.task='uncertain';x.append(t)}
    else if(offer.state==='exists'){const t=el('p','pw-luna-task',offer.label);t.dataset.task=offer.task.status;x.append(t)}
    else if(offer.state==='monitor_only'){const t=el('p','pw-section-hint pw-luna-task',offer.label);t.dataset.task='monitor_only';x.append(t)}
    else if(offer.state==='offer'){const b=btn('Δημιουργία εργασίας',()=>void previewTask(f,x,b));b.dataset.lunaTask='';acts.append(b)}
   }
   x.append(acts);
  }
  if(tasks.has(f.id)&&typeof ui.lunaFindingChain==='function')x.append(chainBox(f));
  return x;
 }
 function paintFindings(m){
  const b=card('Ανοιχτά προβλήματα εφαρμογής και δεδομένων','Μόνο ό,τι επιβεβαίωσε επαληθευμένο report. «Λύθηκε» και «Επανεμφανίστηκε» τα ορίζουν μόνο τα reports.');
  if(m.incomplete.findings)b.append(el('p','pw-empty',m.failed.includes('findings')?'Τα προβλήματα δεν φορτώθηκαν. Δεν σημαίνει ότι δεν υπάρχουν.':'Φορτώθηκε μόνο μέρος των προβλημάτων.'));
  else if(!m.problems.length)b.append(el('p','pw-empty','Δεν υπάρχουν ανοιχτά προβλήματα στα επαληθευμένα reports.'));
  for(const s of STATUS_ORDER){
   const list=m.byStatus[s];if(!list.length)continue;
   const g=el('div','pw-luna-group');g.dataset.status=s;g.append(el('h4','pw-luna-group-title',STATUS[s]+' · '+list.length));
   for(const f of list)g.append(findingCard(f,true));b.append(g);
  }
  if(m.resolved.length){const d=el('details','pw-dave-details pw-luna-group');d.dataset.status='resolved';d.append(el('summary','',STATUS.resolved+' πρόσφατα · '+m.resolved.length));
   for(const f of m.resolved)d.append(findingCard(f,false));b.append(d)}
 }
 function paintLimitations(m){
  const b=card('Περιορισμοί του Inspector','Δεν είναι προβλήματα της εφαρμογής ούτε επιτυχίες: ό,τι δεν μπόρεσε να ελεγχθεί ή να επιβεβαιωθεί.');
  b.classList.add('pw-luna-limits');
  if(!m.limitations.length){b.append(el('p','pw-empty',m.current.app_inspection||m.current.data_health?'Κανένας περιορισμός στα τρέχοντα reports.':'Δεν υπάρχουν ακόμη reports.'));return}
  const list=el('div','pw-luna-list');
  for(const c of m.limitations.slice(0,60)){
   const r=el('div','pw-luna-line');
   const why=[reasonLabel(c.reason),c.why&&c.why!==c.reason?reasonLabel(c.why):'',c.finding_use_reason?USE_REASONS[c.finding_use_reason]:''].filter(Boolean);
   r.append(chip(c.tone),el('span','',c.label+' — '+[...new Set(why)].join(' · ')));list.append(r)}
  if(m.limitations.length>60)list.append(el('p','pw-section-hint','και '+(m.limitations.length-60)+' ακόμη.'));
  b.append(list);
 }
 function paintCoverage(m){
  const b=card('Friends coverage','Ιστορικό από τα reports Data Health · γεγονότα, χώρες και δημοσιευμένοι έλεγχοι.');
  if(!m.snapshots.length){b.append(el('p','pw-empty','Δεν υπάρχει ακόμη ιστορικό κάλυψης.'));return}
  if(m.coverageNow)b.append(el('p','',(m.coverageNow.state==='ok'?'Τώρα: ':'Προσοχή: ')+reasonLabel(m.coverageNow.reason)));
  const max=Math.max(1,...m.snapshots.map(s=>Math.max(s.events,s.baseline_events)));
  const chart=el('div','pw-luna-bars');chart.setAttribute('role','img');
  chart.setAttribute('aria-label','Γεγονότα Friends ανά report, '+m.snapshots.length+' σημεία');
  for(const s of m.snapshots.slice(-30)){const bar=el('span','pw-luna-bar');bar.dataset.history=s.history;bar.style.height=Math.max(2,s.events/max*100)+'%';bar.title=when(s.generated_at)+' · '+s.events+' γεγονότα';chart.append(bar)}
  b.append(chart);
  const list=el('div','pw-luna-list');
  for(const s of m.snapshots.slice(-10).reverse()){const r=el('div','pw-luna-line');
   r.append(chip(s.history==='dropped'?'warning':s.history==='not_tested'?'none':'ok',SNAP[s.history]||s.history),
    el('span','',when(s.generated_at)+' · '+s.events+' γεγονότα (βάση '+s.baseline_events+') · '+s.countries+' χώρες, '+s.countries_without_events+' χωρίς γεγονότα · '+s.audit_published+' δημοσιευμένοι έλεγχοι'));list.append(r)}
  b.append(list);
 }
 function paintHistory(m){
  const b=card('Ιστορικό','Επιθεωρήσεις και αλλαγές κατάστασης προβλημάτων.');
  const ins=el('details','pw-dave-details');ins.open=true;ins.append(el('summary','','Επιθεωρήσεις · '+m.inspections.length));
  for(const i of m.inspections){const r=el('div','pw-luna-line');r.dataset.kind=i.kind;
   const sum=Object.entries(obj(i.summary)).filter(([,n])=>n>0).map(([k,n])=>human(k)+' '+n).join(', ');
   r.append(chip(i.applied?'ok':'none',i.applied?'Εφαρμόστηκε':'Ιστορικό'),el('span','',when(i.generated_at)+' · '+(KINDS[i.kind]||i.kind)+' · run '+i.run_id+'#'+i.run_attempt+(sum?' · '+sum:'')+(i.applied?'':' · παλαιότερο από το τρέχον')));ins.append(r)}
  if(!m.inspections.length)ins.append(el('p','pw-empty','Καμία επιθεώρηση.'));
  const tr=el('details','pw-dave-details');tr.append(el('summary','','Μεταβάσεις προβλημάτων · '+m.transitions.length));
  for(const t of m.transitions){const r=el('div','pw-luna-line');const to=el('span','pw-luna-status',STATUS[t.to_status]||t.to_status);to.dataset.status=t.to_status;
   r.append(to,el('span','',when(t.observed_at)+' · '+t.label+' · '+(t.from_status?(STATUS[t.from_status]||t.from_status)+' → ':'Νέο → ')+(STATUS[t.to_status]||t.to_status)+' · '+(t.cause==='owner'?'από εσένα':'από report')+' · '+reasonLabel(t.reason)));tr.append(r)}
  if(!m.transitions.length)tr.append(el('p','pw-empty','Καμία μετάβαση.'));
  b.append(ins,tr);
  if(m.causes.length){const cc=el('details','pw-dave-details');cc.append(el('summary','','Αλλαγές αιτίας · '+m.causes.length));
   for(const c of m.causes)cc.append(el('div','pw-luna-line',when(c.observed_at)+' · '+checkLabel(c.check_id)+' · '+reasonLabel(c.from_reason)+' → '+reasonLabel(c.to_reason)));b.append(cc)}
 }
 let killArmed=false;
 async function control(action,button){
  if(!same()||busy||typeof ui.lunaMonitorControl!=='function')return;busy=true;button.disabled=true;status.textContent='Αποθήκευση…';
  try{await ui.lunaMonitorControl(owner,action);if(same())status.textContent=action==='kill'?'Η παρακολούθηση σταμάτησε (kill switch).':action==='pause'?'Οι ειδοποιήσεις μπήκαν σε παύση.':'Οι ειδοποιήσεις συνεχίζουν.'}
  catch(_){if(same())status.textContent='Η αλλαγή δεν επιβεβαιώθηκε. Ανανέωσε την προβολή.'}
  finally{busy=false;killArmed=false;if(same())void load()}
 }
 function paintMonitor(raw){
  const v=monitorModel(raw);
  const b=card('Παρακολούθηση · μηνύματα προς τον Matt','Νέα, επιδεινωμένα, λυμένα και επανεμφανιζόμενα προβλήματα · έως 3 μηνύματα την ημέρα στη συνομιλία του Matt (όχι push στο κινητό) · σιγή 22:00–08:00 (Άμστερνταμ) · χωρίς ανάθεση εργασιών.');
  b.classList.add('pw-luna-monitor');b.dataset.mode=v.state==='ok'?v.mode:'unavailable';
  const scope=el('p','pw-section-hint','Δεν είναι αυτόνομη επιθεώρηση: διαβάζει μόνο τα υπάρχοντα reports της Luna. Τα L2/L3 workflows και ο συγχρονισμός τρέχουν χειροκίνητα, εκτός αν είναι ενεργοί οι αυτόματοι έλεγχοι. Αν ένα από τα τρέχοντα reports είναι παλιότερο από 48 ώρες ή ανεπιβεβαίωτο, δεν κρίνει τίποτα.');
  scope.dataset.lunaMonitorScope='';b.append(scope);
  if(v.state!=='ok'){b.append(el('p','pw-empty','Η παρακολούθηση δεν είναι εγκατεστημένη ή δεν φορτώθηκε. Δεν εμφανίζεται καμία κατάσταση.'));return}
  const head=el('div','pw-luna-actions');
  head.append(chip(v.mode==='live'?'ok':v.mode==='killed'?'fail':v.mode==='dry_run'?'limit':'none',v.mode==='killed'?'Kill switch ενεργό':MON_MODE[v.mode]));
  if(v.paused)head.append(chip('warning','Σε παύση'));
  b.append(head);
  if(v.lastOutcome==='stale_reports'){const w=el('p','pw-section-hint','Τελευταία εκτέλεση: τα reports ήταν παλιά ή ανεπιβεβαίωτα — καμία κρίση. Χρειάζεται νέα εκτέλεση L2/L3 και συγχρονισμός.');w.dataset.lunaMonitorStale='';b.append(w)}
  if(v.mode==='dry_run'){
   const allNew=v.newReports.every(r=>r.ok);
   b.append(el('p','pw-section-hint',v.dryRunComplete?(allNew?'Το dry run των 7 ημερών ολοκληρώθηκε. Η ενεργοποίηση χρειάζεται ξεχωριστή έγκριση.':
    'Οι 7 ημέρες πέρασαν, αλλά το dry run δεν είναι ακόμη έγκυρο: λείπουν νέα επαληθευμένα reports.'):
    'Dry run έως '+when(v.dryRunUntil)+' · απομένουν '+v.daysLeft+' ημέρες. Καταγράφεται τι θα στελνόταν· κανένα μήνυμα στον Matt.'));
   const req=el('div','pw-luna-list');req.dataset.lunaMonitorReports='';
   req.append(el('p','pw-section-hint','Έγκυρο dry run = νέα επαληθευμένα reports που ελέγχθηκαν (όχι τα ίδια παλιά):'));
   for(const r of v.newReports){const x=el('div','pw-luna-line');x.dataset.kind=r.kind;x.append(chip(r.ok?'ok':'limit',r.ok?'OK':'Λείπουν'),
    el('span','',' '+r.label+' · '+r.reports+' reports σε '+r.days+'/'+r.needed+' ημέρες'));req.append(x)}
   b.append(req);
  }
  if(v.mode==='off')b.append(el('p','pw-section-hint','Ανενεργή. Η δοκιμαστική λειτουργία ξεκινά μόνο με ξεχωριστή έγκριση.'));
  const stats=el('div','pw-dave-stats');
  for(const [n,l] of [[v.today+'/'+v.limit,'Σήμερα'],[v.pending,'Σε αναμονή'],[v.notifications.length,'Πρόσφατες']]){const x=el('div','pw-dave-stat');x.append(el('strong','',String(n)),el('span','',l));stats.append(x)}
  b.append(stats);
  if(v.unproven){const u=el('p','pw-section-hint',v.unproven+' σε αναμονή χωρίς πλήρη τεκμήρια — θα σημειωθούν ως μη τεκμηριωμένα.');u.dataset.lunaMonitorUnproven='';b.append(u)}
  const acts=el('div','pw-luna-actions');
  if(v.mode!=='killed'){
   const p=btn(v.paused?'Συνέχεια ειδοποιήσεων':'Παύση ειδοποιήσεων',()=>void control(v.paused?'resume':'pause',p));p.dataset.lunaMonitor=v.paused?'resume':'pause';acts.append(p);
   const k=btn('Kill switch',()=>{if(!killArmed){killArmed=true;k.textContent='Πάτα ξανά για διακοπή';return}void control('kill',k)});k.dataset.lunaMonitor='kill';acts.append(k);
  }
  b.append(acts);
  const notes=el('details','pw-dave-details');notes.append(el('summary','','Πρόσφατες ειδοποιήσεις · '+v.notifications.length));
  if(!v.notifications.length)notes.append(el('p','pw-empty','Καμία ακόμη.'));
  for(const n of v.notifications){const x=el('div','pw-luna-note');x.dataset.mode=n.mode;
   x.append(chip(n.mode==='live'?'ok':'limit',n.mode==='live'?'Στη συνομιλία του Matt':'Θα στελνόταν (dry run)'),el('span','pw-section-hint',' '+when(n.created_at)),el('p','pw-luna-note-text',n.text));notes.append(x)}
  const runs=el('details','pw-dave-details');runs.append(el('summary','','Εκτελέσεις · '+v.runs.length));
  for(const r of v.runs)runs.append(el('div','pw-luna-line',when(r.started_at)+' · '+(MON_OUTCOME[r.outcome]||r.outcome)+(r.detected?' · αλλαγές '+r.detected:'')+(r.held?' · σε αναμονή '+r.held:'')));
  b.append(notes,runs);
 }
 let pipeKillArmed=false;
 async function pipelineKill(button){
  if(!same()||busy||typeof ui.lunaPipelineControl!=='function')return;busy=true;button.disabled=true;status.textContent='Αποθήκευση…';
  try{await ui.lunaPipelineControl(owner,'kill');if(same())status.textContent=EMERGENCY.done}
  catch(_){if(same())status.textContent='Η αλλαγή δεν επιβεβαιώθηκε. Ανανέωσε την προβολή.'}
  finally{busy=false;pipeKillArmed=false;if(same())void load()}
 }
 function paintPipeline(raw){
  if(raw===undefined)return;
  const v=pipelineModel(raw);
  const b=card('Αυτόματοι έλεγχοι','Καθημερινό L2 (05:17 UTC) και L3 (05:47 UTC) στο GitHub και αυτόματος συγχρονισμός από τις 06:07 UTC · μόνο αναφορές, χωρίς AI και χωρίς ανάθεση εργασιών.');
  b.classList.add('pw-luna-pipeline');b.dataset.mode=v.state==='ok'?v.mode:'unavailable';
  if(v.state!=='ok'){b.append(el('p','pw-empty','Οι αυτόματοι έλεγχοι δεν είναι εγκατεστημένοι ή δεν φορτώθηκαν. Δεν εμφανίζεται καμία κατάσταση.'));return}
  const head=el('div','pw-luna-actions');
  head.append(chip(v.mode==='on'?'ok':v.mode==='killed'?'fail':'none',v.mode==='on'?'Ενεργοί':v.mode==='killed'?'Διακοπή έκτακτης ανάγκης ενεργή':'Ανενεργοί'));
  if(v.today)head.append(chip(v.today.state==='done'?'ok':v.today.state==='waiting'?'limit':'warning','Σήμερα: '+(PIPE_DAY[v.today.state]||v.today.state)));
  b.append(head);
  const list=el('div','pw-luna-list');list.dataset.lunaPipelineLast='';
  for(const l of v.last){const r=el('div','pw-luna-line');r.dataset.kind=l.kind;
   r.append(chip(l.at?'ok':'none',l.at?'OK':'—'),el('span','',' Τελευταίος επιτυχημένος αυτόματος έλεγχος · '+l.label+': '+(l.at?when(l.at)+' · run '+l.runId:'κανένας ακόμη')));list.append(r)}
  b.append(list);
  const nx=el('p','pw-section-hint');nx.dataset.lunaPipelineNext='';
  nx.textContent=v.mode==='on'?'Επόμενη προγραμματισμένη εκτέλεση: '+v.next.map(n=>n.label+' '+when(n.at)).join(' · ')+' (ώρα Άμστερνταμ). Το GitHub μπορεί να τις ξεκινήσει με καθυστέρηση.':
   'Επόμενη προγραμματισμένη εκτέλεση: — (ανενεργό). Η ενεργοποίηση γίνεται μόνο με ξεχωριστή έγκριση.';
  b.append(nx);
  const dl=el('div','pw-luna-list');dl.dataset.lunaPipelineDelays='';
  if(v.mode==='on'&&!v.delays.length)dl.append(el('p','pw-section-hint','Καμία καθυστέρηση.'));
  for(const d of v.delays){const r=el('div','pw-luna-line');r.dataset.delay=d.code;r.append(chip(d.tone),el('span','',' '+d.text));dl.append(r)}
  b.append(dl);
  if(v.mode!=='killed'){const box=el('div','pw-luna-emergency'),acts=el('div','pw-luna-actions');
   const warn=el('p','pw-luna-emergency-warning',EMERGENCY.warning);warn.dataset.lunaPipelineWarning='';
   const k=btn(EMERGENCY.label,()=>{if(!pipeKillArmed){pipeKillArmed=true;k.textContent=EMERGENCY.confirm;warn.textContent=EMERGENCY.armed;return}void pipelineKill(k)},'pw-btn-secondary pw-luna-danger');
   k.dataset.lunaPipeline='kill';k.setAttribute('aria-describedby','pw-luna-emergency-warning');warn.id='pw-luna-emergency-warning';acts.append(k);box.append(warn,acts);b.append(box)}
  const hist=el('details','pw-dave-details');hist.append(el('summary','','Τελευταίες ημέρες · '+v.days.length));
  if(!v.days.length)hist.append(el('p','pw-empty','Καμία ακόμη.'));
  const kindText=(k,u)=>(PIPE_KIND[k]||k)+(k==='stored'?(u===true?' · χρησιμοποιήσιμο':' · όχι χρησιμοποιήσιμο'):'');
  for(const d of v.days)hist.append(el('div','pw-luna-line',d.day+' · '+(PIPE_DAY[d.state]||d.state)+' · προσπάθειες '+d.attempts+' · L2: '+kindText(d.data_health,d.data_health_usable)+
   ' · L3: '+kindText(d.app_inspection,d.app_inspection_usable)+(d.error?' · '+(PIPE_ERR[d.error]||d.error):'')));
  b.append(hist);
 }
 function paint(data,mon,pipe){
  out.replaceChildren();
  if(data===null){out.append(el('p','pw-empty','Τα δεδομένα της Luna δεν φορτώθηκαν. Δεν εμφανίζεται καμία κατάσταση.'));paintPipeline(pipe);paintMonitor(mon);return}
  const m=model(data);last=m;
  if(m.empty){paintEmpty();paintPipeline(pipe);paintMonitor(mon);return}
  paintApps(m);paintFindings(m);paintPipeline(pipe);paintMonitor(mon);paintTabs(m);paintAreas(m);paintLimitations(m);paintCoverage(m);paintHistory(m);
 }
 async function load(){
  if(!same())return;const mine=++generation;status.textContent='Φόρτωση…';reload.disabled=true;
  const safe=fn=>Promise.resolve().then(fn).catch(()=>null);
  const [data,mon,pipe,links]=await Promise.all([safe(()=>ui.lunaHealth()),safe(()=>typeof ui.lunaMonitor==='function'?ui.lunaMonitor():null),
   typeof ui.lunaPipeline==='function'?safe(()=>ui.lunaPipeline()):undefined,
   typeof ui.lunaFindingTasks==='function'?safe(()=>ui.lunaFindingTasks()):null]);
  // An older load never overwrites a newer one (or a newer owner's view).
  // Every uncertain create is settled ONLY by an exact lookup for its finding (never by the bounded list).
  const exact=await Promise.all([...uncertain].map(id=>safe(()=>typeof ui.lunaFindingTaskFor==='function'?ui.lunaFindingTaskFor(id):null).then(r=>[id,r])));
  if(!same()||mine!==generation)return false;reload.disabled=false;tasks=tasksByFinding(links);
  for(const [id,r] of exact){const c=reconcileModel(r,id);
   if(c.state==='created'){uncertain.delete(id);tasks.set(id,c.task)}else if(c.state==='not_created'){uncertain.delete(id);tasks.delete(id)}}
  paint(data,mon,pipe);
  status.textContent=data===null?'Η φόρτωση απέτυχε.':data.failed?.length?'Ενημερώθηκε με κενά: '+data.failed.join(', ')+'.':'Ενημερώθηκε '+when(new Date().toISOString())+'.';
  return true;
 }
 async function sync(){
  if(!same()||busy||cooldownLeft()>0)return;
  busy=true;lastSync=Date.now();try{host.ownerDocument.defaultView.localStorage.setItem(SYNC_KEY,String(lastSync))}catch(_){}
  paintSync();status.textContent='Συγχρονισμός…';
  let r=null;try{r=await ui.lunaSync(owner)}catch(_){r=null}
  busy=false;if(!same())return;paintSync();
  const msg=syncSummary(r),lines=syncDetails(r);
  syncLog.replaceChildren();syncLog.hidden=!lines.length;
  for(const l of lines){const row=el('div','pw-luna-line');row.dataset.syncState=l.state;row.append(chip(l.tone,SYNC_SHORT[l.state]||l.state),el('span','',l.text));syncLog.append(row)}
  if(r?.state==='done')await load();
  if(same())status.textContent=msg;
 }
 paintSync();void load();
 return Object.freeze({reload:()=>load(),model:()=>last});
}
return Object.freeze({APPS,VIEWS,TONES,GAPS,currentInspection,parseCheckId,checkLabel,tone,model,verifiedVersion,versionNow,evidenceLines,syncSummary,syncDetails,monitorModel,pipelineModel,taskOffer,tasksByFinding,taskPreviewModel,taskCreateModel,reconcileModel,chainModel,verifyModel,STAGES,ATTRIBUTION,EMERGENCY,when,mount});
});
