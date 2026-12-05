'use strict';
// Shared Autonomy A1.6 against REAL PostgreSQL: weekly routines write an Authority Contract v2 and attest it before any
// executable work exists. The REAL writers run here: the routine writer (paperworld_v1_stage_routine_draft, reached
// through the five-minute tick paperworld_v1_review_due_routines and as service_role through the PostgREST emulator),
// the automatic retry (paperworld-task-dispatch queueRetry) and the owner's redo (Render mission API), with the
// production trigger set (A0, v2 guard and inheritance, Luna guards, A1.4 confirmation trigger). Concurrency and
// interruption use separate PostgreSQL sessions (parallel psql processes, a terminated backend). No AI call, no network.
// Run: PGDATABASE=<db with tests/sql/paperworld-a1-6-routine-contracts.sql applied> node --test tests/integration/routine-contracts-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const path=require('node:path');
const {execFileSync,spawn}=require('node:child_process');
const {makePostgrestEmulator}=require('./postgrest-emulator.cjs');
const {makeAutonomousMissionApi}=require('../../server/v5-autonomous-mission-api.cjs');
const {trustedRoutine,taskWritesAllowed}=require('../../server/luna/execution.cjs');

const OWNER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
const MATT='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const SECRET='sb_secret_synthetic';
const ROOT=path.join(__dirname,'..','..');

