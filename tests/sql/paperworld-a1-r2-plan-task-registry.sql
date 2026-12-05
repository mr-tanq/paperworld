-- Synthetic PostgreSQL test for Shared Autonomy A1.R2 (paperworld_v5_plan_task reads the Capability Registry).
-- Builds the full A1.8 stack (every guard and writer, the cut-over installed and inactive, as in production), keeps the
-- literal plan_task under another name, applies sql/paperworld_v5_plan_task_registry_v1.sql twice (re-runnable) and checks:
--  0. installation changes no mission, no authority guard digest, no activation prerequisite; the cut-over stays off;
--  1. parity: the old and new functions give the same answer and the same row for a matrix of missions and specs,
--     except the documented NULL hardening (refused now);
--  2. the answer follows the registry (paths, tests, file limit), with the file limit capped at 10;
--  3. fail closed: unknown projects, a missing registry table or row, a damaged registry row;
--  4. the table's own constraints and grants (nobody writes through the API);
--  5. Alex-lite readiness: a registry row alone enables nothing (the mission table still refuses the project);
--  6. the rollback restores the literal function byte for byte; re-applying returns to A1.R2.
-- Afterwards tests/integration/plan-task-registry-postgres.cjs runs the real JS writers against this database.
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\ir paperworld-a1-8-authority-cutover.sql

CREATE SCHEMA a1r2;
-- the literal function exactly as installed before A1.R2, kept under another name for the side-by-side comparison
DO $$ DECLARE d text:=pg_get_functiondef('public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure); BEGIN
 ASSERT position('A1.R2' in d)=0 AND position('''listening'',''pokemon''' in d)>0,'the literal function is installed';
 EXECUTE replace(d,'public.paperworld_v5_plan_task(','a1r2.plan_legacy(');
END $$;
CREATE TABLE a1r2.before AS SELECT
 (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure) AS src,
 (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1) AS digests,
 (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m) AS missions,
 (SELECT count(*) FROM public.paperworld_autonomous_events_v5) AS events,
 (SELECT proacl::text FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure) AS acl;
DO $$ BEGIN ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold before'; END $$;

\ir ../../sql/paperworld_v5_plan_task_registry_v1.sql
\ir ../../sql/paperworld_v5_plan_task_registry_v1.sql

-- 0. Installation: no mission, event, guard digest, grant or setting changed; A1.8 integrity and prerequisites hold.
DO $$ BEGIN
 ASSERT position('A1.R2' in (SELECT prosrc FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure))>0,'installed';
 ASSERT (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m)=(SELECT missions FROM a1r2.before),'no mission changed';
 ASSERT (SELECT count(*) FROM public.paperworld_autonomous_events_v5)=(SELECT events FROM a1r2.before),'no event';
 ASSERT (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1)=(SELECT digests FROM a1r2.before),'guard digests unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold';
 ASSERT (SELECT cutover_at FROM public.paperworld_authority_cutover_v1 WHERE singleton) IS NULL,'cut-over inactive';
 ASSERT (SELECT proacl::text FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure)=(SELECT acl FROM a1r2.before),'same grants';
 ASSERT (SELECT prosecdef FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure)=false,'still security invoker';
 ASSERT (SELECT proconfig FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure)=array['search_path=public'],'same search_path';
 ASSERT (SELECT prosrc FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure) !~ '(listening|pokemon|studio|wellbeing)(-director)?''|mr-tanq/','no project literal in the live function';
 -- the registry rows equal the literals they replace
 ASSERT (SELECT jsonb_object_agg(project_id,jsonb_build_array(allowed_paths,test_ids,test_paths)) FROM public.paperworld_engine_projects_v1)=
  '{"listening":[["js/","css/","scripts/","tests/","workers/","server/"],["festival_revisit","festival_discovery","identity_profile","setlist_resolver"],["scripts/","tests/"]],
    "pokemon":[["scripts/","scenes/","tests/"],["godot_smoke","battle_damage"],["tests/"]]}'::jsonb,'scope rows';
 ASSERT (SELECT jsonb_object_agg(project_id,jsonb_build_array(id,repository,max_files)) FROM public.paperworld_directors_v1 WHERE project_id IS NOT NULL)=
  '{"listening":["listening-director","mr-tanq/concerts",10],"pokemon":["pokemon-director","mr-tanq/pokemon-echoes",10]}'::jsonb,'Director rows';
