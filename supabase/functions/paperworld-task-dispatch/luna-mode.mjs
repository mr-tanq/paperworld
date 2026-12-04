// Only the authenticated owner's current message can authorize repository writes.
// A model classification, task marker, historical message or spec cannot grant them.
function normalized(message){
 return String(message||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();
}
// Owner restrictions are authoritative across intake, recovery, redo and dispatch.
const READ_ONLY=[
 /read[ -]?only|untouched|unchanged|leave (?:the )?(?:code|files?) alone/u,
 /\b(?:no|without) (?:any )?(?:(?:code|source|repo(?:sitory)?|files?) )?(?:changes|edits|writ(?:es|ing)|modifications)\b/u,
 /\b(?:do not|don.t|must not|never|avoid|without)\s+(?:mak(?:e|ing) (?:any )?(?:changes|edits)|chang\w*|modif\w*|edit\w*|writ\w*|fix\w*|patch\w*|touch\w*|commit\w*|push\w*|(?:open|create) (?:a )?(?:branch|pr|pull request))\b/u,
 /\b(?:only|just) (?:a |an )?(?:report|investigat\w*|explain|diagnos\w*)\b|\b(?:report|investigat(?:e|ion)|diagnos(?:e|is)|checks?) only\b/u,
 /(?:χωρις|διχως|δεν θελω|δεν επιτρεπω|μην|μη|δεν θα|οχι) (?:(?:να|καμια|καθολου|κανεις|κανουμε|γινουν) )*(?:αλλαγ|αλλαξ|διορθω|τροποποι|πειραξ|γραψ)/u,
 /(?:μονο|απλως) (?:(?:θελω|ενα|μια|να|δωσε|κανε|εναν) )*(?:report|αναφορ|διαγνωσ|διερευν|ελεγχ|τσεκαρ)/u,
 /\b(?:xoris|xwris|horis|choris|min|den thelo) (?:(?:na|kamia|kaneis) )*(?:allag|allax|peirax|tropopoi)|\bmono (?:ena |na )?(?:report|anafor|elegx)/u
];
export function explicitReadOnly(message){
 const text=normalized(message);
 return READ_ONLY.some(pattern=>pattern.test(text))||diagnosticKinds(text).length>0;
}
const OPINION=/^(?:τι (?:πιστευεις|νομιζεις|λες)|ti (?:pisteveis|nomizeis|les)|what (?:do you think|is|are)|how (?:does|do|is)|should (?:we|i)|would it)/u;
const FIX=/(?:^|[.!;,]\s*|(?:^|\s)(?:please|can you|could you|παρακαλω|μπορεις να|θελω να)\s+)(?:fix|repair|patch|implement|change|update|improve|add|remove|φτιαξ(?:ε|εις)|διορθωσ(?:ε|εις)|αλλαξ(?:ε|εις)|προσθεσ(?:ε|εις)|βελτιωσ(?:ε|εις)|(?:f|ph)tiax(?:e|eis)|diorthos(?:e|eis)|allax(?:e|eis))\s+\S/u;
const INSPECT=/(?:^|[.!;,]\s*|(?:^|\s)(?:please|can you|could you|παρακαλω|μπορεις να|θελω να|για|gia|mporeis na)\s+)(?:check|investigate|diagnose|look into|look at|inspect|τσεκαρ(?:ε|εις)|ελεγξ(?:ε|εις)|διερευνησ(?:ε|εις)|κοιτα(?:ξε)?|(?:ts|ch)ekar(?:e|eis)|elegx(?:e|eis)|koita(?:xe)?)\s+\S/u;
const PROBLEM=/\b(?:problem|broken|bug|failing|missing|wrong|not working|provlima|problima)\b|προβλημα|βλαβ|λειπ|δεν (?:δουλευ|λειτουργ)/u;
const CHECK_REQUEST=/(?:\b(?:can you|could you|please)\b|μπορεις να|μπορειτε να|mporeis na).{0,30}(?:check|look into|investigat|τσεκαρ|ελεγξ|κοιτα|tsekar|elegx|koita)/u;
export function lunaMode(message){
 const text=normalized(message);
 if(explicitReadOnly(text))return 'read_only';
 if(/friends[ -]edition|listening-mirror-friends/u.test(text)||OPINION.test(text))return 'conversation';
 // An investigation and a fix in the same request take the investigate-first path.
 if(INSPECT.test(text)||(PROBLEM.test(text)&&CHECK_REQUEST.test(text)))return 'maintenance';
 if(FIX.test(text)||/^(?:authorize code changes|εγκρινω αλλαγες κωδικα)\s*[:：]\s*\S/u.test(text))return 'code_change';
 return 'conversation';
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
export function taskWritesAllowed(mission){
 const {id,goal,policy,project_id:project}=mission||{};
 if((policy?.executionMode&&policy.executionMode!=='task_v1')||policy?.lunaExecution==='read_only'||explicitReadOnly(goal))return false;
 if(project!=='listening')return true;
 if([id,policy?.retryOf,policy?.redoOf].includes(RESTRICTED_LEGACY)||policy?.source==='luna_finding')return false;
 if(policy?.initiative===true||policy?.lunaExecution==='ci_repair')return trustedLunaInitiative(mission);
 const mode=lunaMode(goal);
 if(mode==='code_change')return !policy?.lunaExecution||policy.lunaExecution==='code_change';
 const finding=policy?.lunaFinding;
 return mode==='maintenance'&&policy?.lunaExecution==='maintenance_fix'&&
  /^(?:js|scripts)\/[a-z0-9/_.-]+$/i.test(finding?.path||'')&&/^[a-f0-9]{40}$/i.test(finding?.sha||'')&&
  Number.isSafeInteger(finding?.line)&&finding.line>0;
}
const DIAGNOSTICS=[
 ['data_health',/\b(?:data health|data freshness|import freshness|sync freshness)\b|υγεια δεδομενων|φρεσκαδα δεδομενων/u],
 ['app_inspection',/\b(?:app inspect(?:or|ion)|production health|live app health)\b|επιθεωρηση εφαρμογης|υγεια παραγωγης/u]
];
const REQUEST=/(?:\b(?:run|request|check|show|use|refresh|fetch|latest|start|get|verify)\b|χρησιμοποιησ|τρεξ|ελεγξ|ζητησ|δειξ|κανε|τελευται)/u;
const DENY=/(?:\b(?:do not|don.t|never|avoid|without)\s+(?:run|start|request|refresh|fetch|use|check)\b|μην\s+(?:τρεξ|χρησιμοποιησ|ελεγξ|ζητησ)|χωρις να\s+(?:τρεξ|χρησιμοποιησ|ελεγξ|ζητησ))/u;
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