const psqlArgs=sql=>['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',sql];
const psql=sql=>execFileSync('psql',psqlArgs(sql),{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const psqlFile=file=>execFileSync('psql',['--no-psqlrc','-X','-q','-v','ON_ERROR_STOP=1','-f',path.join(ROOT,file)],
 {encoding:'utf8',stdio:['ignore','pipe','pipe']});
// a separate PostgreSQL session (its own process), resolved with its output or its error
const session=(sql,{name='a16'}={})=>new Promise(resolve=>{
 const p=spawn('psql',psqlArgs(sql),{env:{...process.env,PGAPPNAME:name},stdio:['ignore','pipe','pipe']});
 let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
 p.on('close',code=>resolve({code,out:out.trim(),err:err.trim()}));
});
const one=sql=>{const out=psql('select coalesce(to_jsonb(x),\'null\'::jsonb) from ('+sql+') x limit 1');return out?JSON.parse(out):null};
const row=id=>one("select id,owner_id,thread_id,project_id,goal,status,engine,spec,policy,last_error,authority_era from public.paperworld_autonomous_missions_v5 where id='"+id+"'");
const attestation=id=>one("select verified_by,parent_id,thread_id,project_id from public.paperworld_contract_attestations_v2 where mission_id='"+id+"'");
const steps=id=>Number(psql("select count(*) from public.paperworld_autonomous_steps_v5 where mission_id='"+id+"'"));
const missionsOf=routine=>psql("select id from public.paperworld_autonomous_missions_v5 where policy->>'routineId'='"+routine+"'").split('\n').filter(Boolean);
const slotsOf=routine=>Number(psql("select count(*) from public.paperworld_routine_slots_v1 where routine_id='"+routine+"'"));
const messagesOf=mission=>Number(psql("select count(*) from public.paperworld_matt_notifications_v5 where mission_id='"+mission+"'"));
const uuid=()=>crypto.randomUUID();
const switchOn=(on=true)=>psql('update public.paperworld_autonomous_controller_v5 set routines_start_work='+on+
 ",engine='v1',dispatch_enabled=true where singleton");
// a routine due now (its last genuine local occurrence); returns the slot exactly as the writer stores it
function routine(project='listening',goal='Weekly: check that the Self tab updates every day',{owner=OWNER,thread=MATT}={}){
 const id=uuid();
 psql(`insert into public.paperworld_routines_v1(id,owner_id,thread_id,project_id,goal,enabled,day_of_week,local_hour,local_minute)
  values('${id}','${owner}','${thread}','${project}',$g$${goal}$g$,true,extract(dow from now() at time zone 'Europe/Amsterdam')::int,3,15)`);
 const slot=psql(`with s as (select public.paperworld_routine_slot_after(extract(dow from now() at time zone 'Europe/Amsterdam')::int,3,15,
  'Europe/Amsterdam',now()-interval '7 days') s)
  update public.paperworld_routines_v1 set next_review_at=case when s>now() then s-interval '7 days' else s end from s
  where id='${id}' returning to_jsonb(next_review_at)#>>'{}'`);
 return {id,slot};
}
const stageSql=(r)=>`select public.paperworld_v1_stage_routine_draft('${r.id}','${r.slot}')`;
const base=makePostgrestEmulator();
const rpc=async(fn,body)=>{
 const r=await base('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/'+fn,{method:'POST',body:JSON.stringify(body)});
 const j=await r.json();if(!r.ok)throw Error(j.message);return j;
};
const stage=r=>rpc('paperworld_v1_stage_routine_draft',{p_routine:r.id,p_slot:r.slot});
let dispatchModule,contractModule;
const dispatcher=async(fetcher=base)=>{
 dispatchModule??=await import('../../supabase/functions/paperworld-task-dispatch/index.mjs');
 return dispatchModule.createTaskDispatcher({fetcher,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET})})[k]});
};
const contracts=async()=>contractModule??=await import('../../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');
const identity={authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true};
const headers={origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'};
const redo=(missionId,threadId=MATT)=>makeAutonomousMissionApi({fetcher:base,secret:SECRET,guard:identity})
 .handle({headers,action:'redo',body:JSON.stringify({missionId,threadId})});
const stop=(id,status='failed',reason='trusted_verification_failed')=>
 psql("update public.paperworld_autonomous_missions_v5 set status='"+status+"',last_error='"+reason+"' where id='"+id+"'");
const AUTH=['authority','contract','confirmation','source','routineId','scheduledAt'];
const inherited=(child,parent,label)=>{
 for(const k of AUTH)assert.deepEqual(child.policy[k],parent.policy[k],label+': '+k);
 for(const k of ['owner_id','thread_id','project_id','goal'])assert.equal(child[k],parent[k],label+': '+k);
};

test.before(()=>switchOn(true));

test('the real writer stores the exact v2 contract; the JS contract checks and the dispatch reading agree with the database',async()=>{
 const {validateContract,verifyBinding,authorize}=await contracts();
 const r=routine('listening');
 const id=await stage(r);
 const m=row(id);
 assert.equal(m.status,'queued');assert.equal(m.engine,'v1');assert.equal(steps(id),5);
 const c=m.policy.contract;
 assert.deepEqual(c,{v:2,registry:2,director:'listening-director',project:'listening',repository:'mr-tanq/concerts',
  mode:'code_change',writes:true,capabilities:['plan','read_repo','write_branch','run_tests','draft_pr'],
  subject:{owner:OWNER,mission:id},provenance:{basis:'routine',ref:{routineId:r.id,scheduledAt:r.slot}},protectedPaths:[],
  boundaries:{maxFiles:6,merge:'owner_switch',deploy:'never',additionalSpendUsd:0}});
 // the provenance carries exactly the stored routine id and slot (same text), never anything from the goal
 assert.equal(m.policy.routineId,r.id);assert.equal(m.policy.scheduledAt,r.slot);
 assert.deepEqual(attestation(id),{verified_by:'database_record',parent_id:null,thread_id:MATT,project_id:'listening'});
 // the JS side reads the database's contract exactly as its own
 assert.equal(validateContract(c).valid,true,JSON.stringify(validateContract(c)));
 const trusted={mission:{id,owner:OWNER,root:id,director:'listening-director',project:'listening'},
  source:{kind:'routine',routineId:r.id,owner:OWNER,scheduledAt:r.slot,enabled:true}};
 assert.equal(verifyBinding(c,trusted).bound,true);
 assert.equal(verifyBinding(c,{...trusted,source:{...trusted.source,enabled:false}}).bound,false,'paused routine');
 assert.equal(verifyBinding(c,{...trusted,source:{...trusted.source,scheduledAt:new Date(Date.parse(r.slot)+6048e5).toISOString()}}).bound,false,'other slot');
 assert.equal(verifyBinding(c,{...trusted,mission:{...trusted.mission,owner:OTHER},source:{...trusted.source,owner:OTHER}}).bound,false,'other owner');
 for(const k of c.capabilities)assert.equal(authorize(c,k).allowed,true,k);
 for(const k of ['merge','deploy','spend'])assert.equal(authorize(c,k).allowed,false,k);
 assert.equal(m.spec.maxFiles<=c.boundaries.maxFiles,true);
 assert.equal(trustedRoutine(m),true);assert.equal(taskWritesAllowed(m),true);
 assert.equal(m.policy.noAutoMerge,true);assert.equal(m.policy.noAutoDeploy,true);
 assert.equal(messagesOf(id),1);
 // the same slot staged again returns the same mission: one mission, one attestation, one message
 assert.equal(await stage(r),null,'the routine already advanced: its next slot is in the future');
 psql("update public.paperworld_routines_v1 set next_review_at='"+r.slot+"' where id='"+r.id+"'");
 assert.equal(await stage(r),id);
 assert.deepEqual(missionsOf(r.id),[id]);assert.equal(slotsOf(r.id),1);assert.equal(messagesOf(id),1);
 assert.equal(await rpc('paperworld_execution_contract_attest_v2',{p_mission:id,p_owner:OWNER}),'already_attested');
});

test('switch off: a review-only draft with a writes:false contract that no path can make executable',async()=>{
 switchOn(false);
 try{
  const r=routine('pokemon','Weekly: check that the battle scene starts');
  const id=await stage(r);
  const m=row(id);
  assert.equal(m.status,'draft');assert.equal(m.engine,null);assert.equal(steps(id),0);
  assert.equal(m.policy.contract.writes,false);assert.deepEqual(m.policy.contract.capabilities,[]);
  assert.equal(m.policy.contract.mode,'conversation');
  assert.equal(attestation(id),null,'not attested');
  assert.equal(trustedRoutine(m),false);assert.equal(taskWritesAllowed(m),false);
  // even attested, the database refuses to plan it
  await rpc('paperworld_execution_contract_attest_v2',{p_mission:id,p_owner:OWNER});
  const spec=JSON.parse(psql("select public.paperworld_v1_routine_task_spec('pokemon','Weekly: check that the battle scene starts')"));
  await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:id,p_spec:spec}),/execution_contract_denied/);
  assert.equal(row(id).status,'draft');
 }finally{switchOn(true)}
});