END $$;

-- The saved pre-A1.R2 definition: the literal function, owner only, kept on re-application.
DO $$ BEGIN
 ASSERT (SELECT prosrc_md5 FROM public.paperworld_plan_task_previous_v1 WHERE singleton)=(SELECT src FROM a1r2.before),'saved the literal function';
 ASSERT position('A1.R2' in (SELECT definition FROM public.paperworld_plan_task_previous_v1))=0,'not the new one';
 ASSERT NOT has_table_privilege('service_role','public.paperworld_plan_task_previous_v1','SELECT,INSERT,UPDATE,DELETE'),'service_role: nothing';
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_plan_task_previous_v1','SELECT'),'authenticated: nothing';
END $$;

-- Helpers. run(): one plan_task call whose effects are always rolled back; returns the answer, the row and the event.
CREATE FUNCTION a1r2.run(p_fn text,p_mission uuid,p_spec jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r boolean; st text;
BEGIN
 BEGIN
  EXECUTE format('select %s(%L::uuid,%L::jsonb)',p_fn,p_mission,p_spec) INTO r;
  SELECT m.status||'|'||coalesce(m.engine,'-')||'|'||coalesce(m.spec::text,'-')||'|'||
   (SELECT count(*) FROM public.paperworld_autonomous_events_v5 e WHERE e.mission_id=m.id AND e.event_type='task_planned')
   INTO st FROM public.paperworld_autonomous_missions_v5 m WHERE m.id=p_mission;
  RAISE EXCEPTION USING ERRCODE='ZR201',MESSAGE=coalesce(r::text,'null')||'|'||coalesce(st,'no_row');
 EXCEPTION WHEN SQLSTATE 'ZR201' THEN RETURN SQLERRM;
  WHEN OTHERS THEN RETURN 'error:'||SQLSTATE;
 END;
END $$;
CREATE FUNCTION a1r2.new(p_mission uuid,p_spec jsonb) RETURNS text LANGUAGE sql AS $$ SELECT a1r2.run('public.paperworld_v5_plan_task',p_mission,p_spec) $$;
CREATE FUNCTION a1r2.old(p_mission uuid,p_spec jsonb) RETURNS text LANGUAGE sql AS $$ SELECT a1r2.run('a1r2.plan_legacy',p_mission,p_spec) $$;
CREATE FUNCTION a1r2.spec(p_project text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT CASE p_project
  WHEN 'listening' THEN '{"projectId":"listening","title":"Fix the setlist parser","summary":"A bounded synthetic fix.",
   "acceptance":["The parser handles encores"],"requiredTests":["setlist_resolver"],"allowedPaths":["js/"],"maxFiles":3,
   "directorId":"listening-director","repository":"mr-tanq/concerts","noAutoMerge":true,"noAutoDeploy":true}'::jsonb
  ELSE '{"projectId":"pokemon","title":"Fix the battle scene","summary":"A bounded synthetic fix.",
   "acceptance":["The battle scene no longer freezes"],"requiredTests":["godot_smoke"],"allowedPaths":["scripts/"],"maxFiles":3,
   "directorId":"pokemon-director","repository":"mr-tanq/pokemon-echoes","noAutoMerge":true,"noAutoDeploy":true}'::jsonb END $$;
CREATE FUNCTION a1r2.mission(p_id uuid,p_project text,p_status text DEFAULT 'draft') RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES(p_id,'11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',p_project,'A synthetic A1.R2 mission',p_status,
  '{"maxSteps":4,"maxAiCalls":0,"maxAttempts":2,"permissions":[],"additionalSpendUsd":0,"noAutoMerge":true,"noAutoDeploy":true}')
 RETURNING id $$;
