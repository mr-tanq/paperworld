'use strict';
// Luna Stage 3 (L17) against REAL PostgreSQL, through the REAL production paths (no hand-seeded run rows):
//  - evidence is created by the real handlers with Luna Skills ON: Luna's direct chat hand-off (reply + task
//    specification -> planned mission), the read-only investigation (scope + review -> agent job), Matt's delegation
//    (Luna report -> Matt's summary), and the daily-idea recorder with its real brief (the approved memory);
//  - the owner rates through the real app client (js/cloud.js lunaRunsForResults + skillRunFeedback, payload from
//    js/skill-feedback.js) and the real RPC, as the authenticated owner (RLS);
//  - the real Skill Evolution view, Proposal Submission and Version Monitor read and write through their actual
//    PostgREST requests; the Director gate is closed WHILE requests are in flight.
// Only time is simulated: the stored runs are moved back over 20 days (two Amsterdam weeks, a 7-day-old version),
// because the evidence rules need history. Migrations v1-v10 come from tests/sql/paperworld-skill-ledger.sql.
// Synthetic ids and text only; no AI call, no Supabase, no network. Every flag it turns on is restored.
// Run: PGDATABASE=<db with the ledger SQL test applied> node --test tests/integration/luna-evolution-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {createOutcomeLedger,drainLedgers}=require('../../server/skills/outcome-ledger.cjs');
const {createLunaOutcomes,ideaBrief}=require('../../server/luna/luna-outcomes.cjs');
const {makeSkillEvolution}=require('../../server/skills/skill-evolution-view.cjs');
const {makeProposalSubmit}=require('../../server/skills/proposals/proposal-submit.cjs');
const {makeMonitorObserve}=require('../../server/skills/monitoring/monitor-observe.cjs');
const {sdk,memoryOf,PROJECT}=require('../helpers/luna-fakes.cjs');
const cloud=require('../../js/cloud.js');
const FB=require('../../js/skill-feedback.js');
const DB=process.env.PGDATABASE;
const OE='5e5e5e5e-0000-4000-8000-000000000001',OTHER='22222222-2222-4222-8222-222222222222';
const TL='5f5f5f5f-0000-4000-8000-000000000001',TM='5f5f5f5f-0000-4000-8000-000000000002';
const HEADERS=Object.freeze({origin:'https://mr-tanq.github.io',authorization:'Bearer aaaaa.bbbbb.ccccc'});
const SKILL='developer-task-planning',MODEL='test-model',LUNA='listening-director';
const SALT='synthetic-integration-salt-0123456789abcdef';
const ENV=Object.freeze({PAPERWORLD_LUNA_EVOLUTION:'on',PAPERWORLD_LUNA_SKILLS:'on',PAPERWORLD_SKILL_PROPOSALS:'on'});
const SPEC=JSON.stringify({title:'Show concerts again',summary:'Make the concert list render its rows. Do not deploy.',
 acceptance:['The concert list shows synthetic rows'],requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:1});
const errors=[];

