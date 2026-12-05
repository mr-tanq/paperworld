-- Synthetic PostgreSQL test for Shared Autonomy A1.R6, table 2: paperworld_skill_analysis_v1.director_id moves from a
-- hard-coded CHECK (four Directors) to foreign keys (the Capability Registry, and the table's own registry-generated
-- Director list), with the hardened A1.R5 pattern. Builds the full A1.8 + A1.R2 stack (cut-over installed and inactive,
-- as in production), the skill ledger (v1–v10) and A1.R5 (installed in production), fills the snapshots with
-- representative synthetic rows, applies sql/paperworld_skill_analysis_director_registry_v1.sql twice and checks:
--  0. installation: rows kept; no mission, guard digest, policy, grant, trigger or other constraint changed; A1.R5
--     untouched; A1.8 integrity and prerequisites hold; the cut-over stays inactive;
--  1. membership parity, at two levels: the table's own rule (the per-Director gate set aside) accepts exactly the same
--     four Directors (refusals are now foreign-key violations), and the real insert path (gate on) gives the very same
--     answers as before, so Skills/Evolution behaviour is unchanged; service role, owner and anon rights unchanged;
--  2. Alex-lite: registration alone adds no membership; even an explicit listing never opens the evolution gate;
--     Directors listed for the skill ledger (Dave, Mike) are not members here;
--  3. fail closed: unlisting, renaming or removing a Director with snapshots, or dropping the registry, is refused;
--  4. rollback: restores the saved CHECK exactly, refuses rows the CHECK refuses and altered definitions; re-apply;
--  5. hardening: unexpected existing objects (same-name constraints of another kind or definition, NOT VALID or
--     deferrable keys, wrong targets, columns or actions, extra keys, malformed saved copies and list tables, unlisted
--     rows) are refused with exact codes and a refused run changes nothing.
-- Run from the repository root (psql reads the migration files for the hardening cases).
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\ir paperworld-a1-r2-plan-task-registry.sql
\ir ../../sql/paperworld_skill_ledger_v1.sql
\ir ../../sql/paperworld_skill_ledger_v2.sql
\ir ../../sql/paperworld_skill_ledger_v3.sql
\ir ../../sql/paperworld_skill_ledger_v4.sql
\ir ../../sql/paperworld_skill_ledger_v5.sql
\ir ../../sql/paperworld_skill_ledger_v6.sql
\ir ../../sql/paperworld_skill_ledger_v7.sql
\ir ../../sql/paperworld_skill_ledger_v8.sql
\ir ../../sql/paperworld_skill_ledger_v9.sql
\ir ../../sql/paperworld_skill_ledger_v10.sql
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
-- Luna's evolution gate open, as an owner may set it (Crow is always open; Joey and James closed; Dave and Mike never).
UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=true WHERE director_id='listening-director';

CREATE SCHEMA a1r6;
-- Does the table accept a snapshot for this Director id? 'ok', the gate's refusal code, or the SQLSTATE (never keeps it).
CREATE FUNCTION a1r6.try_row(p text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,
  runs,independent_requests,rated,distinct_weeks,thresholds,outcome,analyzer_version)
 VALUES ('11111111-1111-4111-8111-111111111111',p,'probe-skill','1.0',repeat('e',64),'synthetic-model','chat','2026-11-30',
  1,1,0,1,'{}','insufficient_evidence','a1r6');
 RAISE EXCEPTION 'a1r6_probe_ok';
EXCEPTION WHEN raise_exception THEN RETURN CASE WHEN SQLERRM='a1r6_probe_ok' THEN 'ok' ELSE SQLERRM END;
 WHEN OTHERS THEN RETURN SQLSTATE;