-- the spec variants: one change each (label, spec)
CREATE FUNCTION a1r2.variants(b jsonb) RETURNS TABLE(label text,spec jsonb) LANGUAGE sql AS $$
 SELECT 'base',b
 UNION ALL SELECT 'maxFiles='||v::text,jsonb_set(b,'{maxFiles}',v) FROM unnest(array['0','1','2','9','10','11','50','99','100','-1','10.5',
  '"10"','"3"','"x"','"05"','true','[3]']::jsonb[]) v
 UNION ALL SELECT 'path='||p,jsonb_set(b,'{allowedPaths}',jsonb_build_array(p)) FROM unnest(array['js/','css/','scripts/','tests/','workers/',
  'server/','scenes/','js/app/main.js','scenes/battle.tscn','tests/x.test.js','docs/','docs/x.md','js','/js/','js/../x','js//x','a',
  'Js/','.github/workflows/','.paperworld/x','assets/x','addons/x','node_modules/x','scripts','scriptsX/','scripts/.x','tests/_a',
  'js/%','js/_x','server/a b','x'||repeat('y',170)]) p
 UNION ALL SELECT 'paths two roots',jsonb_set(b,'{allowedPaths}','["scripts/","tests/"]')
 UNION ALL SELECT 'paths 8',jsonb_set(b,'{allowedPaths}','["scripts/a/","scripts/b/","scripts/c/","scripts/d/","scripts/e/","scripts/f/","scripts/g/","tests/"]')
 UNION ALL SELECT 'paths 9',jsonb_set(b,'{allowedPaths}','["scripts/a/","scripts/b/","scripts/c/","scripts/d/","scripts/e/","scripts/f/","scripts/g/","scripts/h/","tests/"]')
 UNION ALL SELECT 'paths empty',jsonb_set(b,'{allowedPaths}','[]')
 UNION ALL SELECT 'paths string',jsonb_set(b,'{allowedPaths}','"scripts/"')
 UNION ALL SELECT 'paths number',jsonb_set(b,'{allowedPaths}','[12]')
 UNION ALL SELECT 'test='||t,jsonb_set(b,'{requiredTests}',jsonb_build_array(t)) FROM unnest(array['festival_revisit','festival_discovery',
  'identity_profile','setlist_resolver','godot_smoke','battle_damage','unknown_test','1bad','Godot_smoke','godot_smoke ','unit']) t
 UNION ALL SELECT 'tests all listening',jsonb_set(b,'{requiredTests}','["festival_revisit","festival_discovery","identity_profile","setlist_resolver"]')
 UNION ALL SELECT 'tests all pokemon',jsonb_set(b,'{requiredTests}','["godot_smoke","battle_damage"]')
 UNION ALL SELECT 'tests 11',jsonb_set(b,'{requiredTests}','["godot_smoke","godot_smoke","godot_smoke","godot_smoke","godot_smoke","godot_smoke","godot_smoke","godot_smoke","godot_smoke","godot_smoke","godot_smoke"]')
 UNION ALL SELECT 'tests empty',jsonb_set(b,'{requiredTests}','[]')
 UNION ALL SELECT 'acceptance empty',jsonb_set(b,'{acceptance}','[]')
 UNION ALL SELECT 'acceptance 6',jsonb_set(b,'{acceptance}','["a","b","c","d","e","f"]')
 UNION ALL SELECT 'acceptance blank',jsonb_set(b,'{acceptance}','["  "]')
 UNION ALL SELECT 'acceptance long',jsonb_set(b,'{acceptance}',jsonb_build_array(repeat('a',241)))
 UNION ALL SELECT 'acceptance object',jsonb_set(b,'{acceptance}','{"a":1}')
 UNION ALL SELECT 'title blank',jsonb_set(b,'{title}','" "')
 UNION ALL SELECT 'title long',jsonb_set(b,'{title}',to_jsonb(repeat('t',121)))
 UNION ALL SELECT 'title missing',b-'title'
 UNION ALL SELECT 'summary long',jsonb_set(b,'{summary}',to_jsonb(repeat('s',801)))
 UNION ALL SELECT 'director='||d,jsonb_set(b,'{directorId}',to_jsonb(d)) FROM unnest(array['listening-director','pokemon-director','studio-director','x']) d
 UNION ALL SELECT 'director missing',b-'directorId'
 UNION ALL SELECT 'repo='||r,jsonb_set(b,'{repository}',to_jsonb(r)) FROM unnest(array['mr-tanq/concerts','mr-tanq/pokemon-echoes','mr-tanq/paperworld','MR-TANQ/concerts']) r
 UNION ALL SELECT 'repo missing',b-'repository'
 UNION ALL SELECT 'noAutoMerge false',jsonb_set(b,'{noAutoMerge}','false')
 UNION ALL SELECT 'noAutoMerge string',jsonb_set(b,'{noAutoMerge}','"true"')
 UNION ALL SELECT 'noAutoDeploy missing',b-'noAutoDeploy'
 UNION ALL SELECT 'project='||p,jsonb_set(b,'{projectId}',to_jsonb(p)) FROM unnest(array['listening','pokemon','studio','wellbeing','paperworld','',' pokemon']) p
 UNION ALL SELECT 'project number',jsonb_set(b,'{projectId}','7')
 UNION ALL SELECT 'extra field',b||'{"extra":"ignored"}'
 UNION ALL SELECT 'huge',jsonb_set(b,'{summary}',to_jsonb(repeat('s',7000)))
 UNION ALL SELECT 'array spec','[1]'::jsonb
 UNION ALL SELECT 'null spec',NULL::jsonb
