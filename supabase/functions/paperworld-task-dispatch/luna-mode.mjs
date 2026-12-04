// Only the authenticated owner's current message can authorize repository writes.
// A model classification, task marker, historical message or spec cannot grant them.
function normalized(message){
 return String(message||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();
}
export function lunaMode(message){
 const text=normalized(message);
 if(diagnosticKind(text))return 'read_only';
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
export function diagnosticKind(message){
 const text=normalized(message);
 const data=/\b(?:data health|data freshness|import freshness|sync freshness)\b|υγεια δεδομενων|φρεσκαδα δεδομενων/u.test(text);
 const app=/\b(?:app inspect(?:or|ion)|production health|live app health)\b|επιθεωρηση εφαρμογης|υγεια παραγωγης/u.test(text);
 if(/\b(?:do not|don.t|never|avoid|without)\s+(?:run|start|request|refresh|fetch|use)\b|μην|χωρις να/u.test(text))return null;
 const request=/(?:\b(?:run|request|check|show|use|refresh|fetch|latest|start|get|verify)\b|τρεξ|ελεγξ|ζητησ|δειξ|κανε|τελευται)/u.test(text);
 return !request||data===app?null:data?'data_health':'app_inspection';
}
export function wantsInvestigation(message){
 return /read[ -]?only|no (?:code |file )?changes|do not (?:edit|change|modify)|without (?:editing|changes)|investigat|diagnos|διερευν|ελεγξ|χωρις αλλαγ|μην αλλαξ/u.test(normalized(message));
}
