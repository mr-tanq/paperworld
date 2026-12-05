'use strict';
// Shared Autonomy A1.8 against REAL PostgreSQL: the authority cut-over. The REAL writers and readers run here (Matt
// intake, the owner's mission API create and redo, the dispatcher's automatic retry and its claim), reached as
// service_role through the PostgREST emulator, with the full production trigger set plus the cut-over guard.
// Concurrency uses separate PostgreSQL sessions (an insert and an activation in both lock orders). The switch is
// changed only as the table owner (as the owner does in the SQL editor). No AI call, no network.
// Run: PGDATABASE=<db with tests/sql/paperworld-a1-8-authority-cutover.sql applied> node --test tests/integration/authority-cutover-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync,spawn}=require('node:child_process');
const {makePostgrestEmulator}=require('./postgrest-emulator.cjs');
const {makeMattTaskIntake}=require('../../server/v5-matt-task-intake.cjs');
const {makeAutonomousMissionApi}=require('../../server/v5-autonomous-mission-api.cjs');
const {taskWritesAllowed,executionDecision}=require('../../server/luna/execution.cjs');

const OWNER='11111111-1111-4111-8111-111111111111';
const MATT='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const JOEY='pokemon-director';
const SECRET='sb_secret_synthetic';
const JOEY_SPEC={title:'Fix the battle scene freeze',summary:'Stop the battle scene from freezing.',acceptance:['The battle scene no longer freezes'],
 requiredTests:['godot_smoke'],allowedPaths:['scripts/','scenes/'],maxFiles:3};

const psqlArgs=sql=>['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',sql];
const psql=sql=>execFileSync('psql',psqlArgs(sql),{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const session=(sql,{name='a18'}={})=>new Promise(resolve=>{
 const p=spawn('psql',psqlArgs(sql),{env:{...process.env,PGAPPNAME:name},stdio:['ignore','pipe','pipe']});
 let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
 p.on('close',code=>resolve({code,out:out.trim(),err:err.trim()}));
});
const waiting=name=>psql("select count(*) from pg_stat_activity where application_name='"+name+"' and wait_event_type='Lock'")==='1';
const until=async(check,what)=>{for(let i=0;i<500;i++){if(check())return;await new Promise(ok=>setTimeout(ok,10))}throw Error(what)};
// a transaction in another session that holds its locks until `seconds` have passed
async function hold(sql,seconds=1.5){
 const name='a18-hold-'+crypto.randomBytes(4).toString('hex');
 const done=session('begin;'+sql+';select pg_sleep('+seconds+');commit;',{name});
 await until(()=>psql("select count(*) from pg_stat_activity where application_name='"+name+"' and wait_event='PgSleep'")==='1','the held transaction did not start');
 return {done};
}
const one=sql=>{const out=psql('select coalesce(to_jsonb(x),\'null\'::jsonb) from ('+sql+') x limit 1');return out?JSON.parse(out):null};
const row=id=>one("select id,owner_id,thread_id,project_id,goal,status,engine,spec,policy,last_error,created_at,authority_era,authority_inserted_at "+
 "from public.paperworld_autonomous_missions_v5 where id='"+id+"'");
const uuid=()=>crypto.randomUUID();
const base=makePostgrestEmulator();
const query=async(resource,method='GET',body)=>{
 const r=await base('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/'+resource,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
 const j=await r.json();if(!r.ok)throw Error(j.message);return j;
};
const identity={authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true};
const headers={origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'};
const call=(action,input,fetcher=base)=>makeAutonomousMissionApi({fetcher,secret:SECRET,guard:identity})
 .handle({headers,action,body:JSON.stringify({threadId:MATT,...input})});
let dispatchModule;
const dispatcher=async(fetcher=base)=>{
 dispatchModule??=await import('../../supabase/functions/paperworld-task-dispatch/index.mjs');
 return dispatchModule.createTaskDispatcher({fetcher,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET})})[k]});
};
const intake=contracts=>makeMattTaskIntake({secret:SECRET,enabled:()=>true,contracts:()=>contracts,fetcher:base});
const submit=(contracts,message='The battle scene freezes, fix it')=>{
 const id=uuid();
 return intake(contracts).submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:JOEY,message,modelOutput:JSON.stringify(JOEY_SPEC)})
  .then(r=>({id,r}),e=>({id,r:{state:'thrown',error:e.message}}));
};
const stop=(id,status='needs_you',reason='trusted_verification_failed')=>
 psql("update public.paperworld_autonomous_missions_v5 set status='"+status+"',last_error='"+reason+"' where id='"+id+"'");