$$;
-- The documented A1.R2 hardening: a NULL used to slip through a comparison in the literal function. Refused now.
CREATE FUNCTION a1r2.hardening(b jsonb) RETURNS TABLE(label text,spec jsonb) LANGUAGE sql AS $$
 SELECT 'projectId missing',b-'projectId'
 UNION ALL SELECT 'projectId null',jsonb_set(b,'{projectId}','null')
 UNION ALL SELECT 'null path element',jsonb_set(b,'{allowedPaths}',jsonb_build_array(b->'allowedPaths'->0,NULL))
 UNION ALL SELECT 'null test element',jsonb_set(b,'{requiredTests}',jsonb_build_array(b->'requiredTests'->0,NULL))
 UNION ALL SELECT 'null acceptance element',jsonb_set(b,'{acceptance}','["ok",null]')
 UNION ALL SELECT 'maxFiles missing',b-'maxFiles'
 UNION ALL SELECT 'maxFiles null',jsonb_set(b,'{maxFiles}','null')
$$;

-- missions: a draft of each engine project, a planned one, a Studio draft, and an unknown id
SELECT a1r2.mission('b2000000-0000-4000-8000-00000000000a','listening');
SELECT a1r2.mission('b2000000-0000-4000-8000-00000000000b','pokemon');
SELECT a1r2.mission('b2000000-0000-4000-8000-00000000000c','studio');
SELECT a1r2.mission('b2000000-0000-4000-8000-00000000000d','pokemon');
DO $$ BEGIN ASSERT public.paperworld_v5_plan_task('b2000000-0000-4000-8000-00000000000d',a1r2.spec('pokemon')),'a planned row'; END $$;

-- 1. Parity: the same answer and the same row, for every mission and spec variant.
DO $$
DECLARE mi record; v record; o text; n text; total int:=0; accepted int:=0; differ text[]:='{}';
BEGIN
 FOR mi IN SELECT * FROM (VALUES('b2000000-0000-4000-8000-00000000000a'::uuid,'listening'),('b2000000-0000-4000-8000-00000000000b','pokemon'),
  ('b2000000-0000-4000-8000-00000000000c','listening'),('b2000000-0000-4000-8000-00000000000c','pokemon'),
  ('b2000000-0000-4000-8000-00000000000d','pokemon'),('b2000000-0000-4000-8000-0000000000ff','pokemon'),
  ('b2000000-0000-4000-8000-00000000000a','pokemon'),('b2000000-0000-4000-8000-00000000000b','listening')) x(id,base) LOOP
  FOR v IN SELECT * FROM a1r2.variants(a1r2.spec(mi.base)) LOOP
   o:=a1r2.old(mi.id,v.spec); n:=a1r2.new(mi.id,v.spec); total:=total+1;
   IF o IS DISTINCT FROM n THEN differ:=differ||(mi.id||'/'||mi.base||'/'||v.label||': '||o||' vs '||n); END IF;
   IF n LIKE 'true|%' THEN accepted:=accepted+1; END IF;
  END LOOP;
 END LOOP;
 ASSERT cardinality(differ)=0,'parity: '||array_to_string(differ,E'\n');
 ASSERT total>=800,'matrix size '||total;
 ASSERT accepted>=50,'the matrix exercises accepted specs: '||accepted;
 RAISE NOTICE 'A1.R2 parity: % cases, % accepted, 0 differences',total,accepted;