test('duplicate execution: concurrent stage calls and concurrent ticks for one slot make exactly one mission and one run',async()=>{
 const r=routine('listening','Weekly: check the Archive tab');
 const results=await Promise.all(Array.from({length:8},(_,i)=>session(stageSql(r),{name:'a16-stage-'+i})));
 for(const x of results)assert.equal(x.code,0,x.err);
 const ids=results.map(x=>x.out).filter(Boolean);
 const missions=missionsOf(r.id);
 assert.equal(missions.length,1,'one mission');
 // every caller that got an id got that one mission (the others saw the routine already advanced)
 assert.ok(ids.length>=1&&ids.every(x=>x===missions[0]),JSON.stringify(ids));
 assert.equal(slotsOf(r.id),1);assert.equal(steps(missions[0]),5);assert.equal(messagesOf(missions[0]),1);
 assert.equal(attestation(missions[0]).verified_by,'database_record');
 // concurrent five-minute ticks: the advisory lock lets one through; the routine is staged exactly once
 const t=routine('pokemon','Weekly: check the save screen');
 const ticks=await Promise.all(Array.from({length:6},(_,i)=>session('select public.paperworld_v1_review_due_routines()',{name:'a16-tick-'+i})));
 for(const x of ticks)assert.equal(x.code,0,x.err);
 assert.equal(missionsOf(t.id).length,1);assert.equal(slotsOf(t.id),1);
 assert.equal(row(missionsOf(t.id)[0]).status,'queued');
});

test('interrupted execution: a rolled-back or killed staging leaves nothing behind, and the next tick stages once',async()=>{
 const r=routine('listening','Weekly: check the map loads');
 // the transaction is aborted after the writer ran
 psql('begin;'+stageSql(r)+';rollback;');
 assert.deepEqual(missionsOf(r.id),[]);assert.equal(slotsOf(r.id),0);
 assert.equal(psql("select to_jsonb(next_review_at)#>>'{}' from public.paperworld_routines_v1 where id='"+r.id+"'"),r.slot);
 // the backend dies mid-transaction (after the writer, before commit)
 const name='a16-killed-'+r.id.slice(0,8);
 const killed=session('begin;'+stageSql(r)+';select pg_sleep(30);commit;',{name});
 let pid='';
 for(let i=0;i<200&&!pid;i++){
  pid=psql("select pid from pg_stat_activity where application_name='"+name+"' and query like '%pg_sleep%'");
  if(!pid)await new Promise(ok=>setTimeout(ok,25));
 }
 assert.ok(pid,'the staging session is running');
 // while it holds the routine lock, nobody else can stage the slot twice: a concurrent call waits, then sees nothing to do
 const waiting=session(stageSql(r),{name:name+'-w'});
 await new Promise(ok=>setTimeout(ok,200));
 psql('select pg_terminate_backend('+pid+')');
 const k=await killed;assert.notEqual(k.code,0,'the killed session failed');
 const w=await waiting;assert.equal(w.code,0,w.err);
 // the waiting call ran after the kill: exactly one mission exists (the killed transaction left nothing)
 const ids=missionsOf(r.id);
 assert.equal(ids.length,1);assert.equal(w.out,ids[0]);
 assert.equal(row(ids[0]).status,'queued');assert.equal(attestation(ids[0]).verified_by,'database_record');
 // and the tick after that has nothing left to do for this slot
 psql('select public.paperworld_v1_review_due_routines()');
 assert.equal(missionsOf(r.id).length,1);assert.equal(slotsOf(r.id),1);
 // a staging whose queue step fails (the A1.6 fault trigger) keeps its slot as a review-only draft without attestation
 const f=routine('listening','QUEUE_FAILS weekly check');
 const fid=await stage(f);
 assert.equal(row(fid).status,'draft');assert.equal(steps(fid),0);assert.equal(attestation(fid),null);
 assert.equal(slotsOf(f.id),1);
});

test('retry and redo: a routine contract and its attestation are inherited verbatim across generations',async()=>{
 const d=await dispatcher();
 const r=routine('listening','Weekly: check that the Self tab updates every day');
 const root=await stage(r);
 const r0=row(root);
 let parent=r0;
 for(const depth of [1,2]){
  stop(parent.id);
  const res=await d.queueRetry(row(parent.id),'trusted_verification_failed');
  assert.equal(res.state,'retry_queued',JSON.stringify(res));
  const child=row(res.missionId);
  inherited(child,r0,'generation '+depth);
  assert.equal(child.status,'queued');assert.equal(steps(child.id),5);
  assert.deepEqual(attestation(child.id),{verified_by:'inherited',parent_id:parent.id,thread_id:MATT,project_id:'listening'});
  assert.ok(child.spec.maxFiles<=r0.policy.contract.boundaries.maxFiles);
  assert.equal(trustedRoutine(child),true);
  parent=child;
 }
 stop(parent.id);
 assert.deepEqual(await d.queueRetry(row(parent.id),'trusted_verification_failed'),{state:'not_retried'},'two retries per original');
 // the owner's redo after needs_you carries the same contract and attestation chain
 const r2=routine('pokemon','Weekly: check the battle scene');
 const p=await stage(r2);
 stop(p,'needs_you','agent_files_out_of_scope');
 const res=await redo(p);
 assert.equal(res.status,200,JSON.stringify(res.body));
 const redoId=res.body.missionId;
 const child=row(redoId);
 inherited(child,row(p),'redo');assert.equal(child.policy.redoOf,p);
 assert.equal(child.status,'queued');assert.equal(attestation(redoId).verified_by,'inherited');
 // a second tap starts nothing new
 const again=await redo(p);
 assert.equal(again.body.missionId,redoId);assert.equal(missionsOf(r2.id).length,2);
});