// the owner's unstarted-draft limit: earlier drafts are cancelled (as the owner can)
const clearDrafts=()=>psql("update public.paperworld_autonomous_missions_v5 set status='cancelled' where status='draft'");
const activate=()=>psql('select public.paperworld_authority_cutover_activate_v1()');
const deactivate=()=>psql('select public.paperworld_authority_cutover_deactivate_v1()');
const state=()=>JSON.parse(psql('select public.paperworld_v5_authority_cutover_state()'));
const legacyOpen=()=>Number(psql("select coalesce(sum(missions),0) from public.paperworld_authority_legacy_open_v1 where project_id='pokemon'"));
// a direct service-role row (the shape every JS writer sends), with forged trusted columns
const forged=(id,over={})=>({id,owner_id:OWNER,thread_id:MATT,project_id:'pokemon',goal:'A synthetic A1.8 mission',status:'draft',
 policy:{maxSteps:4,maxAiCalls:0,maxAttempts:2,permissions:[],additionalSpendUsd:0,noAutoMerge:true,noAutoDeploy:true},
 authority_era:'legacy',authority_inserted_at:'2000-01-01T00:00:00Z',created_at:'2000-01-01T00:00:00Z',...over});

test.beforeEach(()=>{
 deactivate();
 psql("update public.paperworld_autonomous_controller_v5 set engine='v1',dispatch_enabled=true,initiatives_paused=false where singleton");
});
test.after(()=>deactivate());

test('installed, not active: every writer behaves as before; rows are legacy with a trusted time; forged values are replaced',async()=>{
 assert.deepEqual(state(),{active:false,cutoverAt:null});
 assert.deepEqual(psql('select public.paperworld_authority_cutover_prerequisites_v1()'),'{}');
 const legacy=await submit(false);
 assert.equal(legacy.r.state,'queued',JSON.stringify(legacy.r));
 const r=row(legacy.id);
 assert.equal(r.policy.contract,undefined);assert.equal(r.authority_era,'legacy');
 assert.equal(taskWritesAllowed(r),true,'a legacy row runs with the A0 rules');
 const withContract=await submit(true);
 assert.equal(withContract.r.state,'queued');
 assert.equal(row(withContract.id).authority_era,'legacy','the era is the switch, not the contract');
 // a direct service-role insert cannot backdate or choose its era
 const id=uuid();const before=psql('select clock_timestamp()');
 await query('paperworld_autonomous_missions_v5','POST',forged(id));
 const f=row(id);
 assert.equal(f.authority_era,'legacy');
 assert.ok(new Date(f.authority_inserted_at)>=new Date(before),'the database time, not the forged one');
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+id,'PATCH',{authority_inserted_at:'2000-01-01T00:00:00Z'}),/authority_cutover_immutable/);
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+id,'PATCH',{authority_era:'contract'}),/authority_cutover_immutable/);
 // the service role cannot turn the switch, read the settings or change the history
 await assert.rejects(query('rpc/paperworld_authority_cutover_activate_v1','POST',{}),/permission denied/);
 await assert.rejects(query('rpc/paperworld_authority_cutover_deactivate_v1','POST',{}),/permission denied/);
 await assert.rejects(query('paperworld_authority_cutover_v1?singleton=eq.true','PATCH',{cutover_at:'2000-01-01T00:00:00Z'}),/permission denied/);
 await assert.rejects(query('paperworld_authority_cutover_events_v1','POST',{action:'activated'}),/permission denied/);
 assert.deepEqual(await query('rpc/paperworld_v5_authority_cutover_state','POST',{}),{active:false,cutoverAt:null});
});

