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
const ICON={songwriting:'♫','suno-prompting':'〰','investigation-diagnosis':'⌕','developer-task-planning':'☰','product-improvement':'✧'};
const SURFACE={chat:'συνομιλία',delegation:'μέσω Matt','thursday-song':'τραγούδι Πέμπτης','daily-idea':'ιδέα ημέρας','weekly-shop':'εβδομαδιαίο shop',
 'task-planning':'σχεδιασμός εργασίας',investigation:'διερεύνηση'};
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
// ---------- V2: skill evolution (collection progress, exclusions, history) ----------
const OUTCOME={insufficient_evidence:'Συλλογή στοιχείων: δεν αρκούν ακόμα',no_change_needed:'Δεν χρειάζεται αλλαγή',
 unknown_attribution:'Άγνωστη αιτία',candidate:'Υποψήφιο για μελέτη (όχι πρόταση)',
 undetermined:'Χωρίς συμπέρασμα: ελλιπή δεδομένα'};
const WHY={shared_with_other_skills:'το ίδιο πρόβλημα μπορεί να το εξηγεί και άλλη skill',not_explained_by_skill:'ο λόγος δεν αφορά αυτή τη skill',
 other_only:'μόνο «άλλο» ως λόγος',no_reason:'χωρίς λόγο',possible_owner_preference:'μάλλον θέμα προτίμησης (ύφος), όχι αδυναμία της skill',
 possible_missing_knowledge:'μάλλον λείπει γνώση του έργου (π.χ. προηγούμενες ιδέες), όχι αδυναμία της skill',
 briefs_unknown:'δεν είναι γνωστό αν ήταν διαφορετικά αιτήματα',too_few_distinct_briefs:'λίγα διαφορετικά αιτήματα',scattered_reasons:'διάσπαρτοι λόγοι',
 not_active_version:'παλιότερη έκδοση',active_version_unknown:'άγνωστη η ενεργή έκδοση',active_since_unknown:'ενεργή έκδοση, αλλά δεν είναι γνωστό από πότε τρέχει',active_less_than_7_days:'η έκδοση τρέχει λιγότερο από 7 ημέρες',
 data_incomplete:'ελλιπή δεδομένα'};
const EXCLUDED={failed:'απέτυχαν',stale:'κόλλησαν',running:'δεν τελείωσαν',engineOff:'χωρίς skills engine',legacyFallback:'με legacy fallback',
 legacySkill:'skill όχι από το SKILL.md',resultNotLinked:'χωρίς συνδεδεμένο αποτέλεσμα',usageMismatch:'ασυμφωνία κόστους',usageIncomplete:'κόστος μη καταγεγραμμένο',
 noRequestKey:'χωρίς κλειδί αιτήματος',unknownModel:'άγνωστο μοντέλο',mixedModels:'πολλά μοντέλα',modelMismatch:'άλλο μοντέλο από αυτό που ζητήθηκε',
 unknownVersion:'άγνωστη έκδοση',privateDirector:'ιδιωτικός Director',evaluationRun:'εκτέλεση αξιολόγησης',badRow:'μη έγκυρη εγγραφή',
 // L17 (Luna): never Luna evidence
 notLuna:'όχι της Luna',mattSummary:'σύνοψη του Matt (όχι η αναφορά της Luna)',intermediateTurn:'ενδιάμεσο βήμα διερεύνησης',unknownTurn:'άγνωστο είδος αποτελέσματος',
 noSkillSurface:'συνομιλία χωρίς skill',ambiguousResultLink:'αμφίσημη σύνδεση αποτελέσματος',operationalFailure:'τεχνική αποτυχία',notLunaFailure:'αποτυχία άλλου (Developer, tests, budget)',
 noLunaSkill:'χωρίς skill της Luna'};