test('paused or deleted routine: no staging, no attestation, no automatic retry; the owner redo stays explicit',async()=>{
 const d=await dispatcher();
 const r=routine('listening','Weekly: check the festival list');
 const id=await stage(r);
 stop(id);
 psql("update public.paperworld_routines_v1 set enabled=false where id='"+r.id+"'");
 assert.deepEqual(await d.queueRetry(row(id),'trusted_verification_failed'),{state:'not_retried'});
 assert.deepEqual(missionsOf(r.id),[id]);
 // a paused routine is never staged, by the writer or by the tick
 psql("update public.paperworld_routines_v1 set next_review_at='"+r.slot+"' where id='"+r.id+"'");
 assert.equal(await stage(r),null);
 psql('select public.paperworld_v1_review_due_routines()');
 assert.deepEqual(missionsOf(r.id),[id]);
 // a contract mission of a paused routine cannot be attested again (no new mission can claim its slot)
 const x=uuid();
 await assert.rejects(rpc('paperworld_execution_contract_attest_v2',{p_mission:x,p_owner:OWNER}));
 // deleted: its slots go with it, and the retry reads no routine
 const g=routine('pokemon','Weekly: check the menu');
 const gid=await stage(g);stop(gid);
 psql("delete from public.paperworld_routines_v1 where id='"+g.id+"'");
 assert.equal(slotsOf(g.id),0);
 assert.deepEqual(await d.queueRetry(row(gid),'trusted_verification_failed'),{state:'not_retried'});
 // the routine lookup failing is not read as "enabled"
 const h=routine('listening','Weekly: check the about page');
 const hid=await stage(h);stop(hid);
 const broken=async(url,init)=>{if(String(url).includes('paperworld_routines_v1'))throw Error('interrupted');return base(url,init)};
 assert.deepEqual(await (await dispatcher(broken)).queueRetry(row(hid),'trusted_verification_failed'),{state:'retry_failed'});
 assert.equal(missionsOf(h.id).length,1);
 // another owner's routine id never vouches for this mission
 const forged={...row(hid),owner_id:OTHER};
 assert.deepEqual(await d.queueRetry(forged,'trusted_verification_failed'),{state:'not_retried'});
});

test('legacy routines: missions staged by the pre-A1.6 writer keep their exact shape through retry, with no contract added',async()=>{
 const d=await dispatcher();
 // the pre-A1.6 writer, installed by the dedicated rollback (it keeps the controller as it is)
 psqlFile('sql/paperworld_routine_contracts_v1_rollback.sql');
 let r,id;
 try{
  r=routine('pokemon','Weekly: check that the game starts');
  id=await stage(r);
 }finally{psqlFile('sql/paperworld_routine_contracts_v1.sql')}
 const m=row(id);
 assert.equal(m.status,'queued');assert.equal(Object.hasOwn(m.policy,'contract'),false);assert.equal(attestation(id),null);
 assert.equal(trustedRoutine(m),true);assert.equal(taskWritesAllowed(m),true);
 stop(id);
 const res=await d.queueRetry(m,'trusted_verification_failed');
 assert.equal(res.state,'retry_queued',JSON.stringify(res));
 const child=row(res.missionId);
 assert.equal(Object.hasOwn(child.policy,'contract'),false,'no contract is ever added to a legacy row');
 for(const k of ['source','routineId','scheduledAt','executionMode'])assert.deepEqual(child.policy[k],m.policy[k],k);
 assert.equal(child.status,'queued');
 // and the A1.6 writer is back: the next routine gets its contract
 const n=routine('listening','Weekly: check the search');
 assert.equal(row(await stage(n)).policy.contract.writes,true);
});

