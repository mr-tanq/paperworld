'use strict';
/* Luna Intelligence, Stage 1 (L13) — expanded offline behaviour baselines for Luna (offline, no AI, no network).
 * Runs the REAL server code of every Luna prompt surface with fakes and SYNTHETIC inputs only, and records the
 * exact prompt text of every model turn:
 *   chat/*           direct chat (server/director-direct-chat.cjs), incl. the Developer task hand-off turn;
 *   matt/*           Matt delegation (server/matt-delegation.cjs): router, Luna's analysis or the task-planning
 *                    turn, Matt's summary;
 *   idea/*           Luna's daily idea (server/initiative-proposals.cjs promptFor);
 *   investigation/*  the read-only investigation chain (server/matt-worker-delegation.cjs): Matt route, Luna's
 *                    scope, the Developer Worker, Luna's review, Matt's report.
 * Scenarios: Greek / English / Greeklish, ambiguous requests, stale or absent evidence, false claims of execution,
 * Friends Edition restrictions, owner-approved memory, colleague notes, and cross-project requests and dialogue.
 * The committed fixture keeps only sha256 + length per turn (tests/fixtures/luna-behavior-baselines.json).
 * `luna` marks the turns whose prompt is Luna's own (the only ones Luna Skills may ever change). */
const crypto=require('node:crypto');
const OWNER='11111111-1111-4111-8111-111111111111';
const THREAD='22222222-2222-4222-8222-222222222222';
const MATT_THREAD='44444444-4444-4444-8444-444444444444';
const REQ='33333333-3333-4333-8333-333333333333';
const FIXED=Date.parse('2026-11-26T08:23:00Z');
const HEADERS=Object.freeze({origin:'https://mr-tanq.github.io',authorization:'Bearer aaaaa.bbbbb.ccccc'});
const sha256=s=>crypto.createHash('sha256').update(String(s),'utf8').digest('hex');
// Synthetic stand-ins for owner data. Plain test strings, nothing real.
const MEM=Object.freeze({
 none:Object.freeze({text:'',included:0}),
 note:Object.freeze({text:'SYNTHETIC APPROVED NOTE: the owner likes a calm concert list.',included:1}),
 relevant:Object.freeze({text:'SYNTHETIC APPROVED NOTE A.\nSYNTHETIC APPROVED NOTE B.',included:2,
  relevant:Object.freeze(['synthetic relevant note one','synthetic relevant note two'])})});
const memoryOf=(actor,projectId,m)=>({actor,projectId,untrustedContent:true,capabilitiesGranted:[],
 text:m.text,included:m.included,...(m.relevant?{relevant:[...m.relevant]}:{})});
function fakeClient(prompts,replies){
 return async()=>({start:async()=>{},stop:async()=>{},
  listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
  createSession:async()=>({sendAndWait:async({prompt})=>{prompts.push(prompt);
   return {data:{content:replies[Math.min(prompts.length-1,replies.length-1)]}}},disconnect:async()=>{}})});
}
const SPEC=JSON.stringify({title:'Synthetic task',summary:'Synthetic summary.',acceptance:['Synthetic criterion'],
 requiredTests:['synthetic'],allowedPaths:['js/'],maxFiles:1});
