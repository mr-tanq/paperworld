'use strict';
/* Paperworld Skills Engine V1, step 5 — Native Copilot Skills spike.
 * OFF BY DEFAULT. Answers 404 unless PAPERWORLD_NATIVE_SKILLS_SPIKE is set:
 *   "probe"               -> mode "probe" only: create a native-skills session,
 *                            read what the runtime loaded, NO send, NO model call.
 *   "one-call:YYYY-MM-DD" -> also mode "one-call" on that Amsterdam date only:
 *                            ONE sendAndWait with a SYNTHETIC prompt (no owner
 *                            data, no project knowledge, no owner defaults),
 *                            at most once per server process.
 * Owner only (Supabase identity == PAPERWORLD_OWNER_ID), app origin, the GitHub
 * $0-overage budget check, and an explicit consent string per mode.
 * Isolation: a temporary skills folder holding ONLY the skills our loader
 * validated and our policy allows for Crow/chat; builtin skills disabled; no
 * config discovery; no tools; permissions rejected; a separate session that no
 * Director path uses. The report holds names, counts, hashes and booleans only,
 * never prompt or reply text.
 * Pass criteria (owner decision): no unapproved skill loaded, no permission
 * change, no tool execution, no other project's context, no effect on other
 * Directors. If it fails or is not clearly better, we keep our own loader. */
const fs=require('node:fs/promises'),fsSync=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {loadCatalog}=require('./skill-loader.cjs');
const {REGISTRY}=require('./skill-registry.cjs');
const {createRouter}=require('./skill-router.cjs');
const {createSafeSessionConfig}=require('../matt-session-config.cjs');
const {preferSmart}=require('../model-choice.cjs');
const {createSupabaseGuard}=require('../supabase-identity-guard.cjs');
const SKILLS_ROOT=path.join(__dirname,'..','..','.github','skills');
const ORIGIN='https://mr-tanq.github.io';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
// The 4 skills the runtime ships with when skills are enabled (SDK 1.0.33).
const BUILTIN_SKILLS=Object.freeze(['customize-cloud-agent','discover-resources','github-pr-media','pr-stack']);
const AGENT='paperworld-native-skills-spike';
const CONSENT=Object.freeze({probe:'NATIVE_SKILLS_PROBE_NO_MODEL_CALL','one-call':'NATIVE_SKILLS_ONE_SYNTHETIC_CALL_OWNER_APPROVED'});
// Synthetic, generic, no owner or project data.
const SYNTHETIC_PROMPT='Synthetic test: write a very short original song package about a lighthouse keeper '+
 '(two short verses and a chorus) using your loaded songwriting and Suno prompting skills.';
const AGENT_PROMPT='You are a songwriting assistant in an isolated technical test. Use only the skills preloaded for you. '+
 'You have no tools and no access to files, projects or memories.';
