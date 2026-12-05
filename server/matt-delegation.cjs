/* PAPERWORLD project-isolated Directors: explicit multi-agent conversation, NO tools.
 * Matt (AI routing) → approved Director (analysis) → Matt (report).
 * All calls charge included GitHub AI Credits; no unattended background actions.
 */
'use strict';
const {preferSmart}=require('./model-choice.cjs');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createSupabaseGuard}=require('./supabase-identity-guard.cjs');
const {createSafeSessionConfig}=require('./matt-session-config.cjs');
const {createApprovedDirectorMemory,formatDirectorMemory,formatConsultMemory}=require('./approved-director-memory.cjs');
// Skills Engine V1 step 3: Crow's bible + practice, recomposed from layers (same bytes).
const {crowContext}=require('./crow/crow-context.cjs');
// Skills Engine V1 step 4: one ledger run per Crow AI execution (hashes and counts only).
const {createOutcomeLedger}=require('./skills/outcome-ledger.cjs');
// Luna Intelligence Stage 2 (L15/L16): Luna's own turns in the same ledger (OFF by default). Matt's turns are never Luna's.
const {createLunaOutcomes,facts:lunaFacts}=require('./luna/luna-outcomes.cjs');
const {buildReferenceDossier}=require('./crow-reference-dossier.cjs');
// L12: shared Director Context Composer (layers + manifest, no I/O).
const directorContext=require('./director-context/recipes.cjs');
// Luna Intelligence Stage 1: Luna Skills selector (existing Skills Engine; OFF by default).
const {lunaSkills}=require('./luna/luna-skills.cjs');
const {parseIntent,routePrompt}=require('./matt-semantic-router.cjs');
const {lunaMode,diagnosticKinds,missionAcknowledgement,investigate,investigationPrompt,readyInvestigation,investigationReviewed,isReview,loadMaintenanceEvidence,maintenancePlanPrompt,maintenancePlan}=require('./luna/execution.cjs');
const {buildTaskPrompt}=require('./v5-task-planner.cjs');
const {makeMattTaskIntake}=require('./v5-matt-task-intake.cjs');
// Shared Autonomy A1.4: contract mode (deterministic narrowing) and contextual confirmation. Both off by default.
const A1=require('./authority/a1-contracts.cjs');
const {makeOwnerProposals,makeProposalStore,serviceQuery,correctionId,readOfferLine,offerLinePrompt}=require('./authority/owner-proposals.cjs');
const {encode:encodeMattMessage}=require('../js/matt-history.js');
const {createMattPersistence,fitsReply:fitsMattReply}=require('./matt-conversation-persistence.cjs');
const {makeTeamHandoffLedger}=require('./team-handoff-ledger-v5.cjs');
const {makeMattTeamSnapshot,teamSummary,asksAboutVillage}=require('./matt-team-snapshot.cjs');
const ORIGIN='https://mr-tanq.github.io';
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const CONSENT='MATT_DIRECTOR_UP_TO_THREE_AI_TURNS';
const CONTEXT_DIRECTORS=new Set(['listening-director','studio-director','pokemon-director']);
function parseConversation(value){
 if(value===undefined||value===null)return null;
 if(!value||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).sort().join(',')!=='activeDirector,turns'||
  (value.activeDirector!==null&&!CONTEXT_DIRECTORS.has(value.activeDirector))||
  !Array.isArray(value.turns)||value.turns.length>8)return false;
 if(value.turns.length&&value.activeDirector===null)return false;
 for(const turn of value.turns){
  if(!turn||typeof turn!=='object'||Array.isArray(turn)||
   Object.keys(turn).sort().join(',')!=='role,text'||
   !['human','assistant'].includes(turn.role)||typeof turn.text!=='string'||
   !turn.text.trim()||turn.text.length>(turn.role==='human'?600:900))return false;
 }
 return {activeDirector:value.activeDirector,turns:value.turns.map(t=>({role:t.role,text:t.text}))};
}
const WELLBEING_CONSENT='SHARE_APPROVED_WELLBEING_MEMORY_FOR_THIS_TURN';
const TARGETS=Object.freeze(['auto','listening-director','studio-director',
 'pokemon-director','wellbeing-director']);