END $$;
GRANT USAGE ON SCHEMA a1r6 TO service_role;GRANT EXECUTE ON FUNCTION a1r6.try_row(text) TO service_role;
-- answers of the table's own rule (gate trigger set aside: owner-only test switch) and of the real path (gate on)
CREATE FUNCTION a1r6.raw(p text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE r text; BEGIN
 ALTER TABLE public.paperworld_skill_analysis_v1 DISABLE TRIGGER paperworld_skill_analysis_director_guard;
 r:=a1r6.try_row(p);
 ALTER TABLE public.paperworld_skill_analysis_v1 ENABLE TRIGGER paperworld_skill_analysis_director_guard;
 RETURN r;
END $$;
CREATE TABLE a1r6.cases(id text, ord int PRIMARY KEY, raw_before text, raw_after text, gate_before text, gate_after text);
INSERT INTO a1r6.cases(ord,id) VALUES
 (1,'listening-director'),(2,'pokemon-director'),(3,'studio-director'),(4,'wellbeing-director'),(5,'shop-director'),
 (6,'markets-director'),(7,'matt'),(8,'listening-developer'),(9,'pokemon-developer'),(10,'studio-creative'),
 (11,'ghost-director'),(12,'paperworld-director'),(13,''),(14,'LISTENING-DIRECTOR'),(15,' listening-director'),
 (16,'listening-director '),(17,'listening'),(18,NULL),(19,'listening-director'' or ''1''=''1');

-- Representative existing snapshots: every member Director (also Joey's and James's, written before the v10 gate),
-- two owners, several skills, surfaces, weeks and outcomes.
ALTER TABLE public.paperworld_skill_analysis_v1 DISABLE TRIGGER paperworld_skill_analysis_director_guard;
SET ROLE service_role;
INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,
 runs,independent_requests,rated,distinct_weeks,distinct_briefs,reason_counts,thresholds,outcome,analyzer_version)
SELECT CASE WHEN g%2=0 THEN '22222222-2222-4222-8222-222222222222'::uuid ELSE '11111111-1111-4111-8111-111111111111'::uuid END,
 d,'skill-'||g,'1.'||g,md5(d||g)||md5(g||d),'synthetic-model',(ARRAY['chat','delegation','daily-idea','task-planning'])[1+g%4],
 date '2026-11-02'+7*g,10+g,5+g,g,1+g%3,CASE WHEN g%3=0 THEN NULL ELSE g END,'{}'::jsonb,'{"minRated":3}'::jsonb,
 (ARRAY['insufficient_evidence','no_change_needed','unknown_attribution','candidate'])[1+g%4],'a1r6-1'
