// Only the authenticated owner's current message can authorize repository writes.
// A model classification, task marker, historical message or spec cannot grant them.
function normalized(message){
 return String(message||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();
}
export function lunaMode(message){
 const text=normalized(message);
 if(diagnosticKinds(text).length)return 'read_only';
 if(/(?:read[ -]?only|friends[ -]edition|untouched|unchanged|δεν θα αλλαξ|ανεπαφ|αμεταβλητ|\b(?:no|without|don.t|do not|never|avoid|only|investigat\w*|diagnos\w*)\b|μην|χωρις|μονο|καμια|καθολου|διερευν|ελεγχ)/u.test(text))
  return 'read_only';
 return /^(?:authorize code changes|εγκρινω αλλαγες κωδικα)\s*[:：]\s*\S/u.test(text)?
  'code_change':'read_only';
}
export function taskWritesAllowed(mission){
 if(mission?.policy?.executionMode==='read_only')return false;
 if(mission?.project_id!=='listening')return true;
 return mission.policy?.lunaExecution==='code_change'&&lunaMode(mission.goal)==='code_change';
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