const SINCE={evolution_history:'από το ιστορικό εξέλιξης',first_observed_run:'τουλάχιστον από την πρώτη καταγεγραμμένη εκτέλεσή της',
 history_mismatch:'άγνωστο: το ιστορικό δεν συμφωνεί με την ενεργή έκδοση',runs_incomplete:'άγνωστο: ελλιπή δεδομένα',
 history_unavailable:'άγνωστο: το ιστορικό δεν διαβάστηκε',unknown:'άγνωστο: καμία εκτέλεση ακόμα',not_from_skill_file:'άγνωστο: δεν φορτώθηκε από το SKILL.md'};
const EVENT={baseline:'Αρχική έκδοση',proposed:'Πρόταση',approved:'Εγκρίθηκε',rejected:'Απορρίφθηκε',evaluated:'Αξιολογήθηκε',
 deployed:'Σε πραγματική χρήση (πρώτη εκτέλεση)',loaded:'Φορτώθηκε στον server (όχι ακόμα απόδειξη χρήσης)',rolled_back:'Επιστροφή (rollback)',no_change_needed:'Δεν χρειάστηκε αλλαγή',
 reclassified:'Άλλαξε κατηγορία',withdrawn:'Αποσύρθηκε',ab_requested:'Ζητήθηκε σύγκριση A/B',ab_prepared:'Ετοιμάστηκε σύγκριση A/B',
 ab_cost_approved:'Εγκρίθηκε κόστος A/B',ab_cancelled:'Ακυρώθηκε σύγκριση A/B',public_text_approved:'Εγκρίθηκε δημόσιο κείμενο',
 public_text_changes_requested:'Αλλαγές σε δημόσιο κείμενο',public_text_revised:'Νέα έκδοση δημόσιου κειμένου',apply_approved:'Εγκρίθηκε η εφαρμογή',
 rollback_proposed:'Πρόταση επιστροφής (πιθανή χειροτέρευση)',rollback_approved:'Εγκρίθηκε επιστροφή',rollback_rejected:'Κρατήθηκε η νέα έκδοση (28 ημέρες αναμονή)',rollback_superseded:'Η πρόταση επιστροφής έληξε (η έκδοση άλλαξε)'};
// V2 PR 8: the new version against the previous one, on comparable data.
const MONITOR={collecting:'Συλλογή συγκρίσιμων στοιχείων',improved:'Βελτίωση',no_clear_change:'Καμία σαφής αλλαγή',regression:'Πιθανή χειροτέρευση',
 reason_unknown:'Άγνωστος ο στοχευμένος λόγος: κανένα συμπέρασμα'};
// Fail-closed: without the full history, runs or the targeted reason nothing is concluded (and nothing can be proposed).
const MONITOR_BLOCKED={history_incomplete:'Το ιστορικό εκδόσεων δεν είναι πλήρες: καμία σύγκριση, κανένα συμπέρασμα.',
 history_mismatch:'Το ιστορικό δεν ταιριάζει με την προηγούμενη έκδοση: καμία σύγκριση, κανένα συμπέρασμα.',
 runs_incomplete:'Δεν διαβάστηκαν όλες οι εκτελέσεις: καμία σύγκριση, κανένα συμπέρασμα.',
 reason_unknown:'Δεν βρέθηκε ο λόγος που στόχευε η αλλαγή: καμία σύγκριση, κανένα συμπέρασμα.'};