FROM unnest(ARRAY['listening-director','pokemon-director','studio-director','shop-director']) d,generate_series(1,6) g;
RESET ROLE;
ALTER TABLE public.paperworld_skill_analysis_v1 ENABLE TRIGGER paperworld_skill_analysis_director_guard;
UPDATE a1r6.cases SET raw_before=a1r6.raw(id),gate_before=a1r6.try_row(id);
CREATE TABLE a1r6.before AS SELECT
 (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_analysis_v1 r) AS rows,
 (SELECT count(*) FROM public.paperworld_skill_analysis_v1) AS n,
 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass
   AND conname='paperworld_skill_analysis_v1_director_id_check') AS check_def,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass AND conname<>'paperworld_skill_analysis_v1_director_id_check') AS other_constraints,
 (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_analysis_v1') AS policies,
 (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_analysis_v1'::regclass) AS acl,
 (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid))||':'||tgenabled::text ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_analysis_v1'::regclass AND NOT tgisinternal) AS triggers,
 (SELECT array_agg(p.proname||'='||md5(pg_get_functiondef(p.oid)) ORDER BY p.proname) FROM pg_proc p
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'paperworld_skill%') AS skill_functions,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_runs_v1'::regclass) AS r5_constraints,
 (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_runs_directors_v1) AS r5_list,
 (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e) AS gates,
 (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1) AS digests,
 (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m) AS missions,
 (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d) AS directors;
DO $$ BEGIN
 ASSERT (SELECT n FROM a1r6.before)=24,'representative rows';
 ASSERT (SELECT check_def FROM a1r6.before)='CHECK ((director_id = ANY (ARRAY[''listening-director''::text, ''pokemon-director''::text, ''studio-director''::text, ''shop-director''::text])))',
  'the production CHECK';
 ASSERT (SELECT array_agg(id ORDER BY ord) FROM a1r6.cases WHERE raw_before='ok')=
  ARRAY['listening-director','pokemon-director','studio-director','shop-director'],'CHECK members';
 ASSERT (SELECT array_agg(id ORDER BY ord) FROM a1r6.cases WHERE gate_before='ok')=ARRAY['listening-director','studio-director'],'gate';
 ASSERT (SELECT count(*) FROM a1r6.cases WHERE gate_before='skill_evolution_director_disabled')=17,'every other id stops at the gate';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold before';
END $$;

\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql
\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql

-- 0. Installation.
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass
  AND conname='paperworld_skill_analysis_v1_director_id_check'),'CHECK removed';
 ASSERT (SELECT array_agg(c.conname||'>'||c.confrelid::regclass::text||':'||c.confupdtype::text||c.confdeltype::text||c.confmatchtype::text||':'||c.convalidated||':'||c.condeferrable ORDER BY c.conname)
   FROM pg_constraint c WHERE c.conrelid='public.paperworld_skill_analysis_v1'::regclass AND c.conname LIKE 'paperworld_skill_analysis_v1_director_%_fk')=
  ARRAY['paperworld_skill_analysis_v1_director_member_fk>paperworld_skill_analysis_directors_v1:rrs:true:false',
        'paperworld_skill_analysis_v1_director_registry_fk>paperworld_directors_v1:rrs:true:false'],'two validated RESTRICT foreign keys';
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_analysis_v1 r)=(SELECT rows FROM a1r6.before),'rows kept';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass AND conname NOT LIKE 'paperworld_skill_analysis_v1_director_%_fk')=
  (SELECT other_constraints FROM a1r6.before),'every other constraint unchanged';
 ASSERT (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_analysis_v1')=(SELECT policies FROM a1r6.before),'policies unchanged';
 ASSERT (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_analysis_v1'::regclass)=(SELECT acl FROM a1r6.before),'grants unchanged';
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_analysis_v1'::regclass),'RLS still on';
 ASSERT (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid))||':'||tgenabled::text ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_analysis_v1'::regclass AND NOT tgisinternal)=(SELECT triggers FROM a1r6.before),'Skills/Evolution triggers unchanged';
 ASSERT (SELECT array_agg(p.proname||'='||md5(pg_get_functiondef(p.oid)) ORDER BY p.proname) FROM pg_proc p
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'paperworld_skill%')=(SELECT skill_functions FROM a1r6.before),'Skills/Evolution functions unchanged';
 ASSERT (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e)=(SELECT gates FROM a1r6.before),'evolution gates unchanged';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_runs_v1'::regclass)=(SELECT r5_constraints FROM a1r6.before),'A1.R5 untouched';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_runs_directors_v1)=(SELECT r5_list FROM a1r6.before),'A1.R5 list untouched';
 ASSERT (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1)=(SELECT digests FROM a1r6.before),'guard digests';
 ASSERT (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m)=(SELECT missions FROM a1r6.before),'no mission';
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r6.before),'registry unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_analysis_directors_v1)=
  ARRAY['listening-director','pokemon-director','shop-director','studio-director'],'the table list: the four Directors';
 ASSERT (SELECT definition FROM public.paperworld_skill_analysis_director_check_previous_v1)=(SELECT check_def FROM a1r6.before),'saved exactly';
END $$;

-- 1. Membership parity.
UPDATE a1r6.cases SET raw_after=a1r6.raw(id),gate_after=a1r6.try_row(id);
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM a1r6.cases WHERE (raw_before='ok')<>(raw_after='ok')),'the table rule: same accepted set';
 ASSERT NOT EXISTS(SELECT 1 FROM a1r6.cases WHERE raw_before='23514' AND raw_after<>'23503'),'refused by the foreign key';
 ASSERT (SELECT raw_after FROM a1r6.cases WHERE id IS NULL)='23502','NULL refused';
 ASSERT (SELECT count(*) FROM a1r6.cases WHERE raw_after='ok')=4;
 ASSERT NOT EXISTS(SELECT 1 FROM a1r6.cases WHERE gate_before IS DISTINCT FROM gate_after),'the real path: identical answers';
END $$;
-- the service role (the server and the submission RPC's caller) writes snapshots for the four, never touches the list
SET ROLE service_role;
DO $$ DECLARE d text; BEGIN
 FOREACH d IN ARRAY ARRAY['listening-director','studio-director'] LOOP ASSERT a1r6.try_row(d)='ok','service role records '||d; END LOOP;
 ASSERT a1r6.try_row('pokemon-director')='skill_evolution_director_disabled','the gate still decides first';
 ASSERT a1r6.try_row('wellbeing-director')='skill_evolution_director_disabled';
 BEGIN PERFORM 1 FROM public.paperworld_skill_analysis_directors_v1; RAISE EXCEPTION 'service role read the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_analysis_directors_v1 VALUES ('wellbeing-director'); RAISE EXCEPTION 'service role wrote the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_analysis_directors_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),r;
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_analysis_director_check_previous_v1','SELECT,INSERT,UPDATE,DELETE'),r;
 END LOOP;
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_analysis_directors_v1'::regclass);
 ASSERT NOT has_table_privilege('anon','public.paperworld_skill_analysis_v1','SELECT'),'anon still nothing';
