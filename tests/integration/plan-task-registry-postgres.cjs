'use strict';
// Shared Autonomy A1.R2 against REAL PostgreSQL: paperworld_v5_plan_task reads the Capability Registry. The REAL writers
// run here (Matt intake, the owner's mission API redo, the dispatcher's automatic retry), reached as service_role through
// the PostgREST emulator, with the full A1.8 trigger set (cut-over installed; activated only inside one test and
// deactivated again). Registry changes are made as the table owner (as only a reviewed migration can), then restored.
// No AI call, no network.
// Run: PGDATABASE=<db with tests/sql/paperworld-a1-r2-plan-task-registry.sql applied> node --test tests/integration/plan-task-registry-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {makePostgrestEmulator}=require('./postgrest-emulator.cjs');
const {makeMattTaskIntake}=require('../../server/v5-matt-task-intake.cjs');
const {makeAutonomousMissionApi}=require('../../server/v5-autonomous-mission-api.cjs');

const OWNER='11111111-1111-4111-8111-111111111111';
const MATT='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const JOEY='pokemon-director';
const SECRET='sb_secret_synthetic';
const JOEY_SPEC={title:'Fix the battle scene freeze',summary:'Stop the battle scene from freezing.',acceptance:['The battle scene no longer freezes'],
 requiredTests:['godot_smoke'],allowedPaths:['scripts/','scenes/'],maxFiles:3};
const psql=sql=>execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',sql],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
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
const call=(action,input)=>makeAutonomousMissionApi({fetcher:base,secret:SECRET,guard:identity})
 .handle({headers,action,body:JSON.stringify({threadId:MATT,...input})});
let dispatchModule;
const dispatcher=async()=>{
 dispatchModule??=await import('../../supabase/functions/paperworld-task-dispatch/index.mjs');
 return dispatchModule.createTaskDispatcher({fetcher:base,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET})})[k]});
};
const submit=(contracts,spec=JOEY_SPEC)=>{
 const id=uuid();
 return makeMattTaskIntake({secret:SECRET,enabled:()=>true,contracts:()=>contracts,fetcher:base})
  .submit({ownerId:OWNER,threadId:MATT,requestId:id,directorId:JOEY,message:'The battle scene freezes, fix it',modelOutput:JSON.stringify(spec)})
  .then(r=>({id,r}),e=>({id,r:{state:'thrown',error:e.message}}));
};
const stop=(id,status='needs_you',reason='trusted_verification_failed')=>
 psql("update public.paperworld_autonomous_missions_v5 set status='"+status+"',last_error='"+reason+"' where id='"+id+"'");
const clearDrafts=()=>psql("update public.paperworld_autonomous_missions_v5 set status='cancelled' where status in ('draft','planned','queued')");
// a registry change as the owner, always restored
async function withRegistry(change,restore,fn){psql(change);try{return await fn()}finally{psql(restore)}}
const notPlanned=(sub,label)=>{
 assert.notEqual(sub.r.state,'queued',label+': '+JSON.stringify(sub.r));
 const r=row(sub.id);
 assert.ok(!r||!['planned','queued','running'].includes(r.status),label+': '+JSON.stringify(r));
 assert.ok(!r||r.engine!=='v1',label+': never planned');
};

test.beforeEach(()=>{
 psql('select public.paperworld_authority_cutover_deactivate_v1()');
 psql("update public.paperworld_autonomous_controller_v5 set engine='v1',dispatch_enabled=true,initiatives_paused=false where singleton");
 clearDrafts();
});
test.after(()=>psql('select public.paperworld_authority_cutover_deactivate_v1()'));

test('A1.R2 installed with A1.8: integrity and prerequisites hold, the cut-over is off, the writers plan through the registry',async()=>{
 assert.match(psql("select prosrc from pg_proc where oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure"),/A1\.R2/);
 assert.equal(psql('select public.paperworld_authority_guards_intact_v1()'),'{}');
 assert.equal(psql('select public.paperworld_authority_cutover_prerequisites_v1()'),'{}');
 assert.deepEqual(await query('rpc/paperworld_v5_authority_cutover_state','POST',{}),{active:false,cutoverAt:null});
 for(const contracts of [false,true]){
  const s=await submit(contracts);
  assert.equal(s.r.state,'queued',JSON.stringify(s.r));
  const r=row(s.id);
  assert.equal(r.engine,'v1');
  assert.deepEqual([r.spec.projectId,r.spec.directorId,r.spec.repository],['pokemon','pokemon-director','mr-tanq/pokemon-echoes']);
  assert.equal(one("select count(*)::int n from public.paperworld_autonomous_events_v5 where mission_id='"+s.id+"' and event_type='task_planned'").n,1);
 }
 // the service role reads the registry and cannot change it
 assert.equal((await query('paperworld_engine_projects_v1?select=project_id&order=project_id')).map(x=>x.project_id).join(),'listening,pokemon');
 await assert.rejects(query('paperworld_engine_projects_v1?project_id=eq.pokemon','PATCH',{allowed_paths:['docs/']}),/permission denied/);
 await assert.rejects(query('paperworld_engine_projects_v1','POST',{project_id:'studio',allowed_paths:['x/'],test_ids:['unit'],test_paths:[]}),/permission denied/);
 await assert.rejects(query('paperworld_directors_v1?id=eq.pokemon-director','PATCH',{max_files:50}),/permission denied/);
});

