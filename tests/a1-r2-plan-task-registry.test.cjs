'use strict';
// Shared Autonomy A1.R2 — paperworld_v5_plan_task reads the Capability Registry. Offline and deterministic: no database
// (tests/sql/paperworld-a1-r2-plan-task-registry.sql and tests/integration/plan-task-registry-postgres.cjs run on real
// PostgreSQL), no AI, no network.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const GEN=require('../scripts/capability-registry-sql.cjs');
const MIGRATION=read('sql/paperworld_v5_plan_task_registry_v1.sql');
const ROLLBACK=read('sql/paperworld_v5_plan_task_registry_v1_rollback.sql');
const ENGINE_V1=read('sql/paperworld_v5_task_engine_v1.sql');
const fnBody=(sql,name)=>{const a=sql.indexOf('create or replace function public.'+name+'(');assert.ok(a>=0,name);
 const b=sql.indexOf('end $$;',a);return sql.slice(a,b+7)};
const NEW=fnBody(MIGRATION,'paperworld_v5_plan_task');
const OLD=fnBody(ENGINE_V1,'paperworld_v5_plan_task');

test('A1.R2: the engine project scope is generated from the JS registry and current',()=>{
 const {text,a,b}=GEN.current(GEN.ENGINE_FILE,GEN.ENGINE_BEGIN,GEN.ENGINE_END);
 assert.equal(text.slice(a,b),GEN.generateEngine(),'run node scripts/capability-registry-sql.cjs --write');
 // every engine project, with exactly its paths, test ids and test paths
 for(const id of R.engineProjectIds()){
  const p=R.engineProject(id);
  const arr=l=>l.length?'array['+l.map(x=>"'"+x+"'").join(',')+']::text[]':"'{}'::text[]";
  assert.ok(text.includes(" ('"+id+"',"+arr(p.allowedPaths)+','+arr(p.testIds)+','+arr(p.testPaths)+')'),id);
 }
 assert.match(text,/delete from public\.paperworld_engine_projects_v1 where project_id not in \('listening','pokemon'\);/);
});

test('A1.R2: the new plan_task holds no project literal and reads the registry',()=>{
 for(const literal of ["'listening'","'pokemon'","'studio'","'wellbeing'",'-director','mr-tanq/','festival_','godot_smoke','battle_damage',
  "'js/","'scenes/","'scripts/%'"])assert.ok(!NEW.includes(literal),'literal '+literal);
 assert.match(NEW,/from public\.paperworld_directors_v1 d join public\.paperworld_engine_projects_v1 e on e\.project_id=d\.project_id/);
 assert.match(NEW,/where d\.project_id=p_spec->>'projectId';\n if not found then return false; end if;/);
 assert.match(NEW,/to_regclass\('public\.paperworld_engine_projects_v1'\) is null or to_regclass\('public\.paperworld_directors_v1'\) is null\n then return false;/);
 assert.match(NEW,/\(p_spec->>'maxFiles'\)::integer>least\(10,reg\.max_files\)/,'the file limit is capped at the old 10');
 assert.match(NEW,/not exists\(select 1 from unnest\(reg\.allowed_paths\) r where starts_with\(p,r\)\)/,'roots are prefixes, never LIKE patterns');
 assert.match(NEW,/not t=any\(reg\.test_ids\)/);
});

test('A1.R2: every check of the literal function is kept (only the project lists moved)',()=>{
 for(const kept of ["returns boolean language plpgsql security invoker set search_path=public as $$",
  "octet_length(p_spec::text)>7000","not between 1 and 5","not between 1 and 10","not between 1 and 8",
  "length(btrim(coalesce(p_spec->>'title',''))) not between 1 and 120","length(btrim(coalesce(p_spec->>'summary',''))) not between 1 and 800",
  "where id=p_mission for update","m.status<>'draft'","m.project_id<>p_spec->>'projectId'",
  "p_spec->>'noAutoMerge' is distinct from 'true'","p_spec->>'noAutoDeploy' is distinct from 'true'",
  "p !~ '^[A-Za-z0-9_./-]{2,160}$'","p like '/%' or p like '%..%' or p like '%//%'","p like '.github/%' or p like '.paperworld/%'",
  "p like 'assets/%' or p like 'addons/%'","length(btrim(t)) not between 1 and 240",
  "set engine='v1',status='planned',spec=p_spec,updated_at=now()","'task_planned',jsonb_build_object(\n  'project',m.project_id,'title',p_spec->>'title'),'render');"])
  assert.ok(NEW.includes(kept),'kept: '+kept);
 assert.ok(OLD.includes("p like '.github/%' or p like '.paperworld/%'"),'the same checks were in the literal function');
 // the same grants (only the list check is added, for the caller)
 assert.match(MIGRATION,/revoke all on function public\.paperworld_v5_plan_task\(uuid,jsonb\) from public,anon,authenticated;\ngrant execute on function public\.paperworld_v5_plan_task\(uuid,jsonb\) to service_role;/);
 assert.doesNotMatch(MIGRATION,/grant [a-z, ]+ to (anon|authenticated|public)\b(?![^;]*paperworld_engine_projects_v1)/i);
 assert.doesNotMatch(MIGRATION,/grant (insert|update|delete|all)/i,'nobody writes the registry through the API');
 // every refusal condition refuses on NULL
 assert.equal((NEW.match(/\) is not false\n then return false; end if;/g)||[]).length,4);
});

