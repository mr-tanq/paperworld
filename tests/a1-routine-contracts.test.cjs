'use strict';
// Shared Autonomy A1.6: routine contracts. Offline checks of the dispatch reading (trustedRoutine) and of the SQL
// writer's source. The real PostgreSQL paths run in tests/sql/paperworld-a1-6-routine-contracts.sql and
// tests/integration/routine-contracts-postgres.cjs.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
const {trustedRoutine,taskWritesAllowed}=require('../server/luna/execution.cjs');

const SQL=fs.readFileSync('sql/paperworld_routine_contracts_v1.sql','utf8');
const ROLLBACK=fs.readFileSync('sql/paperworld_routine_contracts_v1_rollback.sql','utf8');
const PHASE5=fs.readFileSync('sql/paperworld_phase5_routines_do_work.sql','utf8');
const DISPATCH=fs.readFileSync('supabase/functions/paperworld-task-dispatch/index.mjs','utf8');
const OWNER='11111111-1111-4111-8111-111111111111',MISSION='33333333-3333-4333-8333-333333333333';
const ROUTINE='66666666-6666-4666-8666-666666666666',SLOT='2026-12-01T02:15:00+00:00';
const contract=(over={})=>({v:2,registry:2,director:'listening-director',project:'listening',repository:'mr-tanq/concerts',
 mode:'code_change',writes:true,capabilities:['plan','read_repo','write_branch','run_tests','draft_pr'],
 subject:{owner:OWNER,mission:MISSION},provenance:{basis:'routine',ref:{routineId:ROUTINE,scheduledAt:SLOT}},protectedPaths:[],
 boundaries:{maxFiles:6,merge:'owner_switch',deploy:'never',additionalSpendUsd:0},...over});
const mission=(policy={},project='listening')=>({id:MISSION,owner_id:OWNER,project_id:project,goal:'Weekly: check the Self tab',
 policy:{executionMode:'task_v1',maxAiCalls:0,source:'routine',routineId:ROUTINE,scheduledAt:SLOT,...policy}});

test('A1.6 dispatch: a routine contract mission is trusted only when its contract matches the stored routine and slot',()=>{
 for(const executionMode of ['draft_review_only','task_v1']){
  const m=mission({executionMode,contract:contract()});
  assert.equal(trustedRoutine(m),true,executionMode);assert.equal(taskWritesAllowed(m),true,executionMode);
 }
 const refused={
  'writes:false (review-only draft)':contract({writes:false,mode:'conversation',capabilities:[]}),
  'other routine':contract({provenance:{basis:'routine',ref:{routineId:'77777777-7777-4777-8777-777777777777',scheduledAt:SLOT}}}),
  'other slot':contract({provenance:{basis:'routine',ref:{routineId:ROUTINE,scheduledAt:'2026-12-08T02:15:00+00:00'}}}),
  'same instant, other text':contract({provenance:{basis:'routine',ref:{routineId:ROUTINE,scheduledAt:'2026-12-01T02:15:00Z'}}}),
  'other basis':contract({provenance:{basis:'owner_session',ref:{routineId:ROUTINE,scheduledAt:SLOT}}}),
  'other project':contract({project:'pokemon'}),
  'null contract':null,
  'string contract':'{"writes":true}'
 };
 for(const [label,c] of Object.entries(refused)){
  const m=mission({contract:c});
  assert.equal(trustedRoutine(m),false,label);assert.equal(taskWritesAllowed(m),false,label);
 }
 // legacy rows (no contract key) keep the pre-A1.6 reading exactly, when the database classified them as legacy (A1.8)
 assert.equal(trustedRoutine(mission()),true);assert.equal(taskWritesAllowed({...mission({},'pokemon'),authority_era:'legacy'}),true);
 assert.equal(taskWritesAllowed(mission({},'pokemon')),false,'A1.8: no contract and no legacy era: refused');
 assert.equal(trustedRoutine(mission({},'studio')),false);
 assert.equal(trustedRoutine(mission({routineId:'not-a-uuid'})),false);
});

test('A1.6 SQL writer: attest before plan and queue, in one transaction, read-only standing decision, service_role only',()=>{
 const body=SQL.slice(SQL.indexOf('function public.paperworld_v1_stage_routine_draft'));
 const at=body.indexOf('paperworld_execution_contract_attest_v2'),plan=body.indexOf('paperworld_v5_plan_task'),
  queue=body.indexOf('paperworld_v5_queue_task');
 assert.ok(at>0&&plan>at&&queue>plan,'attestation, then plan, then queue');
 assert.match(body,/is distinct from 'database_record' then raise exception 'routine_contract_not_attested'/);
 assert.match(body,/exception when others then[\s\S]*started:=false/);
 // the standing decision is the unchanged Phase 5 switch, read from the controller; nothing else sets writes
 assert.match(body,/routines_start_work and engine='v1' and dispatch_enabled/);
 assert.match(body,/if contract is null then standing:=false; end if;/);
 assert.match(body,/where id=p_routine and enabled=true for update/);
 // the builder takes no goal text and never widens: registry engine set only, maxFiles capped by the registry
 const builder=SQL.slice(SQL.indexOf('function public.paperworld_v1_routine_contract'),SQL.indexOf('function public.paperworld_v1_stage_routine_draft'));
 assert.doesNotMatch(builder,/goal/);
 assert.match(builder,/security definer set search_path=''/);
 assert.match(builder,/least\(p_max_files,d\.max_files\)/);
 assert.match(builder,/'merge','owner_switch','deploy','never'/);
 assert.match(builder,/paperworld_execution_contract_structure_v2\(c,p_owner,p_project\) is not null then return null/);
 for(const fn of ['paperworld_v1_routine_contract\\(uuid,text,uuid,timestamptz,uuid,boolean,integer\\)',
  'paperworld_v1_stage_routine_draft\\(uuid,timestamptz\\)']){
  assert.match(SQL,new RegExp('revoke all on function public\\.'+fn+'\\s+from public,anon,authenticated'),fn);
  assert.match(SQL,new RegExp('grant execute on function public\\.'+fn+' to service_role'),fn);
 }
 assert.doesNotMatch(SQL,/cron\.|pg_cron|net\.http|alter table|drop (?!trigger if exists paperworld_routine_standing_v1 on public\.paperworld_autonomous_missions_v5;)/i,
  'no schedule, network or schema change (only the re-runnable trigger is replaced)');
 assert.match(SQL,/^begin;/m);assert.match(SQL,/^commit;/m);
});