function psql(sql,{role='service_role',sub=null}={}){
 const pre=(role?'set role '+role+';':'')+(sub?"select set_config('request.jwt.claim.sub','"+sub+"',false);":'');
 return execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',pre+sql],
  {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim().split('\n').pop();
}
const q=sql=>JSON.parse(psql("select coalesce(jsonb_agg(x),'[]')::text from ("+sql+') x',{role:null})||'[]');
const lit=v=>{const s=JSON.stringify(v);const tag='$J'+crypto.randomBytes(4).toString('hex')+'$';return tag+s+tag};
const IDENT=/^[a-z_][a-z0-9_]*$/;
const value=v=>{assert.match(v,/^[A-Za-z0-9_.:+\- ]{1,80}$/,'filter value');return "'"+v+"'"};
// ---------- PostgREST -> SQL, as far as these real callers use it ----------
function where(params){
 const w=[];let order='',limit='';
 for(const [k,v] of params){
  if(k==='select'||k==='on_conflict')continue;
  if(k==='order'){order=' order by '+v.split(',').map(x=>{const [c,d]=x.split('.');assert.match(c,IDENT);assert.ok(['asc','desc'].includes(d));return c+' '+d}).join(',');continue}
  if(k==='limit'){assert.match(v,/^\d+$/);limit=' limit '+v;continue}
  if(k==='or'){
   const m=v.match(/^\(started_at\.gt\."([^"]+)",and\(started_at\.eq\."([^"]+)",run_id\.gt\.([0-9a-f-]{36})\)\)$/);
   if(m){w.push('(started_at>'+value(m[1])+'::timestamptz or (started_at='+value(m[2])+"::timestamptz and run_id>'"+m[3]+"'))");continue}
   // (a.in.(x,y),b.in.(z)) - the Luna feedback lookup
   const IN=/([a-z_]+)\.in\.\(([^)]*)\)/g;
   const parts=[...v.matchAll(IN)];assert.ok(parts.length&&v.replace(IN,'').replace(/[(),]/g,'')==='','or '+v);
   w.push('('+parts.map(([,c,list])=>{assert.match(c,IDENT);return c+' in ('+list.split(',').map(value).join(',')+')'}).join(' or ')+')');continue}
  assert.match(k,IDENT);
  if(v==='is.null'){w.push(k+' is null');continue}
  const m=v.match(/^(eq|gt)\.(.+)$/)||v.match(/^(in)\.\((.+)\)$/);assert.ok(m,'filter '+k+'='+v);
  if(m[1]==='in')w.push(k+' in ('+m[2].split(',').map(value).join(',')+')');
  else w.push(k+(m[1]==='eq'?'=':'>')+value(m[2]));
 }
 return {w,order,limit};
}
function getSql(path,params,{role,sub}){
 assert.match(path,/^paperworld_[a-z0-9_]+$/);
 const fields=(params.get('select')||'*').split(',');fields.forEach(f=>assert.match(f,IDENT));
 const {w,order,limit}=where(params);
 const sql='select '+fields.join(',')+' from public.'+path+(w.length?' where '+w.join(' and '):'')+order+limit;
 return JSON.parse(psql("select coalesce(jsonb_agg(x),'[]')::text from ("+sql+') x',{role,sub})||'[]');
}
const RPC={
 paperworld_skill_proposal_submit_v1:{role:'service_role',types:{p_owner:'uuid',p_analysis:'jsonb',p_proposal:'jsonb',p_details:'jsonb'}},
 paperworld_skill_observe_active_v1:{role:'service_role',types:{p_owner:'uuid',p_director:'text',p_skill:'text',p_version:'text',p_sha:'text'}},
 paperworld_skill_run_hint_v1:{role:'service_role',types:{p_owner:'uuid',p_director:'text',p_thread:'uuid',p_hint_key:'text',p_kind:'text',p_request:'uuid',p_message_sha256:'text'}},
 paperworld_skill_run_feedback:{role:'authenticated',types:{p_run:'uuid',p_verdict:'text',p_reasons:'text[]',p_note:'text'}}};