test('A1.R2: the migration touches no authority guard, mission, setting or schedule',()=>{
 const code=MIGRATION.replace(/--.*$/gm,'');
 for(const banned of ['paperworld_authority_guard_digests_v1','paperworld_authority_cutover_v1','paperworld_execution_authority_v',
  'create trigger','alter function','cron.','pg_cron','update public.paperworld_autonomous_missions_v5 set status',
  'delete from public.paperworld_autonomous_missions_v5','paperworld_autonomous_controller_v5','security definer'])
  assert.ok(!code.includes(banned),banned);
 // the one mission update is the plan transition itself
 assert.equal((code.match(/update public\.paperworld_autonomous_missions_v5/g)||[]).length,1);
 assert.match(code,/^begin;$/m);assert.match(code,/^commit;$/m);
});

test('A1.R2 rollback: restores the saved definition by digest, refuses without it, and drops only what A1.R2 added',()=>{
 const code=ROLLBACK.replace(/--.*$/gm,'');
 assert.match(code,/execute 'select definition,prosrc_md5 from public\.paperworld_plan_task_previous_v1 where singleton' into d,digest;/);
 assert.match(code,/raise exception 'a1_r2_rollback_definition_missing'/);
 assert.match(code,/raise exception 'a1_r2_rollback_digest_mismatch'/);
 assert.match(code,/position\('A1\.R2' in d\)>0/);
 assert.deepEqual(code.match(/drop [a-z]+ if exists [^;]+;/g),['drop table if exists public.paperworld_engine_projects_v1;',
  'drop function if exists public.paperworld_engine_list_ok_v1(text[],text,integer,integer);',
  'drop table if exists public.paperworld_plan_task_previous_v1;']);
 // the rollback copies no project literal (it restores the saved definition instead)
 for(const literal of ["'listening'","'pokemon'",'-director','mr-tanq/'])assert.ok(!ROLLBACK.includes(literal),literal);
 // the migration saves the pre-A1.R2 definition once, owner only
 assert.match(MIGRATION,/revoke all on public\.paperworld_plan_task_previous_v1 from public,anon,authenticated,service_role;/);
 assert.match(MIGRATION,/if position\('A1\.R2' in src\)=0 then\n  insert into public\.paperworld_plan_task_previous_v1/);
});

test('A1.R2 Alex-lite readiness: a proposed engine project yields its SQL scope row without being registered',()=>{
 const views=R.deriveEngineViews({directors:[{id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:'paperworld',private:false,
  routeGrantsWrites:false,capabilities:['plan','read_repo','write_branch','run_tests','draft_pr']}],
  engineProjects:{paperworld:{repository:'mr-tanq/paperworld',director:'paperworld-director',allowedPaths:['js/','css/','tests/'],
   testIds:['unit'],testPaths:['tests/'],maxFiles:10}}});
 const sql=GEN.generateEngine(views);
 assert.ok(sql.includes(" ('paperworld',array['js/','css/','tests/']::text[],array['unit']::text[],array['tests/']::text[])"));
 assert.match(sql,/where project_id not in \('listening','pokemon','paperworld'\);/);
 // the live registry and the committed SQL are unchanged
 assert.ok(!MIGRATION.includes("'paperworld'"));
 assert.deepEqual([...R.engineProjectIds()],['listening','pokemon']);
});

test('A1.R2: CI runs the new SQL and integration tests, and applies A1.R2 where the real writers are tested',()=>{
 const wf=read('.github/workflows/private-agent-chat-tests.yml');
 for(const f of ['sql/paperworld_v5_plan_task_registry_v1.sql','sql/paperworld_v5_plan_task_registry_v1_rollback.sql',
  'tests/sql/paperworld-a1-r2-plan-task-registry.sql','tests/integration/plan-task-registry-postgres.cjs','tests/a1-r2-plan-task-registry.test.cjs'])
  assert.ok(wf.includes("'"+f+"'"),'paths: '+f);
 assert.ok(wf.includes('tests/a1-r2-plan-task-registry.test.cjs \\'),'unit list');
 assert.ok(wf.includes('-f tests/sql/paperworld-a1-r2-plan-task-registry.sql'),'SQL test');
 assert.ok(wf.includes('node --test tests/integration/plan-task-registry-postgres.cjs'),'integration');
 assert.equal((wf.match(/-f sql\/paperworld_v5_plan_task_registry_v1\.sql/g)||[]).length,4,'A1.R2 applied for the A1.4–A1.7 suites');
});