test('A1.6 dispatch: an automatic retry of a routine mission needs the routine enabled and routines_start_work now, read fail-closed',()=>{
 const i=DISPATCH.indexOf("if(mission.policy?.source==='routine'){");
 assert.ok(i>0);
 const block=DISPATCH.slice(i,DISPATCH.indexOf('const id=await retryId',i));
 assert.match(block,/fetchOne\('paperworld_routines_v1',\{select:'id,enabled',id:'eq\.'\+mission\.policy\.routineId,owner_id:'eq\.'\+mission\.owner_id\}\)/);
 assert.match(block,/catch\(_\)\{return \{state:'retry_failed'\}\}/);
 assert.match(block,/fetchOne\('paperworld_autonomous_controller_v5',\{select:'routines_start_work,engine,dispatch_enabled',singleton:'eq\.true'\}\)/);
 assert.match(block,/if\(routine\?\.enabled!==true\|\|ctrl\?\.routines_start_work!==true\|\|ctrl\.engine!=='v1'\|\|ctrl\.dispatch_enabled!==true\)\s*return \{state:'not_retried'\}/);
});

test('A1.6 standing trigger: every later execution boundary of a routine mission re-checks the standing decision',()=>{
 const t=SQL.slice(SQL.indexOf('create or replace function public.paperworld_routine_standing_v1()'),SQL.indexOf('create trigger paperworld_routine_standing_v1'));
 assert.match(t,/security definer set search_path=''/);
 // the switch and the routine, both, in the transition's own transaction
 assert.match(t,/routines_start_work and engine='v1' and dispatch_enabled into standing\s+from public\.paperworld_autonomous_controller_v5 where singleton for update;/);
 assert.match(t,/from public\.paperworld_routines_v1\s+where id=\(p->>'routineId'\)::uuid and owner_id=new\.owner_id for share nowait;/);
 assert.match(t,/if routine_on is not true or standing is not true then\s+raise exception 'routine_standing_revoked'/);
 assert.match(t,/when lock_not_available then\s+raise exception 'routine_standing_busy'/);
 // only the transitions into executable work: in-flight missions and the owner's explicit redo are unchanged
 assert.match(t,/if old\.status not in \('draft','planned'\) or old\.status=new\.status then return new; end if;/);
 assert.match(t,/if p \? 'redoOf' and not p \? 'retryOf' and exists/);
 assert.match(t,/raise exception 'routine_lineage_immutable'/);
 assert.match(SQL,/revoke all on function public\.paperworld_routine_standing_v1\(\) from public,anon,authenticated,service_role;/);
 assert.match(SQL,/before insert or update on public\.paperworld_autonomous_missions_v5\s+for each row execute function public\.paperworld_routine_standing_v1\(\);/);
});

test('A1.6 rollback: exactly the pre-A1.6 writer, the A1.6 objects removed, and the controller never changed',()=>{
 const writer=sql=>{const a=sql.indexOf('create or replace function public.paperworld_v1_stage_routine_draft');
  return sql.slice(a,sql.indexOf('end $function$;',a)+15)};
 assert.ok(writer(PHASE5).length>1000);
 assert.equal(writer(ROLLBACK),writer(PHASE5),'byte for byte the Phase 5 writer');
 const code=ROLLBACK.split('\n').filter(l=>!l.startsWith('--')).join('\n');
 assert.doesNotMatch(code,/update public\.paperworld_autonomous_controller_v5|alter table|insert into public\.paperworld_autonomous_controller_v5/i);
 assert.match(code,/drop trigger if exists paperworld_routine_standing_v1 on public\.paperworld_autonomous_missions_v5;/);
 assert.match(code,/drop function if exists public\.paperworld_routine_standing_v1\(\);/);
 assert.match(code,/drop function if exists public\.paperworld_v1_routine_contract\(uuid,text,uuid,timestamptz,uuid,boolean,integer\);/);
 assert.match(code,/^begin;/m);assert.match(code,/^commit;/m);
 // the Phase 5 file is not a safe rollback (it turns the switch on); the A1.6 file names the dedicated one
 assert.match(PHASE5,/update public\.paperworld_autonomous_controller_v5 set routines_start_work=true where singleton;/);
 assert.match(SQL,/ROLLBACK \(owner-run\): sql\/paperworld_routine_contracts_v1_rollback\.sql/);
});
