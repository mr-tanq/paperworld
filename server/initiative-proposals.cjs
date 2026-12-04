'use strict';
const {preferSmart}=require('./model-choice.cjs');
/* Director initiatives, phase B — ideas the owner answers with Yes/No.
 * Every day (Supabase cron, 10:23 Amsterdam) each Director (Luna, Joey, Crow) thinks of ONE
 * concrete, small idea from their owner-approved, non-private memory. Nothing
 * starts: the idea is stored as a proposal and Matt tells the owner. Only the
 * owner's "Ναι" in the app hands it to the Director, through the normal chat.
 * The call is authorised by a single-use token the database just created
 * (no shared secret on Render). One AI turn per Director per week.
 */
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {parseSong,sunoBlockedWords}=require('../js/crow-studio-draft.js');
// Skills Engine V1 step 3: Crow's bible + practice, recomposed from layers (same bytes).
const {crowContext}=require('./crow/crow-context.cjs');
// Skills Engine V1 step 4: one ledger run per Crow AI execution (hashes and counts only).
const {createOutcomeLedger}=require('./skills/outcome-ledger.cjs');
// Luna Intelligence Stage 2 (L15/L16): Luna's daily idea in the same ledger (OFF by default).
const {createLunaOutcomes,facts:lunaFacts,ideaBrief}=require('./luna/luna-outcomes.cjs');
const research=require('./james-research.cjs');
const {createSafeSessionConfig}=require('./matt-session-config.cjs');
// L12: shared Director Context Composer (layers + manifest, no I/O). Luna's idea prompt still gets her
// structure-only project knowledge (Luna only), now through the composer.
const directorContext=require('./director-context/recipes.cjs');
const {lunaSkills}=require('./luna/luna-skills.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const PREFIX='@paperworld-matt:v1:';
const DIRECTORS=Object.freeze([
 {id:'listening-director',name:'Η Luna',memory:'workshop',about:'Listening Mirror, the owner\'s concert and music-listening app'},
 {id:'pokemon-director',name:'Ο Joey',memory:'pokemon',about:'Pokémon Echoes, the owner\'s Godot fan game'},
 {id:'studio-director',name:'Ο Crow',memory:'studio',about:'The Lost Wanderer, the owner\'s music project (songs made with Suno)'}]);
const clean=(s,n)=>String(s||'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,n);
// L12: composed from its logical layers (same bytes as before; server/director-context/).
// Luna Skills (OFF by default): Luna's daily idea may take the product-improvement skill.
function promptFor(d,notes,past=''){return directorContext.idea({d,notes,past,
 luna:d.id==='listening-director'?lunaSkills('idea',{task:'improve'}):null}).text}
// Crow's initiative (Thursday): he writes ONE new song for The Lost Wanderer
// on his own and leaves it in his chat, ready for the Music Studio. Nothing is
// sent to Suno and no credits are used until the owner presses it there.
const amsterdam=(t,o)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam',...o}).format(new Date(t));
function uuidFrom(text){
 const b=crypto.createHash('sha256').update(text).digest().subarray(0,16);
 b[6]=(b[6]&0x0f)|0x40;b[8]=(b[8]&0x3f)|0x80;const h=b.toString('hex');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
function songPrompt(notes,pastTitles=''){return directorContext.thursdaySong({crow:crowContext('thursday-song'),notes,pastTitles}).text}
// James (shop): his weekly research. Up to two product ideas the owner answers
// once a week with Ναι/Όχι. No memory needed: it is his own project.
function jamesPrompt(past='',journal=''){return directorContext.weeklyShop({past,journal}).text}
function parseIdeas(text){
 const m=String(text||'').match(/\[[\s\S]*\]/);if(!m)return [];
 let a;try{a=JSON.parse(m[0])}catch(_){return []}
 return (Array.isArray(a)?a:[]).slice(0,2).map(o=>parseIdea(JSON.stringify(o))).filter(Boolean);
}
function parseIdea(text){
 const m=String(text||'').match(/\{[\s\S]*\}/);if(!m)return null;
 let o;try{o=JSON.parse(m[0])}catch(_){return null}
 const idea={title:clean(o?.title,80),why:clean(o?.why,200),task:clean(o?.task,400)};
 return idea.title&&idea.why&&idea.task?idea:null;
}
function makeInitiativeProposals({fetcher=globalThis.fetch,clientFactory,secret=process.env.PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY,
 ownerId=process.env.PAPERWORLD_OWNER_ID,tokenFor,clock=Date.now,outcomeLedger=null,lunaOutcomes=null}={}){
 const runs=outcomeLedger||createOutcomeLedger({fetcher,secret,clock});
 const outcomes=lunaOutcomes||createLunaOutcomes({ledger:runs});
 async function db(p,method='GET',body,prefer){
  const r=await fetcher(BASE+'/rest/v1/'+p,{method,redirect:'error',signal:AbortSignal.timeout(10000),
   headers:{apikey:secret,...(String(secret).startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),
    Accept:'application/json','Content-Type':'application/json',...(prefer?{Prefer:prefer}:{})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!r?.ok)throw Error('database_request_failed');
  // "return=minimal" writes answer 201 with an empty body.
  const text=r.status===204?'':await (r.text?r.text():r.json().then(JSON.stringify));
  return text?JSON.parse(text):null;
 }
 // The database created this token moments ago; it can be used once.
 async function claim(token){
  if(!UUID.test(token||''))return false;
  const since=new Date(clock()-10*60000).toISOString();
  const rows=await db('paperworld_initiative_runs_v1?token=eq.'+token+'&used_at=is.null&created_at=gte.'+since,
   'PATCH',{used_at:new Date(clock()).toISOString()},'return=representation');
  return Array.isArray(rows)&&rows.length===1;
 }
 // onSession(session, model): lets the ledger watch the real SDK usage events;
 // beforeClose(session): reads the SDK totals before the session closes.
 async function ask(prompt,githubToken,onSession=null,beforeClose=null){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'paperworld-idea-'));let client,session;
  try{
   client=await clientFactory({gitHubToken:githubToken,useLoggedInUser:false,mode:'empty',baseDirectory:dir});
   await client.start();
   const models=(await client.listModels()||[]).filter(m=>/^[a-z0-9.-]{1,80}$/i.test(m?.id||'')&&
    Number.isFinite(m?.billing?.tokenPrices?.inputPrice)&&Number.isFinite(m?.billing?.tokenPrices?.outputPrice)&&
    m.billing.tokenPrices.batchSize>0)
    .sort((a,b)=>(a.billing.tokenPrices.inputPrice+a.billing.tokenPrices.outputPrice)/a.billing.tokenPrices.batchSize-
     (b.billing.tokenPrices.inputPrice+b.billing.tokenPrices.outputPrice)/b.billing.tokenPrices.batchSize);
   if(!models.length)throw Error('no_verified_price_model');
   preferSmart(models);
   session=await client.createSession(createSafeSessionConfig({model:models[0].id,gitHubToken:githubToken,probeMinimal:true}));
   try{onSession?.(session,models[0].id)}catch(_){}
   const answer=(await session.sendAndWait({prompt}))?.data?.content||'';
   try{await beforeClose?.(session)}catch(_){}
   return answer;
  }finally{try{await session?.disconnect?.()}catch(_){}try{await client?.stop?.()}catch(_){}
   try{await fs.rm(dir,{recursive:true,force:true})}catch(_){}}
 }
 async function crowSong({githubToken,matt}){
  const ctrl=(await db('paperworld_autonomous_controller_v5?select=initiatives_paused&singleton=eq.true&limit=1').catch(()=>null))?.[0];
  if(ctrl?.initiatives_paused===true)return {state:'paused'};
  const crow=(await db('paperworld_agent_threads?select=id&owner_id=eq.'+ownerId+'&agent_id=eq.studio-director&order=created_at.asc&limit=1'))?.[0];
  if(!crow?.id)return {state:'crow_thread_missing'};
  const id=uuidFrom('paperworld-crow-song:'+amsterdam(clock(),{}));
  if((await db('paperworld_agent_messages?select=id&id=eq.'+id+'&limit=1'))?.length)return {state:'already_written'};
  const notes=(await db('paperworld_director_memory?select=title,body&owner_id=eq.'+ownerId+'&project_id=eq.studio'+
   '&status=eq.approved&sensitivity=eq.standard&order=observed_at.desc&limit=20')||[])
   .map(r=>'- '+clean(r.title,140)+': '+clean(r.body,300)).join('\n');
  const past=((await db('paperworld_agent_messages?select=content&thread_id=eq.'+crow.id+'&role=eq.agent&order=created_at.desc&limit=40'))||[])
   .map(r=>parseSong(String(r.content||''))?.title).filter(Boolean).slice(0,15).map(t=>'- '+clean(t,80)).join('\n');
  const prompt=songPrompt(notes,past);
  // Same deterministic composition as inside songPrompt: its manifest for the ledger.
  const crowRun=crowContext('thursday-song');
  let run=null;
  let reply;
  try{
   reply=String(await ask(prompt,githubToken,(session,model)=>{
    // The Thursday song has no owner brief: each week is its own request.
    run=runs.start({ownerId,directorId:'studio-director',surface:'thursday-song',requestKey:id,crow:crowRun,model,prompt,brief:'thursday-song:'+id});
    run.watch(session);
   },session=>run?.settle(session))||'').trim();
  }catch(e){run?.finish('failed',{errorCode:'model_reply'});throw e}
  const song=parseSong(reply);
  // Verified result = a deterministic check of the output (complete package, no Suno-blocked word).
  const blocked=song?sunoBlockedWords(song).length>0:false;
  // Not awaited: the song is saved without waiting for the ledger (the
  // server waits for pending ledger writes on shutdown, see drainLedgers).
  if(run)run.finish(reply?'succeeded':'failed',{errorCode:reply?null:'empty_reply',
   verified:{ok:!!song&&!blocked,reason:!song?'song_incomplete':blocked?'song_blocked_word':'song_package_ok'}});
  if(!song){run?.link({persisted:false});return {state:'song_incomplete'}}
  if(blocked){run?.link({persisted:false});return {state:'song_blocked_word'}}
  try{
   await db('paperworld_agent_messages','POST',{id,thread_id:crow.id,owner_id:ownerId,role:'agent',content:reply.slice(0,12000)},
    'resolution=ignore-duplicates,return=minimal');
  }catch(e){run?.link({persisted:false});throw e}
  // Ledger: link the run to the stored song. If an older message already had
  // this id (ignore-duplicates), the database refuses the link (older message).
  run?.link({messageId:id,persisted:true});
  await db('paperworld_agent_messages','POST',{id:uuidFrom('paperworld-crow-song-note:'+id),thread_id:matt.id,owner_id:ownerId,role:'agent',
   content:PREFIX+JSON.stringify({director:'studio-director',kind:'notification',
    text:'🎵 Ο Crow έγραψε μόνος του ένα νέο τραγούδι: «'+clean(song.title,80)+'». Είναι στη συνομιλία του, '+
     'έτοιμο για το Music Studio. Στο Suno πάει μόνο αν το στείλεις εσύ (δεν χρεώθηκε τίποτα).'})},
   'resolution=ignore-duplicates,return=minimal');
  return {state:'song_written',title:clean(song.title,80)};
 }
 // Every day: gather public signals, write today's research note.
 async function jamesResearch({githubToken}){
  const day=new Date(clock()).toISOString().slice(0,10);
  const done=(await db('paperworld_shop_research_v1?select=note,confidence&owner_id=eq.'+ownerId+'&day=eq.'+day+'&limit=1'))?.[0];
  if(done)return {state:'already_researched',confidence:done.confidence};
  const signals=await research.gatherSignals({fetcher,clock});
  const recent=(await db('paperworld_shop_research_v1?select=day,note,confidence&owner_id=eq.'+ownerId+'&order=day.desc&limit=10'))||[];
  const journal=recent.map(r=>'- '+r.day+' ['+r.confidence+'/5] '+clean(r.note?.niche,60)+': '+clean(r.note?.product,80)+' — '+clean(r.note?.why,140)).join('\n');
  const past=((await db('paperworld_proposals_v1?select=title,status&owner_id=eq.'+ownerId+'&director_id=eq.shop-director&order=created_at.desc&limit=20'))||[])
   .map(r=>'- '+clean(r.title,80)+' ('+r.status+')').join('\n');
  const note=research.parseNote(await ask(directorContext.dailyResearch({request:research.researchPrompt({signals,journal,past})}).text,githubToken));
  if(!note)return {state:'no_note'};
  note.sources={searches:signals.searches.length,communities:signals.talk.length};
  await db('paperworld_shop_research_v1','POST',{owner_id:ownerId,day,note,confidence:note.confidence},'return=minimal');
  return {state:'researched',confidence:note.confidence};
 }
 async function jamesIdeas({githubToken,matt}){
  const ctrl=(await db('paperworld_autonomous_controller_v5?select=initiatives_paused&singleton=eq.true&limit=1').catch(()=>null))?.[0];
  if(ctrl?.initiatives_paused===true)return {state:'paused'};
  const earlier=(await db('paperworld_proposals_v1?select=title,status&owner_id=eq.'+ownerId+'&director_id=eq.shop-director'+
   '&order=created_at.desc&limit=20'))||[];
  const open=earlier.filter(r=>r.status==='proposed').length;
  if(open>=2)return {state:'waiting_for_owner'};
  const notes=((await db('paperworld_shop_research_v1?select=day,note,confidence&owner_id=eq.'+ownerId+'&order=confidence.desc,day.desc&limit=8'))||[])
   .map(r=>'- ['+r.confidence+'/5] '+clean(r.note?.niche,60)+': '+clean(r.note?.product,80)+' ('+(r.note?.channel||'etsy')+') — '+clean(r.note?.why,160)+
    (Array.isArray(r.note?.evidence)&&r.note.evidence.length?' Evidence: '+r.note.evidence.slice(0,3).map(e=>clean(e,80)).join(' | '):'')).join('\n');
  const ideas=parseIdeas(await ask(jamesPrompt(earlier.map(r=>'- '+clean(r.title,80)+' ('+r.status+')').join('\n'),notes),githubToken))
   .filter(i=>!earlier.some(r=>clean(r.title,80).toLowerCase()===i.title.toLowerCase())).slice(0,2-open);
  if(!ideas.length)return {state:'no_idea'};
  const week=new Date(clock()).toISOString().slice(0,10);
  for(const idea of ideas){
   await db('paperworld_proposals_v1','POST',{owner_id:ownerId,director_id:'shop-director',title:idea.title,why:idea.why,task:idea.task,week},'return=minimal');
  }
  await db('paperworld_agent_messages','POST',{thread_id:matt.id,owner_id:ownerId,role:'agent',
   content:PREFIX+JSON.stringify({director:'shop-director',kind:'notification',
    text:'🛍️ Ο James βρήκε από την έρευνά του και προτείνει για το μαγαζί: «'+ideas.map(i=>i.title).join('» και «')+
     '». Πες Ναι ή Όχι από τις «Προτάσεις».'})},'return=minimal');
  return {state:'proposed',count:ideas.length};
 }
 async function run({token,forceSong=false,forceJames=false}={}){
  if(!UUID.test(ownerId||'')||typeof secret!=='string'||secret.length<20)return {status:503,body:{error:'not_configured'}};
  if(!await claim(token))return {status:401,body:{error:'unauthorized'}};
  const githubToken=tokenFor?.({ownerId});
  if(typeof githubToken!=='string')return {status:409,body:{error:'github_not_linked'}};
  const matt=(await db('paperworld_agent_threads?select=id&owner_id=eq.'+ownerId+'&agent_id=eq.matt&order=created_at.asc&limit=1'))?.[0];
  if(!matt?.id)return {status:409,body:{error:'matt_thread_missing'}};
  const week=new Date(clock()).toISOString().slice(0,10);const results=[];
  for(const d of DIRECTORS){
   try{
    // One open idea per Director at a time: an unanswered one is not repeated.
    const open=await db('paperworld_proposals_v1?select=id&owner_id=eq.'+ownerId+'&director_id=eq.'+d.id+'&status=eq.proposed&limit=1');
    if(open?.length){results.push({director:d.id,state:'waiting_for_owner'});continue}
    const notes=(await db('paperworld_director_memory?select=title,body&owner_id=eq.'+ownerId+'&project_id=eq.'+d.memory+
     '&status=eq.approved&sensitivity=eq.standard&order=observed_at.desc&limit=25')||[])
     .map(r=>'- '+clean(r.title,140)+': '+clean(r.body,300)).join('\n');
    if(!notes){results.push({director:d.id,state:'no_memory'});continue}
    const earlier=(await db('paperworld_proposals_v1?select=title,status&owner_id=eq.'+ownerId+'&director_id=eq.'+d.id+
     '&order=created_at.desc&limit=15')||[]);
    const past=earlier.map(r=>'- '+clean(r.title,80)+' ('+r.status+')').join('\n');
    const prompt=promptFor(d,notes,past);
    // L15: only Luna's idea turn is recorded (a no-op unless PAPERWORLD_LUNA_OUTCOMES=on).
    let ideaRun=null;
    let reply;
    try{
     reply=await ask(prompt,githubToken,d.id!=='listening-director'?null:(session,model)=>{
      ideaRun=outcomes.begin({ownerId,surface:'idea',requestKey:'idea:'+d.id+':'+week,model,prompt,
       // the brief is the memory the idea answers (distinct notes = distinct brief), never the date
       brief:ideaBrief(notes),luna:lunaSkills('idea',{task:'improve'})});
      ideaRun.watch(session);
     },d.id!=='listening-director'?null:session=>ideaRun?.settle(session));
    }catch(e){ideaRun?.fail('model_reply');throw e}
    if(ideaRun){
     if(typeof reply==='string'&&reply.trim())ideaRun.done();else ideaRun.fail('empty_reply');
     ideaRun.check({text:String(reply||''),facts:lunaFacts.idea()});
    }
    const idea=parseIdea(reply);
    const same=t=>clean(t,80).toLowerCase();
    if(idea&&earlier.some(r=>same(r.title)===same(idea.title))){ideaRun?.notStored();results.push({director:d.id,state:'repeat_skipped'});continue}
    if(!idea){ideaRun?.notStored();results.push({director:d.id,state:'no_idea'});continue}
    const row=(await db('paperworld_proposals_v1','POST',{owner_id:ownerId,director_id:d.id,title:idea.title,why:idea.why,
     task:idea.task,week},'return=representation'))?.[0];
    ideaRun?.linkRef({id:row?.id,created:typeof row?.id==='string'});
    await db('paperworld_agent_messages','POST',{thread_id:matt.id,owner_id:ownerId,role:'agent',
     content:PREFIX+JSON.stringify({director:d.id,kind:'notification',
      text:'💡 '+d.name+' προτείνει: «'+idea.title+'». '+idea.why+' Πες Ναι ή Όχι από τις «Προτάσεις».'})},'return=minimal');
    results.push({director:d.id,state:'proposed',id:row?.id});
   }catch(_){results.push({director:d.id,state:'error'})}
  }
  // James: research EVERY day; propose on Mondays, on his very first day, or
  // as soon as today's research is strong (confidence 4-5).
  let found=null;
  try{found=await jamesResearch({githubToken});results.push({director:'shop-director',step:'research',...found})}
  catch(_){results.push({director:'shop-director',step:'research',state:'error'})}
  try{
   const first=!((await db('paperworld_proposals_v1?select=id&owner_id=eq.'+ownerId+'&director_id=eq.shop-director&limit=1'))||[]).length;
   if(amsterdam(clock(),{weekday:'short'}).startsWith('Mon')||first||forceJames===true||(found?.state==='researched'&&found.confidence>=4))
    results.push({director:'shop-director',...await jamesIdeas({githubToken,matt})});
  }catch(_){results.push({director:'shop-director',state:'error'})}
  // Thursday: Crow writes a song on his own (paused with the initiatives switch).
  if(amsterdam(clock(),{weekday:'short'}).startsWith('Thu')||forceSong===true){
   try{results.push({director:'studio-director',...await crowSong({githubToken,matt})})}
   catch(_){results.push({director:'studio-director',state:'song_error'})}
  }
  return {status:200,body:{state:'done',results}};
 }
 return Object.freeze({run});
}
module.exports=Object.freeze({makeInitiativeProposals,parseIdea,parseIdeas,promptFor,songPrompt,jamesPrompt,uuidFrom,DIRECTORS});