test('Studio and Wellbeing drafts carry a private, never-executable contract (no exemption), before and after the cut-over',async()=>{
 for(const active of [false,true]){
  if(active)activate();
  for(const [project,director] of [['studio','studio-director'],['wellbeing','wellbeing-director']]){
   clearDrafts();
   const created=await call('create',{projectId:project,goal:'Private research'});
   assert.equal(created.status,201,JSON.stringify(created.body));
   const r=row(created.body.mission.id);
   assert.deepEqual([r.policy.contract.director,r.policy.contract.repository,r.policy.contract.writes,r.policy.contract.capabilities],
    [director,null,false,[]]);
   assert.equal(r.authority_era,active?'contract':'legacy');
   assert.equal(taskWritesAllowed(r),false);
   for(const [action,input] of [['simulate',{missionId:r.id}],['pilot',{missionId:r.id,consent:true}]])
    assert.equal((await call(action,input)).status>=400,true,action);
   await assert.rejects(query('rpc/paperworld_execution_contract_attest_v2','POST',{p_mission:r.id,p_owner:OWNER}),/not_executable|execution_contract/);
   await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+r.id,'PATCH',{status:'queued'}),
    active?/authority_contract_unverified/:/execution_contract_denied/);
  }
 }
});

test('CONCURRENT cut-over, insert first: an insert in flight commits as legacy; activation waits for it; the next legacy insert is refused',async()=>{
 const early=uuid();
 const h=await hold("insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy) values('"+early+
  "','"+OWNER+"','"+MATT+"','pokemon','In flight','draft','{\"maxSteps\":4,\"maxAiCalls\":0,\"maxAttempts\":2,\"permissions\":[],"+
  "\"additionalSpendUsd\":0,\"noAutoMerge\":true,\"noAutoDeploy\":true}')");
 const name='a18-activate-'+crypto.randomBytes(4).toString('hex');
 const act=session('select public.paperworld_authority_cutover_activate_v1()',{name});
 await until(()=>waiting(name),'activation must wait for the insert in flight');
 const held=await h.done;assert.equal(held.code,0,held.err);
 const a=await act;assert.equal(a.code,0,a.err);
 const r=row(early);
 assert.equal(r.authority_era,'legacy','committed before the switch');
 assert.ok(new Date(r.authority_inserted_at)<new Date(state().cutoverAt),'its trusted time is before the cut-over');
 const late=await submit(false);
 assert.notEqual(late.r.state,'queued',JSON.stringify(late.r));
 assert.equal(row(late.id),null,'nothing written');
});

test('CONCURRENT cut-over, activation first: an insert that starts while the switch is being turned waits and is refused',async()=>{
 const h=await hold('select public.paperworld_authority_cutover_activate_v1()');
 const id=uuid(),name='a18-insert-'+crypto.randomBytes(4).toString('hex');
 const ins=session("insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy) values('"+id+
  "','"+OWNER+"','"+MATT+"','pokemon','Racing the switch','draft','{\"maxSteps\":4}')",{name});
 await until(()=>waiting(name),'the insert must wait for the activation');
 const held=await h.done;assert.equal(held.code,0,held.err);
 const i=await ins;
 assert.notEqual(i.code,0);assert.match(i.err,/authority_contract_required/);
 assert.equal(row(id),null);
 // a contract writer in the same race succeeds, as a contract row
 const h2=await hold('select public.paperworld_authority_cutover_deactivate_v1();select public.paperworld_authority_cutover_activate_v1()');
 const ok=submit(true);
 const held2=await h2.done;assert.equal(held2.code,0,held2.err);
 const done=await ok;
 assert.equal(done.r.state,'queued',JSON.stringify(done.r));
 assert.equal(row(done.id).authority_era,'contract');
});

