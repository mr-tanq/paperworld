/* Direct, user-consented Director AI, independent of Matt.
 * No model tools, file access, autonomous work, or cross-project memory.
 */
'use strict';
const {preferSmart}=require('./model-choice.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createSupabaseGuard}=require('./supabase-identity-guard.cjs');
const {createSafeSessionConfig}=require('./matt-session-config.cjs');
const {createApprovedDirectorMemory,formatDirectorMemory}=require('./approved-director-memory.cjs');
const {loadPortfolio}=require('./mike-markets-guide.cjs');
// L12: shared Director Context Composer (layers + manifest, no I/O).
const directorContext=require('./director-context/recipes.cjs');
// Luna Intelligence Stage 1: Luna Skills selector (existing Skills Engine; OFF by default).
const {lunaSkills}=require('./luna/luna-skills.cjs');
// Skills Engine V1 step 3: Crow's bible + practice, recomposed from layers (same bytes).
const {crowContext}=require('./crow/crow-context.cjs');
// Skills Engine V1 step 4: one ledger run per Crow AI execution (hashes and counts only).
const {createOutcomeLedger}=require('./skills/outcome-ledger.cjs');
// Luna Intelligence Stage 2 (L15/L16): Luna's own turns in the same ledger, with deterministic validators (OFF by default).
const {createLunaOutcomes,facts:lunaFacts}=require('./luna/luna-outcomes.cjs');
const {createDirectorThreadRecall}=require('./director-thread-recall.cjs');
const {createDirectorReplyPersistence,fitsReply}=require('./director-reply-persistence.cjs');
const {buildReferenceDossier}=require('./crow-reference-dossier.cjs');
const {createDaveCalendar,formatDaveCalendar}=require('./dave-training-store.cjs');
const {makeMattTaskIntake}=require('./v5-matt-task-intake.cjs');
const {lunaMode,diagnosticKinds,missionAcknowledgement,investigate,investigationPrompt,readyInvestigation,investigationReviewed,isReview,loadMaintenanceEvidence,maintenancePrompt,maintenancePlanPrompt,maintenancePlan}=require('./luna/execution.cjs');
const {buildTaskPrompt}=require('./v5-task-planner.cjs');
// Shared Autonomy A1.4: contract mode (deterministic narrowing) and contextual confirmation. Both off by default.
const A1=require('./authority/a1-contracts.cjs');
const {makeOwnerProposals,makeProposalStore,serviceQuery,correctionId,readOfferLine,offerLinePrompt}=require('./authority/owner-proposals.cjs');
// Luna and Joey can hand real code work to their Developer through the same
// Task Engine Matt uses (same caps, verification and merge rules).
const CODING=new Set(['listening-director','pokemon-director']);
const TASK_MARKER=directorContext.TASK_MARKER;
const directorActions=require('./director-actions.cjs');
// The Developer's brief is the OWNER's own words only: the last few things
// they said in this chat plus the current ask, never the Director's replies
// and never a message cut in half.
function ownerGoal(previous,ask){
 const now=String(ask||'').trim();
 if(now.length>=200)return now.slice(0,1200);
 const said=String(previous||'').split(/\n(?=(?:User|Prior agent): )/)
  .filter(c=>c.startsWith('User: ')).map(c=>c.slice(6).trim().replace(/\s+/g,' '))
  .filter(c=>c&&c!==now);
 const earlier=[];let room=1200-now.length-40;
 for(const line of said.slice(-4).reverse()){if(line.length>room)break;earlier.unshift(line);room-=line.length+3}
 return (earlier.length?'Νωρίτερα: '+earlier.join(' / ')+'\nΤώρα: ':'')+now;
}
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ORIGIN='https://mr-tanq.github.io',CONSENT='ONE_DIRECTOR_COPILOT_TURN_INCLUDED_ALLOWANCE';
const DIRECTORS=Object.freeze({
 'listening-director':{name:'Luna',project:'Listening Mirror'},
 'pokemon-director':{name:'Joey',project:'Pokémon Echoes'},
 'studio-director':{name:'Crow',project:'The Lost Wanderer'},
 'wellbeing-director':{name:'Wellbeing Director',project:'Wellbeing'},
 'shop-director':{name:'James',project:'Digital Shop'},
 'markets-director':{name:'Mike',project:'Markets'}
});
function makeDirectorChat({oauth,clientFactory,guard, memoryLoader,threadRecall,replyPersistence,fetcher=globalThis.fetch,
 taskIntake=null,mattThreadLookup=null,outcomeLedger=null,daveCalendar=null,lunaOutcomes=null,ownerProposals=null,
 contracts=()=>A1.contractsEnabled(),
 clock=Date.now,budgetVerified=()=>process.env.PAPERWORLD_COPILOT_BUDGET_VERIFIED==='yes',
 diagnostic=()=>{}}={}){
 if(typeof oauth?.getLinkedToken!=='function'||typeof clientFactory!=='function')
  throw Error('trusted_director_dependencies_required');
 const identity=guard||createSupabaseGuard({baseUrl:'https://jrevhzvrgenucuozjowm.supabase.co',
  publicKey:'sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL',fetcher});
 const memory=memoryLoader||createApprovedDirectorMemory({fetcher,identity});
 const calendar=daveCalendar||createDaveCalendar({fetcher,identity,baseUrl:'https://jrevhzvrgenucuozjowm.supabase.co',
  publicKey:'sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL'});
 const recall=threadRecall||createDirectorThreadRecall({fetcher,identity});
 const persistence=replyPersistence||createDirectorReplyPersistence({fetcher,identity});
 const used=new Map(),busy=new Set();
 const intake=taskIntake||makeMattTaskIntake({fetcher});
 const runs=outcomeLedger||createOutcomeLedger({fetcher});
 const outcomes=lunaOutcomes||createLunaOutcomes({ledger:runs});
 const proposals=ownerProposals||makeOwnerProposals({enabled:()=>A1.confirmationsEnabled(),
  store:makeProposalStore({query:serviceQuery({fetcher})})});
 // Completion news is delivered by Matt, so the mission lives in the owner's Matt thread.
 const findMattThread=mattThreadLookup||(async ownerId=>{
  const secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY||'';
  if(!(secret.startsWith('sb_secret_')||secret.startsWith('eyJ'))||!UUID.test(ownerId||''))return null;
  const r=await fetcher('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/paperworld_agent_threads?select=id&agent_id=eq.matt&owner_id=eq.'+
   ownerId+'&order=created_at.desc&limit=1',{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),Accept:'application/json'}});
  if(!r?.ok)return null;const rows=await r.json();
  return Array.isArray(rows)&&UUID.test(rows[0]?.id||'')?rows[0].id:null;
 });
 const deny=(status,error)=>({status,body:{error}});
 async function handle({headers={},body}={}){
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(typeof body!=='string'||Buffer.byteLength(body)>3500)return deny(413,'invalid_body');
  let data;
  try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  if(!data||!['agentId,consent,message,requestId,threadId','agentId,consent,message,replyLanguage,requestId,threadId'].includes(Object.keys(data).sort().join(','))||
   !Object.hasOwn(DIRECTORS,data.agentId)||!UUID.test(data.threadId||'')||
   !UUID.test(data.requestId||'')||typeof data.message!=='string'||
   !data.message.trim()||data.message.length>1200||data.consent!==CONSENT||!['auto','el','en'].includes(data.replyLanguage??'auto'))
   return deny(400,'explicit_director_consent_required');
  const token=bearer.slice(7),agentId=data.agentId;
  let ownerId;
  try{
   ({ownerId}=await identity.authenticate(token));
   if(!await identity.ownsThread({ownerId,threadId:data.threadId,agentId,token}))
    return deny(404,'director_thread_not_found');
  }catch(_){return deny(401,'unauthorized')}
  // A1.4: every accepted owner message of a Luna or Joey thread takes its place in the thread FIRST, before any early
  // return, so a later short confirmation can only answer the reply that directly preceded it (database-enforced).
  if(CODING.has(agentId))await proposals.turn({ownerId,threadId:data.threadId,requestId:data.requestId});
  if(typeof budgetVerified!=='function'||await budgetVerified({ownerId})!==true)
   return deny(403,'verify_github_zero_overage_budget');
  const githubToken=oauth.getLinkedToken({ownerId});
  if(!githubToken)return deny(409,'github_reconnect_required');
  for(const [id,expiration] of used)if(expiration<clock())used.delete(id);
  const key=ownerId+':'+agentId+':'+data.requestId;
  if(used.has(key))return deny(409,'already_submitted');
  if(busy.has(ownerId))return deny(429,'another_request_active');
  used.set(key,clock()+600000);busy.add(ownerId);
  let client,session,directory,stage='memory_read',run=null,lunaRun=null,planRun=null;
  try{
   const approved=await memory.load({token,ownerId,actor:agentId,query:data.message.trim()});
   if(!approved||approved.actor!==agentId||approved.projectId!==
     (agentId==='listening-director'?'workshop':
      agentId==='pokemon-director'?'pokemon':
      agentId==='studio-director'?'studio':agentId==='shop-director'?'shop':agentId==='markets-director'?'markets':'wellbeing'))
    throw Error('cross_project_memory_denied');
   const context=formatDirectorMemory(approved);
   let calendarPrompt='';
   if(agentId==='wellbeing-director'){
    let status;
    try{status=await calendar.load({token,ownerId,actor:agentId,instant:new Date(clock())})}catch(_){status={state:'unavailable'}}
    calendarPrompt=formatDaveCalendar(status);
   }
   const storedHistory=await recall.load({token,ownerId,agentId,threadId:data.threadId});
   if(!storedHistory||typeof storedHistory.text!=='string'||
    storedHistory.text.length>6000||!Number.isSafeInteger(storedHistory.messageCount)||
    storedHistory.messageCount<0||storedHistory.messageCount>40)
    throw Error('director_recall_invalid_response');
   directory=await fs.mkdtemp(path.join(os.tmpdir(),'paperworld-director-'));
   stage='client_factory';
   client=await clientFactory({gitHubToken:githubToken,useLoggedInUser:false,
    mode:'empty',baseDirectory:directory});
   stage='client_start';await client.start();
   stage='model_discovery';
   const models=await client.listModels();
   const priced=Array.isArray(models)?models.filter(m=>
    typeof m?.id==='string'&&/^[a-z0-9.-]{1,80}$/i.test(m.id)&&
    Number.isFinite(m?.billing?.tokenPrices?.inputPrice)&&
    Number.isFinite(m?.billing?.tokenPrices?.outputPrice)&&
    Number.isFinite(m?.billing?.tokenPrices?.batchSize)&&
    m.billing.tokenPrices.batchSize>0&&m.billing.tokenPrices.inputPrice>=0&&
    m.billing.tokenPrices.outputPrice>=0):[];
   if(!priced.length)return deny(403,'no_verified_price_model');
   priced.sort((a,b)=>(a.billing.tokenPrices.inputPrice+a.billing.tokenPrices.outputPrice)/
     a.billing.tokenPrices.batchSize-
     (b.billing.tokenPrices.inputPrice+b.billing.tokenPrices.outputPrice)/
     b.billing.tokenPrices.batchSize);
   preferSmart(priced);
   const previous=storedHistory.text;
   const profile=DIRECTORS[agentId];
   // A1.4: a short confirmation of the proposal this Director just made (server-issued, single use) carries that
   // proposal's stored decision. Any other message closes open proposals and is read as before.
   let confirmation=null;
   if(CODING.has(agentId)){
    try{const r=await proposals.resolve({ownerId,threadId:data.threadId,directorId:agentId,requestId:data.requestId,text:data.message});
     if(r.state==='confirmed')confirmation=r.proposal}catch(_){confirmation=null}
   }
   let canDelegate=false;
   if(CODING.has(agentId)){try{canDelegate=await intake.available()===true}catch(_){canDelegate=false}}
   const isLuna=agentId==='listening-director';
   // A1.4 (contracts on): the deterministic intent narrows the A0 mode before any model turn (discovery never
   // writes, so a discovery request never gets a planning turn). Off: unchanged.
   const readMode=message=>{
    if(contracts()!==true)return lunaMode(message);
    try{return A1.effectiveMode(message,{directorId:agentId,requestId:data.requestId,routed:!isLuna})}catch(_){return lunaMode(message)}
   };
   const mode=isLuna?(confirmation?'code_change':readMode(data.message)):null;
   const investigationInput={ownerId,threadId:data.threadId,requestId:data.requestId,message:data.message.trim(),token};
   const mayReuseReport=mode==='conversation'||diagnosticKinds(data.message).length>0;
   const source=mode==='maintenance'?await loadMaintenanceEvidence(intake,data.message):undefined;
   if(isLuna)canDelegate=canDelegate&&(mode==='code_change'||mode==='maintenance');
   // A0: only a repository-wide restriction or a diagnostic request removes Joey's standing hand-off.
   else if(!confirmation&&readMode(data.message)==='read_only')canDelegate=false;
   let research=isLuna&&mode!=='code_change'?
    (mode==='maintenance'&&canDelegate?null:(mayReuseReport?await readyInvestigation(intake,investigationInput):null)||
     (mode==='read_only'||mode==='maintenance'?
      await investigate(intake,{...investigationInput,source}):null)):null;
   const review=isReview(research);
   const crow=agentId==='studio-director'?crowContext('chat'):null;
   // Crow resolves references to the owner's own catalogue against curated
   // context + APPROVED memory only, separating known facts from inference.
   const dossier=agentId==='studio-director'?buildReferenceDossier(data.message,
    {memoryText:approved.text}).text:'';
   const portfolio=agentId==='markets-director'?await loadPortfolio({fetcher,token}):null;
   // L12: the prompt is composed from its logical layers (same bytes as before; see
   // server/director-context/). The composer refuses another Director's context.
   // A completed evidence review uses the investigation skill. Ordinary chat has no task context.
   const luna=isLuna?lunaSkills(review?'investigation-review':'chat'):null;
   const {text:basePrompt}=directorContext.directChat({agentId,profile,canDelegate,replyLanguage:data.replyLanguage,
    crow,luna,memoryText:context,dossier,portfolio,calendarPrompt,previous,message:data.message});
   // Hotfix (Self benchmark): when no work can start in this turn but the server could issue a proposal for this
   // request, the same turn is told it may end with one structured proposal line (no extra model call).
   let mayPropose=false;
   if(CODING.has(agentId)&&!confirmation&&!canDelegate){
    try{mayPropose=proposals.mayPropose({directorId:agentId,source:data.message,sourceRequestId:data.requestId})===true}catch(_){mayPropose=false}
   }
   const prompt=basePrompt+investigationPrompt(research)+(canDelegate?maintenancePrompt(source):'')+
    (mayPropose?offerLinePrompt(agentId):'');
   if(crow)run=runs.start({ownerId,directorId:agentId,surface:'chat',requestKey:data.requestId,crow,model:priced[0].id,prompt,brief:data.message});
   // L15: Luna's own reply turn (a no-op unless PAPERWORLD_LUNA_OUTCOMES=on).
   if(luna)lunaRun=outcomes.begin({ownerId,surface:review?'investigation-review':'chat',requestKey:review?research.missionId:data.requestId,model:priced[0].id,prompt,brief:research?.goal||data.message,luna});
   stage='session_create';
   session=await client.createSession(createSafeSessionConfig({
    model:priced[0].id,gitHubToken:githubToken,probeMinimal:true
   }));
   run?.watch(session);
   lunaRun?.watch(session);
   stage='model_reply';
   const reply=await session.sendAndWait({prompt});
   let content=reply?.data?.content;
   // The structured proposal line is never shown as text; its task is used only when this turn was allowed to write it.
   const structured=readOfferLine(content);
   if(structured.present)content=structured.text;
   if(typeof content!=='string'||!content.trim()){run?.finish('failed',{errorCode:'empty_director_reply'});run?.link({persisted:false});
    lunaRun?.fail('empty_director_reply');lunaRun?.link({persisted:false});return deny(502,'empty_director_reply')}
   // L15: the reply turn ends here. Settle and close it BEFORE any task-specification turn in the same session, so
   // its usage is never mixed with the next turn's.
   if(lunaRun?.enabled){await lunaRun.settle(session);lunaRun.done()}
   // The Director decided to hand the work to the Developer: plan and queue it.
   let taskMission=research?.missionId?{id:research.missionId,title:research.title,
    status:research.state,mode:research.mode}:null,aiTurns=1;
   const markerPresent=content.includes(TASK_MARKER);
   const handoff=canDelegate&&(markerPresent||mode==='code_change'||!!confirmation);
   if(markerPresent)content=content.split(TASK_MARKER).join('').trim();
   // L16: what Luna's model actually wrote (before any server-authored sentence is appended); validated in memory only.
   const lunaText=content;
   if(handoff){
    stage='task_handoff';
    try{
     const mattThread=await findMattThread(ownerId);
     if(!mattThread)throw Error('matt_thread_missing');
     const ask=data.message.trim();
     // A confirmed proposal: the brief is the proposal the owner confirmed (never "yes" alone, never a repeat request).
     const goal=confirmation?confirmation.goal:isLuna?ask:ownerGoal(previous,ask);
     const specLuna=agentId==='listening-director'?lunaSkills('task-planning',{task:'build'}):null;
     const specPrompt=buildTaskPrompt({message:goal,directorId:agentId,memory:context,luna:specLuna})+
      (mode==='maintenance'?maintenancePlanPrompt(source):'');
     // L15: Luna's task specification is its own run; its usage is reconciled from the session's totals
     // BEFORE this turn (mark), so the reply turn above is never counted twice.
     if(specLuna){
      planRun=outcomes.begin({ownerId,surface:'task-planning',requestKey:data.requestId,model:priced[0].id,prompt:specPrompt,brief:goal,luna:specLuna});
      if(planRun.enabled){await planRun.mark(session);planRun.watch(session)}
     }
     let spec;
     aiTurns=2;
     try{spec=await session.sendAndWait({prompt:specPrompt})}
     catch(error){planRun?.fail('task_spec_reply');throw error}
     if(planRun?.enabled){
      await planRun.settle(session);
      if(typeof spec?.data?.content==='string'&&spec.data.content.trim())planRun.done();else planRun.fail('empty_task_spec');
      const parsed=mode==='maintenance'?maintenancePlan(spec?.data?.content,source)?.spec:spec?.data?.content;
      if(parsed||mode!=='maintenance')planRun.check({facts:lunaFacts.taskSpec(parsed)});
     }
     const task=await intake.submit({ownerId,threadId:mattThread,requestId:data.requestId,token,source,
      directorId:agentId,message:goal,request:ask,modelOutput:spec?.data?.content,
      ...(confirmation?{confirmation}:{})});
     if(!task.missionId||task.state==='disabled')throw Error('task_not_queued');
     taskMission={id:task.missionId,title:task.title,status:task.state,mode:task.mode};
     planRun?.linkRef({id:task.missionId,created:task.mode!=='read_only'});
     if(isLuna)content=(task.mode==='read_only'?'Δεν επιβεβαιώθηκε συγκεκριμένη βλάβη για διόρθωση. ':'')+
      missionAcknowledgement(task);
     else content+='\n\n'+(task.state==='queued'?'Το ανέθεσα στον Developer: «'+task.title+'». '+
      'Θα το ψάξει, θα το διορθώσει και θα ελεγχθεί. Ο Matt θα σου πει τι βρήκαμε μόλις τελειώσει.':
      'Ετοίμασα την εργασία «'+task.title+'» για τον Developer· θα ξεκινήσει μόλις υπάρξει διαθέσιμο όριο.');
    }catch(_){
     // A failed hand-off is not a Luna reply failure: only her specification turn, if it did not complete, failed.
     planRun?.linkRef({created:false});
     if(isLuna)content='Δεν ξεκίνησε εργασία κώδικα.';
     else content+='\n\nΔεν μπόρεσα να το αναθέσω στον Developer αυτή τη στιγμή. Πες το στον Matt και θα το αναλάβει.';
    }
   }
   if(mode==='maintenance'&&!handoff&&!research){
    research=await investigate(intake,{...investigationInput,source});
    if(research.missionId)taskMission={id:research.missionId,title:research.title,status:research.state,mode:'read_only'};
   }
   if(research)content+='\n\n'+missionAcknowledgement(research);
   else if((isLuna&&!canDelegate&&markerPresent)||(confirmation&&!handoff))content='Δεν ξεκίνησε εργασία κώδικα.';
   // A1.4: the Director offered a code change and no code work started in this turn: the server issues a proposal
   // with the exact decision it would create, and says so. Model text never sets that decision.
   let proposal=null;
   if(CODING.has(agentId)&&!confirmation&&!(taskMission&&taskMission.mode!=='read_only')){
    try{proposal=await proposals.prepare({ownerId,threadId:data.threadId,directorId:agentId,sourceRequestId:data.requestId,
     source:data.message,reply:content,available:()=>intake.available(),
     proposed:mayPropose&&!markerPresent?structured.task:null})}catch(_){proposal=null}
   }
   // L16: Luna's reply against what the SERVER knows happened in this request (nothing is executed by a reply;
   // only a planned or queued task exists after a successful hand-off).
   lunaRun?.check({text:lunaText,facts:research?lunaFacts.executionReview(research):lunaFacts.reply({executed:['queued','planned'].includes(taskMission?.status)?['task_'+taskMission.status]:[]})});
   // Crow/Dave tools: strict action lines become structured actions that the
   // owner's own app session executes (never run here, never shown as text).
   const tool=directorActions.extract(agentId,content,{today:require('../js/dave-training-log.js').today(new Date(clock()))});
   content=tool.content||content;const actions=tool.actions;
   // Persistence never authorizes actions, merges, tools or additional model turns.
   // Failure must never be reported as a successfully saved historical reply.
   // Ledger: SDK totals for the cross-check (bounded, before disconnect), then
   // technical success (a reply exists). finish() is never awaited here.
   if(run){await run.settle(session);run.finish('succeeded')}
   let persisted=false;
   // A1.4: the notice is added only once the proposal bound to exactly this stored text is published; the proposal
   // becomes confirmable only after that text is saved. Any failure leaves the owner with a truthful reply.
   const plain=content.trim();
   const offered=await proposals.offer(proposal,plain,text=>text.trim(),text=>fitsReply(agentId,text));
   proposal=offered.proposal;content=offered.text;
   try{
    persisted=await persistence.save({token,ownerId,agentId,
     threadId:data.threadId,requestId:data.requestId,content:content.trim()})===true;
   }catch(_){persisted=false}
   const concluded=await proposals.conclude({proposal,persisted,reply:plain,text:content,
    saveCorrection:text=>persistence.save({token,ownerId,agentId,threadId:data.threadId,
     requestId:correctionId(data.requestId),content:text})});
   proposal=concluded.proposal;content=concluded.text;
   // Ledger: link the run to the stored reply (its id is the request id), or record that nothing was stored.
   run?.link({messageId:data.requestId,persisted});
   lunaRun?.link({messageId:data.requestId,persisted,...(review?{reviewThread:'chat'}:{})});
   if(review&&persisted)investigationReviewed(intake,{ownerId,threadId:data.threadId,task:research});
   // L15 (OFF by default): this owner message may react to Luna's previous reply. Only once this request was
   // accepted, answered and its reply STORED (its id is the request id) can the database prove the link: that reply
   // directly follows this owner message, which directly follows Luna's linked result. Only a TENTATIVE hint; never
   // awaited, never a verdict. Rejected or failed requests never get here.
   if(agentId==='listening-director'&&persisted)
    outcomes.feedback({ownerId,threadId:data.threadId,requestId:data.requestId,text:data.message}).catch(()=>{});
   return {status:200,body:{agentId,content:content.trim().slice(0,6000),
    executed:true,model:priced[0].id,requestId:data.requestId,
    persisted,persistedExcerpt:persisted&&content.trim().length>
     (agentId==='studio-director'?6000:2000),
    execution:research||taskMission?.mode==='read_only'?'read_only':taskMission?'task_'+taskMission.status:actions.length?'owner_actions':'chat_only',aiTurns,
    ...(taskMission?{taskMission}:{}),...(actions.length?{actions}:{}),
    ...(proposal?{proposal:{id:proposal.id,directorId:proposal.directorId}}:{}),
    ...(confirmation?{confirmedProposal:confirmation.id}:{}),
    ...(tool.actionError?{actionError:tool.actionError}:{})}};
  }catch(error){
   // Only the fixed stage name is reported (never prompts, tokens or provider text),
   // so a failure says WHERE it happened, in the app and in the Render log.
   diagnostic(stage);
   run?.finish('failed',{errorCode:stage});
   run?.link({persisted:false});
   lunaRun?.fail(stage);lunaRun?.link({persisted:false});
   const code=String(error?.message||'');
   try{console.warn('[director-chat] failed at',stage,agentId,/^[a-z_]{3,60}$/.test(code)?code:(error?.name||'Error'))}catch(_){}
   return {status:503,body:{error:'director_chat_unavailable',stage}};
  }
  finally{
   try{await session?.disconnect?.()}catch(_){}
   try{await client?.stop?.()}catch(_){}
   if(directory)try{await fs.rm(directory,{recursive:true,force:true})}catch(_){}
   busy.delete(ownerId);
  }
 }
 return Object.freeze({handle});
}
module.exports=Object.freeze({makeDirectorChat,ownerGoal,DIRECTORS,CONSENT});