test('unauthorized attempts: a forged contract, mission or role can never make routine work executable',async()=>{
 const r=routine('listening','Weekly: check the tickets list');
 const id=await stage(r);
 const c=row(id).policy.contract;
 const slot=r.slot;
 // a second mission claiming the same routine and slot, inserted directly with a copied (re-subjected) contract
 const x=uuid();
 const forged={...c,subject:{owner:OWNER,mission:x}};
 const policy={executionMode:'draft_review_only',maxAiCalls:0,additionalSpendUsd:0,noAutoMerge:true,noAutoDeploy:true,
  source:'routine',routineId:r.id,scheduledAt:slot,contract:forged};
 await rpc('paperworld_v1_stage_routine_draft',{p_routine:r.id,p_slot:slot});// a no-op (already advanced)
 psql(`insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('${x}','${OWNER}','${MATT}','listening','Weekly: check the tickets list','draft','${JSON.stringify(policy)}'::jsonb)`);
 await assert.rejects(rpc('paperworld_execution_contract_attest_v2',{p_mission:x,p_owner:OWNER}),/provenance|slot|routine/);
 await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:x,p_spec:row(id).spec}),/execution_contract/);
 // inserting straight into queued, or widening anything, is refused by the guard
 const bad=[
  ['queued',{...policy,contract:{...forged}},'queued'],
  ['draft',{...policy,contract:{...forged,boundaries:{...forged.boundaries,maxFiles:11}}},'maxFiles 11'],
  ['draft',{...policy,contract:{...forged,capabilities:[...forged.capabilities,'merge']}},'merge capability'],
  ['draft',{...policy,contract:{...forged,boundaries:{...forged.boundaries,deploy:'auto'}}},'deploy'],
  ['draft',{...policy,contract:{...forged,subject:{owner:OTHER,mission:x}}},'other owner'],
  ['draft',{...policy,contract:{...forged,provenance:{basis:'routine',ref:{routineId:r.id,scheduledAt:new Date(Date.parse(slot)-6048e5).toISOString()}}}},'other slot'],
  ['draft',{...policy,contract:{...forged,project:'pokemon',director:'pokemon-director',repository:'mr-tanq/pokemon-echoes'}},'other project']
 ];
 for(const [status,p,label] of bad){
  const y=uuid();
  assert.throws(()=>psql(`insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
   values('${y}','${OWNER}','${MATT}','listening','Weekly: check the tickets list','${status}','${JSON.stringify({...p,contract:{...p.contract,subject:{...p.contract.subject,mission:y}}})}'::jsonb)`),
   /execution_contract|authority|check|violates/,label);
 }
 // the stored contract cannot be edited afterwards
 assert.throws(()=>psql(`update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{contract,boundaries,maxFiles}','10') where id='${id}'`),
  /execution_contract/);
 // API roles cannot stage, build or attest
 const user=makePostgrestEmulator({role:'authenticated'});
 for(const [fn,body] of [['paperworld_v1_stage_routine_draft',{p_routine:r.id,p_slot:slot}],
  ['paperworld_v1_routine_contract',{p_owner:OWNER,p_project:'listening',p_routine:r.id,p_slot:slot,p_mission:x,p_writes:true,p_max_files:6}],
  ['paperworld_execution_contract_attest_v2',{p_mission:x,p_owner:OWNER}]]){
  const res=await user('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/'+fn,{method:'POST',body:JSON.stringify(body)});
  assert.equal(res.ok,false,fn);assert.match((await res.json()).message,/permission denied/,fn);
 }
 assert.equal(missionsOf(r.id).length,2,'only the real mission and the inert forged draft');
 assert.equal(row(x).status,'draft');assert.equal(attestation(x),null);
});

// ---------------------------------------------------------------------------------------------------------------------
// Review of #393: the standing decision (routine enabled + routines_start_work) at the execution boundary.
const controller=()=>one('select routines_start_work,engine,dispatch_enabled from public.paperworld_autonomous_controller_v5 where singleton');
const pause=(id,on=false)=>psql("update public.paperworld_routines_v1 set enabled="+on+" where id='"+id+"'");
// a transaction held open in its own session (it has run `sql` and sleeps before committing); resolves once it holds
// its locks, with .done resolving when it ends
async function hold(sql,seconds=1.5){
 const name='a16-hold-'+crypto.randomBytes(4).toString('hex');
 const done=session('begin;'+sql+';select pg_sleep('+seconds+');commit;',{name});
 for(let i=0;i<400;i++){
  if(psql("select count(*) from pg_stat_activity where application_name='"+name+"' and query like '%pg_sleep%' and wait_event='PgSleep'")==='1')
   return {done};
  await new Promise(ok=>setTimeout(ok,10));
 }
 throw Error('the held transaction did not start');
}
// a dispatcher whose routine/controller reads are stale "on" (its read happened before a revocation): only the
// database check at the boundary stands between it and a queued retry
const stale=async(url,init)=>{
 const u=String(url);
 if(u.includes('/paperworld_routines_v1?'))return new Response(JSON.stringify([{id:'x',enabled:true}]),{status:200});
 if(u.includes('/paperworld_autonomous_controller_v5?'))
  return new Response(JSON.stringify([{routines_start_work:true,engine:'v1',dispatch_enabled:true}]),{status:200});
 return base(url,init);
};
const waited=async sql=>{
 const r=await session('begin;'+sql+';select extract(epoch from clock_timestamp()-now());commit;');
 assert.equal(r.code,0,r.err);return Number(r.out);
};
const stopped=async(project='listening',goal='Weekly: check the Self tab')=>{
 const r=routine(project,goal);const id=await stage(r);
 assert.equal(row(id).status,'queued');stop(id);return {r,id};
};
const childOf=parent=>one("select id,status,engine from public.paperworld_autonomous_missions_v5 where policy->>'retryOf'='"+parent+"'");
const executable=id=>['planned','queued','running'].includes(row(id)?.status);

