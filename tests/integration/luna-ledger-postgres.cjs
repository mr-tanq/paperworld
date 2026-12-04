'use strict';
// Luna Stage 2 against REAL PostgreSQL: the real server code and the real Outcome Ledger write their actual PostgREST
// requests (the same JSON bodies, filters and on_conflict targets they send in production), translated here into
// SQL and executed AS service_role on a database with migrations v1-v9 installed (tests/sql/paperworld-skill-ledger.sql
// runs first). Synthetic ids and text only; no AI call, no Supabase, no network.
// Run: PGDATABASE=<db with the ledger SQL test applied> node --test tests/integration/luna-ledger-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {createOutcomeLedger,drainLedgers}=require('../../server/skills/outcome-ledger.cjs');
const {createLunaOutcomes}=require('../../server/luna/luna-outcomes.cjs');
const {sdk,memoryOf,PROJECT}=require('../helpers/luna-fakes.cjs');
const DB=process.env.PGDATABASE;
const O='5a5a5a5a-0000-4000-8000-000000000001';
const TL='5b5b5b5b-0000-4000-8000-000000000001',TMATT='5b5b5b5b-0000-4000-8000-000000000002',TCROW='5b5b5b5b-0000-4000-8000-000000000003';
const SALT='synthetic-integration-salt-0123456789abcdef';
const HEADERS=Object.freeze({origin:'https://mr-tanq.github.io',authorization:'Bearer aaaaa.bbbbb.ccccc'});
const SPEC=JSON.stringify({title:'Show concerts again',summary:'Make the concert list render its rows. Do not deploy.',
 acceptance:['The concert list shows synthetic rows'],requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:1});
const errors=[];