const hooks={beforeRpc:null};
// One fetcher per caller. `sub`: the owner whose bearer token the request carries (reads and the owner's own RPC
// run AS authenticated with that id, so RLS decides); the server's service-role writes and RPCs run as service_role.
function fetcherFor(sub){
 return async(url,opts={})=>{
  const u=new URL(String(url));const path=u.pathname.replace(/^\/rest\/v1\//,'');
  const method=opts.method||'GET';const body=opts.body?JSON.parse(opts.body):null;
  const ok=(b,status=200)=>({ok:true,status,json:async()=>b,text:async()=>b===null?'':JSON.stringify(b)});
  try{
   if(path.startsWith('rpc/')){
    const fn=path.slice(4),spec=RPC[fn];assert.ok(spec,'unexpected rpc '+fn);
    assert.deepEqual(Object.keys(body).sort(),Object.keys(spec.types).sort(),'rpc body shape '+fn);
    if(hooks.beforeRpc)hooks.beforeRpc(fn);
    const args=Object.entries(spec.types).map(([k,t])=>t==='jsonb'?k+'=>('+lit(body)+"::jsonb->'"+k+"')":
     t==='text[]'?k+"=>(select coalesce(array_agg(x),'{}') from jsonb_array_elements_text("+lit(body)+"::jsonb->'"+k+"') x)":
     k+'=>('+lit(body)+"::jsonb->>'"+k+"')::"+t).join(',');
    return ok(JSON.parse(psql('select public.'+fn+'('+args+')::text',{role:spec.role,sub:spec.role==='authenticated'?sub:null})));
   }
   if(method==='GET')return ok(getSql(path,u.searchParams,{role:sub?'authenticated':'service_role',sub}));
   assert.match(path,/^paperworld_[a-z0-9_]+$/);
   const table='public.'+path;
   if(method==='POST'){
    const rows=Array.isArray(body)?body:[body];const cols=[...new Set(rows.flatMap(Object.keys))];cols.forEach(c=>assert.match(c,IDENT));
    const conflict=u.searchParams.get('on_conflict');const ignore=/resolution=ignore-duplicates/.test(opts.headers?.Prefer||'');
    psql('insert into '+table+'('+cols.join(',')+') select '+cols.join(',')+' from jsonb_populate_recordset(null::'+table+','+lit(rows)+'::jsonb)'+
     (ignore&&conflict?' on conflict ('+conflict+') do nothing':''));
    return ok(null,201);
   }
   if(method==='PATCH'){
    const cols=Object.keys(body);cols.forEach(c=>assert.match(c,IDENT));
    const {w}=where(u.searchParams);
    psql('update '+table+' t set '+cols.map(c=>c+'=x.'+c).join(',')+' from jsonb_populate_record(null::'+table+','+lit(body)+'::jsonb) x where '+
     w.map(c=>'t.'+c).join(' and '));
    return ok(null,204);
   }
   throw Error('unexpected '+method);
  }catch(e){
   if(e.code==='ERR_ASSERTION')throw e;
   errors.push(path+': '+String(e.stderr||e.message).split('\n').find(l=>/ERROR/.test(l)));
   return {ok:false,status:400,json:async()=>null,text:async()=>''};
  }
 };
}
const serverFetch=fetcherFor(null);
const guard=sub=>({authenticate:async()=>({ownerId:sub}),ownsThread:async()=>true});
const ledger=createOutcomeLedger({fetcher:serverFetch,secret:'sb_secret_SYNTHETIC_TEST_ONLY',env:{PAPERWORLD_BRIEF_SALT:SALT},warn:()=>{}});
const outcomes=createLunaOutcomes({ledger,env:{PAPERWORLD_LUNA_OUTCOMES:'on',PAPERWORLD_BRIEF_SALT:SALT},warn:()=>{}});
const settled=async()=>{for(let i=0;i<4;i++){await drainLedgers(5000);await new Promise(r=>setTimeout(r,20))}};
const id=()=>crypto.randomUUID();
const say=(thread,content)=>psql("insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content) values (gen_random_uuid(),'"+thread+"','"+OE+"','human',"+lit(content)+"::jsonb#>>'{}')");
const store=(rid,thread)=>{psql("insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content) values ('"+rid+"','"+thread+"','"+OE+"','agent','synthetic reply')");return true};

// ---------- the real production paths ----------
async function handOff(message){
 const {makeDirectorChat,CONSENT}=require('../../server/director-direct-chat.cjs');
 say(TL,message);
 const s=sdk(['I will plan this for the Developer. START_DEVELOPER_TASK',SPEC]);
 const requestId=id();
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},guard:guard(OE),
  memoryLoader:{load:async a=>memoryOf(a.actor,PROJECT[a.actor])},threadRecall:{load:async()=>({text:'',messageCount:0})},
  replyPersistence:{save:async({requestId:r})=>store(r,TL)},
  taskIntake:{available:async()=>true,submit:async({requestId:r})=>{
   psql("insert into public.paperworld_autonomous_missions_v5(id,owner_id,project_id) values ('"+r+"','"+OE+"','listening')");
   return {state:'planned',missionId:r,title:'Synthetic task'}}},
  mattThreadLookup:async()=>TM,fetcher:serverFetch,outcomeLedger:ledger,lunaOutcomes:outcomes,budgetVerified:()=>true,clientFactory:s.factory});
 const r=await api.handle({headers:HEADERS,body:JSON.stringify({agentId:LUNA,threadId:TL,requestId,message:'Authorize code changes: '+message,consent:CONSENT})});
 assert.equal(r.status,200,JSON.stringify(r.body));
 return requestId;
}
async function investigate(message){
 const {makeWorkerDelegation,CONSENT}=require('../../server/matt-worker-delegation.cjs');
 const {FILES}=require('../../server/listening-repo-reader.cjs');
 const J=id();
 const w=sdk(['listening-director','artwork','Synthetic worker analysis. ANALYSIS_ONLY','Synthetic Luna review.','Synthetic Matt report.']);
 const wg=makeWorkerDelegation({oauth:{getLinkedToken:()=>'gho_VALID_FAKE_ONLY'},guard:guard(OE),budgetVerified:async()=>true,
  workerJournal:{configured:false},handoffLedger:{configured:false},memoryLoader:{load:async()=>memoryOf(LUNA,'workshop')},
  jobMemory:{create:async({jobId})=>psql("insert into public.paperworld_agent_jobs(id,owner_id,director_id) values ('"+jobId+"','"+OE+"','listening-director')"),append:async()=>{}},
  reader:{read:async(name,options)=>{const paths=options?.selectedPaths||FILES[name];
   return {repository:'mr-tanq/concerts',ref:'main',category:name,readOnly:true,
    files:paths.map(p=>({path:p,sha:'a'.repeat(40),url:'https://github.com/mr-tanq/concerts/blob/main/'+p,lines:'L1 const synthetic = true;'}))}}},
  fetcher:serverFetch,outcomeLedger:ledger,lunaOutcomes:outcomes,diagnostic:()=>{},clientFactory:w.factory});
 assert.equal((await wg.handle({headers:HEADERS,body:JSON.stringify({threadId:TM,requestId:J,message,consent:CONSENT})})).status,200);
 return J;
}
async function delegate(message){
 const {makeDelegation,CONSENT}=require('../../server/matt-delegation.cjs');
 const D=id();say(TM,message);
 const s=sdk([JSON.stringify({director:LUNA,action:'investigate'}),'Synthetic Luna report.','Synthetic Matt summary.']);
 const gw=makeDelegation({oauth:{getLinkedToken:()=>'gho_VALID_TEST_ONLY'},guard:guard(OE),budgetVerified:async()=>true,
  persistence:{save:async({requestId:r})=>store(r,TM)},handoffLedger:{configured:false,record:async()=>false},
  teamSnapshot:{load:async()=>({tasks:[]})},taskIntake:{available:async()=>false},
  memoryLoader:{load:async p=>memoryOf(p.actor,PROJECT[p.actor])},fetcher:serverFetch,outcomeLedger:ledger,lunaOutcomes:outcomes,clientFactory:s.factory});
 assert.equal((await gw.handle({headers:HEADERS,body:JSON.stringify({threadId:TM,requestId:D,message,consent:CONSENT})})).status,200);
 return D;
}
// The daily-idea recorder exactly as initiative-proposals calls it (brief = the approved memory it answers).
async function dailyIdea(notes,day){
 const {lunaSkills}=require('../../server/luna/luna-skills.cjs');
 const run=outcomes.begin({ownerId:OE,surface:'idea',requestKey:'idea:'+LUNA+':'+day,model:MODEL,prompt:'synthetic idea prompt',
  brief:ideaBrief(notes),luna:lunaSkills('idea',{task:'improve'})});
 assert.equal(run.enabled,true);
 run.done();run.check({text:JSON.stringify({title:'Synthetic idea',why:'A synthetic reason.',task:'Add a synthetic hint.'}),facts:{executed:[],repositories:['mr-tanq/concerts'],evidence:null}});
 await settled();
 const P=id();
 psql("insert into public.paperworld_proposals_v1(id,owner_id,director_id,created_at) values ('"+P+"','"+OE+"','listening-director',now())");
 run.linkRef({id:P,created:true});
 return P;
}
const ownerClient=()=>cloud.createClient({fetcher:fetcherFor(OE),storage:{getItem:k=>k===cloud.TOKEN_STORAGE?JSON.stringify({access_token:'synthetic-owner-token',
 refresh_token:'synthetic-refresh',expires_at:Date.now()+3600000,user:{email:'owner@example.invalid'}}):null,setItem(){},removeItem(){}}});