END $$;
-- the accepted rows are planned exactly as before (status, engine, stored spec, one task_planned event)
DO $$ BEGIN
 ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000a',a1r2.spec('listening'))=
  'true|planned|v1|'||a1r2.spec('listening')::text||'|1','listening planned';
 ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000b',a1r2.spec('pokemon'))=
  'true|planned|v1|'||a1r2.spec('pokemon')::text||'|1','pokemon planned';
END $$;
-- the hardening cases: refused now (the literal function let them through)
DO $$ DECLARE v record; BEGIN
 FOR v IN SELECT * FROM a1r2.hardening(a1r2.spec('pokemon')) LOOP
  ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000b',v.spec) LIKE 'false|draft|%',v.label||' refused';
  ASSERT a1r2.old('b2000000-0000-4000-8000-00000000000b',v.spec) LIKE 'true|planned|%',v.label||' was accepted before';
 END LOOP;
 FOR v IN SELECT * FROM a1r2.hardening(a1r2.spec('listening')) LOOP
  ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000a',v.spec) LIKE 'false|draft|%',v.label||' refused (listening)';
 END LOOP;
END $$;

-- 2. The answer follows the registry. Each change is made and undone inside one block (always rolled back).
CREATE FUNCTION a1r2.with_registry(p_change text,p_mission uuid,p_spec jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
 BEGIN
  EXECUTE p_change;
  r:=a1r2.new(p_mission,p_spec);
  RAISE EXCEPTION USING ERRCODE='ZR202',MESSAGE=r;
 EXCEPTION WHEN SQLSTATE 'ZR202' THEN RETURN SQLERRM; WHEN OTHERS THEN RETURN 'error:'||SQLSTATE||':'||SQLERRM;
 END;
END $$;
DO $$
DECLARE pk uuid:='b2000000-0000-4000-8000-00000000000b'; s jsonb:=a1r2.spec('pokemon');
BEGIN
 -- a new path root and a new test id are honoured once they are in the registry, refused before
 ASSERT a1r2.new(pk,jsonb_set(s,'{allowedPaths}','["docs/"]')) LIKE 'false|%','docs/ refused today';
 ASSERT a1r2.with_registry($q$update public.paperworld_engine_projects_v1 set allowed_paths=allowed_paths||'docs/'::text where project_id='pokemon'$q$,
  pk,jsonb_set(s,'{allowedPaths}','["docs/"]')) LIKE 'true|planned|%','docs/ follows the registry';
 ASSERT a1r2.with_registry($q$update public.paperworld_engine_projects_v1 set test_ids=test_ids||'unit'::text where project_id='pokemon'$q$,
  pk,jsonb_set(s,'{requiredTests}','["unit"]')) LIKE 'true|planned|%','a test id follows the registry';
 -- a root is a literal prefix, never a LIKE pattern: '_' in a registry root matches only '_'
 ASSERT a1r2.with_registry($q$update public.paperworld_engine_projects_v1 set allowed_paths=allowed_paths||'my_dir/'::text where project_id='pokemon'$q$,
  pk,jsonb_set(s,'{allowedPaths}','["myXdir/a.gd"]')) LIKE 'false|draft|%','_ is not a wildcard';
 ASSERT a1r2.with_registry($q$update public.paperworld_engine_projects_v1 set allowed_paths=allowed_paths||'my_dir/'::text where project_id='pokemon'$q$,
  pk,jsonb_set(s,'{allowedPaths}','["my_dir/a.gd"]')) LIKE 'true|planned|%','the literal root';
 -- a root removed from the registry is refused at once
 ASSERT a1r2.with_registry($q$update public.paperworld_engine_projects_v1 set allowed_paths='{scenes/,tests/}',test_paths='{tests/}' where project_id='pokemon'$q$,
  pk,s) LIKE 'false|draft|%','scripts/ removed';
 -- the repository and the Director come from the registry
 ASSERT a1r2.with_registry($q$update public.paperworld_directors_v1 set repository='mr-tanq/pokemon-next' where id='pokemon-director'$q$,
  pk,s) LIKE 'false|draft|%','the old repository is refused';
 ASSERT a1r2.with_registry($q$update public.paperworld_directors_v1 set repository='mr-tanq/pokemon-next' where id='pokemon-director'$q$,
  pk,jsonb_set(s,'{repository}','"mr-tanq/pokemon-next"')) LIKE 'true|planned|%','the registry repository';
 -- the file limit: lowered by the registry, never raised above the old 10
 ASSERT a1r2.with_registry($q$update public.paperworld_directors_v1 set max_files=5 where id='pokemon-director'$q$,
  pk,jsonb_set(s,'{maxFiles}','5')) LIKE 'true|%','5 of 5';
 ASSERT a1r2.with_registry($q$update public.paperworld_directors_v1 set max_files=5 where id='pokemon-director'$q$,
  pk,jsonb_set(s,'{maxFiles}','6')) LIKE 'false|%','6 of 5';
 ASSERT a1r2.with_registry($q$update public.paperworld_directors_v1 set max_files=50 where id='pokemon-director'$q$,
  pk,jsonb_set(s,'{maxFiles}','11')) LIKE 'false|%','capped at 10';
 ASSERT a1r2.with_registry($q$update public.paperworld_directors_v1 set max_files=50 where id='pokemon-director'$q$,
  pk,jsonb_set(s,'{maxFiles}','10')) LIKE 'true|%','10 of 50';
 -- the other project is unaffected by a change to this one
 ASSERT a1r2.with_registry($q$update public.paperworld_engine_projects_v1 set allowed_paths='{scenes/,tests/}',test_paths='{tests/}' where project_id='pokemon'$q$,
  'b2000000-0000-4000-8000-00000000000a',a1r2.spec('listening')) LIKE 'true|planned|%','listening unaffected';
END $$;

-- 3. Fail closed: a missing table or row, and a damaged row (constraints dropped first, as only the owner could).
DO $$
DECLARE pk uuid:='b2000000-0000-4000-8000-00000000000b'; s jsonb:=a1r2.spec('pokemon'); c text;
BEGIN
 ASSERT a1r2.with_registry($q$delete from public.paperworld_engine_projects_v1 where project_id='pokemon'$q$,pk,s)='false|draft|-|-|0','no scope row';
 ASSERT a1r2.with_registry($q$drop table public.paperworld_engine_projects_v1$q$,pk,s)='false|draft|-|-|0','no scope table';
 ASSERT a1r2.with_registry($q$alter table public.paperworld_engine_projects_v1 rename to paperworld_engine_projects_old$q$,pk,s)='false|draft|-|-|0','renamed table';
 ASSERT a1r2.with_registry($q$drop table public.paperworld_engine_projects_v1; drop table public.paperworld_director_capabilities_v1;
  drop table public.paperworld_directors_v1 cascade$q$,pk,s) LIKE 'false|draft|%' ,'no Director table';
 FOREACH c IN ARRAY array[
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{scripts/,NULL}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{scripts/,scripts/,tests/}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{scripts,tests/}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{../,tests/}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{"",tests/}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{scripts/,assets/,tests/}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths=null where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set test_ids='{}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set test_ids='{godot_smoke,NULL}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set test_ids='{"godot smoke"}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set test_paths='{docs/}' where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set test_paths=null where project_id='pokemon'$q$,
  $q$update public.paperworld_engine_projects_v1 set allowed_paths='{{scripts/,tests/},{scenes/,x/}}' where project_id='pokemon'$q$] LOOP
  -- the table refuses the damaged row
  ASSERT a1r2.with_registry(c,pk,s) LIKE 'error:%','constraint: '||c;
  -- and with its constraint gone, plan_task refuses it itself
  ASSERT a1r2.with_registry('alter table public.paperworld_engine_projects_v1 drop constraint paperworld_engine_projects_v1_shape;
   alter table public.paperworld_engine_projects_v1 alter column allowed_paths drop not null, alter column test_ids drop not null,
   alter column test_paths drop not null;'||c,pk,s) LIKE 'false|draft|%','plan_task refuses: '||c;
 END LOOP;
 -- a damaged Director row (its own constraints refuse it; with them dropped, plan_task refuses it)
 FOREACH c IN ARRAY array[
  $q$update public.paperworld_directors_v1 set repository='MR-TANQ/Pokemon' where id='pokemon-director'$q$,
  $q$update public.paperworld_directors_v1 set repository=null where id='pokemon-director'$q$,
  $q$update public.paperworld_directors_v1 set max_files=null where id='pokemon-director'$q$,
  $q$update public.paperworld_directors_v1 set max_files=0 where id='pokemon-director'$q$] LOOP
  ASSERT a1r2.with_registry(c,pk,s) LIKE 'error:%','Director constraint: '||c;
  ASSERT a1r2.with_registry((SELECT string_agg(format('alter table public.paperworld_directors_v1 drop constraint %I;',conname),'')
    FROM pg_constraint WHERE conrelid='public.paperworld_directors_v1'::regclass AND contype='c')||c,pk,s) LIKE 'false|draft|%','plan_task refuses: '||c;
 END LOOP;
 -- unknown and non-engine projects: no registry row, refused
 ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000c',jsonb_set(jsonb_set(s,'{projectId}','"studio"'),'{directorId}','"studio-director"'))='false|draft|-|-|0','studio';
END $$;

-- 4. Constraints and grants of the scope table.
DO $$ DECLARE c text; BEGIN
 FOREACH c IN ARRAY array[
  $q$insert into public.paperworld_engine_projects_v1 values('studio','{x/}','{unit}','{}')$q$,
  $q$insert into public.paperworld_engine_projects_v1 values('paperworld','{js/}','{unit}','{}')$q$,
  $q$insert into public.paperworld_engine_projects_v1 values('pokemon','{js/}','{unit}','{}')$q$,
  $q$update public.paperworld_directors_v1 set project_id=null,repository=null,max_files=null,route_grants_writes=false where id='pokemon-director'$q$,
  $q$delete from public.paperworld_directors_v1 where id='pokemon-director'$q$] LOOP
  ASSERT a17.try(c) !~ '^ok:','refused: '||c;
 END LOOP;
 -- no API role writes the table; service_role and authenticated may read it; anon nothing
 ASSERT NOT has_table_privilege('service_role','public.paperworld_engine_projects_v1','INSERT,UPDATE,DELETE,TRUNCATE'),'service_role read-only';
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_engine_projects_v1','INSERT,UPDATE,DELETE,TRUNCATE'),'authenticated read-only';
 ASSERT has_table_privilege('service_role','public.paperworld_engine_projects_v1','SELECT'),'service_role reads';
 ASSERT NOT has_table_privilege('anon','public.paperworld_engine_projects_v1','SELECT'),'anon cannot read';
 ASSERT NOT has_function_privilege('anon','public.paperworld_v5_plan_task(uuid,jsonb)','EXECUTE'),'anon cannot plan';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_v5_plan_task(uuid,jsonb)','EXECUTE'),'authenticated cannot plan';
 ASSERT has_function_privilege('service_role','public.paperworld_v5_plan_task(uuid,jsonb)','EXECUTE'),'service_role plans';
 ASSERT NOT has_function_privilege('anon','public.paperworld_engine_list_ok_v1(text[],text,integer,integer)','EXECUTE'),'anon: no list check';
END $$;
-- as service_role (the RPC caller): planning works, writing the registry does not
GRANT USAGE ON SCHEMA a1r2,a17 TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA a1r2,a17 TO service_role;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000b',a1r2.spec('pokemon')) LIKE 'true|planned|%','service_role plans through the registry';
 ASSERT a17.try($q$update public.paperworld_engine_projects_v1 set allowed_paths='{docs/}'$q$) ~ 'permission denied','service_role cannot write';
 ASSERT a17.try($q$update public.paperworld_directors_v1 set max_files=50$q$) ~ 'permission denied','service_role cannot raise the limit';
END $$;
RESET ROLE;

-- 5. Alex-lite readiness: a registry row for a third project is accepted by the registry tables, but nothing can run
--    for it: the mission table still allows only the four existing projects (a later, owner-approved step).
DO $$ DECLARE r text; BEGIN
 BEGIN
  INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
   VALUES('paperworld-director','Alex','paperworld','mr-tanq/paperworld',10,false,false);
  INSERT INTO public.paperworld_engine_projects_v1 VALUES('paperworld','{js/,css/,tests/}','{unit}','{tests/}');
  r:=a17.try($q$select a1r2.mission('b2000000-0000-4000-8000-0000000000a1','paperworld')$q$);
  ASSERT r ~ 'check constraint','the mission table refuses the project: '||r;
  ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000b',a1r2.spec('pokemon')) LIKE 'true|%','existing projects unaffected';
  RAISE EXCEPTION USING ERRCODE='ZR203';
 EXCEPTION WHEN SQLSTATE 'ZR203' THEN NULL;
 END;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_directors_v1 WHERE id='paperworld-director'),'Alex is not registered';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_engine_projects_v1 WHERE project_id='paperworld'),'no paperworld scope';