test('after the cut-over: contract writers work; legacy rows still run but get no new legacy descendant; the view counts them',async()=>{
 // legacy rows written before the cut-over
 const run=await submit(false);assert.equal(run.r.state,'queued');
 const failed=await submit(false);assert.equal(failed.r.state,'queued');stop(failed.id);
 const redoable=await submit(false);assert.equal(redoable.r.state,'queued');stop(redoable.id);
 const open=legacyOpen();
 assert.ok(open>=3,'the view counts open legacy rows: '+open);
 activate();
 assert.equal(state().active,true);
 // a legacy row still runs (the dispatch claim reads it with the A0 rules because the database says legacy)
 assert.equal(taskWritesAllowed(row(run.id),{capability:'write_branch'}),true);
 assert.deepEqual(executionDecision(row(run.id)),{allowed:true,reason:'legacy_a0',via:'legacy'});
 // no automatic retry, no redo of a legacy row; nothing written
 const count=()=>Number(psql('select count(*) from public.paperworld_autonomous_missions_v5'));
 const n=count();
 assert.deepEqual(await (await dispatcher()).queueRetry(row(failed.id),'trusted_verification_failed'),{state:'not_retried',reason:'legacy_after_cutover'});
 const redo=await call('redo',{missionId:redoable.id});
 assert.deepEqual([redo.status,redo.body.error],[409,'legacy_redo_after_cutover']);
 assert.equal(count(),n,'no legacy descendant');
 // a caller that skips the readers is refused by the database (a forged legacy era or a backdated row included)
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',forged(uuid(),{policy:{...forged().policy,retryOf:failed.id}})),/authority_contract_required/);
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',forged(uuid(),{created_at:'2020-01-01T00:00:00Z'})),/authority_contract_required/);
 // the intake without contracts is refused; with contracts it works as a contract row
 const off=await submit(false);
 assert.notEqual(off.r.state,'queued');assert.equal(row(off.id),null);
 const on=await submit(true);
 assert.equal(on.r.state,'queued',JSON.stringify(on.r));
 const c=row(on.id);
 assert.equal(c.authority_era,'contract');assert.equal(taskWritesAllowed(c),true);
 // a contract retry inherits the contract and needs no switch reading
 stop(on.id);
 const retry=await (await dispatcher()).queueRetry(row(on.id),'trusted_verification_failed');
 assert.equal(retry.state,'retry_queued',JSON.stringify(retry));
 assert.equal(row(retry.missionId).authority_era,'contract');
 assert.deepEqual(row(retry.missionId).policy.contract,c.policy.contract);
 // a contract redo works too
 const redone=await call('redo',{missionId:on.id});
 assert.equal(redone.status,200,JSON.stringify(redone.body));
 // a legacy row can still be cancelled; the view drops it
 const beforeCancel=legacyOpen();
 stop(redoable.id,'cancelled','owner_cancelled');
 assert.equal(legacyOpen(),beforeCancel-1);
 // the record of eras never changes
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+run.id,'PATCH',{authority_era:'contract'}),/authority_cutover_immutable/);
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+on.id,'PATCH',{authority_era:'legacy'}),/authority_cutover_immutable/);
});

test('fail closed: an unreadable switch refuses legacy descendants; a missing settings row refuses every insert',async()=>{
 const failed=await submit(false);assert.equal(failed.r.state,'queued');stop(failed.id);
 psql('revoke execute on function public.paperworld_v5_authority_cutover_state() from service_role');
 try{
  assert.deepEqual(await (await dispatcher()).queueRetry(row(failed.id),'trusted_verification_failed'),{state:'not_retried',reason:'legacy_after_cutover'});
  const redo=await call('redo',{missionId:failed.id});
  assert.deepEqual([redo.status,redo.body.error],[409,'legacy_redo_after_cutover']);
 }finally{psql('grant execute on function public.paperworld_v5_authority_cutover_state() to service_role')}
 // readable again and inactive: the legacy retry is allowed (behaviour before the cut-over is unchanged)
 assert.equal((await (await dispatcher()).queueRetry(row(failed.id),'trusted_verification_failed')).state,'retry_queued');
 // a missing settings row (only possible with triggers bypassed, as the owner): the guard refuses, the state RPC errors
 const saved=psql("select to_jsonb(s) from public.paperworld_authority_cutover_v1 s");
 psql('set session_replication_role=replica;delete from public.paperworld_authority_cutover_v1');
 try{
  const r=await submit(true);
  assert.notEqual(r.r.state,'queued');assert.equal(row(r.id),null);
  await assert.rejects(query('rpc/paperworld_v5_authority_cutover_state','POST',{}),/authority_cutover_unavailable/);
 }finally{
  psql("set session_replication_role=replica;insert into public.paperworld_authority_cutover_v1 select * from jsonb_populate_record(null::public.paperworld_authority_cutover_v1,'"+saved+"'::jsonb)");
 }
 assert.deepEqual(state(),{active:false,cutoverAt:null});
});