END $$;
-- the owner reads only their own snapshots and cannot write any
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_analysis_v1)=12,'own rows only';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_analysis_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111')=0,'no other owner rows';
 BEGIN INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,
   runs,independent_requests,rated,distinct_weeks,thresholds,outcome,analyzer_version)
  VALUES ('22222222-2222-4222-8222-222222222222','studio-director','x','1.0',repeat('f',64),'m','chat','2026-11-30',1,1,0,1,'{}','candidate','a');
  RAISE EXCEPTION 'owner wrote a snapshot';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',false);

-- 2. Alex-lite and per-table membership.
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
DO $$ BEGIN
 ASSERT a1r6.raw('paperworld-director')='23503','registration alone adds no membership';
 ASSERT a1r6.raw('wellbeing-director')='23503' AND a1r6.raw('markets-director')='23503','skill ledger members are not snapshot members';
END $$;
INSERT INTO public.paperworld_skill_analysis_directors_v1 VALUES ('paperworld-director');
DO $$ BEGIN
 ASSERT a1r6.raw('paperworld-director')='ok','an explicit table listing admits it to the table rule';
 ASSERT a1r6.try_row('paperworld-director')='skill_evolution_director_disabled','but never opens the evolution gate';
 BEGIN INSERT INTO public.paperworld_skill_analysis_directors_v1 VALUES ('ghost-director'); RAISE EXCEPTION 'unregistered listed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director'; RAISE EXCEPTION 'listed Director removed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
DELETE FROM public.paperworld_skill_analysis_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
DO $$ BEGIN ASSERT a1r6.raw('paperworld-director')='23503','gone again'; END $$;

-- 3. Fail closed.
DO $$ BEGIN
 BEGIN DELETE FROM public.paperworld_skill_analysis_directors_v1 WHERE director_id='shop-director'; RAISE EXCEPTION 'unlisted with snapshots';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN UPDATE public.paperworld_directors_v1 SET id='studio-director-2' WHERE id='studio-director'; RAISE EXCEPTION 'renamed with snapshots';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='pokemon-director'; RAISE EXCEPTION 'removed with snapshots';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DROP TABLE public.paperworld_directors_v1; RAISE EXCEPTION 'registry dropped';
 EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END;
END $$;
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
DO $$ BEGIN
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r6.before),'registry re-apply changes nothing';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_analysis_directors_v1)=
  ARRAY['listening-director','pokemon-director','shop-director','studio-director'];
END $$;

-- 4. Rollback (A1.R5 stays installed throughout).
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
INSERT INTO public.paperworld_skill_analysis_directors_v1 VALUES ('paperworld-director');
ALTER TABLE public.paperworld_skill_analysis_v1 DISABLE TRIGGER paperworld_skill_analysis_director_guard;
INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,
 runs,independent_requests,rated,distinct_weeks,thresholds,outcome,analyzer_version)
VALUES ('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','1.0',repeat('a',64),'m','chat','2026-11-30',1,1,0,1,'{}','candidate','a');
ALTER TABLE public.paperworld_skill_analysis_v1 ENABLE TRIGGER paperworld_skill_analysis_director_guard;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_analysis_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN
 ASSERT to_regclass('public.paperworld_skill_analysis_directors_v1') IS NOT NULL,'refused rollback changed nothing';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass AND conname='paperworld_skill_analysis_v1_director_id_check');
END $$;
DELETE FROM public.paperworld_skill_analysis_v1 WHERE skill_name='alex-skill';
DELETE FROM public.paperworld_skill_analysis_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
\ir ../../sql/paperworld_skill_analysis_director_registry_v1_rollback.sql
DO $$ BEGIN
 ASSERT (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass
  AND conname='paperworld_skill_analysis_v1_director_id_check' AND convalidated)=(SELECT check_def FROM a1r6.before),'the CHECK restored exactly';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass AND conname LIKE 'paperworld_skill_analysis_v1_director_%_fk'),'keys gone';
 ASSERT to_regclass('public.paperworld_skill_analysis_directors_v1') IS NULL AND to_regclass('public.paperworld_skill_analysis_director_check_previous_v1') IS NULL;
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass AND conname<>'paperworld_skill_analysis_v1_director_id_check')=(SELECT other_constraints FROM a1r6.before);
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_runs_v1'::regclass)=(SELECT r5_constraints FROM a1r6.before),'A1.R5 untouched by the A1.R6 rollback';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
END $$;
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT * FROM a1r6.cases LOOP
  ASSERT a1r6.raw(c.id) IS NOT DISTINCT FROM c.raw_before,'raw answer after rollback: '||coalesce(c.id,'NULL');
  ASSERT a1r6.try_row(c.id) IS NOT DISTINCT FROM c.gate_before,'gate answer after rollback: '||coalesce(c.id,'NULL');
 END LOOP;