test('the planning answer follows the registry: file limit, path roots and test ids (changed and restored as the owner)',async()=>{
 await withRegistry("update public.paperworld_directors_v1 set max_files=2 where id='pokemon-director'",
  "update public.paperworld_directors_v1 set max_files=10 where id='pokemon-director'",async()=>{
  notPlanned(await submit(false),'3 files over a limit of 2');clearDrafts();
  assert.equal((await submit(false,{...JOEY_SPEC,maxFiles:2})).r.state,'queued','2 of 2');clearDrafts();
  // a contract carries the JS registry's limit (10); while the SQL registry says 2 the v2 guard refuses the row
  // itself, so a disagreement between the two registries fails closed before planning
  notPlanned(await submit(true,{...JOEY_SPEC,maxFiles:2}),'JS and SQL registries disagree');
 });
 clearDrafts();
 await withRegistry("update public.paperworld_engine_projects_v1 set allowed_paths='{scripts/,tests/}' where project_id='pokemon'",
  "update public.paperworld_engine_projects_v1 set allowed_paths='{scripts/,scenes/,tests/}' where project_id='pokemon'",async()=>{
  notPlanned(await submit(true),'scenes/ removed from the registry');
 });
 clearDrafts();
 await withRegistry("update public.paperworld_engine_projects_v1 set test_ids='{battle_damage}' where project_id='pokemon'",
  "update public.paperworld_engine_projects_v1 set test_ids='{godot_smoke,battle_damage}' where project_id='pokemon'",async()=>{
  notPlanned(await submit(true),'godot_smoke removed from the registry');
 });
 clearDrafts();
 // restored: plans again
 assert.equal((await submit(true)).r.state,'queued');
});

test('fail closed: a missing scope row or table, or a registry the caller cannot read, never plans',async()=>{
 const cases=[
  ['rename the scope table',"alter table public.paperworld_engine_projects_v1 rename to paperworld_engine_projects_away",
   "alter table public.paperworld_engine_projects_away rename to paperworld_engine_projects_v1"],
  ['no scope row for pokemon',"create table public.a1r2_saved as select * from public.paperworld_engine_projects_v1 where project_id='pokemon';"+
   "delete from public.paperworld_engine_projects_v1 where project_id='pokemon'",
   "insert into public.paperworld_engine_projects_v1 select * from public.a1r2_saved; drop table public.a1r2_saved"],
  ['the service role cannot read the scope',"revoke select on public.paperworld_engine_projects_v1 from service_role",
   "grant select on public.paperworld_engine_projects_v1 to service_role"],
  ['the service role cannot read the Directors',"revoke select on public.paperworld_directors_v1 from service_role",
   "grant select on public.paperworld_directors_v1 to service_role"]];
 for(const [label,change,restore] of cases){
  await withRegistry(change,restore,async()=>{
   notPlanned(await submit(true),label);clearDrafts();
   notPlanned(await submit(false),label+' (legacy writer)');clearDrafts();
  });
 }
 assert.equal(psql('select public.paperworld_authority_guards_intact_v1()'),'{}');
 assert.equal((await submit(true)).r.state,'queued','restored');
});

test('the owner redo and the dispatcher retry plan through the registry, and refuse when it no longer allows the spec',async()=>{
 const a=await submit(true);assert.equal(a.r.state,'queued');stop(a.id);
 const redo=await call('redo',{missionId:a.id});
 assert.equal(redo.status,200,JSON.stringify(redo.body));
 const b=await submit(true);assert.equal(b.r.state,'queued');stop(b.id);
 const retry=await (await dispatcher()).queueRetry(row(b.id),'trusted_verification_failed');
 assert.equal(retry.state,'retry_queued',JSON.stringify(retry));
 // the same paths are refused once the registry narrows them (the copy is planned with the inherited spec)
 const c=await submit(true);assert.equal(c.r.state,'queued');stop(c.id);
 await withRegistry("update public.paperworld_engine_projects_v1 set allowed_paths='{scripts/,tests/}' where project_id='pokemon'",
  "update public.paperworld_engine_projects_v1 set allowed_paths='{scripts/,scenes/,tests/}' where project_id='pokemon'",async()=>{
  const r=await call('redo',{missionId:c.id});
  assert.equal(r.status,409,JSON.stringify(r.body));assert.equal(r.body.error,'redo_plan_refused');
 });
});

test('with the cut-over active (then deactivated): contract work plans through the registry; legacy inserts stay refused',async()=>{
 psql('select public.paperworld_authority_cutover_activate_v1()');
 try{
  const s=await submit(true);
  assert.equal(s.r.state,'queued',JSON.stringify(s.r));
  assert.equal(row(s.id).authority_era,'contract');
  notPlanned(await submit(false),'legacy after the cut-over');
 }finally{psql('select public.paperworld_authority_cutover_deactivate_v1()')}
 assert.deepEqual(await query('rpc/paperworld_v5_authority_cutover_state','POST',{}),{active:false,cutoverAt:null});
});