test('a disabled guard is visible and blocks activation; deactivation is the rollback and restores legacy writers',async()=>{
 psql('alter table public.paperworld_autonomous_missions_v5 disable trigger paperworld_authority_cutover_v1');
 try{
  assert.match(psql('select public.paperworld_authority_cutover_prerequisites_v1()'),/trigger:paperworld_authority_cutover_v1/);
  assert.throws(()=>activate(),/authority_cutover_prerequisites/);
  // without the guard, a writer cannot slip a row in: the trusted columns have no default
  const r=await submit(false);assert.notEqual(r.r.state,'queued');assert.equal(row(r.id),null);
 }finally{psql('alter table public.paperworld_autonomous_missions_v5 enable trigger paperworld_authority_cutover_v1')}
 activate();
 const refused=await submit(false);assert.notEqual(refused.r.state,'queued');
 deactivate();
 assert.deepEqual(state(),{active:false,cutoverAt:null});
 const back=await submit(false);
 assert.equal(back.r.state,'queued',JSON.stringify(back.r));
 assert.equal(row(back.id).authority_era,'legacy');
 const events=psql("select string_agg(action,',' order by id) from public.paperworld_authority_cutover_events_v1");
 assert.match(events,/activated,deactivated$/);
});

// ── A1.8 review ─────────────────────────────────────────────────────────────────────────────────────────────────
const intact=()=>psql('select public.paperworld_authority_guards_intact_v1()');
// an attested, planned and queued CI initiative of the owner (the A1.7 SQL helpers: exactly the watcher's row)
const ciInitiative=workflow=>{
 const id=psql("select a17.ci_row('"+workflow+"')");
 assert.equal(psql("select public.paperworld_execution_contract_attest_v2('"+id+"','"+OWNER+"')"),'database_record');
 assert.equal(psql("select public.paperworld_v5_plan_task('"+id+"',a17.spec())"),'t');
 assert.equal(psql("select public.paperworld_v5_queue_task('"+id+"')"),'t');
 return id;
};
const wf=()=>String(7000+Math.floor(Math.random()*1e6));

test('review 2: the owner\'s redo of a CI initiative stays explicit while initiatives are paused; its automatic retry needs the switch',async()=>{
 const orig=ciInitiative(wf());
 stop(orig);
 psql("update public.paperworld_autonomous_controller_v5 set initiatives_paused=true where singleton");
 try{
  // the owner's explicit redo: allowed while paused (A1.5), carrying the initiative's contract without its keys
  const redo=await call('redo',{missionId:orig});
  assert.equal(redo.status,200,JSON.stringify(redo.body));
  const r=row(redo.body.missionId);
  assert.equal(r.status,'queued');assert.equal(r.policy.initiative,undefined);
  assert.equal(r.policy.contract.provenance.basis,'ci_initiative');assert.equal(r.policy.redoOf,orig);
  stop(r.id);
  const n=()=>Number(psql("select count(*) from public.paperworld_autonomous_missions_v5 where policy->>'retryOf'='"+r.id+"' and status in ('planned','queued')"));
  // the real dispatcher: its early answer now reads the contract provenance
  assert.equal((await (await dispatcher()).queueRetry(row(r.id),'trusted_verification_failed')).state,'not_retried');
  assert.equal(n(),0);
  // a dispatcher whose controller read is stale ("on"): the database refuses at the plan or the queue
  const stale=async(url,init)=>String(url).includes('/paperworld_autonomous_controller_v5?')?
   Response.json([{engine:'v1',dispatch_enabled:true,initiatives_paused:false,routines_start_work:true}]):base(url,init);
  const s=await (await dispatcher(stale)).queueRetry(row(r.id),'trusted_verification_failed');
  assert.ok(['retry_failed','retry_plan_refused','retry_queue_refused'].includes(s.state),JSON.stringify(s));
  assert.equal(n(),0,'no executable retry of the redo while initiatives are paused');
  // the same, with the cut-over active
  activate();
  const s2=await (await dispatcher(stale)).queueRetry(row(r.id),'trusted_verification_failed');
  assert.ok(['retry_failed','retry_plan_refused','retry_queue_refused'].includes(s2.state),JSON.stringify(s2));
  assert.equal(n(),0);
  // initiatives on again: the retry goes ahead, with the initiative's contract
  psql("update public.paperworld_autonomous_controller_v5 set initiatives_paused=false where singleton");
  const ok=await (await dispatcher()).queueRetry(row(r.id),'trusted_verification_failed');
  assert.equal(ok.state,'retry_queued',JSON.stringify(ok));
  assert.deepEqual(row(ok.missionId).policy.contract,r.policy.contract);
  // its draft row was first written by the stale attempt before the activation: the era is the database's record of that
  assert.equal(row(ok.missionId).authority_era,'legacy');
 }finally{psql("update public.paperworld_autonomous_controller_v5 set initiatives_paused=false where singleton")}
});