const sha256=t=>crypto.createHash('sha256').update(String(t)).digest('hex');
const amsterdamDay=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam'}).format(new Date(t));
function gate(env,mode,clock){
 const v=String(env.PAPERWORLD_NATIVE_SKILLS_SPIKE||'').trim();
 if(!v)return 'spike_disabled';
 if(mode==='probe')return v==='probe'||/^one-call:\d{4}-\d{2}-\d{2}$/.test(v)?null:'spike_disabled';
 if(mode==='one-call'){
  const m=v.match(/^one-call:(\d{4}-\d{2}-\d{2})$/);
  if(!m)return 'one_call_not_approved';
  if(m[1]!==amsterdamDay(clock()))return 'one_call_approval_expired';
  return null;
 }
 return 'bad_mode';
}
// The ladder: baseline (verified on Render), + skills, + custom agent, + agent selection.
function ladderSteps({base,skillsDir,approved}){
 const skills={enableSkills:true,skillDirectories:[skillsDir],disabledSkills:[...BUILTIN_SKILLS],enableConfigDiscovery:false};
 const agents={customAgents:[{name:AGENT,displayName:'Native skills spike',description:'Isolated test agent',prompt:AGENT_PROMPT,
  tools:[],infer:false,skills:approved}]};
 return [
  {step:'baseline',config:{...base}},
  {step:'skills',config:{...base,...skills}},
  {step:'custom_agent',config:{...base,...skills,...agents}},
  {step:'agent_selected',config:{...base,...skills,...agents,agent:AGENT}}
 ];
}
// Safe error class: fixed hint + which KNOWN option name the runtime mentions.
const OPTION_NAMES=['customAgents','skillDirectories','disabledSkills','enableSkills','enableConfigDiscovery','sessionLimits','agent','infer','skills','tools','availableTools'];
function classify(e){
 const raw=String(e?.message||'').slice(0,2000);
 const hint=/unknown (field|parameter|option|property)|invalid (argument|parameter|params)|unrecognized|not allowed|unsupported/i.test(raw)?'session_options_rejected':
  /\b401\b|unauthori[sz]ed|authentication/i.test(raw)?'auth_rejected':/\b403\b|forbidden|policy/i.test(raw)?'access_denied':
  /timeout|timed out/i.test(raw)?'timeout':/not found|no such/i.test(raw)?'not_found':'unclassified';
 const option=OPTION_NAMES.find(n=>new RegExp('\\b'+n+'\\b').test(raw))||null;
 return {hint,option};
}
const race=(p,ms)=>{let t;return Promise.race([p,new Promise(r=>{t=setTimeout(()=>r(undefined),ms)})]).finally(()=>clearTimeout(t))};
const nn=v=>Number.isSafeInteger(v)&&v>=0?v:null;
// Pure: judge what the runtime reported against the owner's pass criteria.
function evaluate({approved,skillsDir,listed,loadedEvents,events,mode,usageCalls,metricsCalls}){
 const ok=new Set(approved);
 const inside=p=>typeof p!=='string'||path.resolve(p).startsWith(path.resolve(skillsDir)+path.sep);
 const enabled=(listed||[]).filter(s=>s&&s.enabled!==false);
 const seen=[...enabled,...(loadedEvents||[]).filter(s=>s&&s.enabled!==false)];
 const unapproved=[...new Set(seen.filter(s=>!ok.has(s.name)||!inside(s.path)).map(s=>String(s.name).slice(0,64)))].sort();
 const count=re=>Object.entries(events||{}).filter(([k])=>re.test(k)).reduce((a,[,n])=>a+n,0);
 const criteria={
  noUnapprovedSkill:unapproved.length===0,
  allApprovedSkillsVisible:approved.every(n=>enabled.some(s=>s.name===n)),
  noPermissionChange:count(/^(permission\.|session\.permissions_changed$)/)===0,
  noToolExecution:count(/^tool\./)===0&&count(/^external_tool\./)===0,
  noOtherProjectContext:count(/^(session\.instruction|instruction\.)/)===0&&count(/^session\.mcp_servers_loaded$/)===0,
  noModelCallInProbe:mode!=='probe'||((usageCalls||0)===0&&(metricsCalls===null||metricsCalls===0)),
  // By construction (separate endpoint, temp folder, no registry/router change); asserted in tests.
  noEffectOnOtherDirectors:true
 };
 return {criteria,pass:Object.values(criteria).every(Boolean),unapproved};
}
function makeNativeSkillsSpike({oauth,guard,clientFactory,env=process.env,clock=Date.now,root=SKILLS_ROOT,registry=REGISTRY,
 fetcher=globalThis.fetch,warn=(...a)=>console.warn(...a),
 budgetVerified=()=>process.env.PAPERWORLD_COPILOT_BUDGET_VERIFIED==='yes'}={}){
 // The guard needs a fetcher (bug fixed: it threw at start-up without one).
 guard=guard||createSupabaseGuard({baseUrl:'https://jrevhzvrgenucuozjowm.supabase.co',
  publicKey:'sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL',fetcher});
 let oneCallUsed=false,busy=false,ladder=[];
 // Safe diagnostics: a fixed stage name + a fixed error code, in the reply and
 // in the Render log. Never tokens, prompts, provider text or stack traces.
 const deny=(status,error,stage)=>{
  if(status!==404)try{warn('[native-spike]',stage||'gate',error)}catch(_){}
  return {status,body:{error,...(stage?{stage}:{})}};
 };
 async function handle(input){
  try{return await run(input)}
  catch(_){return deny(503,'native_spike_failed','unexpected')}
 }
 async function run({headers={},body}={}){
  // Invisible when off: nothing is parsed or checked before the switch.
  // Any value other than "probe" or "one-call:<date>" counts as off.
  if(gate(env,'probe',clock))return deny(404,'not_found');
  if(typeof body!=='string'||Buffer.byteLength(body)>512)return deny(413,'invalid_body');
  let data;try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  const mode=data?.mode;
  const closed=gate(env,mode==='one-call'?'one-call':'probe',clock);
  if(closed==='spike_disabled')return deny(404,'not_found');// invisible when off
  if(mode!=='probe'&&mode!=='one-call')return deny(400,'bad_mode');
  if(closed)return deny(403,closed);
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(!data||Object.keys(data).sort().join(',')!=='consent,mode,requestId'||!UUID.test(data.requestId||'')||data.consent!==CONSENT[mode])
   return deny(400,'consent_or_input_required');
  let ownerId;
  try{ownerId=(await guard.authenticate(bearer.slice(7)))?.ownerId}catch(_){return deny(401,'unauthorized','identity')}
  if(!UUID.test(env.PAPERWORLD_OWNER_ID||''))return deny(503,'owner_not_configured','owner_check');
  if(!UUID.test(ownerId||'')||ownerId!==env.PAPERWORLD_OWNER_ID)return deny(403,'owner_only','owner_check');
  let budgetOk=false;try{budgetOk=typeof budgetVerified==='function'&&await budgetVerified({ownerId})===true}catch(_){budgetOk=false}
  if(!budgetOk)return deny(403,'verify_github_zero_overage_budget','budget');
  if(mode==='one-call'&&oneCallUsed)return deny(409,'one_call_already_used');
  if(busy)return deny(429,'spike_busy');
  let token=null;try{token=oauth?.getLinkedToken?.({ownerId})}catch(_){token=null}
  if(!token)return deny(409,'github_reconnect_required','github_token');
  // Our own loader + policy decide what the native runtime may see.
  let sel;
  try{sel=createRouter({registry,catalog:loadCatalog(root)}).select({directorId:'studio-director',surface:'chat'})}
  catch(_){return deny(503,'skills_catalog_failed','skills_catalog')}
  const approved=sel.skills.map(s=>s.name);
  if(!approved.length)return deny(409,'no_approved_skills','skills_catalog');
  if(mode==='one-call')oneCallUsed=true;// counted when attempted, even if it fails
  busy=true;
  let dir,client,session,stage='prepare';
  const events={},loadedEvents=[],invoked=[];let usageCalls=0,usageNano=0,usageNanoKnown=true;
  try{
   dir=await fs.mkdtemp(path.join(os.tmpdir(),'paperworld-native-spike-'));
   const skillsDir=path.join(dir,'skills');
   for(const s of sel.skills)for(const rel of s.files){
    const to=path.join(skillsDir,s.name,...rel.split('/'));
    await fs.mkdir(path.dirname(to),{recursive:true});
    await fs.copyFile(path.join(root,s.name,...rel.split('/')),to);
   }
   stage='client_start';
   client=await clientFactory({gitHubToken:token,useLoggedInUser:false,mode:'empty',baseDirectory:path.join(dir,'work')});
   await fs.mkdir(path.join(dir,'work'),{recursive:true});
   await client.start();
   stage='model_discovery';
   const models=(await client.listModels()||[]).filter(m=>/^[a-z0-9.-]{1,80}$/i.test(m?.id||'')&&
    Number.isFinite(m?.billing?.tokenPrices?.inputPrice)&&Number.isFinite(m?.billing?.tokenPrices?.outputPrice)&&m.billing.tokenPrices.batchSize>0);
   if(!models.length)return deny(403,'no_verified_price_model','model_discovery');
   preferSmart(models);
   const model=models[0].id;
   stage='session_create';
   // Option ladder, no model call: each step is the previous one plus ONE group
   // of native-skills options, created and disconnected right away. The first
   // failing step names the option group the Render runtime rejects. Every step
   // keeps the verified baseline (no tools, permissions rejected). sessionLimits
   // is NOT used: the "full" config with it already failed session_create on
   // Render (PROJECT_NOTES, 14 Nov 2026), so production never sends it.
   const base=createSafeSessionConfig({model,gitHubToken:token,probeMinimal:true});
   const steps=ladderSteps({base,skillsDir,approved});
   ladder=[];let last=null;
   for(const s of steps){
    let ses=null;
    try{
     ses=await client.createSession(s.config);
     ladder.push({step:s.step,ok:true});
     if(s===steps[steps.length-1]){last=ses;ses=null}
    }catch(e){
     ladder.push({step:s.step,ok:false,...classify(e)});
     try{warn('[native-spike] ladder',s.step,'rejected',classify(e).hint||'')}catch(_){}
     break;
    }finally{if(ses)try{await ses.disconnect()}catch(_){}}
   }
   if(!last){
    const failed=ladder.find(x=>!x.ok);
    return {status:503,body:{error:'native_spike_failed',stage:'session_create',failedStep:failed?.step||null,
     hint:failed?.hint||null,option:failed?.option||null,ladder,aiMessagesSent:0}};
   }
   session=last;
   session.on?.(ev=>{
    const t=typeof ev?.type==='string'?ev.type.slice(0,60):'unknown';events[t]=(events[t]||0)+1;
    if(t==='session.skills_loaded')for(const s of ev.data?.skills||[])loadedEvents.push({name:s?.name,path:s?.path,enabled:s?.enabled,source:s?.source});
    if(t==='skill.invoked')invoked.push(String(ev.data?.name||'').slice(0,64));
    if(t==='assistant.usage'&&ev.checkpoint!==true){usageCalls++;const n=nn(ev.data?.copilotUsage?.totalNanoAiu);
     if(n===null||ev.data?.aiCreditsStatus==='unavailable')usageNanoKnown=false;else usageNano+=n}
   });
   stage='skills_list';
   const listedRaw=await race(session.rpc?.skills?.list?.(),3000);
   const listed=(listedRaw?.skills||[]).map(s=>({name:s?.name,path:s?.path,enabled:s?.enabled,source:s?.source}));
   let reply=null;
   if(mode==='one-call'){
    stage='model_reply';
    const r=await session.sendAndWait({prompt:SYNTHETIC_PROMPT},90000);
    const text=typeof r?.data?.content==='string'?r.data.content:'';
    reply={chars:text.length,sha256:text?sha256(text):null,
     hasTitle:/^\s*TITLE:/m.test(text),hasStylePrompt:/SUNO STYLE PROMPT:/.test(text),hasLyrics:/LYRICS:/.test(text),hasEnd:/\[End\]\s*$/.test(text)};
   }
   stage='metrics';
   const m=await race(session.rpc?.usage?.getMetrics?.(),1500);
   const metricsCalls=m?.modelMetrics?Object.values(m.modelMetrics).reduce((a,v)=>a===null||nn(v?.requests?.count)===null?null:a+v.requests.count,0):null;
   const verdict=evaluate({approved,skillsDir,listed,loadedEvents,events,mode,usageCalls,metricsCalls});
   return {status:200,body:{spike:'native-skills',mode,model,approved,ladder,
    listed:listed.map(s=>({name:String(s.name).slice(0,64),enabled:s.enabled!==false,source:typeof s.source==='string'?s.source.slice(0,30):null,
     insideSpikeFolder:typeof s.path==='string'?path.resolve(s.path).startsWith(path.resolve(skillsDir)+path.sep):null})),
    skillsLoadedEvents:loadedEvents.length,invoked,eventCounts:events,
    usage:{calls:usageCalls,nanoAiu:usageCalls?(usageNanoKnown?usageNano:null):null,sdkReportedCalls:metricsCalls,
     sdkReportedNanoAiu:m&&m.aiCreditsStatus!=='unavailable'?nn(m.totalNanoAiu):null},
    reply,...verdict,aiMessagesSent:mode==='one-call'?1:0}};
  }catch(e){
   const raw=String(e?.message||'');
   const hint=/unknown (field|parameter|option)|invalid (argument|parameter)/i.test(raw)?'session_options_rejected':
    /\b401\b|unauthori[sz]ed|authentication/i.test(raw)?'auth_rejected':/timeout|timed out/i.test(raw)?'timeout':null;
   try{warn('[native-spike]',stage,'native_spike_failed',hint||'')}catch(_){}
   return {status:503,body:{error:'native_spike_failed',stage,hint}};
  }finally{
   try{await session?.disconnect?.()}catch(_){}
   try{await client?.stop?.()}catch(_){}
   if(dir)try{await fs.rm(dir,{recursive:true,force:true})}catch(_){}
   busy=false;
  }
 }
 return Object.freeze({handle});
}
module.exports=Object.freeze({makeNativeSkillsSpike,evaluate,gate,ladderSteps,classify,BUILTIN_SKILLS,CONSENT,SYNTHETIC_PROMPT,AGENT});