test('switch off: an automatic retry is not made, and a stale reader is refused by the database at plan and queue',async()=>{
 const {r,id}=await stopped();
 switchOn(false);
 try{
  assert.deepEqual(controller(),{routines_start_work:false,engine:'v1',dispatch_enabled:true});
  assert.deepEqual(await (await dispatcher()).queueRetry(row(id),'trusted_verification_failed'),{state:'not_retried'});
  assert.equal(childOf(id),null);
  // the early read said "on" (stale): the database refuses at the boundary; nothing executable exists
  const res=await (await dispatcher(stale)).queueRetry(row(id),'trusted_verification_failed');
  assert.equal(res.state,'retry_failed',JSON.stringify(res));
  const child=childOf(id);
  assert.equal(child.status,'draft');assert.equal(steps(child.id),0);
  // and directly, as service_role: plan and queue are refused while the switch is off
  await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:child.id,p_spec:row(id).spec}),/routine_standing_revoked/);
  // paused routine with the switch on: the same
  switchOn(true);pause(r.id);
  await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:child.id,p_spec:row(id).spec}),/routine_standing_revoked/);
  assert.equal(row(child.id).status,'draft');
  // standing restored: the interrupted retry resumes on exactly its row, once
  pause(r.id,true);
  const again=await (await dispatcher()).queueRetry(row(id),'trusted_verification_failed');
  assert.equal(again.state,'retry_queued');assert.equal(again.missionId,child.id);assert.equal(row(child.id).status,'queued');
 }finally{switchOn(true)}
});

test('concurrent revocation: a retry racing a switch-off is never queued after it; a queue that wins is in flight first',async()=>{
 const {id}=await stopped();
 // the revocation is in progress (uncommitted) while the retry runs: the retry's reads still see "on"
 const revoke=await hold("update public.paperworld_autonomous_controller_v5 set routines_start_work=false where singleton");
 const res=await (await dispatcher()).queueRetry(row(id),'trusted_verification_failed');
 await revoke.done;
 assert.equal(controller().routines_start_work,false);
 // queue_task waited for the revocation, then the database saw it: no queued retry exists
 assert.equal(res.state,'retry_failed',JSON.stringify(res));
 const child=childOf(id);
 assert.ok(['draft','planned'].includes(child.status),child.status);assert.equal(steps(child.id),0);
 await assert.rejects(rpc('paperworld_v5_queue_task',{p_mission:child.id}),/routine_standing_revoked/);
 switchOn(true);
 // the other order: the queueing transaction holds the controller first; the revocation waits for it to commit
 const b=await stopped('pokemon','Weekly: check the battle scene');
 const p=await (await dispatcher(stale)).queueRetry(row(b.id),'trusted_verification_failed').catch(e=>e);
 assert.equal(p.state,'retry_queued');
 const queued=childOf(b.id);
 // a queue in progress (planned → queued, held open) and a switch-off issued meanwhile
 const c=await stopped('listening','Weekly: check the map');
 psql("update public.paperworld_autonomous_controller_v5 set routines_start_work=true where singleton");
 const d=await dispatcher();
 // prepare a planned retry (as an interrupted writer leaves it), then queue it in a held transaction
 const first=await (await dispatcher(async(url,init)=>String(url).includes('paperworld_v5_queue_task')?
  new Response('{"message":"interrupted"}',{status:500}):base(url,init))).queueRetry(row(c.id),'trusted_verification_failed');
 assert.equal(first.state,'retry_failed');
 const planned=childOf(c.id);assert.equal(planned.status,'planned');
 const q=await hold("select public.paperworld_v5_queue_task('"+planned.id+"')");
 const off=await waited("update public.paperworld_autonomous_controller_v5 set routines_start_work=false where singleton");
 await q.done;
 assert.ok(off>=1,'the switch-off waited for the queueing transaction: '+off);
 // queued before the revocation took effect: in flight, and it keeps running
 assert.equal(row(planned.id).status,'queued');assert.equal(steps(planned.id),5);
 psql("update public.paperworld_autonomous_missions_v5 set status='running' where id='"+planned.id+"'");
 assert.equal(row(planned.id).status,'running');
 assert.equal(row(queued.id).status,'queued','missions queued before the switch-off stay queued');
 // with nothing in flight, a switch-off does not wait
 assert.ok(await waited("update public.paperworld_autonomous_controller_v5 set routines_start_work=false where singleton")<0.5);
 // after the switch-off returned, nothing new is queued
 assert.deepEqual(await d.queueRetry(row(b.id),'trusted_verification_failed'),{state:'not_retried'});
 switchOn(true);
 // any other writer that queues a routine mission (not queue_task) is serialized the same way by the database: a
 // switch-off issued while it is uncommitted waits, so it can never return before that mission is queued
 const e=await stopped('pokemon','Weekly: check the shop screen');
 await (await dispatcher(async(url,init)=>String(url).includes('paperworld_v5_queue_task')?
  new Response('{"message":"interrupted"}',{status:500}):base(url,init))).queueRetry(row(e.id),'trusted_verification_failed');
 const direct=childOf(e.id);assert.equal(direct.status,'planned');
 const w=await hold("update public.paperworld_autonomous_missions_v5 set status='queued' where id='"+direct.id+"'");
 const off2=await waited("update public.paperworld_autonomous_controller_v5 set routines_start_work=false where singleton");
 await w.done;
 assert.ok(off2>=1,'the switch-off waited for the direct queueing transaction: '+off2);
 assert.equal(row(direct.id).status,'queued');
 switchOn(true);
});