const evolution=(env,sub=OE)=>makeSkillEvolution({fetcher:fetcherFor(sub),guard:guard(sub),env,warn:()=>{}});
const ask=async(env,sub)=>(await evolution(env,sub).handle({headers:HEADERS,body:JSON.stringify({directorId:LUNA})})).body;

test('real PostgreSQL + real production paths: Luna evidence -> owner rating -> analyzer -> proposal, every gate',{skip:!DB&&'set PGDATABASE (CI runs this after the ledger SQL test)'},async()=>{
 const before=process.env.PAPERWORLD_LUNA_SKILLS;
 process.env.PAPERWORLD_LUNA_SKILLS='on';// the request handlers read Luna Skills from the process environment
 try{
  psql("insert into auth.users values ('"+OE+"') on conflict do nothing",{role:null});
  psql("insert into public.paperworld_agent_threads values ('"+TL+"','"+OE+"','listening-director'),('"+TM+"','"+OE+"','matt')");
  // 1. Real traffic. 24 hand-offs over 6 distinct owner briefs (each asked 4 times).
  const BRIEFS=['Plan a fix so the concert list is not empty after import.','Plan a venue filter for saved concerts.',
   'Plan sorting saved concerts by date.','Plan a fix for dates shown one day off late at night.',
   'Plan a clearer empty state for a first-time user.','Plan a reminder when ticket sales open.'];
  const missions=[];
  for(let i=0;i<24;i++)missions.push(await handOff(BRIEFS[i%6]));
  await settled();
  const jobs=[await investigate('Investigate missing concert pictures'),await investigate('Investigate a slow search')];
  const summary=await delegate('Synthetic request about the concert list.');
  await settled();
  const ideaNotes='- Concerts: list tab\n- Friends: shared plans';
  const ideas=[await dailyIdea(ideaNotes,'2026-11-20'),await dailyIdea('- Friends:  shared plans\n- concerts: list tab','2026-11-21'),
   await dailyIdea(ideaNotes+'\n- Tickets: sale dates','2026-11-22')];
  await settled();
  // Only time is simulated: spread the stored plans over 20 days (two Amsterdam weeks; a version 7+ days old).
  const plans=q("select run_id from public.paperworld_skill_runs_v1 where owner_id='"+OE+"' and turn_kind='task_spec' order by started_at,run_id");
  assert.equal(plans.length,24,'one task-specification run per hand-off');
  plans.forEach(({run_id},i)=>psql("update public.paperworld_skill_runs_v1 set started_at=now()-interval '20 days'+("+i+"*interval '19 days')/24,"+
   "finished_at=now()-interval '20 days'+("+i+"*interval '19 days')/24+interval '1 second' where run_id='"+run_id+"'",{role:null}));

  // 2. What production really records: chat selects no skill; task planning, investigation review and the daily idea do.
  const kinds=q("select surface,turn_kind,result_author,jsonb_array_length(skills) n,skills->0->>'name' skill from public.paperworld_skill_runs_v1 "+
   "where owner_id='"+OE+"' group by 1,2,3,4,5 order by 1,2");
  assert.deepEqual(kinds,[
   {surface:'chat',turn_kind:'reply',result_author:'director',n:0,skill:null},
   {surface:'daily-idea',turn_kind:'idea',result_author:'director',n:1,skill:'product-improvement'},
   {surface:'delegation',turn_kind:'report',result_author:'matt',n:1,skill:'investigation-diagnosis'},
   {surface:'investigation',turn_kind:'investigation_review',result_author:'director',n:1,skill:'investigation-diagnosis'},
   {surface:'investigation',turn_kind:'investigation_scope',result_author:'director',n:0,skill:null},
   {surface:'task-planning',turn_kind:'task_spec',result_author:'director',n:1,skill:SKILL}]);
  // daily-idea brief fingerprints: the same memory on another day is ONE brief; different memory is another
  const fp=Object.fromEntries(q("select result_ref_id i,brief_fingerprint f from public.paperworld_skill_runs_v1 where result_ref_id in ('"+ideas.join("','")+"')").map(x=>[x.i,x.f]));
  assert.match(fp[ideas[0]]||'',/^[0-9a-f]{64}$/);
  assert.equal(fp[ideas[0]],fp[ideas[1]],'another day, same memory: not a distinct brief');
  assert.notEqual(fp[ideas[0]],fp[ideas[2]],'different memory: a distinct brief');

  // 3. The owner rates through the REAL app client (optional; nothing asks). The lookup returns Luna's own results only.
  const app=ownerClient();
  const found=await app.lunaRunsForResults({refIds:[...missions,...jobs,...ideas]});
  assert.equal(found.filter(r=>r.turn_kind==='task_spec').length,24);
  assert.equal(found.filter(r=>r.turn_kind==='investigation_review').length,2,'the scope step is never offered');
  assert.equal(found.filter(r=>r.turn_kind==='idea').length,3);
  assert.deepEqual(await app.lunaRunsForResults({messageIds:[summary]}),[],'never Matt\'s summary of her report');
  const replies=await app.lunaRunsForResults({messageIds:missions});
  assert.ok(replies.length===24&&replies.every(r=>r.turn_kind==='reply'),'her chat replies can be rated too (never skill evidence)');
  const planOf=Object.fromEntries(found.filter(r=>r.turn_kind==='task_spec').map(r=>[r.result_ref_id,r.run_id]));
  const rate=async(runId,verdict,reasons)=>{const p=FB.payload({runId,verdict,reasons,director:LUNA});assert.ok(p);
   const r=await app.skillRunFeedback(p);assert.equal(r.state,verdict)};
  // 6 "unclear task" (on 6 distinct briefs) + 6 useful = 12 of 24 rated (50%); the rest unrated (silence is not a rating)
  for(let i=0;i<6;i++)await rate(planOf[missions[i]],'needs_work',['unclear_task']);
  for(let i=6;i<12;i++)await rate(planOf[missions[i]],'useful',[]);
  // ratings of chat replies and Matt's summary never become evidence
  await rate(replies[0].run_id,'needs_work',['unclear_task']);
  const mattRun=q("select run_id from public.paperworld_skill_runs_v1 where result_message_id='"+summary+"'")[0].run_id;
  assert.throws(()=>psql("select public.paperworld_skill_run_feedback('"+mattRun+"','needs_work',array['unclear_task'])",{role:'authenticated',sub:OE}),
   /skill_feedback_summary_reasons/,'Luna\'s reasons are refused on Matt\'s summary');
  assert.equal(JSON.parse(psql("select public.paperworld_skill_run_feedback('"+mattRun+"','needs_work','{}')::text",{role:'authenticated',sub:OE})).state,'needs_work');

  // 4. Gates: Luna Evolution OFF (the default) reads nothing; the global rollback wins.
  for(const env of [{},{...ENV,PAPERWORLD_LUNA_EVOLUTION:'off'},{...ENV,PAPERWORLD_SKILLS_ENGINE:'off'}]){
   const b=await ask(env,OE);assert.deepEqual([b.enabled,b.reason],[false,'luna_evolution_off']);
  }
  // 5. ON: the real view over the real rows (owner token, RLS).
  const b=await ask(ENV,OE);
  assert.equal(b.enabled,true);assert.equal(b.data.complete,true);
  const sk=b.skills.find(s=>s.name===SKILL);
  assert.equal(sk.active.since.source,'first_observed_run');
  const a=sk.analyses.find(x=>x.surface==='task-planning'&&x.model===MODEL);
  assert.deepEqual({o:a.outcome,r:a.candidateReasons,n:a.independentRequests,rated:a.rated,nw:a.needsWork,w:a.distinctWeeks>=2,act:a.active},
   {o:'candidate',r:['unclear_task'],n:24,rated:12,nw:6,w:true,act:true});
  assert.deepEqual(a.reasonCounts.unclear_task,{needsWork:6,attributed:6,shared:0,unexplained:0,distinctBriefs:6});
  assert.ok(b.skills.every(s=>s.analyses.every(x=>x.surface!=='chat')),'chat never forms an evidence group');
  assert.equal(b.excluded.noSkillSurface,24,'every chat reply (even a rated one) is left out');
  assert.equal(b.excluded.intermediateTurn,2);assert.equal(b.excluded.mattSummary,1);
  assert.equal(b.luna.side.summarySatisfactionExcluded,1);
  assert.deepEqual(b.luna.naturalFeedback,{usedForEvolution:false,reason:'semantic_linkage_not_proven'});
  // objective vs subjective, side by side (nothing here is objectively verified yet: reported as 0, never inferred)
  const cov=b.luna.collection.find(c=>c.skill===SKILL).coverage;
  assert.deepEqual([cov.eligible,cov.objective.checked,cov.subjective.rated],[24,0,12]);
  assert.equal(b.luna.objectiveBasis.thresholdsUse,'explicit_owner_ratings');
  assert.deepEqual(b.luna.report.items.map(x=>x.code).sort(),['possible_skill_weakness']);
  assert.equal(b.luna.report.notifications,false);assert.equal(b.luna.report.published,false);
  // Luna Skills OFF: no active version -> never a candidate. RLS: another owner sees none of it.
  assert.ok((await ask({...ENV,PAPERWORLD_LUNA_SKILLS:'off'},OE)).skills.every(s=>s.analyses.every(x=>x.outcome!=='candidate')));
  assert.ok(!(await ask(ENV,OTHER)).skills.some(s=>s.analyses.some(x=>x.independentRequests>0)));

  // 6. Proposal submission through the real route: every switch, then the database's own gate, also mid-request.
  const md=fs.readFileSync('.github/skills/'+SKILL+'/SKILL.md','utf8').replace('version: "1.0"','version: "1.1"')
   .replace('Write acceptance criteria as observable outcomes a test can check, including that the reported problem no',
    'State the one change in a single sentence before writing acceptance criteria.\nWrite acceptance criteria as observable outcomes a test can check, including that the reported problem no');
  const request=JSON.stringify({directorId:LUNA,skill:SKILL,model:MODEL,surface:'task-planning',candidateSkillMd:md,
   weakness:{reason:'unclear_task',hypothesis:'The plan may describe several changes at once, so the task reads as unclear.'},
   expected:{targetShareAtMost:0.3,text:'Fewer task plans marked as unclear.'},risks:[]});
  const submit=env=>makeProposalSubmit({fetcher:fetcherFor(OE),guard:guard(OE),env,secret:'sb_secret_SYNTHETIC_TEST_ONLY',warn:()=>{}})
   .handle({headers:HEADERS,body:request});
  assert.equal((await submit({...ENV,PAPERWORLD_LUNA_EVOLUTION:'off'})).status,404,'Luna switch off: no route');
  assert.equal((await submit(ENV)).body.error,'proposals_disabled','global database switch off');
  psql('update public.paperworld_skill_evolution_settings_v1 set proposals_enabled=true',{role:null});
  const openLuna=()=>psql("update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=true where director_id='listening-director'",{role:null});
  const closeLuna=()=>psql("update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=false where director_id='listening-director'",{role:null});
  const monitor=()=>makeMonitorObserve({fetcher:fetcherFor(OE),guard:guard(OE),env:ENV,secret:'sb_secret_SYNTHETIC_TEST_ONLY',warn:()=>{}})
   .handle({headers:HEADERS,body:JSON.stringify({directorId:LUNA})});
  try{
   assert.equal((await submit(ENV)).body.error,'director_proposals_disabled','Luna database row off');
   // IN FLIGHT: the route reads the row ON, then the owner closes it before the submission RPC runs
   openLuna();
   hooks.beforeRpc=fn=>{if(fn==='paperworld_skill_proposal_submit_v1')closeLuna()};
   const mid=await submit(ENV);hooks.beforeRpc=null;
   assert.deepEqual([mid.status,mid.body.error],[403,'director_proposals_disabled'],'refused at the database boundary');
   assert.equal(q("select 1 from public.paperworld_skill_proposals_v1 where director_id='listening-director' and owner_id='"+OE+"'").length,0,'nothing stored');
   assert.equal(q("select 1 from public.paperworld_skill_analysis_v1 where director_id='listening-director' and owner_id='"+OE+"'").length,0,'no snapshot either');
   // IN FLIGHT, the version monitor: the row is read ON, then closed before the observation RPC
   openLuna();
   hooks.beforeRpc=fn=>{if(fn==='paperworld_skill_observe_active_v1')closeLuna()};
   const mon=await monitor();hooks.beforeRpc=null;
   assert.deepEqual([mon.status,mon.body.error],[403,'director_proposals_disabled']);
   assert.equal(q("select 1 from public.paperworld_skill_evolution_v1 where director_id='listening-director' and owner_id='"+OE+"'").length,0,'nothing observed');
   // ON for the whole request: presented for review only
   openLuna();
   const ok=await submit(ENV);
   assert.equal(ok.status,200,JSON.stringify(ok.body));assert.equal(ok.body.state,'presented');
   const [p]=q("select director_id,skill_name,status,category,evidence->>'reason' reason,evidence->>'surface' surface from public.paperworld_skill_proposals_v1 where id='"+ok.body.id+"'");
   assert.deepEqual(p,{director_id:LUNA,skill_name:SKILL,status:'presented',category:'skill_weakness',reason:'unclear_task',surface:'task-planning'});
   const again=await submit(ENV);
   assert.equal(again.status,422);
   for(const x of ['already_proposed_this_week','open_proposal'])assert.ok(again.body.problems.includes(x),x);
   // the monitor with the gate ON observes (no deployment, so nothing to roll back); nothing is applied
   const seen=await monitor();
   assert.equal(seen.status,200,JSON.stringify(seen.body));assert.deepEqual(seen.body.rollbacks,[]);
   // no blind A/B for Luna in the database
   assert.throws(()=>psql("insert into public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)"+
    " select owner_id,id,'blind_ab','synthetic','"+MODEL+"','"+'a'.repeat(64)+"',from_content_sha256,to_content_sha256 from public.paperworld_skill_proposals_v1 where id='"+ok.body.id+"'"),
    /skill_ab_not_available_for_director/);
  }finally{
   hooks.beforeRpc=null;
   psql('update public.paperworld_skill_evolution_settings_v1 set proposals_enabled=false',{role:null});
   psql('update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=false',{role:null});
  }
  assert.deepEqual(errors.filter(e=>!/skill_evolution_director_disabled/.test(e)),[],'every read and write was accepted by the real schema');
 }finally{
  if(before===undefined)delete process.env.PAPERWORLD_LUNA_SKILLS;else process.env.PAPERWORLD_LUNA_SKILLS=before;
 }
});