END $$;

-- 5. Hardening (the A1.R5 cases, for this table). a1r6.expect runs a file's body (without begin/commit), always
-- undoes it, and compares the first error.
\set r6_up `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_analysis_director_registry_v1.sql`
\set r6_down `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_analysis_director_registry_v1_rollback.sql`
CREATE FUNCTION a1r6.expect(label text,body text,want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; BEGIN
 BEGIN EXECUTE body; got:='would_succeed'; RAISE EXCEPTION 'a1r6_undo';
 EXCEPTION WHEN OTHERS THEN IF got IS NULL THEN got:=SQLERRM; END IF; END;
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'a1r6 %: expected %, got %',label,want,got; END IF;
END $$;
CREATE FUNCTION a1r6.state() RETURNS text LANGUAGE sql AS $$
 SELECT md5(concat_ws('|',
  (SELECT string_agg(conrelid::regclass::text||'.'||conname||'='||pg_get_constraintdef(oid)||':'||convalidated,',' ORDER BY conrelid::regclass::text,conname)
    FROM pg_constraint WHERE conrelid='public.paperworld_skill_analysis_v1'::regclass
     OR conrelid='public.paperworld_skill_runs_v1'::regclass
     OR conrelid=to_regclass('public.paperworld_skill_analysis_directors_v1')
     OR conrelid=to_regclass('public.paperworld_skill_analysis_director_check_previous_v1')),
  to_regclass('public.paperworld_skill_analysis_directors_v1')::text,
  to_regclass('public.paperworld_skill_analysis_director_check_previous_v1')::text,
  (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_analysis_v1 r)))
$$;
CREATE TABLE a1r6.snap(label text PRIMARY KEY,state text);

-- 5a. Pre-R6 state (after the rollback above).
SELECT a1r6.expect('fresh control',:'r6_up','would_succeed');
SELECT a1r6.expect('rollback before install',:'r6_down','a1_r6_rollback_definition_missing');
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_id_check;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check '||(SELECT check_def FROM a1r6.before)||' NOT VALID'; END $$;
INSERT INTO a1r6.snap SELECT 'not valid',a1r6.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r6.state()=(SELECT state FROM a1r6.snap WHERE label='not valid'),'refused migration changed nothing'; END $$;
SELECT a1r6.expect('fresh: NOT VALID CHECK',:'r6_up','a1_r6_unexpected_check');
ALTER TABLE public.paperworld_skill_analysis_v1 VALIDATE CONSTRAINT paperworld_skill_analysis_v1_director_id_check;
SELECT a1r6.expect('fresh: validated again',:'r6_up','would_succeed');
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_id_check;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check CHECK (director_id <> '');
SELECT a1r6.expect('fresh: widened CHECK',:'r6_up','a1_r6_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_id_check;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check UNIQUE (id);
SELECT a1r6.expect('fresh: same name, not a CHECK',:'r6_up','a1_r6_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_id_check;
SELECT a1r6.expect('fresh: no CHECK',:'r6_up','a1_r6_previous_check_unknown');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r6.expect('fresh: member key to the registry',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT a1r6_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r6.expect('fresh: extra key',:'r6_up','a1_r6_unexpected_constraint:a1r6_extra_fk');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_analysis_directors_v1(director_id text primary key,note text);
SELECT a1r6.expect('fresh: list table extra column',:'r6_up','a1_r6_unexpected_object:list_table');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_analysis_directors_v1(director_id text primary key);
SELECT a1r6.expect('fresh: list table without key',:'r6_up','a1_r6_unexpected_object:list_table');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_analysis_director_check_previous_v1(singleton boolean primary key default true check(singleton),
 conname text not null,definition text not null,definition_md5 text not null,saved_at timestamptz not null default now());
INSERT INTO public.paperworld_skill_analysis_director_check_previous_v1(conname,definition,definition_md5)
VALUES ('paperworld_skill_analysis_v1_director_id_check','CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))',
 md5('CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))'));
SELECT a1r6.expect('fresh: saved copy differs from CHECK',:'r6_up','a1_r6_unexpected_check');
UPDATE public.paperworld_skill_analysis_director_check_previous_v1 SET definition_md5=md5('x');
SELECT a1r6.expect('fresh: saved copy digest',:'r6_up','a1_r6_saved_definition_inconsistent');
ROLLBACK;

\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT * FROM a1r6.cases LOOP
  ASSERT a1r6.raw(c.id) IS NOT DISTINCT FROM c.raw_after,'re-apply: '||coalesce(c.id,'NULL');
  ASSERT a1r6.try_row(c.id) IS NOT DISTINCT FROM c.gate_after,'re-apply gate: '||coalesce(c.id,'NULL');
 END LOOP;
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_analysis_v1 r)=(SELECT rows FROM a1r6.before),'rows kept throughout';
END $$;

-- 5b. Installed state.
SELECT a1r6.expect('installed: re-apply control',:'r6_up','would_succeed');
SELECT a1r6.expect('installed: rollback control',:'r6_down','would_succeed');
-- unlisted rows (keys removed by hand, then a snapshot for a registered but unlisted Director): real run refused
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 DISABLE TRIGGER paperworld_skill_analysis_director_guard;
INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,
 runs,independent_requests,rated,distinct_weeks,thresholds,outcome,analyzer_version)
VALUES ('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','1.0',repeat('a',64),'m','chat','2026-11-30',1,1,0,1,'{}','candidate','a');
ALTER TABLE public.paperworld_skill_analysis_v1 ENABLE TRIGGER paperworld_skill_analysis_director_guard;
INSERT INTO a1r6.snap SELECT 'unlisted',a1r6.state();
SELECT a1r6.expect('installed: unlisted rows',:'r6_up','a1_r6_unlisted_rows');
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r6.state()=(SELECT state FROM a1r6.snap WHERE label='unlisted'),'aborted migration changed nothing'; END $$;
DELETE FROM public.paperworld_skill_analysis_v1 WHERE skill_name='alex-skill';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql
INSERT INTO a1r6.snap SELECT 'installed',a1r6.state();

BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_analysis_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r6.expect('registry key to the list',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
SELECT a1r6.expect('rollback: registry key to the list',:'r6_down','a1_r6_rollback_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r6.expect('registry key to the A1.R5 list',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_member_fk
 FOREIGN KEY (skill_name) REFERENCES public.paperworld_skill_analysis_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r6.expect('member key on another column',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id);
SELECT a1r6.expect('registry key NO ACTION',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
SELECT a1r6.expect('rollback: registry key NO ACTION',:'r6_down','a1_r6_rollback_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_analysis_directors_v1(director_id) ON UPDATE CASCADE ON DELETE CASCADE;
SELECT a1r6.expect('member key CASCADE',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_member_fk');
SELECT a1r6.expect('rollback: member key CASCADE',:'r6_down','a1_r6_rollback_unexpected_constraint:paperworld_skill_analysis_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_analysis_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r6.expect('member key NOT VALID',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_member_fk');
SELECT a1r6.expect('rollback: member key NOT VALID',:'r6_down','a1_r6_rollback_unexpected_constraint:paperworld_skill_analysis_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
SELECT a1r6.expect('registry key DEFERRABLE',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
SELECT a1r6.expect('rollback: registry key DEFERRABLE',:'r6_down','a1_r6_rollback_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_registry_fk CHECK (true);
SELECT a1r6.expect('registry key name on a CHECK',:'r6_up','a1_r6_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
SELECT a1r6.expect('rollback: registry key name on a CHECK',:'r6_down','a1_r6_rollback_unexpected_constraint:paperworld_skill_analysis_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT a1r6_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_analysis_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r6.expect('extra key to the list',:'r6_up','a1_r6_unexpected_constraint:a1r6_extra_fk');
SELECT a1r6.expect('rollback: extra key to the list',:'r6_down','a1_r6_rollback_unexpected_constraint:a1r6_extra_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check
 CHECK (director_id IN ('shop-director','studio-director','pokemon-director','listening-director'));
SELECT a1r6.expect('re-apply: different CHECK',:'r6_up','a1_r6_unexpected_check');
SELECT a1r6.expect('rollback: different CHECK',:'r6_down','a1_r6_rollback_unexpected_check');
ROLLBACK;
BEGIN;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check '||(SELECT check_def FROM a1r6.before)||' NOT VALID'; END $$;
SELECT a1r6.expect('re-apply: NOT VALID CHECK',:'r6_up','a1_r6_unexpected_check');
SELECT a1r6.expect('rollback: NOT VALID CHECK',:'r6_down','a1_r6_rollback_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check UNIQUE (id);
SELECT a1r6.expect('rollback: same name, not a CHECK',:'r6_down','a1_r6_rollback_unexpected_check');
ROLLBACK;
BEGIN;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check '||(SELECT check_def FROM a1r6.before); END $$;
SELECT a1r6.expect('re-apply: exact CHECK',:'r6_up','would_succeed');
SELECT a1r6.expect('rollback: exact CHECK',:'r6_down','would_succeed');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_director_check_previous_v1 ADD COLUMN note text;
SELECT a1r6.expect('saved table extra column',:'r6_up','a1_r6_unexpected_object:saved_definition_table');
SELECT a1r6.expect('rollback: saved table extra column',:'r6_down','a1_r6_rollback_unexpected_object:saved_definition_table');
ROLLBACK;
BEGIN;
DELETE FROM public.paperworld_skill_analysis_director_check_previous_v1;
SELECT a1r6.expect('saved table empty',:'r6_up','a1_r6_saved_definition_inconsistent');
SELECT a1r6.expect('rollback: saved table empty',:'r6_down','a1_r6_rollback_definition_missing');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_analysis_director_check_previous_v1 SET conname='paperworld_skill_runs_v1_director_id_check';
SELECT a1r6.expect('saved name of another table',:'r6_up','a1_r6_saved_definition_inconsistent');
SELECT a1r6.expect('rollback: saved name of another table',:'r6_down','a1_r6_rollback_digest_mismatch');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_analysis_director_check_previous_v1 SET definition='CHECK (true)',definition_md5=md5('CHECK (true)');
SELECT a1r6.expect('saved definition widened',:'r6_up','a1_r6_saved_definition_inconsistent');
SELECT a1r6.expect('rollback: saved definition widened',:'r6_down','a1_r6_rollback_digest_mismatch');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_analysis_directors_v1 ADD COLUMN note text;
SELECT a1r6.expect('list table extra column',:'r6_up','a1_r6_unexpected_object:list_table');
SELECT a1r6.expect('rollback: list table extra column',:'r6_down','a1_r6_rollback_unexpected_object:list_table');
ROLLBACK;
BEGIN;
DO $$ DECLARE n text; BEGIN
 SELECT conname INTO n FROM pg_constraint WHERE conrelid='public.paperworld_skill_analysis_directors_v1'::regclass AND contype='f';
 EXECUTE format('ALTER TABLE public.paperworld_skill_analysis_directors_v1 DROP CONSTRAINT %I',n);
 ALTER TABLE public.paperworld_skill_analysis_directors_v1 ADD FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON DELETE CASCADE;
END $$;
SELECT a1r6.expect('list key CASCADE',:'r6_up','a1_r6_unexpected_object:list_table');
SELECT a1r6.expect('rollback: list key CASCADE',:'r6_down','a1_r6_rollback_unexpected_object:list_table');
ROLLBACK;

-- real runs over a conflicting object: refused, and nothing changes (A1.R5 included)
ALTER TABLE public.paperworld_skill_analysis_v1 ADD CONSTRAINT paperworld_skill_analysis_v1_director_id_check
 CHECK (director_id IN ('shop-director','studio-director','pokemon-director','listening-director'));
INSERT INTO a1r6.snap SELECT 'conflict',a1r6.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_analysis_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r6.state()=(SELECT state FROM a1r6.snap WHERE label='conflict'),'refused rollback and migration changed nothing'; END $$;
ALTER TABLE public.paperworld_skill_analysis_v1 DROP CONSTRAINT paperworld_skill_analysis_v1_director_id_check;
DO $$ BEGIN
 ASSERT a1r6.state()=(SELECT state FROM a1r6.snap WHERE label='installed'),'back to the installed state';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_runs_v1'::regclass)=(SELECT r5_constraints FROM a1r6.before),'A1.R5 untouched';
 ASSERT (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e)=(SELECT gates FROM a1r6.before),'gates unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
END $$;
SELECT 'A1.R6 skill analysis registry: OK' AS result;