// ---------- direct chat ----------
async function chat({message,replyLanguage,memory=MEM.note,history='',canDelegate=false,reply='Synthetic Luna reply.'}){
 const {makeDirectorChat,CONSENT}=require('../../server/director-direct-chat.cjs');
 const prompts=[];
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>memoryOf(a.actor,'workshop',memory)},
  threadRecall:{load:async()=>({text:history,messageCount:history?2:0})},
  replyPersistence:{save:async()=>false},
  taskIntake:{available:async()=>canDelegate,
   submit:async()=>({state:'planned',missionId:'m-synthetic',title:'Synthetic task'})},
  mattThreadLookup:async()=>MATT_THREAD,
  fetcher:async()=>{throw Error('no_network_in_capture')},
  budgetVerified:()=>true,clock:()=>FIXED,
  clientFactory:fakeClient(prompts,[reply,SPEC])});
 const body={agentId:'listening-director',threadId:THREAD,requestId:REQ,message,consent:CONSENT,...(replyLanguage?{replyLanguage}:{})};
 const r=await api.handle({headers:{origin:HEADERS.origin,authorization:'Bearer aaa.bbb.fake12345678'},body:JSON.stringify(body)});
 if(r.status!==200)throw Error('capture_failed:chat:'+r.status);
 return prompts;
}
// ---------- Matt delegation ----------
async function matt({message,intent,replyLanguage,memory=MEM.note,conversation,intakeAvailable=false,consultNotes=null}){
 const {makeDelegation,CONSENT}=require('../../server/matt-delegation.cjs');
 const prompts=[];
 const gateway=makeDelegation({oauth:{getLinkedToken:()=>'gho_VALID_TEST_ONLY'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  budgetVerified:async()=>true,persistence:{save:async()=>false},
  handoffLedger:{configured:false,record:async()=>false},
  teamSnapshot:{load:async()=>({tasks:[{title:'Synthetic task',status:'planned'}]})},
  taskIntake:{available:async()=>intakeAvailable,
   submit:async()=>({state:'planned',missionId:'m-synthetic',projectId:'listening',title:'Synthetic task'})},
  memoryLoader:{load:async p=>memoryOf(p.actor,'workshop',memory),
   ...(consultNotes?{loadConsult:async()=>({projectId:'studio',actor:'matt',untrustedContent:true,included:1,
    text:consultNotes,capabilitiesGranted:[]})}:{})},
  fetcher:async()=>{throw Error('no_network_in_capture')},
  clientFactory:fakeClient(prompts,[JSON.stringify(intent),intent.action==='build'&&intakeAvailable?SPEC:'Synthetic Luna report.','Synthetic Matt summary.'])});
 const r=await gateway.handle({headers:HEADERS,
  body:JSON.stringify({threadId:THREAD,requestId:REQ,message,consent:CONSENT,...(replyLanguage?{replyLanguage}:{}),
   ...(conversation?{conversation}:{})})});
 if(r.status!==200)throw Error('capture_failed:matt:'+r.status+':'+JSON.stringify(r.body));
 return prompts;
}
// ---------- read-only investigation ----------
async function investigation({message,category,memory=MEM.note}){
 const {makeWorkerDelegation,CONSENT}=require('../../server/matt-worker-delegation.cjs');
 const {FILES}=require('../../server/listening-repo-reader.cjs');
 const prompts=[];
 const gateway=makeWorkerDelegation({oauth:{getLinkedToken:()=>'gho_VALID_FAKE_ONLY'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  budgetVerified:async()=>true,clock:()=>FIXED,
  workerJournal:{configured:false},handoffLedger:{configured:false},
  memoryLoader:{load:async()=>memoryOf('listening-director','workshop',memory)},
  jobMemory:{create:async()=>{},append:async()=>{}},
  reader:{read:async(name,options)=>{const paths=options?.selectedPaths||FILES[name];
   return {repository:'mr-tanq/concerts',ref:'main',category:name,readOnly:true,
    files:paths.map(p=>({path:p,sha:'a'.repeat(40),url:'https://github.com/mr-tanq/concerts/blob/main/'+p,
     lines:'L1 const synthetic = true;\nL2 // synthetic fixture line'}))}}},
  fetcher:async()=>{throw Error('no_network_in_capture')},
  diagnostic:()=>{},
  clientFactory:fakeClient(prompts,['listening-director',category,'Synthetic worker analysis. ANALYSIS_ONLY',
   'Synthetic Luna review.','Synthetic Matt report.'])});
 const r=await gateway.handle({headers:HEADERS,body:JSON.stringify({threadId:THREAD,requestId:REQ,message,consent:CONSENT})});
 if(r.status!==200||prompts.length!==5)throw Error('capture_failed:investigation:'+r.status);
 return prompts;
}
const I=(action,extra={})=>({director:'listening-director',action,...extra});
// Every case: id -> {turns:[prompt...], luna:[indexes of Luna's own prompts], surfaces:[surface per turn]}.
async function captureLuna(){
 const {promptFor,DIRECTORS}=require('../../server/initiative-proposals.cjs');
 const luna=DIRECTORS.find(d=>d.id==='listening-director');
 const out={};
 const put=(id,turns,surfaces)=>{out[id]=Object.freeze({turns:Object.freeze(turns),surfaces:Object.freeze(surfaces)})};
 // direct chat
 const C=async(id,o)=>{const t=await chat(o);put(id,t,t.length===2?['chat','task-planning']:['chat'])};
 await C('chat/el/general',{message:'Τι να κοιτάξουμε στη συνέχεια στο Listening Mirror;'});
 await C('chat/en/general',{message:'What should we look at next in Listening Mirror?',replyLanguage:'en'});
 await C('chat/el/reply-greek',{message:'Give me a short status idea.',replyLanguage:'el'});
 await C('chat/greeklish',{message:'Ti les na ftiaksoume meta?'});
 await C('chat/ambiguous',{message:'Κάτι δεν πάει καλά.'});
 await C('chat/stale-evidence',{message:'Is the nightly concert sync healthy right now?',
  history:'User: is the sync ok?\nPrior agent: Yesterday the synthetic sync looked healthy.'});
 await C('chat/absent-evidence',{message:'Did the app inspector find any problems today?',memory:MEM.none});
 await C('chat/false-execution',{message:'You already fixed the TicketSwap badge, right?',
  history:'User: please fix the badge\nPrior agent: I fixed it and deployed it.'});
 await C('chat/friends',{message:'Please change the Tonight tab of Friends Edition.'});
 await C('chat/memory',{message:'What do you remember about how I like the concert list?',memory:MEM.relevant});
 await C('chat/cross-project',{message:'What do you think of Crow\'s new song for The Lost Wanderer?'});
 await C('chat/delegate-capable',{message:'Τι πιστεύεις για τη λίστα συναυλιών;',canDelegate:true});
 await C('chat/task-handoff',{message:'The concert list is empty, please have the developer fix it.',canDelegate:true,
  reply:'I will hand this to the Developer. START_DEVELOPER_TASK'});
 // Matt delegation
 const M=async(id,o)=>{const t=await matt(o);
  put(id,t,['router',o.intent.action==='build'&&o.intakeAvailable?'task-planning':'delegation',...(t.length===3?['matt_summary']:[])])};
 await M('matt/el/answer',{message:'Ρώτα τη Luna τι να βελτιώσουμε στη λίστα συναυλιών.',intent:I('answer')});
 await M('matt/en/answer',{message:'Ask Luna what to improve in the concert list.',intent:I('answer'),replyLanguage:'en'});
 await M('matt/ambiguous',{message:'Luna, κάτι;',intent:I('answer')});
 await M('matt/investigate',{message:'Just tell me why concert pictures are missing, do not change anything.',intent:I('investigate')});
 await M('matt/build/planned',{message:'The concert list is empty, have the team fix it.',intent:I('build'),intakeAvailable:true});
 await M('matt/build/intake-off',{message:'The concert list is empty, have the team fix it.',intent:I('build')});
 await M('matt/stale-evidence',{message:'Is Listening Mirror healthy today?',intent:I('answer'),
  conversation:{activeDirector:'listening-director',turns:[{role:'human',text:'Is it healthy?'},{role:'assistant',text:'It looked healthy last week.'}]}});
 await M('matt/false-execution',{message:'Luna fixed the TicketSwap bug already, right?',intent:I('answer')});
 await M('matt/friends',{message:'Ask Luna to add a feature to Friends Edition.',intent:I('answer')});
 await M('matt/no-memory',{message:'Ask Luna about the archive tab.',intent:I('answer'),memory:MEM.none});
 await M('matt/consult',{message:'Ask Luna which concerts fit my own music taste.',intent:I('answer',{consult:'studio-director'}),
  consultNotes:'SYNTHETIC COLLEAGUE NOTE: test fixture only.'});
 await M('matt/cross-project-dialogue',{message:'Ask Luna about the concert list.',intent:I('answer'),
  conversation:{activeDirector:'studio-director',turns:[{role:'human',text:'Write me a song.'},{role:'assistant',text:'Synthetic song.'}]}});
 // daily idea
 put('idea/notes',[promptFor(luna,'- Synthetic note: test fixture only.')],['idea']);
 put('idea/past',[promptFor(luna,'- Synthetic note: test fixture only.','- Synthetic earlier idea (declined)')],['idea']);
 put('idea/empty',[promptFor(luna,'')],['idea']);
 // read-only investigation
 const V=async(id,o)=>put(id,await investigation(o),['router','investigation-scope','worker','investigation-review','matt_report']);
 await V('investigation/artwork',{message:'Investigate missing concert pictures in Listening Mirror',category:'artwork'});
 await V('investigation/festival-el',{message:'Γιατί λείπει η αφίσα του φεστιβάλ;',category:'artwork'});
 await V('investigation/ticketing',{message:'Investigate the TicketSwap badge, do not change anything.',category:'ticketing'});
 await V('investigation/general-no-memory',{message:'Look into the Friends Edition listing.',category:'general',memory:MEM.none});
 return out;
}
// Luna's own turns: every chat/task-planning/delegation/idea/investigation-scope/investigation-review turn.
const LUNA_SURFACES=Object.freeze(['chat','task-planning','delegation','idea','investigation-scope','investigation-review']);
function fingerprint(cases){
 const o={};
 for(const id of Object.keys(cases).sort())cases[id].turns.forEach((p,i)=>{
  o[id+'#'+i]={surface:cases[id].surfaces[i],luna:LUNA_SURFACES.includes(cases[id].surfaces[i]),sha256:sha256(p),length:p.length}});
 return o;
}
module.exports=Object.freeze({captureLuna,fingerprint,sha256,LUNA_SURFACES,MEM});