const sharePct=(n,d)=>Number.isSafeInteger(n)&&Number.isSafeInteger(d)&&d>0?n+' από '+d+' ('+Math.round(n*100/d)+'%)':DASH;
function monitorView(m){
 if(!m)return null;
 const title=m.current?.version&&m.previous?.version?'v'+m.current.version+' έναντι v'+m.previous.version:'νέα έναντι προηγούμενης';
 const blocked=m.state&&m.state!=='ok'?MONITOR_BLOCKED[m.state]||MONITOR_BLOCKED.history_incomplete:null;
 return {title,deployedAt:m.deployedAt||null,blocked,
  epoch:m.epochs?.previous?.from?'Νέα: μόνο από την πρώτη πραγματική χρήση της · προηγούμενη: μόνο στη δική της τελευταία περίοδο.':null,
  rows:blocked?[]:(m.comparisons||[]).map(c=>({key:c.model+' · '+(SURFACE[c.surface]||c.surface),state:c.state,status:MONITOR[c.state]||c.state,
   text:c.state==='collecting'?'Νέα: '+(c.current?fmt(c.current.independentRequests)+' αιτήματα, '+fmt(c.current.rated)+' αξιολογημένα':DASH)+
     ' · προηγούμενη: '+(c.previous?fmt(c.previous.independentRequests)+' αιτήματα, '+fmt(c.previous.rated)+' αξιολογημένα':DASH)+
     ' · χρειάζονται και στις δύο τουλάχιστον 20 αιτήματα και 10 αξιολογήσεις.':
    '«Θέλει δουλειά»: νέα '+sharePct(c.current.needsWork,c.current.rated)+' · προηγούμενη '+sharePct(c.previous.needsWork,c.previous.rated)+
    (c.reason?' · «'+(REASON[c.reason]||c.reason)+'» (αποδιδόμενο στο skill): νέα '+sharePct(c.current.reasonAttributed,c.current.rated)+' · προηγούμενη '+sharePct(c.previous.reasonAttributed,c.previous.rated):'')}))};
}
// The same labels as the feedback buttons (js/skill-feedback.js).
const REASON={ignored_brief:'Δεν ακολούθησε το brief',wrong_style:'Λάθος ύφος/ήχος',weak_lyrics:'Αδύναμοι στίχοι',
 incomplete_package:'Μη πλήρες πακέτο',too_long:'Πολύ μεγάλο',other:'Άλλο',
 // Luna's own reasons (the same as the database's Luna taxonomy)
 unclear_task:'Ασαφής εργασία',wrong_scope:'Λάθος εύρος',missed_problem:'Έχασε το πρόβλημα',unverified_claim:'Ανεπιβεβαίωτος ισχυρισμός',
 insufficient_evidence:'Ανεπαρκή τεκμήρια',repeated_idea:'Επαναλαμβανόμενη ιδέα',not_useful:'Δεν ήταν χρήσιμο'};
// L17: exception-based reporting for Luna (only what deserves attention; nothing is sent or proposed).
const LUNA_ITEM={possible_skill_weakness:'Πιθανή αδυναμία skill (μόνο ένδειξη, καμία πρόταση)',possible_owner_preference:'Μάλλον θέμα προτίμησής σου',
 possible_missing_knowledge:'Μάλλον λείπει γνώση του έργου',operational_failures:'Τεχνικές αποτυχίες (δεν μετράνε στη Luna)',
 not_luna_failures:'Αποτυχίες άλλων: Developer, tests, budget (δεν μετράνε στη Luna)',ambiguous_result_links:'Αμφίσημες συνδέσεις αποτελεσμάτων (εκτός)',
 validator_findings:'Ευρήματα αυτόματων ελέγχων (λεξικά, όχι απόδειξη αδυναμίας)'};