test('review 1: after activation, forged contracts and missing, disabled or replaced guards stop new executable work',async()=>{
 activate();
 assert.equal(intact(),'{}');
 // forged contracts through the service-role API: refused by the cut-over guard itself
 const k=await (await import('../../supabase/functions/paperworld-task-dispatch/authority-contract.mjs'));
 const id=uuid();
 const draft=k.buildDraftContract({directorId:JOEY,owner:OWNER,mission:id});
 for(const [label,c] of [['writes on a draft',{...draft,writes:true}],['other director',{...draft,director:'listening-director'}],
  ['deploy',{...draft,boundaries:{...draft.boundaries,deploy:'always'}}],['empty',{}],['array',[]]])
  await assert.rejects(query('paperworld_autonomous_missions_v5','POST',forged(uuid(),{policy:{...forged().policy,contract:c}})),
   /authority_contract_(invalid|required)/,label);
 // an executable row written directly, with a structurally valid contract but no attested parent
 const ci=psql("select a17.ci_contract('"+OWNER+"','"+id+"','ci:"+wf()+":"+'b'.repeat(40)+"','https://github.com/mr-tanq/pokemon-echoes/actions/runs/7')");
 await assert.rejects(query('paperworld_autonomous_missions_v5','POST',forged(id,{status:'queued',policy:{...forged().policy,contract:JSON.parse(ci)}})),
  /authority_contract_unverified/);
 // a guard disabled: the real intake writes nothing; an attested row cannot be planned or queued
 for(const t of ['paperworld_execution_authority_v2','paperworld_execution_authority_v2_inherit','paperworld_initiative_standing_v1',
  'paperworld_execution_authority_v1','paperworld_luna_task_guard_missions_v1','paperworld_routine_standing_v1']){
  const ready=psql("select a17.ci_row('"+wf()+"')");
  assert.equal(psql("select public.paperworld_execution_contract_attest_v2('"+ready+"','"+OWNER+"')"),'database_record');
  psql('alter table public.paperworld_autonomous_missions_v5 disable trigger '+t);
  try{
   assert.match(intact(),new RegExp('trigger:'+t));
   const r=await submit(true);
   assert.notEqual(r.r.state,'queued',t);assert.equal(row(r.id),null,t+': nothing written');
   await assert.rejects(query('rpc/paperworld_v5_plan_task','POST',{p_mission:ready,p_spec:JSON.parse(psql('select a17.spec()'))}),
    new RegExp('authority_guards_unavailable.*'+t),t);
   assert.equal(row(ready).status,'draft');
  }finally{psql('alter table public.paperworld_autonomous_missions_v5 enable trigger '+t)}
 }
 // the cut-over guard disabled: the v2 guard refuses every insert, even one that sends its own era and time
 psql('alter table public.paperworld_autonomous_missions_v5 disable trigger paperworld_authority_cutover_v1');
 try{
  await assert.rejects(query('paperworld_autonomous_missions_v5','POST',forged(uuid())),/authority_guards_unavailable:trigger:paperworld_authority_cutover_v1/);
  const r=await submit(true);assert.notEqual(r.r.state,'queued');assert.equal(row(r.id),null);
 }finally{psql('alter table public.paperworld_autonomous_missions_v5 enable trigger paperworld_authority_cutover_v1')}
 // a helper the guards call, replaced by one that says "attested": a missing guard
 const def=psql("select pg_get_functiondef('public.paperworld_contract_attested_v2(uuid,uuid,uuid,text,text,jsonb)'::regprocedure)");
 psql("create or replace function public.paperworld_contract_attested_v2(p_id uuid,p_owner uuid,p_thread uuid,p_project text,p_goal text,p_contract jsonb) returns boolean language sql security definer set search_path='' as 'select true'");
 try{
  assert.match(intact(),/function:public\.paperworld_contract_attested_v2/);
  const r=await submit(true);assert.notEqual(r.r.state,'queued');assert.equal(row(r.id),null);
 }finally{execFileSync('psql',['--no-psqlrc','-X','-q','-v','ON_ERROR_STOP=1'],{input:def+';\n',stdio:['pipe','ignore','pipe']})}
 // everything intact again: the same intake works
 assert.equal(intact(),'{}');
 const ok=await submit(true);
 assert.equal(ok.r.state,'queued',JSON.stringify(ok.r));
 assert.equal(row(ok.id).authority_era,'contract');
});
