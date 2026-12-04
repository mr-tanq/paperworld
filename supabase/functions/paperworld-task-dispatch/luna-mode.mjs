// Execution authority for Developer work (Shared Autonomy V1, stage A0).
//
// Natural language is interpreted ONCE, at intake, from the authenticated owner's current message
// (ownerAuthority). The decision is stored on the mission as policy.authority and is immutable
// (sql/paperworld_execution_authority_v1.sql). Dispatch, recovery, retries and redo enforce the stored
// decision (taskWritesAllowed) and never re-read the goal text. A model classification, a task marker,
// a historical message or a spec can never grant writes on their own.
function normalized(message){
 return String(message||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[’`´]/gu,"'").replace(/\s+/gu,' ').trim();
}

// ---------------------------------------------------------------------------------------------------
// Owner restrictions. A restriction on the whole repository makes the request read-only. A restriction
// on a recognised area becomes a protected path. Any other constraint ("without changing the layout")
// is a product requirement for the Developer and does not remove write authority.
const NOT_LETTER='(?![\\p{L}\\p{N}])';
const START='(?<![\\p{L}\\p{N}])';
const word=source=>new RegExp(START+'(?:'+source+')'+NOT_LETTER,'u');
// Areas the Task Engine can be told not to touch, mapped to repository path prefixes.
export const PROTECTABLE=Object.freeze({
 '.github/':'ci|ci/cd|continuous integration|workflows?|github actions|actions|pipelines?|\\.github',
 'tests/':'tests?|test files?|test suite|unit tests|τεστ|δοκιμ\\p{L}*|teste?s?',
 'css/':'css|styles?|stylesheets?|styling|στυλ',
 'server/':'server|backend|back-end|διακομιστ\\p{L}*',
 'workers/':'workers?',
 'scripts/':'scripts?',
 'scenes/':'scenes?|σκην\\p{L}*',
 'js/':'js|javascript'
});
const AREA=Object.entries(PROTECTABLE).map(([path,source])=>[path,word(source)]);
// "the CI configuration", "τις ρυθμίσεις του CI", "ta arxeia tou CI": qualifiers belong to the area.
const QUALIFIER='config(?:uration)?s?|settings?|files?|folders?|director(?:y|ies)|ρυθμισ\\p{L}*|αρχει\\p{L}*|φακελ\\p{L}*|rythmis\\p{L}*|rithmis\\p{L}*|arxei\\p{L}*|fakel\\p{L}*';
const AREA_PHRASE=Object.values(PROTECTABLE).map(source=>new RegExp(
 '(?:'+START+'(?:'+QUALIFIER+')\\s+(?:(?:of|for|in|του|των|tou|ton)\\s+)?(?:(?:the|το|τα|την|τις|to|ta|tin|tis)\\s+)?)?'+
 START+'(?:'+source+')'+NOT_LETTER+'(?:\\s+(?:'+QUALIFIER+'))*','gu'));
const WHOLE=word('code|codebase|source(?: code)?|repo|repository|files?|anything|everything|the project|project files|'+
 'κωδικ\\p{L}*|αποθετηρι\\p{L}*|αρχει\\p{L}*|τιποτ\\p{L}*|οτιδηποτε|kodik\\p{L}*|kwdik\\p{L}*|arxei\\p{L}*|tipot\\p{L}*|otidipote');
const PRONOUN=/^(?:(?:it|them|this|that|any|anything|το|τα|τον|την|αυτο|αυτα|to|ta|ton|tin|afto|auto)\s*)*$/u;
const CUT=/[,.!?;:\n]|\s(?:and|but|then|so|because|και|αλλα|μετα|γιατι|kai|alla|meta|giati)\s/u;
const RESTRICTION=[
 // English verbs: without touching X, don't modify X, never edit X
 /\b(?:without|w\/o)\s+(?:any\s+)?(?:touching|changing|modifying|editing|altering|writing to|committing to|pushing to|making (?:any\s+)?(?:code\s+)?(?:changes|edits)(?:\s+(?:to|in))?)\b(.*)/gu,
 /\b(?:do not|don't|dont|never|must not|mustn't|should not|shouldn't|avoid|no need to)\s+(?:touch|chang\w*|modif\w*|edit\w*|alter\w*|write to|commit to|push to|mak(?:e|ing) (?:any\s+)?(?:code\s+)?(?:changes|edits)(?:\s+(?:to|in))?)\b(.*)/gu,
 // Nouns: no changes, without code changes, no edits to X
 /\b(?:no|without|zero)\s+(?:any\s+)?((?:code|source|file|repo|repository)\s+)?(?:changes|edits|modifications|writes)\b(?:\s+(?:to|in|on)\s+(.*))?/gu,
 // Greek: χωρίς να πειράξεις X, μην αλλάξεις X, χωρίς αλλαγές στο X, δεν θέλω αλλαγές
 /(?:χωρις\s+να|μην|μη|να\s+μην|δεν\s+θελω\s+να)\s+(?:(?:τα|το|τον|την|τις|τους)\s+)?(?:αγγιξ|αγγιζ|πειραξ|πειραζ|αλλαξ|αλλαζ|τροποποιησ|τροποποιει|ακουμπησ|ακουμπα|γραψ)\p{L}*(.*)/gu,
 /(?:χωρις|διχως|καμια|καμμια|δεν\s+θελω(?:\s+να\s+γινουν)?|οχι)\s+(?:καμια\s+|καθολου\s+)?(?:αλλαγ|τροποποιησ|επεμβασ)\p{L}*(?:\s+(?:στ\p{L}*|σε)\s+(.*))?/gu,
 // Greeklish
 /\b(?:xoris|xwris|horis|choris)\s+na\s+(?:(?:ta|to|ton|tin|tis)\s+)?(?:agg?ix|agg?iks|agg?iz|peirax|peiraks|peiraz|pirax|piraks|allax|allaks|allaz|tropopoi|akoumpis)\p{L}*(.*)/gu,
 /\b(?:min|mhn|na min)\s+(?:(?:ta|to|ton|tin|tis)\s+)?(?:agg?ix|agg?iks|peirax|peiraks|pirax|piraks|allax|allaks|tropopoi|akoumpis)\p{L}*(.*)/gu,
 /\b(?:xoris|xwris|horis|choris|kamia|oxi|den thelo)\s+(?:kamia\s+)?(?:allag|tropopoiis)\p{L}*(?:\s+(?:st\p{L}*|se)\s+(.*))?/gu
];
const LEAVE=[
 /\b(?:leave|keep)\s+([^,.;!?]{0,80}?)\s+(?:alone|untouched|unchanged|intact|as[- ]is|(?:exactly\s+)?(?:just\s+)?(?:as|the way)\s+(?:it|they)\s+(?:is|are|was|were))\b/gu,
 /(?:^|[,.;!?]\s*|\s(?:and|but)\s)(?:the\s+)?([^,.;!?]{0,60}?)\s+(?:must|should|has to|have to|needs to|need to)\s+(?:stay|remain|be left)\s+(?:untouched|unchanged|intact|as it is|as they are)\b/gu,
 /(?:αφησε|αφηστε|κρατα|κρατηστε)\s+([^,.;!?]{0,80}?)\s+(?:(?:ακριβως\s+)?(?:οπως\s+(?:ειναι|ηταν|εχει|εχουν)|ως\s+εχει)|ανεγγιχτ\p{L}*|αθικτ\p{L}*|αναλλοιωτ\p{L}*)/gu,
 /\b(?:afise|afhse|afiste|krata)\s+([^,.;!?]{0,80}?)\s+(?:(?:akrivos|akrivws|akribws|akrivos)\s+)?(?:(?:opos|opws)\s+(?:einai|itan|exei)|os exei|ws exei|anegixt\p{L}*|anegxit\p{L}*|athikt\p{L}*)/gu
];
// Whole-request read-only wording that has no object.
const READ_ONLY=[
 /read[ -]?only|\bleave (?:the )?(?:code|files?) alone/u,
 /\b(?:do not|don't|dont|never|must not)\s+(?:fix\w*|patch\w*|(?:open|create) (?:a )?(?:branch|pr|pull request))\b/u,
 /\b(?:only|just) (?:a |an )?(?:report|investigat\w*|explain|diagnos\w*)\b|\b(?:report|investigat(?:e|ion)|diagnos(?:e|is)|checks?) only\b/u,
 /(?:μην|μη|χωρις\s+να|δεν\s+θελω\s+να)\s+(?:(?:το|τα)\s+)?διορθωσ/u,
 /(?:μονο|απλως) (?:(?:θελω|ενα|μια|να|δωσε|κανε|εναν) )*(?:report|αναφορ|διαγνωσ|διερευν|ελεγχ|τσεκαρ)/u,
 /\b(?:min|mhn|xoris na)\s+(?:(?:to|ta)\s+)?diorthos|\bmono (?:ena |na )?(?:report|anafor|elegx)/u
];
function classifyObject(object,restriction){
 const text=String(object||'').split(CUT)[0].trim();
 if(!text||PRONOUN.test(text)){restriction.repository=true;return}
 let rest=text,area=false;
 for(const [path,pattern] of AREA)if(pattern.test(text)){restriction.paths.add(path);area=true}
 if(area)for(const phrase of AREA_PHRASE)rest=rest.replace(phrase,' ');
 if(WHOLE.test(rest))restriction.repository=true;
}
export function requestRestrictions(message){
 const text=normalized(message);
 const restriction={repository:READ_ONLY.some(pattern=>pattern.test(text)),paths:new Set()};
 for(const pattern of RESTRICTION)for(const match of text.matchAll(pattern))
  classifyObject(match.slice(1).filter(part=>part!==undefined).join(' '),restriction);
 for(const pattern of LEAVE)for(const match of text.matchAll(pattern))classifyObject(match[1],restriction);
 return Object.freeze({repository:restriction.repository,paths:Object.freeze([...restriction.paths].sort())});
}
export function explicitReadOnly(message){
 const text=normalized(message);
 return requestRestrictions(text).repository||diagnosticKinds(text).length>0;
}

// ---------------------------------------------------------------------------------------------------
// Request intent.
const OPINION=/^(?:τι (?:πιστευεις|νομιζεις|λες)|ti (?:pisteveis|pistevis|nomizeis|nomizis|les)|what (?:do you think|is|are|was|were)|how (?:does|do|is)|should (?:we|i)|would it|do you think)/u;
// A request anchor: start of the message or sentence, a conjunction, or a polite request.
const ANCHOR='(?:^|[.!;,:?]\\s*|\\s(?:and|then|also|και|μετα|επισης|kai|meta|episis)\\s+|(?:^|\\s)(?:please|pls|can you|could you|would you|will you|παρακαλω|μπορεις να|μπορειτε να|θελω να|mporeis na|mporeite na|thelo na|thelw na)\\s+)';
const REPAIR_VERB='fix|repair|patch|implement|build|create|change|update|improve|add|remove|restore|resolve|'+
 'φτιαξ(?:ε|εις|τε)|διορθωσ(?:ε|εις|τε)|αλλαξ(?:ε|εις|τε)|προσθεσ(?:ε|εις|τε)|βελτιωσ(?:ε|εις|τε)|αφαιρεσ(?:ε|εις|τε)|επαναφερ(?:ε|εις|τε)|'+
 '(?:f|ph)tia(?:x|ks)(?:e|eis|te)|diorthos(?:e|eis|te)|allax(?:e|eis|te)|allaks(?:e|eis|te)|prosthes(?:e|eis|te)|veltios(?:e|eis|te)|epanafer(?:e|eis|te)';
const REPAIR=[
 new RegExp(ANCHOR+'(?:'+REPAIR_VERB+')\\s+(?!(?:me|us|μου|μας|mou|mas)(?:\\s|$|[.!?,]))\\S','u'),
 // "get the Archive tab working again", "make the list work", "bring the tab back"
 /\b(?:get|make|bring)\s+.{1,60}?\s+(?:work(?:ing)?|running|up and running|back)(?:\s+again)?\b/u,
 /(?:κανε|κανεις|να κανεις|κανετε|φερε)\s+.{1,60}?\s+να\s+(?:ξανα)?(?:δουλευ|δουλεψ|λειτουργ)\p{L}*/u,
 /(?:^|[.!;,:?]\s*|\s(?:να|και)\s)ξανα(?:δουλεψ|λειτουργησ)\p{L}*/u,
 /\b(?:kane|kaneis|na kaneis|kanete|fere)\s+.{1,60}?\s+na\s+(?:ksana|xana)?(?:doul|leitourg)\p{L}*/u,
 /(?:^|[.!;,:?]\s*|\s(?:na|kai)\s)(?:ksana|xana)(?:doulep|leitourg)\p{L}*/u
];
const GRANT=/^(?:authori[sz]e code changes|εγκρινω αλλαγες κωδικα|egkrino allages kodika)\s*[:：]\s*\S/u;
const INSPECT=new RegExp(ANCHOR.replace('|και|','|για|και|').replace('|kai|','|gia|kai|')+
 '(?:check|investigate|diagnose|look into|look at|inspect|τσεκαρ(?:ε|εις)|ελεγξ(?:ε|εις)|διερευνησ(?:ε|εις)|κοιτα(?:ξε)?|(?:ts|ch)ekar(?:e|eis)|elegx(?:e|eis)|dierevnis(?:e|eis)|koita(?:xe)?)\\s+\\S','u');
const PROBLEM=/\b(?:problem|broken|bug|failing|missing|wrong|not working|freez\w*|crash\w*|provlima|problima)\b|προβλημα|βλαβ|λειπ|δεν (?:δουλευ|λειτουργ)|παγων/u;
const CHECK_REQUEST=/(?:\b(?:can you|could you|please)\b|μπορεις να|μπορειτε να|mporeis na).{0,30}(?:check|look into|investigat|τσεκαρ|ελεγξ|κοιτα|tsekar|elegx|koita)/u;
// Modes: read_only (explicit restriction or a diagnostic request), code_change (the owner asked for a change
// or repair, including "investigate ... and fix it"), maintenance (a check of a reported problem: a bounded fix
// may follow only when Luna's planner names a concrete fault), conversation (no work requested).
export function lunaMode(message){
 const text=normalized(message);
 if(explicitReadOnly(text))return 'read_only';
 if(/friends[ -]edition|listening-mirror-friends/u.test(text))return 'conversation';
 // An explicit grant prefix is still honoured, but never required: natural requests need no special phrase.
 const repair=REPAIR.some(pattern=>pattern.test(text))||GRANT.test(text);
 if(OPINION.test(text)&&!repair)return 'conversation';
 if(repair)return 'code_change';
 if(INSPECT.test(text)||(PROBLEM.test(text)&&CHECK_REQUEST.test(text)))return 'maintenance';
 return 'conversation';
}

// ---------------------------------------------------------------------------------------------------
// The durable decision. `routed` means the Director (Joey) or Matt's router chose a Developer hand-off for
// a request with no repository restriction; Joey keeps that pre-L18 standing authorization. Luna's
// conversation never codes, and her maintenance needs a concrete finding from the planner.
export const AUTHORITY_VERSION=1;
const MODES=['code_change','maintenance'];
export function ownerAuthority(message,{directorId,routed=false}={}){
 const mode=lunaMode(message);
 const {paths}=requestRestrictions(message);
 const luna=directorId==='listening-director';
 const own=MODES.includes(mode);
 const writes=own||(!luna&&routed===true&&mode==='conversation');
 return Object.freeze({v:AUTHORITY_VERSION,mode:own||!writes?mode:'code_change',writes,
  basis:own||!writes?'owner_message':'director_route',protectedPaths:paths});
}
export function authorityAllows(authority,spec){
 if(!authority||typeof authority!=='object'||authority.v!==AUTHORITY_VERSION||authority.writes!==true||
  !MODES.includes(authority.mode)||!Array.isArray(authority.protectedPaths)||
  !authority.protectedPaths.every(path=>Object.hasOwn(PROTECTABLE,path)))return false;
 const allowed=Array.isArray(spec?.allowedPaths)?spec.allowedPaths:[];
 return !allowed.some(path=>authority.protectedPaths.some(p=>String(path).startsWith(p)||p.startsWith(String(path))));
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// A due routine the owner configured (Phase 5) is its own standing decision: only the routine SQL creates
// these rows, with the server-side routines_start_work switch. paperworld_v5_queue_task then sets task_v1.
export function trustedRoutine(mission){
 const {policy,project_id:project}=mission||{};
 return policy?.source==='routine'&&['draft_review_only','task_v1'].includes(policy.executionMode)&&UUID.test(policy.routineId||'')&&
  typeof policy.scheduledAt==='string'&&Number.isFinite(Date.parse(policy.scheduledAt))&&['listening','pokemon'].includes(project);
}
const RESTRICTED_LEGACY='e952a859-603c-474f-920b-cd6aa8ece0c8';
export function trustedLunaInitiative(mission){
 const {policy,goal}=mission;
 const workflow=policy?.initiativeWorkflow;
 return (policy?.initiative===true||policy?.lunaExecution==='ci_repair')&&typeof workflow==='string'&&/^[1-9]\d*$/.test(workflow)&&
  new RegExp('^ci:'+workflow+':[0-9a-f]{40}$').test(policy.initiativeKey||'')&&
  /^https:\/\/github\.com\/mr-tanq\/concerts\/actions\/runs\/[1-9]\d*$/.test(policy.initiativeRun||'')&&
  /^Η Luna είδε ότι απέτυχε η αυτόματη εργασία «[^»]+»(?: \(βήμα «[^»]+» της εργασίας «[^»]+»\))?\. Βρες την αιτία και διόρθωσέ την\.$/.test(goal||'');
}
// Dispatch-time check. It reads only stored decisions and provenance; for a new mission the goal text is
// never interpreted again.
export function taskWritesAllowed(mission){
 const {id,goal,project_id:project,spec}=mission||{};
 const policy=mission?.policy&&typeof mission.policy==='object'?mission.policy:{};
 if([id,policy.retryOf,policy.redoOf].includes(RESTRICTED_LEGACY)||policy.source==='luna_finding'||
  policy.lunaExecution==='read_only'||['read_only','simulation'].includes(policy.executionMode))return false;
 if(policy.authority!==undefined)return authorityAllows(policy.authority,spec);
 if(trustedRoutine(mission))return true;
 if(policy.executionMode&&policy.executionMode!=='task_v1')return false;
 if(policy.initiative===true||policy.lunaExecution==='ci_repair')return project!=='listening'||trustedLunaInitiative(mission);
 // Rows created before A0 carry no stored decision: one conservative legacy reading with the intake rules.
 // An L18 maintenance fix keeps its own mode; anything else must read as an explicit change request.
 if(project!=='listening')return !explicitReadOnly(goal);
 const legacy=lunaMode(goal);
 return policy.lunaExecution==='maintenance_fix'?legacy==='maintenance':legacy==='code_change'&&
  (!policy.lunaExecution||policy.lunaExecution==='code_change');
}

// ---------------------------------------------------------------------------------------------------
const DIAGNOSTICS=[
 ['data_health',/\b(?:data health|data freshness|import freshness|sync freshness)\b|υγεια δεδομενων|φρεσκαδα δεδομενων/u],
 ['app_inspection',/\b(?:app inspect(?:or|ion)|production health|live app health)\b|επιθεωρηση εφαρμογης|υγεια παραγωγης/u]
];
const REQUEST=/(?:\b(?:run|request|check|show|use|refresh|fetch|latest|start|get|verify)\b|χρησιμοποιησ|τρεξ|ελεγξ|ζητησ|δειξ|κανε|τελευται)/u;
const DENY=/(?:\b(?:do not|don't|never|avoid|without)\s+(?:run|start|request|refresh|fetch|use|check)\b|μην\s+(?:τρεξ|χρησιμοποιησ|ελεγξ|ζητησ)|χωρις να\s+(?:τρεξ|χρησιμοποιησ|ελεγξ|ζητησ))/u;
export function diagnosticKinds(message){
 const clauses=normalized(message).split(/[.!?;·,\n]|\b(?:but|however)\b|(?<!\p{L})αλλα(?!\p{L})/u);
 return DIAGNOSTICS.filter(([,name])=>{
  const matching=clauses.filter(clause=>name.test(clause));
  return matching.some(clause=>REQUEST.test(clause))&&!matching.some(clause=>{
   const denial=DENY.exec(clause);
   return denial&&name.test(clause.slice(denial.index+denial[0].length));
  });
 }).map(([kind])=>kind);
}
export function wantsInvestigation(message){
 return /read[ -]?only|no (?:code |file )?changes|do not (?:edit|change|modify)|without (?:editing|changes)|investigat|diagnos|διερευν|ελεγξ|χωρις αλλαγ|μην αλλαξ/u.test(normalized(message));
}