END $$;

-- 6. Rollback: the literal function byte for byte, the table gone, A1.8 intact; then back to A1.R2.
-- the rollback refuses (and changes nothing) without a valid saved definition
CREATE TABLE a1r2.saved AS SELECT * FROM public.paperworld_plan_task_previous_v1;
DELETE FROM public.paperworld_plan_task_previous_v1;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_v5_plan_task_registry_v1_rollback.sql
\set ON_ERROR_STOP on
DO $$ BEGIN ASSERT position('A1.R2' in (SELECT prosrc FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure))>0,
 'no saved definition: nothing rolled back'; ASSERT to_regclass('public.paperworld_engine_projects_v1') IS NOT NULL,'table kept'; END $$;
INSERT INTO public.paperworld_plan_task_previous_v1 SELECT singleton,replace(definition,'p_spec->>''title''','''forged'''),prosrc_md5,saved_at FROM a1r2.saved;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_v5_plan_task_registry_v1_rollback.sql
\set ON_ERROR_STOP on
DO $$ BEGIN ASSERT position('A1.R2' in (SELECT prosrc FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure))>0,
 'a tampered definition (digest mismatch): nothing rolled back'; END $$;
DELETE FROM public.paperworld_plan_task_previous_v1;
INSERT INTO public.paperworld_plan_task_previous_v1 SELECT * FROM a1r2.saved;
\ir ../../sql/paperworld_v5_plan_task_registry_v1_rollback.sql
\ir ../../sql/paperworld_v5_plan_task_registry_v1_rollback.sql
DO $$ BEGIN
 ASSERT (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure)=(SELECT src FROM a1r2.before),'literal function restored';
 ASSERT (SELECT proacl::text FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure)=(SELECT acl FROM a1r2.before),'grants restored';
 ASSERT to_regclass('public.paperworld_engine_projects_v1') IS NULL,'scope table dropped';
 ASSERT to_regprocedure('public.paperworld_engine_list_ok_v1(text[],text,integer,integer)') IS NULL,'list check dropped';
 ASSERT to_regclass('public.paperworld_plan_task_previous_v1') IS NULL,'saved definition dropped';
 ASSERT to_regclass('public.paperworld_directors_v1') IS NOT NULL,'registry untouched';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact after rollback';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites after rollback';
 ASSERT a1r2.new('b2000000-0000-4000-8000-00000000000b',a1r2.spec('pokemon')) LIKE 'true|planned|%','plans with the literal function';
END $$;
\ir ../../sql/paperworld_v5_plan_task_registry_v1.sql
DO $$ BEGIN
 ASSERT position('A1.R2' in (SELECT prosrc FROM pg_proc WHERE oid='public.paperworld_v5_plan_task(uuid,jsonb)'::regprocedure))>0,'A1.R2 again';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites';
 ASSERT (SELECT cutover_at FROM public.paperworld_authority_cutover_v1 WHERE singleton) IS NULL,'cut-over still inactive';
END $$;
-- the synthetic missions of this file are cancelled, so the integration test starts from the A1.8 state
UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled' WHERE id::text LIKE 'b2000000-%' AND status IN ('draft','planned');
SELECT 'A1.R2 SQL OK' AS result;
