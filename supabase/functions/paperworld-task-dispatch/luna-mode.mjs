// A1.R1: the routine project list is derived from the shared Capability Registry (the engine projects).
import {isEngineProject} from './capability-registry.mjs';
// Execution authority for Developer work (Shared Autonomy V1, stage A0).
//
// Natural language is interpreted ONCE, at intake, from the authenticated owner's current message
// (ownerAuthority). The decision is stored on the mission as policy.authority and is immutable
// (sql/paperworld_execution_authority_v1.sql). Dispatch, recovery, retries and redo enforce the stored
// decision (taskWritesAllowed) and never re-read the goal text. A model classification, a task marker,
// a historical message or a spec can never grant writes on their own.
function normalized(message){
 // A standalone Greek "ή" (or) is kept as a list separator before accents are removed (then it equals "η", the).
 return String(message||'').replace(/(?<![\p{L}\p{N}])ή(?![\p{L}\p{N}])/gu,' or ')
  .normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[’`´]/gu,"'").replace(/\s+/gu,' ').trim();
}

// ---------------------------------------------------------------------------------------------------
// Owner restrictions, parsed structurally:
//  1. find every restriction (a negated write verb, a "no changes" noun, "leave/keep X as it is");
//  2. take its WHOLE object: up to the end of the sentence or the start of a new instruction;
//  3. split the object into list items (",", and, or, nor, και, ή, ούτε, kai, oute);
//  4. classify each item:
//     - the whole repository, or an unclear target ("it") -> read-only;
//     - a known area or an exact file/directory path -> protected path (writes stay authorised elsewhere);
//     - a product requirement ("the layout", "anything else") -> brief only, no repository restriction;
//     - something already guaranteed by the engine ("main", secrets, deploy) -> nothing to add;
//     - anything else -> scope cannot be established: fail closed (read-only) and record it as unresolved.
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
// An exact path the owner named: lowercase, relative, no traversal.
const PATH_SHAPE=/^(?!.*\.\.)[a-z0-9_][a-z0-9_.-]*(?:\/[a-z0-9_.-]+)*\/?$/;
export function protectablePath(path){
 return typeof path==='string'&&path.length<=160&&(Object.hasOwn(PROTECTABLE,path)||PATH_SHAPE.test(path));
}
const AREA=Object.entries(PROTECTABLE).map(([path,source])=>[path,word(source)]);
const QUALIFIER='config(?:uration)?s?|settings?|files?|folders?|director(?:y|ies)|code|ρυθμισ\\p{L}*|αρχει\\p{L}*|φακελ\\p{L}*|κωδικ\\p{L}*|rythmis\\p{L}*|rithmis\\p{L}*|arxei\\p{L}*|fakel\\p{L}*|kodik\\p{L}*';
const AREA_PHRASE=Object.values(PROTECTABLE).map(source=>new RegExp(
 '(?:'+START+'(?:'+QUALIFIER+')\\s+(?:(?:of|for|in|του|των|tou|ton|twn)\\s+)?(?:(?:the|το|τα|την|τις|to|ta|tin|tis)\\s+)?)?'+
 START+'(?:'+source+')'+NOT_LETTER+'(?:\\s+(?:'+QUALIFIER+'))*','gu'));
const WHOLE=word('code|codebase|source(?: code)?|repo|repository|files?|anything|everything|nothing|the project|project|'+
 'κωδικ\\p{L}*|αποθετηρι\\p{L}*|αρχει\\p{L}*|τιποτ\\p{L}*|οτιδηποτε|kodik\\p{L}*|kwdik\\p{L}*|arxei\\p{L}*|tipot\\p{L}*|otidipote');
// "anything else", "any other files", "τίποτα άλλο", "tipota allo": keep the change minimal, a brief requirement.
const OTHER=word('else|other|αλλ\\p{L}*|allo|alla|allh|alles');
const PRODUCT=word('layout|design|look|appearance|behaviou?r|functionality|features?|ui|ux|api|interface|colou?rs?|fonts?|text|wording|copy|labels?|'+
 'order|sorting|format(?:ting)?|results?|output|data|urls?|links?|how .+|the way .+|'+
 'εμφανισ\\p{L}*|σχεδιασ\\p{L}*|διαταξ\\p{L}*|συμπεριφορ\\p{L}*|λειτουργ\\p{L}*|χρωμ\\p{L}*|κειμεν\\p{L}*|σειρα|ταξινομ\\p{L}*|δεδομεν\\p{L}*|πως .+|'+
 'emfanis\\p{L}*|sxediasm\\p{L}*|diatax\\p{L}*|symperifor\\p{L}*|simperifor\\p{L}*|leitourg\\p{L}*|xrwm\\p{L}*|xrom\\p{L}*|keimen\\p{L}*|seira|dedomen\\p{L}*|pws .+|pos .+');
const GUARANTEED=word('main|master|(?:the )?main branch|production|prod|the live site|secrets?|credentials|deploy(?:ment)?s?|\\.paperworld|assets');
const PRONOUN=/^(?:(?:it|them|this|that|these|those|αυτο|αυτα|αυτον|αυτη|afto|auto|afta|auta|to|ta)\s*)*$/u;
const DETERMINER=/^(?:(?:the|any|my|our|your|their|its|a|an|of|either|neither|both|any of the|all|το|τα|τον|την|τις|τους|του|των|στο|στα|στον|στην|στις|στους|κανενα|κανεναν|καμια|καμμια|σε|ενα|μια|ουτε|ολα|ολο|to|ta|ton|tin|tis|tous|tou|twn|sto|sta|ston|stin|stis|kanena|kanenan|kamia|se|ena|mia|oute|i|oi|ola|olo)\s+)+/u;
const PATH_LITERAL=/(?<![\p{L}\p{N}_./-])(?:\.\/)?([a-z0-9_][a-z0-9_.-]*(?:\/[a-z0-9_.-]+)*\/?)(?![\p{L}\p{N}_/-])/gu;
const looksLikePath=t=>/\//.test(t)||/\.[a-z0-9]{1,8}$/.test(t);
// A new instruction starts here: the restriction's object ends before it.
const NEXT='(?:do not|don\'t|dont|never|μην|μη|min|mhn|fix|repair|patch|implement|build|create|change|update|improve|add|remove|restore|resolve|make|get|bring|leave|keep|run|check|investigate|tell|let|send|just|only|simply|please|then|also|'+
 'φτιαξ\\p{L}*|διορθωσ\\p{L}*|αλλαξ\\p{L}*|προσθεσ\\p{L}*|βελτιωσ\\p{L}*|αφησε|κρατα|τρεξε|ελεγξε|διερευνησε|πες|ενημερωσε|απλα|μονο|μετα|'+
 '(?:f|ph)tia(?:x|ks)\\p{L}*|diorthos\\p{L}*|allax\\p{L}*|allaks\\p{L}*|prosthes\\p{L}*|afise|krata|elegxe|tsekare|pes|apla|mono|meta)'+NOT_LETTER;
const CLAUSE_END=new RegExp('[!?;\\n]|\\.(?=\\s|$)|\\s(?:because|since|while|so that|γιατι|επειδη|ενω|giati|epeidi|enw)\\s|'+
 '(?:,\\s*|\\s(?:and|but|then|so|και|αλλα|kai|alla)\\s+)(?='+NEXT+')','u');
const LIST=/\s*,\s*(?:(?:and|or|και|kai)\s+)?|\s+(?:and|or|nor|as well as|plus|&|και|or|ουτε|kai|oute)\s+/u;
// Negated write verbs (artefacts) and negated merge/deploy verbs.
const NEG_EN='without|w\\/o|do not|don\'t|dont|never|must not|mustn\'t|should not|shouldn\'t|cannot|can\'t|avoid|no need to|not allowed to';
const VERB_EN='touch\\w*|chang\\w*|modif\\w*|edit\\w*|alter\\w*|writ\\w*|overwrit\\w*|delet\\w*|remov\\w*|renam\\w*|commit\\w*|push\\w*|mak(?:e|ing) (?:any\\s+)?(?:code\\s+|file\\s+)?(?:changes|edits)';
const NEG_GR='χωρις\\s+να|μην|μη|να\\s+μην|δεν\\s+(?:θελω|πρεπει|επιτρεπεται)\\s+να|απαγορευεται\\s+να';
const VERB_GR='αγγιξ|αγγιζ|πειραξ|πειραζ|αλλαξ|αλλαζ|τροποποιησ|τροποποιει|ακουμπησ|ακουμπα|γραψ|γραφ|ξαναγραψ|σβησ|σβην|διαγραψ|μετονομασ';
const NEG_GL='xoris\\s+na|xwris\\s+na|horis\\s+na|choris\\s+na|min|mhn|na\\s+min|den\\s+(?:thelo|thelw|prepei)\\s+na';
const VERB_GL='agg?ix|agg?iks|agg?iz|peirax|peiraks|peiraz|pirax|piraks|allax|allaks|allaz|tropopoi|akoumpis|graps|grapse|grafeis|svis|diagraps|metonomas';
const PRON='(?:(?:το|τα|τον|την|τις|τους|to|ta|ton|tin|tis|tous)\\s+)?';
// Each object is captured in a lookahead, so a later restriction inside an earlier one's span ("without touching
// scripts and do not touch tests") is still found as its own match.
const RESTRICTION=[
 new RegExp('\\b(?:'+NEG_EN+')\\s+(?:(?:any|ever|even)\\s+)?(?:'+VERB_EN+')(?:\\s+(?:to|in|on|into|with|of))?(?![\\p{L}])(?=(.*))','gu'),
 /\b(?:no|without|zero)\s+(?:any\s+)?((?:code|source|file|repo|repository)\s+)?(?:changes|edits|modifications|writes|commits)\b(?:\s+(?:to|in|on|of)\s+(?=(.*)))?/gu,
 new RegExp('(?:'+NEG_GR+')\\s+'+PRON+'(?:'+VERB_GR+')\\p{L}*(?=(.*))','gu'),
 /(?:χωρις|διχως|καμια|καμμια|δεν\s+θελω(?:\s+να\s+γινουν)?|οχι)\s+(?:καμια\s+|καθολου\s+)?(?:αλλαγ|τροποποιησ|επεμβασ|εγγραφ)\p{L}*(?:\s+(?:στ\p{L}*|σε)\s+(?=(.*)))?/gu,
 new RegExp('(?<![\\p{L}])(?:'+NEG_GL+')\\s+'+PRON+'(?:'+VERB_GL+')\\p{L}*(?=(.*))','gu'),
 /\b(?:xoris|xwris|horis|choris|kamia|oxi|den thelo)\s+(?:kamia\s+)?(?:allag|tropopoiis|eggraf)\p{L}*(?:\s+(?:st\p{L}*|se)\s+(?=(.*)))?/gu,
 // "Μην κάνεις αλλαγές στον κώδικα", "να μην γίνει καμία αλλαγή", "min kaneis allages": a negated "make/do" + change noun
 new RegExp('(?:'+NEG_GR+')\\s+(?:κανεις|κανετε|κανε|γινει|γινουν|φερεις|προχωρησεις\\s+σε)\\s+(?:καμια\\s+|καμμια\\s+|καθολου\\s+|αλλες\\s+)?'+
  '(?:αλλαγ|τροποποιησ|επεμβασ|εγγραφ)\\p{L}*(?:\\s+(?:στ\\p{L}*|σε)\\s+(?=(.*)))?','gu'),
 new RegExp('(?<![\\p{L}])(?:'+NEG_GL+')\\s+(?:kaneis|kanete|kane|ginei|ginoun)\\s+(?:kamia\\s+|katholou\\s+)?'+
  '(?:allag|tropopoiis|eggraf)\\p{L}*(?:\\s+(?:st\\p{L}*|se)\\s+(?=(.*)))?','gu')
];
const NO_MERGE=[
 new RegExp('\\b(?:'+NEG_EN+')\\s+(?:auto[- ]?)?merg\\w*|\\bno\\s+(?:auto[- ]?)?merg\\w*','u'),
 new RegExp('(?:'+NEG_GR+'|'+NEG_GL+'|χωρις|xoris)\\s+'+PRON+'(?:(?:κανεις|kaneis|γινει|ginei)\\s+)?(?:merge|συγχωνευσ\\p{L}*)','u')
];
const LEAVE=[
 /\b(?:leave|keep)\s+((?:[^.;!?\n]|\.(?=\S)){0,120}?)\s+(?:alone|untouched|unchanged|intact|as[- ]is|(?:exactly\s+)?(?:just\s+)?(?:as|the way)\s+(?:it|they)\s+(?:is|are|was|were))\b/gu,
 /(?:^|[,.;!?]\s*|\s(?:and|but)\s)(?:the\s+)?((?:[^,.;!?]|\.(?=\S)){0,60}?)\s+(?:must|should|has to|have to|needs to|need to)\s+(?:stay|remain|be left)\s+(?:untouched|unchanged|intact|as it is|as they are)\b/gu,
 /(?:αφησε|αφηστε|κρατα|κρατηστε)\s+((?:[^.;!?\n]|\.(?=\S)){0,120}?)\s+(?:(?:ακριβως\s+)?(?:οπως\s+(?:ειναι|ηταν|εχει|εχουν)|ως\s+εχει)|ανεγγιχτ\p{L}*|αθικτ\p{L}*|αναλλοιωτ\p{L}*)/gu,
 /\b(?:afise|afhse|afiste|krata)\s+((?:[^.;!?\n]|\.(?=\S)){0,120}?)\s+(?:(?:akrivos|akrivws|akribws)\s+)?(?:(?:opos|opws)\s+(?:einai|itan|exei)|os exei|ws exei|anegixt\p{L}*|anegxit\p{L}*|athikt\p{L}*)/gu
];
// Whole-request read-only wording that has no object.
const READ_ONLY=[
 /read[ -]?only|\bleave (?:the )?(?:code|files?) alone/u,
 /\b(?:do not|don't|dont|never|must not)\s+(?:fix\w*|patch\w*|(?:open|create) (?:a )?(?:branch|pr|pull request))\b/u,
 /\b(?:only|just) (?:a |an )?(?:report|investigat\w*|explain|diagnos\w*)\b|\b(?:report|investigat(?:e|ion)|diagnos(?:e|is)|checks?) only\b/u,
 /(?:μην|μη|χωρις\s+να|δεν\s+θελω\s+να)\s+(?:(?:το|τα)\s+)?διορθωσ/u,
 /(?:μονο|απλως) (?:(?:θελω|ενα|μια|να|δωσε|κανε|εναν) )*(?:report|αναφορ|διαγνωσ|διερευν|ελεγχ|τσεκαρ)/u,
 /\b(?:min|mhn|xoris na)\s+(?:(?:to|ta)\s+)?diorthos|\bmono (?:ena |na )?(?:report|anafor|elegx)/u,
 /\b(?:do not|don't|dont|never|no need to)\s+(?:start|open|create|launch|kick off|assign|hand off)\s+(?:a |an |any )?(?:(?:developer|coding|code)\s+)?(?:task|job|mission|work)\b/u,
 /(?:μην|μη|χωρις\s+να|δεν\s+θελω\s+να)\s+(?:ξεκινησ|ανοιξ|δημιουργησ|αναθεσ|στειλ)\p{L}*\s+(?:(?:καμια|καμμια|καποια|μια|ενα|εναν)\s+)?(?:developer|εργασι\p{L}*\s+κωδικα|task)/u,
 /\b(?:min|mhn|xoris na)\s+(?:ksekinis|xekinis|anoix|anoiks|dimiourgis|anathes|steil)\p{L}*\s+(?:(?:kamia|kapoia|mia|ena)\s+)?(?:developer|task)/u
];
function classifyItem(raw,r){
 const item=raw.trim().replace(/^[\s"'«(]+|[\s"'»)]+$/gu,'').replace(DETERMINER,'').trim();
 if(!item||PRONOUN.test(item)){r.repository=true;return}
 // An absolute or traversing path can never be mapped to the project's scope.
 if(/(?:^|[\s/])\.\.(?:\/|$)|(?:^|\s)\/[a-z0-9]/u.test(item)){r.repository=true;r.unresolved.add(item);return}
 if(WHOLE.test(item)&&OTHER.test(item))return;// "anything else": a minimal-change requirement
 const literals=[...item.matchAll(PATH_LITERAL)].map(m=>m[1]).filter(looksLikePath);
 if(literals.length){
  for(const path of literals)if(protectablePath(path))r.paths.add(path);else{r.repository=true;r.unresolved.add(item)}
  return;
 }
 let rest=item,area=false;
 for(const [path,pattern] of AREA)if(pattern.test(item)){r.paths.add(path);area=true}
 if(area){for(const phrase of AREA_PHRASE)rest=rest.replace(phrase,' ');if(WHOLE.test(rest)&&!OTHER.test(rest))r.repository=true;return}
 if(WHOLE.test(item)){r.repository=true;return}
 if(PRODUCT.test(item)||GUARANTEED.test(item))return;
 r.repository=true;r.unresolved.add(item);
}
function classifyObject(object,r){
 const span=String(object||'').split(CLAUSE_END)[0];
 const items=span.split(LIST).filter(item=>item!==undefined);
 if(!items.some(item=>item.trim())){r.repository=true;return}
 for(const item of items)if(item.trim())classifyItem(item,r);
}
export function requestRestrictions(message){
 const text=normalized(message);
 const r={repository:READ_ONLY.some(pattern=>pattern.test(text)),paths:new Set(),unresolved:new Set(),
  noMerge:NO_MERGE.some(pattern=>pattern.test(text))};
 for(const pattern of RESTRICTION)for(const match of text.matchAll(pattern))
  classifyObject(match.slice(1).filter(part=>part!==undefined).join(' '),r);
 for(const pattern of LEAVE)for(const match of text.matchAll(pattern))classifyObject(match[1],r);
 return Object.freeze({repository:r.repository,paths:Object.freeze([...r.paths].sort()),
  unresolved:Object.freeze([...r.unresolved].sort()),noMerge:r.noMerge});
}
export function explicitReadOnly(message){
 const text=normalized(message);
 return requestRestrictions(text).repository||diagnosticKinds(text).length>0;
}

// ---------------------------------------------------------------------------------------------------
// Request intent.
const OPINION=/^(?:τι (?:πιστευεις|νομιζεις|λες)|ti (?:pisteveis|pistevis|nomizeis|nomizis|les)|what (?:do you think|is|are|was|were)|how (?:does|do|is)|should (?:we|i)|would it|do you think)/u;
// A request anchor: start of the message or sentence, a conjunction, or a polite request.
const ANCHOR='(?:^|[.!;,:?]\\s*|\\s(?:and|then|also|και|μετα|επισης|kai|meta|episis)\\s+|(?:^|\\s)(?:please|pls|just|only|simply|can you|could you|would you|will you|απλα|απλως|μονο|apla|aplws|mono|παρακαλω|μπορεις να|μπορειτε να|θελω να|mporeis na|mporeite na|thelo na|thelw na)\\s+)';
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
 const {paths,noMerge}=requestRestrictions(message);
 const luna=directorId==='listening-director';
 const own=MODES.includes(mode);
 const writes=own||(!luna&&routed===true&&mode==='conversation');
 return Object.freeze({v:AUTHORITY_VERSION,mode:own||!writes?mode:'code_change',writes,
  basis:own||!writes?'owner_message':'director_route',protectedPaths:paths,...(noMerge?{noMerge:true}:{})});
}
// A protected path covers itself and everything beneath it, whether or not it was written with a trailing slash:
// "js/vendor" may be a file or a directory, so it is treated as both ("js/vendor", "js/vendor/x.js"), never as a
// prefix of a sibling ("js/vendor.js"). One rule for intake, the authority check, the SQL trigger and the PR files.
export function pathCovers(protectedPath,path){
 const p=String(protectedPath).toLowerCase().replace(/\/+$/,''),a=String(path).toLowerCase().replace(/\/+$/,'');
 return p.length>0&&(a===p||a.startsWith(p+'/'));
}
// A writable scope entry is removed when a protected path covers it. A protected path inside a writable directory
// is enforced on the PR's changed files.
export function scopeConflict(allowed,protectedPath){
 return pathCovers(protectedPath,allowed);
}
export function protectedFile(filename,protectedPaths){
 return (protectedPaths||[]).some(p=>pathCovers(p,filename));
}
export function authorityAllows(authority,spec){
 if(!authority||typeof authority!=='object'||authority.v!==AUTHORITY_VERSION||authority.writes!==true||
  !MODES.includes(authority.mode)||!Array.isArray(authority.protectedPaths)||authority.protectedPaths.length>16||
  !authority.protectedPaths.every(protectablePath)||
  (authority.noMerge!==undefined&&authority.noMerge!==true))return false;
 const allowed=Array.isArray(spec?.allowedPaths)?spec.allowedPaths:[];
 return !allowed.some(path=>authority.protectedPaths.some(p=>scopeConflict(path,p)));
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// A due routine the owner configured (Phase 5) is its own standing decision: only the routine SQL creates
// these rows, with the server-side routines_start_work switch. paperworld_v5_queue_task then sets task_v1.
// A1.6: a routine mission written with a v2 contract is trusted only when that contract is a writing routine contract
// of exactly this routine, slot and project (the database attested it before the mission could be planned). Rows
// staged before A1.6 carry no contract and are read exactly as before.
export function trustedRoutine(mission){
 const {policy,project_id:project}=mission||{};
 if(!(policy?.source==='routine'&&['draft_review_only','task_v1'].includes(policy.executionMode)&&UUID.test(policy.routineId||'')&&
  typeof policy.scheduledAt==='string'&&Number.isFinite(Date.parse(policy.scheduledAt))&&isEngineProject(project)))return false;
 if(!Object.hasOwn(policy,'contract'))return true;
 const c=policy.contract;
 return !!c&&typeof c==='object'&&c.writes===true&&c.project===project&&c.provenance?.basis==='routine'&&
  c.provenance?.ref?.routineId===policy.routineId&&c.provenance?.ref?.scheduledAt===policy.scheduledAt;
}
// A1.7: a CI initiative that carries a v2 contract (paperworld-watch) is trusted only when the contract grants writes
// and names exactly this row's CI key, run and project; rows without a contract read as before.
export function trustedInitiativeContract(mission){
 const {policy,project_id:project}=mission||{};
 if(!policy||!Object.hasOwn(policy,'contract'))return true;
 const c=policy.contract;
 return !!c&&typeof c==='object'&&c.writes===true&&c.project===project&&c.provenance?.basis==='ci_initiative'&&
  typeof policy.initiativeKey==='string'&&c.provenance?.ref?.initiativeKey===policy.initiativeKey&&
  typeof policy.initiativeRun==='string'&&c.provenance?.ref?.run===policy.initiativeRun;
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
 if(policy.initiative===true||policy.lunaExecution==='ci_repair')
  return trustedInitiativeContract(mission)&&(project!=='listening'||trustedLunaInitiative(mission));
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
// A1.2 (structured intent) reads the same names and the same normalisation; nothing here changes for A0.
export const DIAGNOSTIC_NAMES=Object.freeze(DIAGNOSTICS.map(([kind,name])=>Object.freeze([kind,name])));
export const normalizeMessage=message=>normalized(message);
// Request and denial verbs come from ONE list per language, so a verb that can request a diagnostic can always be
// denied too ("examine Data Health" / "do not examine Data Health").
const DIAG_VERB_EN='run|request|check|show|use|using|examine|investigate|inspect|refresh|fetch|start|get|verify';
const DIAG_VERB_GR='χρησιμοποι|τρεξ|ελεγξ|εξετασ|διερευνησ|ζητησ|δειξ';
const DIAG_VERB_GL='xrisimopoi|xrhsimopoi|trex|treks|elegx|ekseta|exeta|dierevn';
const REQUEST=new RegExp('(?:\\b(?:'+DIAG_VERB_EN+'|via|through|latest)\\b|'+DIAG_VERB_GR+'|κανε(?!\\p{L})|τελευται|μεσω|'+
 '\\b(?:'+DIAG_VERB_GL+'|mesw|meso)\\p{L}*)','u');
const DENY=new RegExp('(?:\\b(?:do not|don\'t|dont|never|avoid|without|no need to)\\s+(?:'+DIAG_VERB_EN+')\\w*|'+
 '(?:μην|μη|χωρις να|δεν θελω να)\\s+(?:'+DIAG_VERB_GR+')|'+
 '\\b(?:min|mhn|xoris na|xwris na|den thelo na|den thelw na)\\s+(?:'+DIAG_VERB_GL+'))','u');
// An informational question ("How do I use Data Health?", "Τι κάνει το App Inspector;", "Pws douleuei to Data Health")
// asks ABOUT a diagnostic, not for a run. A question about the latest results that also names a request word is still
// a request ("Τι δείχνει το τελευταίο Data Health;"), and so is a request to Luna ("Can you run Data Health?").
const INFO_QUESTION=new RegExp('^(?:(?:hey|hi|luna|λουνα)\\s+)*(?:'+
 'how (?:do|does|can|could|should|would) (?:i|we|one|it|they|you use)|how to|what (?:is|are|does|do)|why (?:is|are|does|do)|(?:can|could|should) (?:i|we)|'+
 'πως (?:να|μπορω|μπορουμε|χρησιμοποι|δουλευ|λειτουργ|γινεται|ξεκιν)|τι (?:ειναι|κανει|κανουν|σημαινει)|γιατι|'+
 '(?:pws|pos) (?:na|mporo|mporw|xrisimopoi|xrhsimopoi|doulev|douleu|leitourg|ginetai)|ti (?:einai|kanei|kanoun|simainei)|giati)\\p{L}*'+NOT_LETTER,'u');
const ABOUT_RESULTS=/\b(?:latest|last|current|now|today|results?|status|state|say|says|show|shows|found)\b|τελευται|τρεχουσ|τωρα|σημερα|κατασταση|αποτελεσμ|δειχν|λε(?:ει|νε)|βρηκ|teleutai|trexous|twra|tora|simera|katastas|apotelesm|deixn|leei/u;
const informational=clause=>INFO_QUESTION.test(clause.trim())&&!ABOUT_RESULTS.test(clause);
export function diagnosticKinds(message){
 const clauses=normalized(message).split(/[.!?;·,\n]|\b(?:but|however)\b|(?<!\p{L})αλλα(?!\p{L})/u);
 return DIAGNOSTICS.filter(([,name])=>{
  const matching=clauses.filter(clause=>name.test(clause));
  return matching.some(clause=>REQUEST.test(clause)&&!informational(clause))&&!matching.some(clause=>{
   const denial=DENY.exec(clause);
   return denial&&name.test(clause.slice(denial.index+denial[0].length));
  });
 }).map(([kind])=>kind);
}
export function wantsInvestigation(message){
 return /read[ -]?only|no (?:code |file )?changes|do not (?:edit|change|modify)|without (?:editing|changes)|investigat|diagnos|διερευν|ελεγξ|χωρις αλλαγ|μην αλλαξ/u.test(normalized(message));
}