function psql(sql,{role='service_role',sub=null}={}){
 const pre=(role?'set role '+role+';':'')+(sub?"select set_config('request.jwt.claim.sub','"+sub+"',false);":'');
 return execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',pre+sql],
  {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim().split('\n').pop();
}
const q=sql=>JSON.parse(psql('select coalesce(jsonb_agg(x),\'[]\')::text from ('+sql+') x',{role:null})||'[]');
const lit=v=>{const s=JSON.stringify(v);const tag='$J'+crypto.randomBytes(4).toString('hex')+'$';return tag+s+tag+'::jsonb'};
const SAFE=/^[A-Za-z0-9_.:-]+$/;
const RPC_TYPES={paperworld_skill_run_hint_v1:{p_owner:'uuid',p_director:'text',p_thread:'uuid',p_hint_key:'text',p_kind:'text',
 p_request:'uuid',p_message_sha256:'text'}};
// PostgREST, as far as the ledger uses it: POST (upsert-ignore) / PATCH with eq./is.null filters / RPC.
async function fetcher(url,opts={}){
 const u=new URL(String(url));
 const path=u.pathname.replace(/^\/rest\/v1\//,'');
 const body=opts.body?JSON.parse(opts.body):null;
 const method=opts.method||'GET';
 try{
  if(path.startsWith('rpc/')){
   const fn=path.slice(4),types=RPC_TYPES[fn];
   assert.ok(types,'unexpected rpc '+fn);
   assert.deepEqual(Object.keys(body).sort(),Object.keys(types).sort(),'rpc body shape');
   const args=Object.entries(types).map(([k,t])=>k+'=>('+lit(body)+'->>'+"'"+k+"')::"+t).join(',');
   const out=JSON.parse(psql('select public.'+fn+'('+args+')::text'));
   return {ok:true,status:200,json:async()=>out,text:async()=>JSON.stringify(out)};
  }
  assert.match(path,/^paperworld_[a-z0-9_]+$/);
  const table='public.'+path;
  if(method==='POST'){
   const rows=Array.isArray(body)?body:[body];
   const cols=[...new Set(rows.flatMap(Object.keys))];
   cols.forEach(c=>assert.match(c,/^[a-z_0-9]+$/));
   const conflict=u.searchParams.get('on_conflict');
   const ignore=/resolution=ignore-duplicates/.test(opts.headers?.Prefer||'');
   psql('insert into '+table+'('+cols.join(',')+') select '+cols.join(',')+' from jsonb_populate_recordset(null::'+table+','+lit(rows)+')'+
    (ignore&&conflict?' on conflict ('+conflict+') do nothing':''));
   return {ok:true,status:201,json:async()=>null,text:async()=>''};
  }
  if(method==='PATCH'){
   const cols=Object.keys(body);cols.forEach(c=>assert.match(c,/^[a-z_0-9]+$/));
   const where=[...u.searchParams].map(([k,v])=>{
    assert.match(k,/^[a-z_0-9]+$/);
    if(v==='is.null')return 't.'+k+' is null';
    const m=v.match(/^eq\.(.+)$/);assert.ok(m&&SAFE.test(m[1]),'filter '+v);
    return 't.'+k+"='"+m[1]+"'";
   });
   psql('update '+table+' t set '+cols.map(c=>c+'=x.'+c).join(',')+' from jsonb_populate_record(null::'+table+','+lit(body)+') x where '+where.join(' and '));
   return {ok:true,status:204,json:async()=>null,text:async()=>''};
  }
  throw Error('unexpected '+method);
 }catch(e){
  if(e.code==='ERR_ASSERTION')throw e;
  errors.push(path+': '+String(e.stderr||e.message).split('\n').find(l=>/ERROR/.test(l)));
  return {ok:false,status:400,json:async()=>null,text:async()=>''};
 }
}
const say=(thread,content)=>psql("insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content) values (gen_random_uuid(),'"+thread+"','"+O+"','human',"+lit(content)+"#>>'{}')");
const store=(id,thread)=>{psql("insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content) values ('"+id+"','"+thread+"','"+O+"','agent','synthetic reply')");return true};
const ledger=createOutcomeLedger({fetcher,secret:'sb_secret_SYNTHETIC_TEST_ONLY',env:{PAPERWORLD_BRIEF_SALT:SALT},warn:()=>{}});
const outcomes=createLunaOutcomes({ledger,env:{PAPERWORLD_LUNA_OUTCOMES:'on',PAPERWORLD_BRIEF_SALT:SALT},warn:()=>{}});
const settled=async()=>{for(let i=0;i<4;i++){await drainLedgers(5000);await new Promise(r=>setTimeout(r,20))}};
const id=()=>crypto.randomUUID();

async function chat({agentId='listening-director',thread=TL,message,reply='Synthetic Luna reply.',canDelegate=false,requestId=id(),saveNote=true,research=null}){
 const {makeDirectorChat,CONSENT}=require('../../server/director-direct-chat.cjs');
 if(saveNote)say(thread,message);// the app stores the owner's message first (js/cloud.js askDirector)
 const s=sdk([reply,SPEC]);
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:O}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>memoryOf(a.actor,PROJECT[a.actor])},threadRecall:{load:async()=>({text:'',messageCount:0})},
  replyPersistence:{save:async({requestId:r})=>store(r,thread)},
  taskIntake:{available:async()=>canDelegate,readyInvestigation:async()=>research,submit:async({requestId:r})=>{
   psql("insert into public.paperworld_autonomous_missions_v5(id,owner_id,project_id) values ('"+r+"','"+O+"','listening')");
   return {state:'planned',missionId:r,title:'Synthetic task'}}},
  mattThreadLookup:async()=>TMATT,fetcher,outcomeLedger:ledger,lunaOutcomes:outcomes,budgetVerified:()=>true,clientFactory:s.factory});
 const r=await api.handle({headers:HEADERS,body:JSON.stringify({agentId,threadId:thread,requestId,message,consent:CONSENT})});
 await settled();
 assert.equal(r.status,200,JSON.stringify(r.body));
 if(research){
  assert.equal(r.body.aiTurns,1,'an existing authorized turn delivers the evidence');
  assert.match(s.prompts[0],/LUNA SKILL investigation-diagnosis/);
  assert.match(s.prompts[0],/"runId":731/);
 }
 return requestId;
}
const runOf=requestId=>q("select r.* from public.paperworld_skill_runs_v1 r where r.owner_id='"+O+"' and (r.result_message_id='"+requestId+"' or r.result_ref_id='"+requestId+"')");
const outcome=runId=>q("select * from public.paperworld_luna_outcomes_v1 where run_id='"+runId+"'")[0];