test('in-flight missions keep their behaviour after a revocation: budget pauses resume, running work continues',async()=>{
 const {id}=await stopped('listening','Weekly: check the setlist page');
 psql("update public.paperworld_autonomous_missions_v5 set status='queued',last_error=null where id='"+id+"'");
 psql("update public.paperworld_autonomous_missions_v5 set status='running' where id='"+id+"'");
 psql("update public.paperworld_autonomous_missions_v5 set status='paused_budget' where id='"+id+"'");
  switchOn(false);
 try{
  // the budget resume's transition (paperworld_v5_resume_due_budget: paused_budget → queued) is in flight, not a new
  // execution boundary
  psql("update public.paperworld_autonomous_missions_v5 set status='queued',updated_at=now() where id='"+id+"' and status='paused_budget'");
  assert.equal(row(id).status,'queued');
  psql("update public.paperworld_autonomous_missions_v5 set status='running' where id='"+id+"'");
  assert.equal(row(id).status,'running');
 }finally{switchOn(true)}
});

test('concurrent pause: a retry racing a pause is refused (busy, fail closed); a pause waits for a queue in progress',async()=>{
 const {r,id}=await stopped('pokemon','Weekly: check the save screen');
 const p=await hold("update public.paperworld_routines_v1 set enabled=false where id='"+r.id+"'");
 // the pause is uncommitted: the dispatcher still reads "enabled", the database refuses without waiting
 const res=await (await dispatcher()).queueRetry(row(id),'trusted_verification_failed');
 await p.done;
 assert.equal(res.state,'retry_failed',JSON.stringify(res));
 const child=childOf(id);assert.equal(child.status,'draft');
 // the sweep later sees the pause: no retry; and the database refuses the boundary
 assert.deepEqual(await (await dispatcher()).queueRetry(row(id),'trusted_verification_failed'),{state:'not_retried'});
 await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:child.id,p_spec:row(id).spec}),/routine_standing_revoked/);
 // a queue in progress holds the routine: the pause returns only after the mission is queued (in flight)
 const c=await stopped('listening','Weekly: check the about page');
 await (await dispatcher(async(url,init)=>String(url).includes('paperworld_v5_queue_task')?
  new Response('{"message":"interrupted"}',{status:500}):base(url,init))).queueRetry(row(c.id),'trusted_verification_failed');
 const planned=childOf(c.id);assert.equal(planned.status,'planned');
 const q=await hold("select public.paperworld_v5_queue_task('"+planned.id+"')");
 const o=await waited("update public.paperworld_routines_v1 set enabled=false where id='"+c.r.id+"'");
 await q.done;
 assert.ok(o>=1,'the pause waited for the queueing transaction: '+o);
 assert.equal(row(planned.id).status,'queued');
});

test('a draft left by a failed staging, and a staging racing a revocation, never start under revoked standing',async()=>{
 // the queue step fails inside the writer: a review-only draft with a writes contract and no attestation
 const f=routine('listening','QUEUE_FAILS weekly check of the archive');
 const fid=await stage(f);
 assert.equal(row(fid).status,'draft');assert.equal(row(fid).policy.contract.writes,true);assert.equal(attestation(fid),null);
 const spec=JSON.parse(psql("select public.paperworld_v1_routine_task_spec('listening','x')"));
 switchOn(false);
 try{
  // even attested by the database (its routine and slot are genuine), it cannot become executable
  assert.equal(await rpc('paperworld_execution_contract_attest_v2',{p_mission:fid,p_owner:OWNER}),'database_record');
  await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:fid,p_spec:spec}),/routine_standing_revoked/);
  assert.equal(row(fid).status,'draft');
 }finally{switchOn(true)}
 pause(f.id);
 await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:fid,p_spec:spec}),/routine_standing_revoked/);
 assert.equal(row(fid).status,'draft');
 // the routine writer itself racing a revocation: queue_task waits for it, sees it, and the slot stays a review draft
 const r=routine('pokemon','Weekly: check the title screen');
 const revoke=await hold("update public.paperworld_autonomous_controller_v5 set routines_start_work=false where singleton");
 const id=await stage(r);
 await revoke.done;
 const m=row(id);
 assert.equal(m.status,'draft');assert.equal(steps(id),0);assert.equal(attestation(id),null,'attestation rolled back');
 assert.match(psql("select content from public.paperworld_agent_messages where id=md5('"+id+":routine_due')::uuid"),/δεν ξεκινά τίποτα χωρίς εσένα/);
 await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:id,p_spec:JSON.parse(psql("select public.paperworld_v1_routine_task_spec('pokemon','x')"))}),
  /execution_contract|routine_standing_revoked/);
 switchOn(true);
});