function lunaView(l){
 if(!l||typeof l!=='object')return null;
 const s=l.side||{},v=s.validator||{};
 return {collection:(l.collection||[]).map(c=>({title:title(c.skill),icon:ICON[c.skill]||'✦',
   text:c.best?fmt(c.best.independentRequests)+' από 20 αιτήματα · '+fmt(c.best.rated)+' από 10 δικές σου αξιολογήσεις · '+fmt(c.best.distinctWeeks)+' από 2 εβδομάδες'+
    ' ('+(SURFACE[c.best.surface]||c.best.surface)+')':'Καμία εκτέλεση που να μετράει ακόμα.',
   // Two separate columns, never added together: objective verified outcomes vs your explicit ratings.
   coverage:c.coverage?'Αντικειμενικά επαληθευμένα: '+fmt(c.coverage.objective?.checked)+' από '+fmt(c.coverage.eligible)+
    ' · Δικές σου αξιολογήσεις: '+fmt(c.coverage.subjective?.rated)+' από '+fmt(c.coverage.eligible)+
    ' (τα όρια μετρούν μόνο τις αξιολογήσεις σου)':null})),
  items:(l.report?.items||[]).map(x=>{const r=Array.isArray(x.reasons)?x.reasons:x.reason?[x.reason]:[];
   return (LUNA_ITEM[x.code]||x.code)+(x.skill?' · '+title(x.skill):'')+(r.length?' · «'+r.map(y=>REASON[y]||y).join('», «')+'»':'')+
    (num(x.count)!==null?' · '+fmt(x.count):'')+(num(x.runs)!==null?' · '+fmt(x.runs)+' εκτελέσεις':'')}),
  undetermined:l.report?.undetermined===true,
  side:'Δεν μετράνε ως αξιολόγηση: '+fmt(s.tentativeHints)+' ενδείξεις από τη συνομιλία · '+fmt(v.noViolationFound)+' έλεγχοι χωρίς εύρημα (δεν σημαίνει «σωστό») · '+
   fmt(v.fail)+' ευρήματα ελέγχων · '+fmt(s.summarySatisfactionExcluded)+' αξιολογήσεις συνόψεων του Matt.',
  skillsActive:l.skillsActive===true};
}
const PROGRESS=[['independentRequests','Ανεξάρτητα αιτήματα'],['rated','Με δική σου αξιολόγηση'],['ratedShare','Ποσοστό αξιολογημένων'],['weeks','Εβδομάδες με δεδομένα']];
// Partial data: counts are "at least"; a share is unknown (never a lower bound).
function progressText(key,p){
 if(!p)return DASH;
 if(p.unknown)return 'άγνωστο (ελλιπή δεδομένα)';
 if(key==='ratedShare')return fmt(p.rated)+' από '+fmt(p.of)+' (χρειάζεται τουλάχιστον '+Math.round(p.need*100)+'%)';
 return (p.lowerBound?'τουλάχιστον ':'')+fmt(p.have)+' από '+fmt(p.need);
}
function toEvolutionView(e){
 if(!e||typeof e!=='object')return {state:'error'};
 if(!e.enabled)return {state:e.reason==='private_excluded'?'private':e.reason==='luna_evolution_off'?'luna_off':'not_pilot'};
 const t=e.thresholds||{};
 const thresholds=['Τουλάχιστον '+fmt(t.minIndependentRequests)+' ανεξάρτητα αιτήματα',fmt(t.minRated)+' αξιολογήσεις σου',
  'τουλάχιστον '+Math.round((t.minRatedShare||0)*100)+'% αξιολογημένα',fmt(t.minWeeks)+' διαφορετικές εβδομάδες',
  'για επαναλαμβανόμενο πρόβλημα: '+fmt(t.minPatternRequests)+' αιτήματα και '+Math.round((t.minPatternShare||0)*100)+'% των αξιολογημένων, σε '+fmt(t.minPatternBriefs)+' διαφορετικά αιτήματα',
  'η έκδοση να τρέχει τουλάχιστον '+fmt(t.minActiveDays)+' ημέρες'];
 const excluded=Object.entries(e.excluded||{}).filter(([,n])=>num(n)>0).map(([k,n])=>({label:EXCLUDED[k]||k,count:fmt(n)}));
 const skills=(e.skills||[]).map(s=>{
  const since=s.active?.since||{};
  return {name:s.name,title:title(s.name),icon:ICON[s.name]||'✦',monitor:monitorView(s.monitoring),
   version:s.active?.version?'v'+s.active.version:DASH,sha:s.active?.contentSha256?String(s.active.contentSha256).slice(0,8):DASH,
   since:{date:since.at||null,label:SINCE[since.source]||SINCE.unknown,lowerBound:since.lowerBound===true},
   analyses:(s.analyses||[]).map(a=>({label:'v'+a.skill_version+' · '+String(a.content_sha256||'').slice(0,8)+' · '+a.model+' · '+(SURFACE[a.surface]||a.surface),
    // "Active" and "since when" are separate facts: an unknown date is not an old version.
    active:a.active===true,old:a.active===false,sinceUnknown:a.active===true&&a.activeSinceKnown===false,
    outcome:a.outcome,status:OUTCOME[a.outcome]||a.outcome,complete:a.dataComplete!==false,
    progress:PROGRESS.map(([k,label])=>({label,value:progressText(k,a.progress?.[k]),missing:(a.missing||[]).includes(k)})),
    why:(a.why||[]).map(w=>WHY[w]||w),reasons:(a.candidateReasons||[]).map(r=>REASON[r]||r),
    counts:(a.dataComplete===false?'τουλάχιστον ':'')+fmt(a.runs)+' εκτελέσεις · '+fmt(a.independentRequests)+' αιτήματα · '+fmt(a.useful)+' χρήσιμα · '+fmt(a.needsWork)+' θέλουν δουλειά'})),
   history:(s.history||[]).map(h=>({label:(EVENT[h.event]||h.event)+(h.version?' · v'+h.version:'')+(h.contentSha256?' · '+String(h.contentSha256).slice(0,8):'')+
    (h.previousVersion?' (από v'+h.previousVersion+')':'')+(h.prNumber?' · PR #'+h.prNumber:''),date:h.at||null}))};
 });
 const d=e.data||{};
 return {state:'ok',luna:lunaView(e.luna),thresholds,excluded,eligibleRuns:fmt(e.eligibleRuns),excludedRuns:fmt(e.excludedRuns),
  totalRuns:num(e.eligibleRuns)===null||num(e.excludedRuns)===null?DASH:fmt(e.eligibleRuns+e.excludedRuns),skills,
  complete:d.complete===true&&d.historyComplete===true,runsRead:fmt(d.runsRead)};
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
function evolutionSection(evo){
 if(!evo)return null;
 const box=el('section','pw-pp-card pw-pp-evo');
 box.append(el('strong','pw-pp-name','Εξέλιξη skills'),el('p','pw-pp-meta','Συνολικά, όχι ανά περίοδο. Μόνο ντετερμινιστική μέτρηση: καμία πρόταση, καμία AI κλήση, καμία αυτόματη αλλαγή.'));
 if(evo.error){box.append(el('p','pw-error','Δεν μπόρεσα να φορτώσω την εξέλιξη. Δοκίμασε ξανά σε λίγο.'));return box}
 if(!evo.data){box.append(el('p','pw-section-hint','Φορτώνω…'));return box}
 const v=toEvolutionView(evo.data);
 if(v.state==='private'){box.append(el('p','pw-section-hint','Ιδιωτικός Director: μένει εκτός της εξέλιξης skills.'));return box}
 if(v.state==='not_pilot'){box.append(el('p','pw-section-hint','Δεν συμμετέχει ακόμα. Ο Crow είναι ο μόνος pilot.'));return box}
 if(v.state==='luna_off'){box.append(el('p','pw-section-hint','Η εξέλιξη skills της Luna είναι κλειστή (OFF). Ανοίγει μόνο με δική σου έγκριση.'));return box}
 if(v.state!=='ok'){box.append(el('p','pw-error','Μη αναμενόμενη απάντηση.'));return box}
 if(v.luna){
  const l=el('div','pw-pp-evo-group pw-pp-luna');
  l.append(el('p','pw-pp-meta','Συλλογή στοιχείων: δεν χρειάζεται να αξιολογείς κάθε απάντηση· αρκούν 10 αξιολογήσεις και τουλάχιστον οι μισές από τα αιτήματα.'+
   (v.luna.skillsActive?'':' Οι skills της Luna είναι κλειστές: καμία υποψήφια αλλαγή.')));
  for(const c of v.luna.collection){l.append(el('p','pw-pp-meta',c.icon+' '+c.title+': '+c.text));if(c.coverage)l.append(el('p','pw-pp-meta',c.coverage))}
  const ex=el('div','pw-pp-luna-items');
  if(v.luna.undetermined)ex.append(el('p','pw-pp-meta','Χωρίς αναφορά: ελλιπή δεδομένα.'));
  else if(!v.luna.items.length)ex.append(el('p','pw-pp-meta','Τίποτα που να θέλει την προσοχή σου.'));
  for(const t of v.luna.items)ex.append(el('p','pw-pp-status',t));
  l.append(ex,el('p','pw-pp-meta',v.luna.side),el('p','pw-pp-meta','Καμία ειδοποίηση, καμία δημοσίευση, καμία αυτόματη πρόταση ή αλλαγή.'));
  box.append(l);
 }
 if(!v.complete)box.append(el('p','pw-pp-warn','Ελλιπή δεδομένα: διαβάστηκαν '+v.runsRead+' εκτελέσεις. Οι αριθμοί είναι κατώτατοι («τουλάχιστον»), τα ποσοστά άγνωστα και δεν βγαίνει κανένα συμπέρασμα.'));
 for(const s of v.skills){
  const card=el('article','pw-pp-evo-skill');
  const head=el('div','pw-pp-head');head.append(el('span','pw-pp-icon',s.icon),el('strong','pw-pp-name',s.title),el('span','pw-pp-version',s.version));
  card.append(head,el('p','pw-pp-meta','Ενεργή έκδοση '+s.version+' · αποτύπωμα '+s.sha+' · σε χρήση '+(s.since.date?(s.since.lowerBound?'τουλάχιστον από ':'από ')+day(s.since.date)+' ('+s.since.label+')':s.since.label)));
  if(!s.analyses.length)card.append(el('p','pw-section-hint','Καμία εκτέλεση που να μετράει ακόμα.'));
  for(const a of s.analyses){
   const g=el('div','pw-pp-evo-group'+(a.old?' pw-pp-evo-old':''));g.dataset.outcome=a.outcome;
   g.append(el('p','pw-pp-meta',a.label+(a.old?' · παλιότερη':a.sinceUnknown?' · ενεργή, άγνωστο από πότε':'')),el('p','pw-pp-status pw-pp-status-'+a.outcome,a.status));
   const list=el('dl','pw-pp-rows');
   for(const r of a.progress){const line=el('div','pw-pp-row');line.append(el('dt','',r.label),el('dd',r.missing?'pw-pp-missing':'',r.value+(r.missing?' · λείπει':'')));list.append(line)}
   g.append(list,el('p','pw-pp-meta',a.counts));
   if(a.why.length)g.append(el('p','pw-pp-meta','Γιατί: '+a.why.join(' · ')));
   if(a.reasons.length)g.append(el('p','pw-pp-meta','Επαναλαμβανόμενος λόγος: «'+a.reasons.join('», «')+'». Μόνο ένδειξη· καμία πρόταση δεν δημιουργείται.'));
   card.append(g);
  }
  if(s.monitor){
   const m=el('div','pw-pp-evo-group pw-pp-monitor');
   m.append(el('p','pw-pp-meta','Παρακολούθηση νέας έκδοσης: '+s.monitor.title+(s.monitor.deployedAt?' · σε πραγματική χρήση από '+day(s.monitor.deployedAt):'')));
   if(s.monitor.blocked)m.append(el('p','pw-pp-status pw-pp-status-blocked',s.monitor.blocked));
   if(s.monitor.epoch)m.append(el('p','pw-pp-meta',s.monitor.epoch));
   for(const r of s.monitor.rows){const g=el('div','');g.dataset.state=r.state;
    g.append(el('p','pw-pp-status pw-pp-status-'+r.state,r.status+' · '+r.key),el('p','pw-pp-meta',r.text));m.append(g)}
   if(!s.monitor.rows.length&&!s.monitor.blocked)m.append(el('p','pw-pp-meta','Καμία εκτέλεση της νέας έκδοσης ακόμα.'));
   m.append(el('p','pw-pp-meta','Μόνο συγκρίσιμα στοιχεία (ίδιο μοντέλο και σημείο). Χειροτέρευση φέρνει μόνο πρόταση επιστροφής για σένα· ποτέ αυτόματη επιστροφή.'));
   card.append(m);
  }
  const h=el('details','pw-pp-versions');h.append(el('summary','','Ιστορικό εξέλιξης ('+s.history.length+')'));
  if(!s.history.length)h.append(el('p','pw-pp-meta','Κανένα γεγονός ακόμα: δεν έχει γίνει καμία πρόταση ή αλλαγή.'));
  for(const x of s.history)h.append(el('p','pw-pp-meta',day(x.date)+' · '+x.label));
  card.append(h);box.append(card);
 }
 const ex=el('details','pw-pp-versions');ex.append(el('summary','','Τι δεν μετράει ('+v.excludedRuns+' από '+v.totalRuns+' εκτελέσεις)'));
 if(!v.excluded.length)ex.append(el('p','pw-pp-meta','Καμία εκτέλεση δεν αποκλείστηκε.'));
 for(const x of v.excluded)ex.append(el('p','pw-pp-meta',x.label+': '+x.count));
 ex.append(el('p','pw-pp-meta','Μια εκτέλεση με πολλά προβλήματα μετράει σε κάθε λόγο.'));
 const th=el('details','pw-pp-versions');th.append(el('summary','','Τι χρειάζεται για μελέτη αλλαγής'));
 for(const t of v.thresholds)th.append(el('p','pw-pp-meta',t));
 box.append(ex,th);
 return box;
}
function mount(host,{load,loadEvolution,directors,directorId,window:win='7d',onSelect}={}){
 const state={director:directorId||directors?.[0]?.id,window:win,data:null,error:false,busy:false,evo:null};
 let seq=0,evoSeq=0;
 // V2 evolution: all-time, loaded once per Director (not per period).
 async function loadEvo(){
  if(typeof loadEvolution!=='function'||!state.director)return;
  const my=++evoSeq,id=state.director;state.evo={id,data:null,error:false};
  try{const d=await loadEvolution(id);if(my===evoSeq)state.evo={id,data:d,error:false}}
  catch(_){if(my===evoSeq)state.evo={id,data:null,error:true}}
  finally{if(my===evoSeq)paint()}
 }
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
   b.addEventListener('click',()=>{if(state.director===d.id)return;state.director=d.id;state.data=null;onSelect?.(d.id);void refresh();void loadEvo()});who.append(b)}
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
  if(v.state==='no_skills'){host.append(el('p','pw-section-hint','Δεν έχει ακόμα skills. Θα εμφανιστούν εδώ όταν προστεθούν, με έγκρισή σου.'));
   const evo=evolutionSection(state.evo);if(evo)host.append(evo);return}
  if(v.state!=='ok'){host.append(el('p','pw-error','Μη αναμενόμενη απάντηση.'));return}
  const sum=el('section','pw-pp-card pw-pp-summary');
  sum.append(el('strong','pw-pp-name','Σύνολο του Director'),el('p','pw-pp-meta','Κάθε εκτέλεση μετράει μία φορά.'),rowsList(v.director));
  host.append(sum,...v.skills.map(skillCard));
  if(v.layers.length){const d=el('details','pw-pp-versions');d.append(el('summary','','Από τι αποτελείται το prompt (γραμμές)'));
   for(const l of v.layers)d.append(el('p','pw-pp-meta',l.label+': '+l.lines));host.append(d)}
  const evo=evolutionSection(state.evo);if(evo)host.append(evo);
  host.append(el('p','pw-pp-foot','Μόνο πραγματικά στοιχεία από τις εκτελέσεις. «—» σημαίνει άγνωστο, όχι μηδέν. '+
   'Οι κλήσεις και τα credits μιας εκτέλεσης είναι κοινά για όλες τις skills της, και η αξιολόγησή σου αφορά όλη την απάντηση. '+
   'Τίποτα εδώ δεν αλλάζει αυτόματα skills ή prompts.'+(v.truncated?' Εμφανίζονται οι 2000 πιο πρόσφατες εκτελέσεις.':'')));
 }
 paint();void refresh();void loadEvo();
 return Object.freeze({refresh,state:()=>({...state})});
}
return Object.freeze({toView,toEvolutionView,mount,share,WINDOWS});
});