test('real PostgreSQL: Luna runs, links, verdicts, exact hints and explicit feedback',{skip:!DB&&'set PGDATABASE (CI runs this after the ledger SQL test)'},async()=>{
 psql("insert into auth.users values ('"+O+"') on conflict do nothing;"+
  "insert into public.paperworld_agent_threads values ('"+TL+"','"+O+"','listening-director'),('"+TMATT+"','"+O+"','matt'),('"+TCROW+"','"+O+"','studio-director')",{role:null});

 // 1. a Luna chat reply: one run, linked to the stored reply, its JSON shapes accepted by the real schema
 const A=await chat({message:'What should we improve next?',reply:'Synthetic Luna reply. I checked the code and it is fine.'});
 const [ra]=runOf(A);
 assert.ok(ra,'run stored');
 assert.deepEqual([ra.surface,ra.turn_kind,ra.result_author,ra.result_kind,ra.result_link_status,ra.technical_status,ra.requested_model],
  ['chat','reply','director','director_reply','linked','succeeded','test-model']);
 assert.deepEqual(ra.skills,[]);
 const oa=outcome(ra.run_id);
 assert.deepEqual([oa.model_calls,oa.usage_reconciliation,oa.verified_correctness,oa.owner_satisfaction,oa.summary_satisfaction,oa.skill_evidence],
  [1,'match','not_checked','not_given','not_applicable',true]);
 assert.equal(oa.validator_fail,1,'inspection claim without evidence');
 assert.deepEqual(q("select validator,verdict,reason from public.paperworld_skill_run_validations_v1 where run_id='"+ra.run_id+"' and verdict='fail'"),
  [{validator:'evidence',verdict:'fail',reason:'inspection_claim_without_evidence'}]);
 assert.deepEqual(q("select kind,layer,reason from public.paperworld_skill_run_exceptions_v1 where run_id='"+ra.run_id+"'"),
  [{kind:'validator_fail',layer:'skill',reason:'evidence:inspection_claim_without_evidence'}]);

 // 2. the owner's next message ("Λάθος") is bound EXACTLY to reply A, through the real RPC
 const B=await chat({message:'Λάθος'});
 assert.deepEqual(q("select h.run_id,h.kind,h.request_id,h.tentative from public.paperworld_skill_run_hints_v1 h where h.owner_id='"+O+"'"),
  [{run_id:ra.run_id,kind:'reject',request_id:B,tentative:true}]);
 assert.deepEqual(outcome(ra.run_id).tentative_hints,{reject:1});
 assert.equal(outcome(ra.run_id).owner_satisfaction,'not_given','a hint is never satisfaction');

 // 3. concurrent owner messages, and a delayed retry under a new request id: nothing can be proven, nothing stored
 say(TL,'Λάθος');
 await chat({message:'wrong'});
 await chat({message:'Λάθος',saveNote:false});
 assert.equal(q("select 1 from public.paperworld_skill_run_hints_v1 where owner_id='"+O+"'").length,1);

 // 4. hand-off: reply + task-planning run linked to the real mission; usage split between the two
 const H=await chat({message:'Authorize code changes: fix the concert list.',reply:'I will hand this over. START_DEVELOPER_TASK',canDelegate:true});
 const [rh]=runOf(H).filter(x=>x.turn_kind==='reply');
 const [rp]=q("select * from public.paperworld_skill_runs_v1 where result_ref_id='"+H+"' and turn_kind='task_spec'");
 assert.ok(rh&&rp);
 assert.deepEqual([rp.surface,rp.result_ref_kind,rp.result_link_status],['task-planning','mission','linked']);
 assert.deepEqual([outcome(rh.run_id).model_calls,outcome(rp.run_id).model_calls],[1,1]);
 assert.deepEqual([outcome(rh.run_id).usage_reconciliation,outcome(rp.run_id).usage_reconciliation],['match','match']);
 assert.deepEqual(q("select validator,verdict from public.paperworld_skill_run_validations_v1 where run_id='"+rp.run_id+"' order by validator"),
  [{validator:'friends_edition',verdict:'no_violation_found'},{validator:'repository',verdict:'no_violation_found'},
   {validator:'scope',verdict:'no_violation_found'},{validator:'task_spec',verdict:'no_violation_found'}],'"Do not deploy" is a constraint');

 // 5. delegation: Luna's run, linked to MATT's stored summary; never skill evidence; explicit feedback is summary satisfaction
 const {makeDelegation,CONSENT}=require('../../server/matt-delegation.cjs');
 const D=id();
 say(TMATT,'Synthetic request about the concert list.');
 const s=sdk([JSON.stringify({director:'listening-director',action:'investigate'}),'Synthetic Luna report.','Synthetic Matt summary.']);
 const gw=makeDelegation({oauth:{getLinkedToken:()=>'gho_VALID_TEST_ONLY'},guard:{authenticate:async()=>({ownerId:O}),ownsThread:async()=>true},
  budgetVerified:async()=>true,persistence:{save:async({requestId:r})=>store(r,TMATT)},handoffLedger:{configured:false,record:async()=>false},
  teamSnapshot:{load:async()=>({tasks:[]})},taskIntake:{available:async()=>false},
  memoryLoader:{load:async p=>memoryOf(p.actor,PROJECT[p.actor])},fetcher,outcomeLedger:ledger,lunaOutcomes:outcomes,clientFactory:s.factory});
 assert.equal((await gw.handle({headers:HEADERS,body:JSON.stringify({threadId:TMATT,requestId:D,message:'Synthetic request about the concert list.',consent:CONSENT})})).status,200);
 await settled();
 const [rd]=runOf(D);
 assert.deepEqual([rd.surface,rd.turn_kind,rd.result_author,rd.result_kind,rd.result_link_status],['delegation','report','matt','delegated_report','linked']);
 // (v10) Luna's reasons are refused on Matt's summary; the verdict alone is summary satisfaction
 assert.throws(()=>psql("select public.paperworld_skill_run_feedback('"+rd.run_id+"','needs_work',array['not_useful'])::text",{role:'authenticated',sub:O}),/skill_feedback_summary_reasons/);
 assert.deepEqual(JSON.parse(psql("select public.paperworld_skill_run_feedback('"+rd.run_id+"','needs_work','{}')::text",{role:'authenticated',sub:O})).state,'needs_work');
 const od=outcome(rd.run_id);
 assert.deepEqual([od.owner_satisfaction,od.summary_satisfaction,od.skill_evidence,od.owner_reasons],['not_applicable','needs_work',false,null]);

 // 6. explicit feedback on Luna's own reply: Luna's reasons at the DB boundary, no note, Crow's reasons refused
 const fb=(run,reasons,note)=>JSON.parse(psql("select public.paperworld_skill_run_feedback('"+run+"','needs_work',array["+
  reasons.map(x=>"'"+x+"'").join(',')+"]::text[]"+(note?",'"+note+"'":'')+")::text",{role:'authenticated',sub:O})).state;
 assert.equal(fb(ra.run_id,['weak_lyrics']),'bad_reasons');
 assert.equal(fb(ra.run_id,['unverified_claim'],'synthetic'),'bad_note');
 assert.equal(fb(ra.run_id,['unverified_claim','insufficient_evidence']),'needs_work');
 assert.deepEqual([outcome(ra.run_id).owner_satisfaction,outcome(ra.run_id).owner_reasons],['needs_work',['unverified_claim','insufficient_evidence']]);

 // 7. read-only investigation: scope and review runs linked to the real agent job; Worker and Matt never recorded
 const {makeWorkerDelegation,CONSENT:WC}=require('../../server/matt-worker-delegation.cjs');
 const {FILES}=require('../../server/listening-repo-reader.cjs');
 const J=id();
 const w=sdk(['listening-director','artwork','Synthetic worker analysis. ANALYSIS_ONLY','Synthetic Luna review.','Synthetic Matt report.']);
 const wg=makeWorkerDelegation({oauth:{getLinkedToken:()=>'gho_VALID_FAKE_ONLY'},guard:{authenticate:async()=>({ownerId:O}),ownsThread:async()=>true},
  budgetVerified:async()=>true,workerJournal:{configured:false},handoffLedger:{configured:false},
  memoryLoader:{load:async()=>memoryOf('listening-director','workshop')},
  jobMemory:{create:async({jobId})=>psql("insert into public.paperworld_agent_jobs(id,owner_id,director_id) values ('"+jobId+"','"+O+"','listening-director')"),append:async()=>{}},
  reader:{read:async(name,options)=>{const paths=options?.selectedPaths||FILES[name];
   return {repository:'mr-tanq/concerts',ref:'main',category:name,readOnly:true,
    files:paths.map(p=>({path:p,sha:'a'.repeat(40),url:'https://github.com/mr-tanq/concerts/blob/main/'+p,lines:'L1 const synthetic = true;'}))}}},
  fetcher,outcomeLedger:ledger,lunaOutcomes:outcomes,diagnostic:()=>{},clientFactory:w.factory});
 assert.equal((await wg.handle({headers:HEADERS,body:JSON.stringify({threadId:TMATT,requestId:J,message:'Investigate missing concert pictures',consent:WC})})).status,200);
 await settled();
 assert.deepEqual(q("select surface,turn_kind,result_ref_kind,result_link_status from public.paperworld_skill_runs_v1 where result_ref_id='"+J+"' order by turn_kind"),
  [{surface:'investigation',turn_kind:'investigation_review',result_ref_kind:'agent_job',result_link_status:'linked'},
   {surface:'investigation',turn_kind:'investigation_scope',result_ref_kind:'agent_job',result_link_status:'linked'}]);
 assert.deepEqual(q("select o.model_calls from public.paperworld_luna_outcomes_v1 o join public.paperworld_skill_runs_v1 r using(run_id) where r.result_ref_id='"+J+"'"),
  [{model_calls:1},{model_calls:1}],'never the Worker or Matt calls');

 // L18: a completed diagnostic is reviewed on the next authorized Luna turn.
 // Only the stored Luna message is a result, and artifact provenance does not set verified correctness.
 const oldSkills=process.env.PAPERWORLD_LUNA_SKILLS;
 process.env.PAPERWORLD_LUNA_SKILLS='on';
 try{
  const reviewTask={missionId:id(),state:'completed',mode:'read_only',goal:'Run Data Health.',
   title:'Synthetic diagnostic investigation',report:{kind:'diagnostics',verified:true,
    evidence:{data_health:{kind:'data_health',runId:731,generatedAt:new Date().toISOString(),checks:[]}}}};
  const reviewId=await chat({message:'What is the status?',research:reviewTask,reply:'I checked the dated report from run #731.'});
  const [storedReview]=runOf(reviewId);
  assert.deepEqual([storedReview.surface,storedReview.turn_kind,storedReview.result_author,storedReview.result_kind,storedReview.result_link_status],
   ['investigation','investigation_review','director','director_reply','linked']);
  assert.equal(storedReview.skills[0].name,'investigation-diagnosis');
  const [evidence]=q("select effective_status,verified_correctness,owner_verdict,validator_fail from public.paperworld_luna_evolution_facts_v1 where run_id='"+storedReview.run_id+"'");
  assert.deepEqual(evidence,{effective_status:'succeeded',verified_correctness:'not_checked',owner_verdict:null,validator_fail:0});
 }finally{
  if(oldSkills===undefined)delete process.env.PAPERWORLD_LUNA_SKILLS;else process.env.PAPERWORLD_LUNA_SKILLS=oldSkills;
 }

 // 8. Crow: written exactly as before; still in the Passport/evolution facts; never in Luna's outcomes
 const C=await chat({agentId:'studio-director',thread:TCROW,message:'Write a short synthetic verse.'});
 const [rc]=runOf(C);
 assert.deepEqual([rc.director_id,rc.turn_kind,rc.result_author],['studio-director',null,null]);
 assert.equal(q("select 1 from public.paperworld_skill_run_facts_v1 where run_id='"+rc.run_id+"'").length,1);
 assert.equal(q("select 1 from public.paperworld_luna_outcomes_v1 where run_id='"+rc.run_id+"'").length,0);
 assert.equal(q("select 1 from public.paperworld_skill_run_facts_v1 f join public.paperworld_skill_runs_v1 r using(run_id) where r.owner_id='"+O+"' and r.turn_kind is not null").length,0);

 // privacy: no text of any message, prompt or reply in the ledger tables
 const dump=psql("select coalesce(string_agg(t::text,' '),'') from (select r::text t from public.paperworld_skill_runs_v1 r where owner_id='"+O+"' "+
  "union all select v::text from public.paperworld_skill_run_validations_v1 v join public.paperworld_skill_runs_v1 r using(run_id) where r.owner_id='"+O+"' "+
  "union all select e::text from public.paperworld_skill_run_exceptions_v1 e join public.paperworld_skill_runs_v1 r using(run_id) where r.owner_id='"+O+"' "+
  "union all select h::text from public.paperworld_skill_run_hints_v1 h where owner_id='"+O+"') x",{role:null});
 for(const w of ['Λάθος','wrong','Synthetic','improve','concert','synthetic reply'])assert.ok(!dump.includes(w),w);
 assert.deepEqual(errors,[],'every write was accepted by the real schema');
});