test('the owner redo stays explicit under a paused routine and a switch-off; its automatic retries do not',async()=>{
 const {r,id}=await stopped('pokemon','Weekly: check the battle menu');
 pause(r.id);switchOn(false);
 try{
  const res=await redo(id);
  assert.equal(res.status,200,JSON.stringify(res.body));
  const child=row(res.body.missionId);
  assert.equal(child.status,'queued');assert.equal(child.policy.redoOf,id);assert.equal(attestation(child.id).verified_by,'inherited');
  // the redo's own automatic retry needs the standing decision
  stop(child.id);
  assert.deepEqual(await (await dispatcher()).queueRetry(row(child.id),'trusted_verification_failed'),{state:'not_retried'});
  const s=await (await dispatcher(stale)).queueRetry(row(child.id),'trusted_verification_failed');
  assert.equal(s.state,'retry_failed');
  const retry=childOf(child.id);assert.equal(retry.status,'draft');
  assert.ok(row(retry.id).policy.redoOf&&row(retry.id).policy.retryOf,'a retry of a redo is an automatic retry');
  // its lineage cannot be rewritten into an owner redo
  assert.throws(()=>psql("update public.paperworld_autonomous_missions_v5 set policy=policy-'retryOf' where id='"+retry.id+"'"),
   /routine_lineage_immutable|execution_contract/);
  for(const [k,v] of [['source','"owner"'],['routineId','"'+uuid()+'"'],['redoOf','"'+uuid()+'"']])
   assert.throws(()=>psql("update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{"+k+"}','"+v+"') where id='"+retry.id+"'"),
    /routine_lineage_immutable|execution_contract/,k);
 }finally{pause(r.id,true);switchOn(true)}
 // routine lineage is immutable also without a contract (legacy rows): no row can change its class
 const l=uuid(),parent=uuid();
 psql(`set session_replication_role=replica;insert into public.paperworld_autonomous_missions_v5(authority_era,authority_inserted_at,id,owner_id,thread_id,project_id,goal,status,policy)
  values('legacy',clock_timestamp(),'${l}','${OWNER}','${MATT}','pokemon','Weekly: legacy retry','draft',
  '{"executionMode":"draft_review_only","maxAiCalls":0,"additionalSpendUsd":0,"noAutoMerge":true,"noAutoDeploy":true,"source":"routine","routineId":"${r.id}","scheduledAt":"${r.slot}","retryOf":"${parent}","retryDepth":1}'::jsonb)`);
 for(const [label,sql] of [['drop retryOf',"policy-'retryOf'"],['add redoOf',`policy||'{"redoOf":"${parent}"}'`],
  ['other routine',`policy||'{"routineId":"${uuid()}"}'`],['other slot',`policy||'{"scheduledAt":"2026-01-01T00:00:00+00:00"}'`],
  ['not a routine',"policy-'source'"]])
  assert.throws(()=>psql("update public.paperworld_autonomous_missions_v5 set policy="+sql+" where id='"+l+"'"),/routine_lineage_immutable/,label);
 // a non-routine row cannot become a routine row either
 const n=uuid();
 psql(`set session_replication_role=replica;insert into public.paperworld_autonomous_missions_v5(authority_era,authority_inserted_at,id,owner_id,thread_id,project_id,goal,status,policy)
  values('legacy',clock_timestamp(),'${n}','${OWNER}','${MATT}','pokemon','Fix the battle scene','draft','{"executionMode":"task_v1","maxAiCalls":0,"additionalSpendUsd":0}'::jsonb)`);
 assert.throws(()=>psql(`update public.paperworld_autonomous_missions_v5 set policy=policy||'{"source":"routine"}' where id='${n}'`),/routine_lineage_immutable/);
 // a legacy (no contract) routine mission's redo row forged to point at another owner's mission is not an owner redo
 const x=uuid();
 psql(`set session_replication_role=replica;insert into public.paperworld_autonomous_missions_v5(authority_era,authority_inserted_at,id,owner_id,thread_id,project_id,goal,status,policy)
  values('legacy',clock_timestamp(),'${x}','${OWNER}','${MATT}','pokemon','Weekly: forged','draft',
  '{"executionMode":"draft_review_only","maxAiCalls":0,"additionalSpendUsd":0,"noAutoMerge":true,"noAutoDeploy":true,"source":"routine","routineId":"${r.id}","scheduledAt":"${r.slot}","redoOf":"${uuid()}"}'::jsonb)`);
 switchOn(false);
 try{
  await assert.rejects(rpc('paperworld_v5_plan_task',{p_mission:x,p_spec:JSON.parse(psql("select public.paperworld_v1_routine_task_spec('pokemon','x')"))}),
   /routine_standing_revoked/);
 }finally{switchOn(true)}
});

test('dedicated rollback: restores the pre-A1.6 writer, removes the A1.6 objects and keeps the owner\'s controller',async()=>{
 const def="select md5(pg_get_functiondef('public.paperworld_v1_stage_routine_draft(uuid,timestamptz)'::regprocedure))";
 const objects="select (to_regprocedure('public.paperworld_v1_routine_contract(uuid,text,uuid,timestamptz,uuid,boolean,integer)') is not null)::text||','||"+
  "(to_regprocedure('public.paperworld_routine_standing_v1()') is not null)::text||','||"+
  "exists(select 1 from pg_trigger where tgname='paperworld_routine_standing_v1')::text";
 assert.equal(psql(objects),'true,true,true');
 switchOn(false);
 try{
  const before=controller();
  psqlFile('sql/paperworld_routine_contracts_v1_rollback.sql');
  psqlFile('sql/paperworld_routine_contracts_v1_rollback.sql');// re-runnable
  assert.deepEqual(controller(),before,'the controller is untouched');
  assert.equal(psql(objects),'false,false,false');
  const restored=psql(def);
  // exactly the Phase 5 writer (re-applying that file would also turn routines_start_work on: shown here)
  psqlFile('sql/paperworld_phase5_routines_do_work.sql');
  assert.equal(psql(def),restored);
  assert.equal(controller().routines_start_work,true,'the full Phase 5 file is not a safe rollback');
 }finally{
  psqlFile('sql/paperworld_routine_contracts_v1.sql');switchOn(true);
 }
 assert.equal(psql(objects),'true,true,true');
});