const CAPABILITIES=Object.freeze({
 'listening-director':Object.freeze({
  name:'Listening Mirror Director',project:'Listening Mirror',
  domain:'The Listening Mirror app (concert discovery and recommendations, listening data, setlists, '+
   'tickets, its UI and data workflows) and the separate, monitor-only Friends Edition. '+
   'No repository, web or live production access and no execution.',
  reportsTo:'matt'
 }),
 'studio-director':Object.freeze({
  name:'The Lost Wanderer Director',project:'The Lost Wanderer',
  domain:'The Lost Wanderer musical history, album timelines, artistic direction, '+
   'songwriting, visual identity and unreleased concepts. Clearly distinguish '+
   'older drafts from released or approved canon. No catalog or file access.',
  reportsTo:'matt'
 }),
 'pokemon-director':Object.freeze({
  name:'Pokémon Echoes Director',project:'Pokémon Echoes',
  domain:'Godot 4 Android 2D pixel RPG, map, character sprites, narrative, '+
   'battle prototypes and design decisions. No source access or changes.',
  reportsTo:'matt'
 }),
 'wellbeing-director':Object.freeze({
  name:'Wellbeing Director',project:'Wellbeing',
  domain:'Careful discussion of user-approved wellness history and exercise '+
   'preferences; not a medical professional, avoid diagnosis or unsafe '+
   'prescriptions. Treat all personal context as sensitive and never share with '+
   'other projects, Matt routing or Workers.',
  reportsTo:'matt'
 })
});
// When Matt cannot hand a request over (private projects are never routed
// automatically), he says plainly who to talk to. Keyword hint only: no AI,
// nothing from the private projects is read.
function whoToAsk(message){
 const t=String(message||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 if(/μετοχ|μαικ|mike|etf|χαρτοφυλακ|degiro|επενδυ|crypto|κρυπτο|stock|portfolio|invest|μερισμ|nasdaq/.test(t))
  return 'Για τις μετοχές και τα ETF σου μίλα κατευθείαν με τον Mike: πάτα «Ομάδα» → Mike. Είναι ιδιωτικά, γι\' αυτό δεν τα αναλαμβάνω εγώ. Τις τιμές τις βλέπεις και στις Εργασίες → Markets.';
 if(/james|τζειμς|μαγαζ|etsy|προιον|βιτριν|shop/.test(t))
  return 'Για το μαγαζί μίλα κατευθείαν με τον James: πάτα «Ομάδα» → James. Τα προϊόντα του είναι στις Εργασίες → Digital Shop.';
 if(/dave|ντειβ|προπονη|γυμναστ|διατροφ|υγει|wellbeing|ασκηση/.test(t))
  return 'Για προπόνηση και διατροφή μίλα κατευθείαν με τον Dave: πάτα «Ομάδα» → Dave. Είναι ιδιωτικά, γι\' αυτό δεν τα αναλαμβάνω εγώ.';
 return 'Δεν κατάλαβα σε ποιον να το δώσω. Πες μου για ποιο project είναι (Luna, Joey, Crow, James, Dave ή Mike) ή μίλα κατευθείαν μαζί τους από την «Ομάδα».';
}
function makeDelegation({oauth,clientFactory,guard,memoryLoader=null,persistence=null,fetcher=globalThis.fetch,
 handoffLedger=null,taskIntake=null,teamSnapshot=null,outcomeLedger=null,lunaOutcomes=null,ownerProposals=null,
 contracts=()=>A1.contractsEnabled(),
 budgetVerified=()=>process.env.PAPERWORLD_COPILOT_BUDGET_VERIFIED==='yes',
 diagnostics=stage=>console.warn('[PAPERWORLD director handoff]',stage),
 now=Date.now}={}){
 const runs=outcomeLedger||createOutcomeLedger({fetcher});
 const outcomes=lunaOutcomes||createLunaOutcomes({ledger:runs});
 const proposals=ownerProposals||makeOwnerProposals({enabled:()=>A1.confirmationsEnabled(),
  store:makeProposalStore({query:serviceQuery({fetcher})})});
 if(!oauth||typeof oauth.getLinkedToken!=='function'||typeof clientFactory!=='function')
  throw Error('Trusted dependencies required');
 const identity=guard||createSupabaseGuard({
  baseUrl:'https://jrevhzvrgenucuozjowm.supabase.co',
  publicKey:'sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL',fetcher
 });
 const approvedMemory=memoryLoader||createApprovedDirectorMemory({fetcher,identity});
 const history=persistence||createMattPersistence({fetcher});
 const teamLedger=handoffLedger||makeTeamHandoffLedger({fetcher});
 const codingIntake=taskIntake||makeMattTaskIntake({fetcher});
 const teamView=teamSnapshot||makeMattTeamSnapshot({fetcher});
 if(typeof history.save!=='function')throw Error('invalid_persistence');
 if(typeof approvedMemory.load!=='function')throw Error('memory_loader_required');
 const busy=new Set(),spent=new Map();
 const deny=(status,error)=>({status,body:{error}});
 const clear=()=>{for(const [id,time] of spent)if(time<now())spent.delete(id)};
 async function handle({headers={},body,onProgress=()=>{}}={}){
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(typeof body!=='string'||Buffer.byteLength(body)>26000)return deny(413,'invalid_body');
  let data;
  try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  const conversation=parseConversation(data?.conversation);
  if(conversation===false)return deny(400,'invalid_conversation_context');
  if(!data||!UUID.test(data.threadId||'')||!UUID.test(data.requestId||'')||
   typeof data.message!=='string'||!data.message.trim()||data.message.length>1200||
   data.consent!==CONSENT||!['auto','el','en'].includes(data.replyLanguage??'auto')||!TARGETS.includes(data.targetDirector??'auto')||
   (data.targetDirector==='wellbeing-director'&&
    data.wellbeingConsent!==WELLBEING_CONSENT)||
   (data.wellbeingConsent!==undefined&&
    (data.targetDirector!=='wellbeing-director'||
     data.wellbeingConsent!==WELLBEING_CONSENT)))
   return deny(400,'explicit_multi_call_consent_required');
  let ownerId;
  try{
   const account=await identity.authenticate(bearer.slice(7));
   ownerId=account.ownerId;
   if(!await identity.ownsThread({threadId:data.threadId,ownerId,
     agentId:'matt',token:bearer.slice(7)}))return deny(404,'thread_not_found');
  }catch(_){return deny(401,'unauthorized')}
  // A1.4: every accepted owner message of Matt's thread takes its place in the thread FIRST, before any early return
  // (status questions included), so a later short confirmation can only answer the reply that directly preceded it.
  await proposals.turn({ownerId,threadId:data.threadId,requestId:data.requestId});
  // An authenticated read of the real team ledger is not a paid AI request.
  // Handle clearly phrased status questions before requiring Copilot or OAuth.
  if((data.targetDirector??'auto')==='auto'&&asksAboutVillage(data.message)){
   let snapshot=null;
   try{snapshot=await teamView.load(ownerId)}catch(_){}
   const reply=teamSummary(snapshot,data.message);
   let persisted=false;
   try{persisted=await history.save({threadId:data.threadId,ownerId,
    requestId:data.requestId,director:'matt',text:reply})===true}catch(_){}
   return {status:200,body:{executed:true,delegated:false,
    directorId:null,content:reply,aiTurns:0,requestId:data.requestId,
    routeMethod:'owner_status',routeStatus:'team_status',
    execution:'status_only',persisted,workProposal:null}};
  }
  if(typeof budgetVerified!=='function'||await budgetVerified({ownerId})!==true)
   return deny(403,'verify_github_zero_overage_budget');
  const githubToken=oauth.getLinkedToken({ownerId});
  if(!githubToken)return deny(409,'github_reconnect_required');
  clear();
  const key=ownerId+':'+data.requestId;
  if(spent.has(key))return deny(409,'already_submitted');
  if(busy.has(ownerId))return deny(429,'another_request_active');
  spent.set(key,now()+600000);busy.add(ownerId);
  let client,directory,session,stage='client_factory',aiTurns=0,crowRunRef=null,lunaRunRef=null;
  try{
   directory=await fs.mkdtemp(path.join(os.tmpdir(),'paperworld-director-'));
   client=await clientFactory({gitHubToken:githubToken,useLoggedInUser:false,
    mode:'empty',baseDirectory:directory});
   stage='client_start';await client.start();
   stage='model_discovery';
   const models=await client.listModels();
   const priced=Array.isArray(models)?models.filter(m=>
    typeof m?.id==='string'&&/^[a-z0-9.-]{1,80}$/i.test(m.id)&&
    Number.isFinite(m.billing?.tokenPrices?.inputPrice)&&
    Number.isFinite(m.billing?.tokenPrices?.outputPrice)&&
    Number.isFinite(m.billing?.tokenPrices?.batchSize)&&
    m.billing.tokenPrices.batchSize>0):[];
   if(!priced.length)return deny(403,'no_verified_price_model');
   priced.sort((a,b)=>(
    (a.billing.tokenPrices.inputPrice+a.billing.tokenPrices.outputPrice)/a.billing.tokenPrices.batchSize-
    (b.billing.tokenPrices.inputPrice+b.billing.tokenPrices.outputPrice)/b.billing.tokenPrices.batchSize));
   preferSmart(priced);
   const model=priced[0].id;
   async function turn(role,prompt,run=null){
    // Tested baseline SDK config: no tools, permissions always rejected,
    // one per-owner OAuth token, no optional SDK hooks that break createSession.
    stage='session_create';
    session=await client.createSession(createSafeSessionConfig({
     model,gitHubToken:githubToken,probeMinimal:true
    }));
    run?.watch(session);
    stage='model_reply';
    // Count attempted model turns, including failures.
    aiTurns++;
    const reply=await session.sendAndWait({prompt});
    const content=reply?.data?.content;
    if(typeof content!=='string'||!content.trim())throw Error('empty_agent_reply');
    const output=content.slice(0,5500);
    if(run)await run.settle(session);// SDK totals for the ledger cross-check, before disconnect
    stage='session_close';
    await session.disconnect();session=null;
    return output;
   }
   // routeAction: Matt's existing routing result (no extra model call); the explicit task context for Luna Skills.
   let route,workProposal=null,taskRequested=false,consult=null,routeAction=null;
   // A1.4: a short confirmation of the proposal a Director made in this thread (server-issued, single use) goes to
   // that Director with the proposal's stored decision, without a routing turn. Anything else closes open proposals.
   let confirmation=null;
   try{
    const selected=data.targetDirector&&data.targetDirector!=='auto'?data.targetDirector:null;
    const r=await proposals.resolve({ownerId,threadId:data.threadId,directorId:selected,requestId:data.requestId,text:data.message});
    if(r.state==='confirmed')confirmation=r.proposal;
   }catch(_){confirmation=null}
   const routeMethod=confirmation?'owner_confirmation':data.targetDirector&&data.targetDirector!=='auto'?
    'owner_selected':'ai_semantic';
   if(confirmation){
    route=confirmation.directorId;taskRequested=true;routeAction='build';
   }else if(routeMethod==='owner_selected'){
    // Human-selected target is already server allowlisted. AI must not be
    // permitted to override the owner's intentional project choice.
    route=data.targetDirector;
   }else{
    stage='matt_route';
    const routing=await turn('matt',routePrompt(data.message,conversation));
    const intent=parseIntent(routing);
    if(intent?.action==='team_status'){
     let snapshot=null;
     try{snapshot=await teamView.load(ownerId)}catch(_){}
     const reply=teamSummary(snapshot,data.message);
     let persisted=false;
     try{persisted=await history.save({threadId:data.threadId,ownerId,
      requestId:data.requestId,director:'matt',text:reply})===true}catch(_){}
     return {status:200,body:{executed:true,delegated:false,
      directorId:null,content:reply,requestId:data.requestId,
      aiTurns,routeMethod,routeStatus:'team_status',
      persisted,workProposal:null}};
    }
    route=intent?.director||null;
    routeAction=intent?.action||null;
    consult=intent?.consult||null;
    taskRequested=intent?.action==='build'&&
     ['listening-director','pokemon-director'].includes(route);
    if(intent?.action==='investigate'&&intent.workerId){
     workProposal=Object.freeze({directorId:intent.director,workerId:intent.workerId,
      sourceScope:intent.director==='pokemon-director'?
       'Private mr-tanq/pokemon-echoes/project.godot':
       'Allowlisted mr-tanq/concerts source files',
      requiresSeparateConsent:true,execution:'none'});
    }
   }
   if(!Object.prototype.hasOwnProperty.call(CAPABILITIES,route)||
    (route==='wellbeing-director'&&
     (data.targetDirector!=='wellbeing-director'||
      data.wellbeingConsent!==WELLBEING_CONSENT)))
    return {status:200,body:{
     executed:true,delegated:false,directorId:null,aiTurns,
     routeMethod,routeStatus:'unresolved',
     content:whoToAsk(data.message),
     requestId:data.requestId
    }};
   // Route is model-confirmed and owner-authorized. Stream only safe stage metadata.
   if(route!=='wellbeing-director')try{onProgress({stage:'routed',directorId:route})}catch(_){}
   // This is an authenticated, server-owned lookup. Never let model output
   // or browser arguments choose the project, read private memory directly,
   // or grant new permissions. Failure aborts before the Director model turn.
   stage='approved_memory_read';
   // The request text ranks approved notes by relevance, so the most
   // pertinent ones survive the context budget (not merely the newest).
   const memory=await approvedMemory.load({
    token:bearer.slice(7),ownerId,actor:route,query:data.message.trim()
   });
   // Phase 3: optional colleague consult (standard approved notes only, via a
   // server-made one-request grant). Failure just means no colleague notes.
   let consultPrompt='',consulted=null;
   if(consult&&typeof approvedMemory.loadConsult==='function'){
    try{
     const notes=await approvedMemory.loadConsult({token:bearer.slice(7),ownerId,
      actor:route,consult,requestId:data.requestId,query:data.message.trim()});
     consultPrompt=formatConsultMemory(notes,CAPABILITIES[consult].name);
     if(consultPrompt){consulted=consult;
      try{onProgress({stage:'consulted',directorId:route,consultedId:consult})}catch(_){}}
    }catch(_){}
   }
   const memoryPrompt=formatDirectorMemory(memory)+consultPrompt;
   const isLuna=route==='listening-director';
   // A1.4 (contracts on): the deterministic intent narrows the A0 mode before any model turn. Off: unchanged.
   const readMode=(message,directorId)=>{
    if(contracts()!==true)return lunaMode(message);
    try{return A1.effectiveMode(message,{directorId,requestId:data.requestId,routed:directorId!=='listening-director'})}
    catch(_){return lunaMode(message)}
   };
   const mode=isLuna?(confirmation?'code_change':readMode(data.message,route)):null;
   // A0: Joey's explicit repair requests ("investigate why it freezes and fix it") reach the Developer even when
   // the router chose investigate; repository-wide restrictions and diagnostics never do.
   const joeyMode=route==='pokemon-director'?(confirmation?'code_change':readMode(data.message,route)):null;
   const investigationInput={ownerId,threadId:data.threadId,requestId:data.requestId,
    message:data.message.trim(),token:bearer.slice(7)};
   const mayReuseReport=mode==='conversation'||diagnosticKinds(data.message).length>0;
   const source=mode==='maintenance'?await loadMaintenanceEvidence(codingIntake,data.message):undefined;
   const wantsTask=isLuna?(mode==='code_change')||
    mode==='maintenance':joeyMode!=='read_only'&&(taskRequested||joeyMode==='code_change');
   const mayPlan=wantsTask&&await codingIntake.available();
   // A confirmed proposal that cannot start now is reported as such, without further model turns.
   if(confirmation&&!mayPlan){
    const message='Δεν ξεκίνησε εργασία κώδικα: ο Developer δεν είναι διαθέσιμος αυτή τη στιγμή.';
    let persisted=false;
    try{persisted=await history.save({threadId:data.threadId,ownerId,requestId:data.requestId,director:route,text:message})===true}catch(_){}
    return {status:200,body:{executed:true,delegated:true,directorId:route,content:message,aiTurns,requestId:data.requestId,
     routeMethod,routeStatus:'selected',execution:'analysis_only',persisted,workProposal:null,confirmedProposal:confirmation.id}};
   }
   const research=isLuna&&mode!=='code_change'&&!mayPlan?((mayReuseReport?await readyInvestigation(codingIntake,investigationInput):null)||
    (mode==='read_only'||mode==='maintenance'?
     await investigate(codingIntake,{...investigationInput,source}):null)):null;
   const review=isReview(research);
   if(isLuna)workProposal=null;
   // Existing owner consent and the live controller are required for coding.
   if(mayPlan){
    stage='task_spec';
    const specLuna=route==='listening-director'?lunaSkills('task-planning',{task:'build'}):null;
    // A confirmed proposal: the brief is the proposal the owner confirmed (never "yes" alone).
    const brief=confirmation?confirmation.goal:data.message;
    const specPrompt=buildTaskPrompt({
     message:brief,directorId:route,memory:memoryPrompt,
     luna:specLuna
    })+(mode==='maintenance'?maintenancePlanPrompt(source):'');
    // L15: Luna's task specification is her own run (only when the route is Luna; Joey is not recorded here).
    const planRun=specLuna?outcomes.begin({ownerId,surface:'task-planning',requestKey:data.requestId,model,prompt:specPrompt,
     brief,luna:specLuna}):null;
    lunaRunRef=planRun;
    let specOutput;
    try{specOutput=await turn(route,specPrompt,planRun?.enabled?planRun:null)}
    catch(e){planRun?.fail(stage);throw e}
    planRun?.done();
    // L16: the specification against the existing planner contract. A rejection is a skill-weakness HYPOTHESIS only.
    const parsed=mode==='maintenance'?maintenancePlan(specOutput,source)?.spec:specOutput;
    if(parsed||mode!=='maintenance')planRun?.check({facts:lunaFacts.taskSpec(parsed)});
    stage='task_plan_queue';
    const task=await codingIntake.submit({
     ownerId,threadId:data.threadId,requestId:data.requestId,
     directorId:route,message:brief,request:data.message,modelOutput:specOutput,source,token:bearer.slice(7),
     ...(confirmation?{confirmation}:{})
    });
    if(!task.missionId)
     throw Error('task_intake_not_ready');
    planRun?.linkRef({id:task.missionId,created:task.mode!=='read_only'});
    const who=route==='listening-director'?'Luna':'Joey';
    const message=route==='listening-director'?(task.mode==='read_only'?'Δεν επιβεβαιώθηκε συγκεκριμένη βλάβη για διόρθωση. ':'')+missionAcknowledgement(task):task.state==='queued'?
     'Το ανέλαβε '+(who==='Luna'?'η Luna':'ο Joey')+' μαζί με τον Developer: «'+task.title+'». '+
      'Θα βρουν τι φταίει, θα το διορθώσουν και θα το ελέγξουν. '+
      'Δεν χρειάζεται να κάνεις τίποτα· θα σου πω τι βρήκαμε μόλις τελειώσει.':
     'Έχω ετοιμάσει το «'+task.title+'», αλλά δεν έχει ξεκινήσει ακόμη. '+
      'Θα σου πω μόλις μπορέσει να προχωρήσει.';
    let persisted=false;
    try{persisted=await history.save({threadId:data.threadId,ownerId,
     requestId:data.requestId,director:route,text:message})===true}catch(_){}
    return {status:200,body:{executed:true,delegated:true,
     directorId:route,content:message,aiTurns,requestId:data.requestId,
     routeMethod,routeStatus:'selected',execution:task.mode==='read_only'?'read_only':task.state,
     taskMission:{id:task.missionId,projectId:task.projectId,
      title:task.title,status:task.state,mode:task.mode},workProposal:null,
     persisted,handoffStored:false,
     memory:{projectId:memory.projectId,included:memory.included},consulted,
     ...(confirmation?{confirmedProposal:confirmation.id}:{})}};
   }
   // Only project-matching context reaches a Director; never mix projects.
   const sameProject=conversation?.activeDirector===route;
   const dialogue=sameProject?JSON.stringify(conversation.turns):'[]';
   stage='director_analysis';
   const director=CAPABILITIES[route];
   const crow=route==='studio-director'?crowContext('delegation'):null;
   // L12: composed from its logical layers (same bytes as before; server/director-context/).
   // Luna Skills (OFF by default): only an explicit investigate/build routing result selects a skill; an owner-
   // selected target or an 'answer' route has no explicit task and loads nothing.
   const luna=route==='listening-director'?lunaSkills(review?'investigation-review':'delegation',{task:review?'investigate':routeAction===null?undefined:routeAction}):null;
   const {text:baseDirectorPrompt}=directorContext.delegation({route,director,replyLanguage:data.replyLanguage,crow,luna,
    memoryText:formatDirectorMemory(memory),consultText:consultPrompt,
    dossier:route==='studio-director'?buildReferenceDossier(data.message,{memoryText:memory.text}).text:'',
    dialogue,message:data.message});
   // Hotfix (Self benchmark): the Director's analysis turn may end with one structured proposal line when the server
   // could issue a proposal for this request (no extra model call).
   let mayPropose=false;
   if(['listening-director','pokemon-director'].includes(route)&&!confirmation){
    try{mayPropose=proposals.mayPropose({directorId:route,source:data.message,sourceRequestId:data.requestId})===true}catch(_){mayPropose=false}
   }
   const directorPrompt=baseDirectorPrompt+investigationPrompt(research)+(mayPropose?offerLinePrompt(route):'');
   const crowRun=crow?runs.start({ownerId,directorId:route,surface:'delegation',requestKey:data.requestId,crow,model,prompt:directorPrompt,brief:data.message}):null;
   crowRunRef=crowRun;
   // The owner sees Luna's evidence review verbatim. Ordinary delegation still surfaces Matt's summary.
   const lunaRun=luna?outcomes.begin({ownerId,surface:review?'investigation-review':'delegation',requestKey:review?research.missionId:data.requestId,model,prompt:directorPrompt,brief:research?.goal||data.message,luna}):null;
   lunaRunRef=lunaRun;
   let report;
   try{report=await turn(route,directorPrompt,crowRun||(lunaRun?.enabled?lunaRun:null));crowRun?.finish('succeeded');lunaRun?.done()}
   catch(e){crowRun?.finish('failed',{errorCode:stage});lunaRun?.fail(stage);throw e}
   // The structured line never reaches Matt or the owner as text.
   const structured=readOfferLine(report);
   if(structured.present)report=structured.text;
   const proposed=mayPropose?structured.task:null;
   // Validate Luna's own report against the evidence the server supplied to that turn.
   lunaRun?.check({text:report,facts:research?lunaFacts.executionReview(research):lunaFacts.report()});
   if(route!=='wellbeing-director')try{onProgress({stage:'director_reported',directorId:route})}catch(_){}
   stage='matt_report';
   let snapshotText='Current team information is unavailable. Do not guess progress.';
   try{snapshotText=JSON.stringify(await teamView.load(ownerId))}catch(_){}
   const summary=review?report:await turn('matt',directorContext.mattSummary({route,director,replyLanguage:data.replyLanguage,
    dialogue,snapshotText,message:data.message,report}).text+investigationPrompt(research)+
    (proposed?'\nThe Director recommended a Developer task. The server shows the owner, under your reply, the exact task '+
     'and how to confirm it. Do not tell the owner to create it manually or to repeat the request, and do not say it '+
     'has started.':''));
   // For Crow, its own response is the source of truth. A second Matt
   // paraphrase can misstate whether Crow worked, confuse Director names or
   // truncate a structured song. Do not surface that paraphrase to the owner.
   let final=research?summary+'\n\n'+missionAcknowledgement(research):summary;
   // A1.4: an offered code change (no code work started in this turn) becomes a server-issued proposal, stated by
   // the server under the reply. The decision comes from the owner's request, never from the reply.
   let proposal=null;const plain=final;
   if(['listening-director','pokemon-director'].includes(route)){
    try{proposal=await proposals.prepare({ownerId,threadId:data.threadId,directorId:route,sourceRequestId:data.requestId,
     source:data.message,reply:final,available:()=>codingIntake.available(),proposed})}catch(_){proposal=null}
    // A1.4: the notice is added only once the proposal bound to exactly the stored message is published; the
    // proposal becomes confirmable only after that message is saved. Any failure leaves a truthful reply.
    const offered=await proposals.offer(proposal,final,text=>encodeMattMessage(route,text),text=>fitsMattReply(route,text));
    proposal=offered.proposal;final=offered.text;
   }
   const userFacing=route==='studio-director'?report:final;
   stage='persist_verified_matt_reply';
   const persisted=await history.save({threadId:data.threadId,ownerId,
    requestId:data.requestId,director:route,text:userFacing});
   // Ledger: the run's result is the stored message the owner sees (for Crow,
   // Crow's own report saved in Matt's thread under the request id).
   crowRun?.link({messageId:data.requestId,persisted:persisted===true});
   // The ledger links the displayed text to its actual author, including Luna's verbatim review in Matt's thread.
   lunaRun?.link({messageId:data.requestId,persisted:persisted===true,...(review?{reviewThread:'delegation'}:{})});
   // A1.4: armed only now that exactly this reply is stored; a failed save withdraws it.
   const concluded=await proposals.conclude({proposal,persisted,reply:plain,text:userFacing,
    saveCorrection:text=>history.save({threadId:data.threadId,ownerId,requestId:correctionId(data.requestId),director:route,text})});
   proposal=concluded.proposal;const shown=concluded.text;
   if(review&&persisted)investigationReviewed(codingIntake,{ownerId,threadId:data.threadId,task:research});
   // A verified Matt → Director handoff is recorded separately from Worker execution.
   // Ledger failure never fabricates success or blocks an already completed chat.
   let handoffStored=false;
   try{handoffStored=await teamLedger.record({ownerId,threadId:data.threadId,
    requestId:data.requestId,message:data.message,directorId:route,
    workProposal,report:shown})===true}catch(_){/* optional handoff availability */}
   return {status:200,body:{executed:true,delegated:true,
    directorId:route,directorName:director.name,directorReport:report,
    content:shown,aiTurns,requestId:data.requestId,
    routeMethod,routeStatus:'selected',workProposal,
    ...(proposal?{proposal:{id:proposal.id,directorId:proposal.directorId}}:{}),
    execution:research?'read_only':'analysis_only',persisted,handoffStored,
    ...(research?.missionId?{taskMission:{id:research.missionId,title:research.title,
     projectId:'listening',mode:research.mode,status:research.state}}:{}),
    memory:{projectId:memory.projectId,included:memory.included},consulted}};
  }catch(_){
   // No raw exception, token, user message or model output in HTTP/logs.
   diagnostics(stage);
   // A later failure (e.g. Matt's turn or saving) means nothing was stored for this run.
   crowRunRef?.link({persisted:false});
   // A later failure (Matt's summary, saving, intake) is not Luna's: her run keeps its own technical status.
   lunaRunRef?.notStored();
   return {status:503,body:{error:'delegation_runtime_unavailable',
    stage,attemptedAiTurns:aiTurns}};
  }finally{
   try{await session?.disconnect?.()}catch(_){}
   try{await client?.stop?.()}catch(_){}
   if(directory)try{await fs.rm(directory,{recursive:true,force:true})}catch(_){}
   busy.delete(ownerId);
  }
 }
 return Object.freeze({handle,CAPABILITIES});
}
module.exports=Object.freeze({makeDelegation,CONSENT,WELLBEING_CONSENT,CAPABILITIES});
