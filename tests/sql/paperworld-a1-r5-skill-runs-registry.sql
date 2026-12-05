-- Synthetic PostgreSQL test for Shared Autonomy A1.R5, table 1: paperworld_skill_runs_v1.director_id moves from a
-- hard-coded CHECK to foreign keys (the Capability Registry, and the table's own registry-generated Director list).
-- Builds the full A1.8 + A1.R2 stack (cut-over installed and inactive, as in production), adds the skill ledger
-- (v1–v10), fills it with representative synthetic runs, applies sql/paperworld_skill_runs_director_registry_v1.sql twice
-- and checks:
--  0. installation: existing rows kept; no mission, guard digest, policy, grant, trigger or other constraint changed;
--     A1.8 integrity and prerequisites hold; the cut-over stays inactive;
--  1. parity: the same Director ids are accepted and refused as with the CHECK (now by a foreign key);
--  2. registry membership alone grants nothing: a newly registered synthetic Director (Alex-lite) is refused until the
--     table's own list names it; the list is readable and writable by no API role;
--  3. fail closed: removing or renaming a Director with runs, or a registry re-apply that would drop a listed Director,
--     is refused; a migration over rows outside the list aborts and changes nothing;
--  4. rollback: restores the saved CHECK exactly; refuses a missing or altered definition and rows the CHECK refuses;
--     re-applying returns to A1.R5;
--  5. hardening: same-name constraints of another kind or definition, NOT VALID or deferrable keys, wrong targets,
--     columns or actions, extra keys, malformed saved copies and list tables are refused by the migration and the
--     rollback with exact codes, and a refused run changes nothing. Run from the repository root (psql reads the files).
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

CREATE SCHEMA a1r5;
-- Does the ledger accept a run for this Director id? Returns the SQLSTATE of the refusal, or 'ok' (never keeps the row).
CREATE FUNCTION a1r5.try_run(p text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine)
 VALUES (gen_random_uuid(),'11111111-1111-4111-8111-111111111111',p,'chat','on');
 RAISE EXCEPTION 'a1r5_probe_ok';
EXCEPTION WHEN raise_exception THEN RETURN CASE WHEN SQLERRM='a1r5_probe_ok' THEN 'ok' ELSE SQLSTATE END;
 WHEN OTHERS THEN RETURN SQLSTATE;
END $$;
GRANT USAGE ON SCHEMA a1r5 TO service_role;GRANT EXECUTE ON FUNCTION a1r5.try_run(text) TO service_role;
CREATE TABLE a1r5.cases(id text, ord int PRIMARY KEY, before text, after text);
INSERT INTO a1r5.cases(ord,id) VALUES
 (1,'listening-director'),(2,'pokemon-director'),(3,'studio-director'),(4,'wellbeing-director'),(5,'shop-director'),
 (6,'markets-director'),(7,'matt'),(8,'listening-developer'),(9,'pokemon-developer'),(10,'studio-creative'),
 (11,'ghost-director'),(12,'paperworld-director'),(13,''),(14,'LISTENING-DIRECTOR'),(15,' listening-director'),
 (16,'listening-director '),(17,'listening'),(18,NULL),(19,'listening-director'' or ''1''=''1');

-- Representative existing data: runs for every Director, several surfaces and engines, written as the service role
-- (the ledger's only writer), including two owners and both private Directors.
SET ROLE service_role;
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,requested_model,prompt_chars)
SELECT gen_random_uuid(),CASE WHEN g%3=0 THEN '22222222-2222-4222-8222-222222222222'::uuid ELSE '11111111-1111-4111-8111-111111111111'::uuid END,
 d,(ARRAY['chat','delegation','daily-idea'])[1+g%3],(ARRAY['on','off'])[1+g%2],'synthetic-model',100+g
FROM unnest(ARRAY['listening-director','pokemon-director','studio-director','wellbeing-director','shop-director','markets-director']) d,
 generate_series(1,7) g;
RESET ROLE;
UPDATE a1r5.cases SET before=a1r5.try_run(id);
CREATE TABLE a1r5.before AS SELECT
 (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY run_id)) FROM public.paperworld_skill_runs_v1 r) AS runs,
 (SELECT count(*) FROM public.paperworld_skill_runs_v1) AS n,
 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass
   AND conname='paperworld_skill_runs_v1_director_id_check') AS check_def,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_runs_v1'::regclass AND conname<>'paperworld_skill_runs_v1_director_id_check') AS other_constraints,
 (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_runs_v1') AS policies,
 (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_runs_v1'::regclass) AS acl,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_runs_v1'::regclass) AS rls,
 (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid)) ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_runs_v1'::regclass AND NOT tgisinternal) AS triggers,
 (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1) AS digests,
 (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m) AS missions,
 (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d) AS directors;
DO $$ BEGIN
 ASSERT (SELECT n FROM a1r5.before)=42,'representative rows';
 ASSERT (SELECT check_def FROM a1r5.before) LIKE 'CHECK ((director_id = ANY (ARRAY[%','the hard-coded CHECK is installed';
 ASSERT (SELECT array_agg(id ORDER BY ord) FROM a1r5.cases WHERE before='ok')=
  ARRAY['listening-director','pokemon-director','studio-director','wellbeing-director','shop-director','markets-director'],'CHECK members';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold before';
END $$;

\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql

-- 0. Installation.
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass
  AND contype='c' AND pg_get_constraintdef(oid) LIKE '%-director%' AND conname='paperworld_skill_runs_v1_director_id_check'),'CHECK removed';
 ASSERT (SELECT array_agg(c.conname||'>'||c.confrelid::regclass::text||':'||c.confupdtype::text||c.confdeltype::text||':'||c.convalidated ORDER BY c.conname)
   FROM pg_constraint c WHERE c.conrelid='public.paperworld_skill_runs_v1'::regclass AND c.conname LIKE 'paperworld_skill_runs_v1_director_%_fk')=
  ARRAY['paperworld_skill_runs_v1_director_member_fk>paperworld_skill_runs_directors_v1:rr:true',
        'paperworld_skill_runs_v1_director_registry_fk>paperworld_directors_v1:rr:true'],'two validated RESTRICT foreign keys';
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY run_id)) FROM public.paperworld_skill_runs_v1 r)=(SELECT runs FROM a1r5.before),'rows kept';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_runs_v1'::regclass AND conname NOT LIKE 'paperworld_skill_runs_v1_director_%_fk')=
  (SELECT other_constraints FROM a1r5.before),'every other constraint unchanged';
 ASSERT (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_runs_v1')=(SELECT policies FROM a1r5.before),'policies unchanged';
 ASSERT (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_runs_v1'::regclass)=(SELECT acl FROM a1r5.before),'grants unchanged';
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_runs_v1'::regclass),'RLS still on';
 ASSERT (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid)) ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_runs_v1'::regclass AND NOT tgisinternal)=(SELECT triggers FROM a1r5.before),'triggers unchanged';
 ASSERT (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1)=(SELECT digests FROM a1r5.before),'guard digests';
 ASSERT (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m)=(SELECT missions FROM a1r5.before),'no mission';
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r5.before),'registry unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_runs_directors_v1)=
  ARRAY['listening-director','markets-director','pokemon-director','shop-director','studio-director','wellbeing-director'],'the table list';
 ASSERT (SELECT conname FROM public.paperworld_skill_runs_director_check_previous_v1)='paperworld_skill_runs_v1_director_id_check';
 ASSERT (SELECT definition FROM public.paperworld_skill_runs_director_check_previous_v1)=(SELECT check_def FROM a1r5.before),'saved exactly';
END $$;

-- 1. Parity: the same ids accepted and refused; the refusal is now a foreign-key violation (23503), NULL still 23502.
UPDATE a1r5.cases SET after=a1r5.try_run(id);
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM a1r5.cases WHERE (before='ok')<>(after='ok')),'same accepted set';
 ASSERT NOT EXISTS(SELECT 1 FROM a1r5.cases WHERE before='23514' AND after<>'23503'),'refused by the foreign key';
 ASSERT (SELECT after FROM a1r5.cases WHERE id IS NULL)='23502','NULL refused';
 ASSERT (SELECT count(*) FROM a1r5.cases WHERE after='ok')=6;
END $$;
-- the real writer role still records runs for every listed Director, without any right on the list or the registry
SET ROLE service_role;
DO $$ DECLARE d text; BEGIN
 FOREACH d IN ARRAY ARRAY['listening-director','pokemon-director','studio-director','wellbeing-director','shop-director','markets-director'] LOOP
  ASSERT a1r5.try_run(d)='ok','service role records '||d;
 END LOOP;
 ASSERT a1r5.try_run('ghost-director')='23503';
 BEGIN PERFORM 1 FROM public.paperworld_skill_runs_directors_v1; RAISE EXCEPTION 'service role read the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_runs_directors_v1 VALUES ('ghost-director'); RAISE EXCEPTION 'service role wrote the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_runs_directors_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),r;
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_runs_director_check_previous_v1','SELECT,INSERT,UPDATE,DELETE'),r;
 END LOOP;
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_runs_directors_v1'::regclass);
END $$;
-- the owner reads only their own runs and still cannot write any (RLS and grants unchanged)
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1)=(SELECT count(*) FILTER (WHERE true) FROM public.paperworld_skill_runs_v1
  WHERE owner_id='22222222-2222-4222-8222-222222222222'),'own rows only';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111')=0,'no other owner rows';
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine)
  VALUES (gen_random_uuid(),'22222222-2222-4222-8222-222222222222','studio-director','chat','on');
  RAISE EXCEPTION 'owner wrote a run';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',false);

-- 2. Alex-lite: a registered Director is NOT a ledger member until the table's own list names it.
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
DO $$ BEGIN
 ASSERT a1r5.try_run('paperworld-director')='23503','registration alone adds no ledger membership';
END $$;
INSERT INTO public.paperworld_skill_runs_directors_v1 VALUES ('paperworld-director');
DO $$ BEGIN ASSERT a1r5.try_run('paperworld-director')='ok','an explicit table listing admits it'; END $$;
-- a listed but unregistered id is impossible (the list itself references the registry)
DO $$ BEGIN
 BEGIN INSERT INTO public.paperworld_skill_runs_directors_v1 VALUES ('ghost-director'); RAISE EXCEPTION 'unregistered listed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
-- the registry seed cannot silently remove a Director the table still lists (it fails closed)
DO $$ BEGIN
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director'; RAISE EXCEPTION 'listed Director removed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
DELETE FROM public.paperworld_skill_runs_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
DO $$ BEGIN ASSERT a1r5.try_run('paperworld-director')='23503','gone again'; END $$;

-- 3. Fail closed: a Director with runs can be neither removed, renamed nor unlisted; the registry cannot be dropped.
DO $$ BEGIN
 BEGIN DELETE FROM public.paperworld_skill_runs_directors_v1 WHERE director_id='studio-director'; RAISE EXCEPTION 'unlisted with runs';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN UPDATE public.paperworld_directors_v1 SET id='studio-director-2' WHERE id='studio-director'; RAISE EXCEPTION 'renamed with runs';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='markets-director'; RAISE EXCEPTION 'removed with runs';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DROP TABLE public.paperworld_directors_v1; RAISE EXCEPTION 'registry dropped under A1.R5';
 EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END;
END $$;
-- re-applying the registry seed is still fine (it changes nothing here)
\ir ../../sql/paperworld_capability_registry_v1.sql
DO $$ BEGIN
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r5.before),'registry unchanged';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_directors_v1)=6;
END $$;

-- 4. Rollback.
-- refuses rows the restored CHECK would refuse (a run for an explicitly listed synthetic Director), changing nothing
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
INSERT INTO public.paperworld_skill_runs_directors_v1 VALUES ('paperworld-director');
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine)
VALUES ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1','11111111-1111-4111-8111-111111111111','paperworld-director','chat','on');
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN
 ASSERT to_regclass('public.paperworld_skill_runs_directors_v1') IS NOT NULL,'refused rollback changed nothing';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass AND conname='paperworld_skill_runs_v1_director_id_check');
END $$;
DELETE FROM public.paperworld_skill_runs_v1 WHERE run_id='a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
DELETE FROM public.paperworld_skill_runs_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
-- refuses an altered saved definition
UPDATE public.paperworld_skill_runs_director_check_previous_v1 SET definition=definition||' ';
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
UPDATE public.paperworld_skill_runs_director_check_previous_v1 SET definition=rtrim(definition,' ');
-- refuses a digest-consistent but widened definition (only a plain Director-id list is ever restored)
UPDATE public.paperworld_skill_runs_director_check_previous_v1 SET definition='CHECK (true)',definition_md5=md5('CHECK (true)');
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
UPDATE public.paperworld_skill_runs_director_check_previous_v1 SET definition=(SELECT check_def FROM a1r5.before),
 definition_md5=md5((SELECT check_def FROM a1r5.before));
DO $$ BEGIN
 ASSERT to_regclass('public.paperworld_skill_runs_directors_v1') IS NOT NULL,'refused rollbacks changed nothing';
END $$;
-- the real rollback, twice (the second refuses: the saved definition is gone)
\ir ../../sql/paperworld_skill_runs_director_registry_v1_rollback.sql
DO $$ BEGIN
 ASSERT (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass
  AND conname='paperworld_skill_runs_v1_director_id_check')=(SELECT check_def FROM a1r5.before),'the CHECK restored exactly';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass AND conname LIKE 'paperworld_skill_runs_v1_director_%_fk'),'keys gone';
 ASSERT to_regclass('public.paperworld_skill_runs_directors_v1') IS NULL AND to_regclass('public.paperworld_skill_runs_director_check_previous_v1') IS NULL;
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_runs_v1'::regclass AND conname<>'paperworld_skill_runs_v1_director_id_check')=(SELECT other_constraints FROM a1r5.before);
 ASSERT (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_runs_v1')=(SELECT policies FROM a1r5.before);
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact after rollback';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites after rollback';
END $$;
UPDATE a1r5.cases SET after=a1r5.try_run(id);
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM a1r5.cases WHERE before IS DISTINCT FROM after),'identical answers after rollback'; END $$;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN
 ASSERT (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass
  AND conname='paperworld_skill_runs_v1_director_id_check')=(SELECT check_def FROM a1r5.before),'a second rollback changes nothing';
END $$;

-- 5. Hardening: unexpected existing objects. Every object the migration or rollback would reuse or remove is verified by
-- its catalog definition, not its name; anything else is refused with an exact code and changes nothing.
-- a1r5.expect runs a file's body (without its begin/commit) and always undoes it, returning the first error.
\set r5_up `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_runs_director_registry_v1.sql`
\set r5_down `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_runs_director_registry_v1_rollback.sql`
CREATE FUNCTION a1r5.expect(label text,body text,want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; BEGIN
 BEGIN EXECUTE body; got:='would_succeed'; RAISE EXCEPTION 'a1r5_undo';
 EXCEPTION WHEN OTHERS THEN IF got IS NULL THEN got:=SQLERRM; END IF; END;
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'a1r5 %: expected %, got %',label,want,got; END IF;
END $$;
-- the state that a refused file must leave untouched: ledger constraints (with validity), A1.R5 tables, lists, rows
CREATE FUNCTION a1r5.state() RETURNS text LANGUAGE sql AS $$
 SELECT md5(concat_ws('|',
  (SELECT string_agg(conrelid::regclass::text||'.'||conname||'='||pg_get_constraintdef(oid)||':'||convalidated,',' ORDER BY conrelid::regclass::text,conname)
    FROM pg_constraint WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass)
     OR conrelid=to_regclass('public.paperworld_skill_runs_directors_v1')
     OR conrelid=to_regclass('public.paperworld_skill_runs_director_check_previous_v1')),
  to_regclass('public.paperworld_skill_runs_directors_v1')::text,
  to_regclass('public.paperworld_skill_runs_director_check_previous_v1')::text,
  (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY run_id)) FROM public.paperworld_skill_runs_v1 r)))
$$;
CREATE TABLE a1r5.snap(label text PRIMARY KEY,state text);

-- 5a. Pre-R5 state (after the rollback above): the CHECK is present, no A1.R5 object exists.
SELECT a1r5.expect('fresh control',:'r5_up','would_succeed');
SELECT a1r5.expect('rollback before install',:'r5_down','a1_r5_rollback_definition_missing');
-- the original CHECK, NOT VALID (real run: refused, changes nothing)
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_id_check;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check '||(SELECT check_def FROM a1r5.before)||' NOT VALID'; END $$;
INSERT INTO a1r5.snap SELECT 'not valid',a1r5.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN
 ASSERT a1r5.state()=(SELECT state FROM a1r5.snap WHERE label='not valid'),'refused migration changed nothing';
 ASSERT to_regclass('public.paperworld_skill_runs_directors_v1') IS NULL AND to_regclass('public.paperworld_skill_runs_director_check_previous_v1') IS NULL;
END $$;
SELECT a1r5.expect('fresh: NOT VALID CHECK',:'r5_up','a1_r5_unexpected_check');
ALTER TABLE public.paperworld_skill_runs_v1 VALIDATE CONSTRAINT paperworld_skill_runs_v1_director_id_check;
SELECT a1r5.expect('fresh: validated again',:'r5_up','would_succeed');
BEGIN; -- a same-name CHECK that is not a plain Director list
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_id_check;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check CHECK (director_id <> '');
SELECT a1r5.expect('fresh: widened CHECK',:'r5_up','a1_r5_unexpected_check');
ROLLBACK;
BEGIN; -- a same-name constraint of another kind
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_id_check;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check UNIQUE (run_id);
SELECT a1r5.expect('fresh: same name, not a CHECK',:'r5_up','a1_r5_unexpected_check');
ROLLBACK;
BEGIN; -- no CHECK and nothing saved
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_id_check;
SELECT a1r5.expect('fresh: no CHECK',:'r5_up','a1_r5_previous_check_unknown');
ROLLBACK;
BEGIN; -- a pre-existing key under A1.R5's name, pointing elsewhere
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r5.expect('fresh: member key to the registry',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_member_fk');
ROLLBACK;
BEGIN; -- a pre-existing key to the registry under another name
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT a1r5_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r5.expect('fresh: extra key',:'r5_up','a1_r5_unexpected_constraint:a1r5_extra_fk');
ROLLBACK;
BEGIN; -- a pre-existing list table of another shape
CREATE TABLE public.paperworld_skill_runs_directors_v1(director_id text primary key,note text);
SELECT a1r5.expect('fresh: list table extra column',:'r5_up','a1_r5_unexpected_object:list_table');
ROLLBACK;
BEGIN; -- a pre-existing list table without the registry key
CREATE TABLE public.paperworld_skill_runs_directors_v1(director_id text primary key);
SELECT a1r5.expect('fresh: list table without key',:'r5_up','a1_r5_unexpected_object:list_table');
ROLLBACK;
BEGIN; -- a pre-existing saved copy that disagrees with the live CHECK (digest consistent)
CREATE TABLE public.paperworld_skill_runs_director_check_previous_v1(singleton boolean primary key default true check(singleton),
 conname text not null,definition text not null,definition_md5 text not null,saved_at timestamptz not null default now());
INSERT INTO public.paperworld_skill_runs_director_check_previous_v1(conname,definition,definition_md5)
VALUES ('paperworld_skill_runs_v1_director_id_check','CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))',
 md5('CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))'));
SELECT a1r5.expect('fresh: saved copy differs from CHECK',:'r5_up','a1_r5_unexpected_check');
UPDATE public.paperworld_skill_runs_director_check_previous_v1 SET definition_md5=md5('x');
SELECT a1r5.expect('fresh: saved copy digest',:'r5_up','a1_r5_saved_definition_inconsistent');
ROLLBACK;
DO $$ BEGIN ASSERT a1r5.state()<>(SELECT state FROM a1r5.snap WHERE label='not valid'),'validated now'; END $$;

-- re-apply: back to A1.R5, same answers as before the first install
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
UPDATE a1r5.cases SET after=a1r5.try_run(id);
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM a1r5.cases WHERE (before='ok')<>(after='ok')),'same accepted set after re-apply';
 ASSERT (SELECT count(*) FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass AND conname LIKE 'paperworld_skill_runs_v1_director_%_fk')=2;
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_v1'::regclass AND conname='paperworld_skill_runs_v1_director_id_check');
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY run_id)) FROM public.paperworld_skill_runs_v1 r)=(SELECT runs FROM a1r5.before),'rows kept throughout';
END $$;

-- 5b. Installed state.
SELECT a1r5.expect('installed: re-apply control',:'r5_up','would_succeed');
SELECT a1r5.expect('installed: rollback control',:'r5_down','would_succeed');
-- a migration over rows outside the list aborts and changes nothing (simulated: keys removed by hand, then an
-- unlisted run written; real run)
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_registry_fk;
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine)
VALUES ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a2','11111111-1111-4111-8111-111111111111','paperworld-director','chat','on');
INSERT INTO a1r5.snap SELECT 'unlisted',a1r5.state();
SELECT a1r5.expect('installed: unlisted rows',:'r5_up','a1_r5_unlisted_rows');
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r5.state()=(SELECT state FROM a1r5.snap WHERE label='unlisted'),'aborted migration changed nothing'; END $$;
DELETE FROM public.paperworld_skill_runs_v1 WHERE run_id='a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a2';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
INSERT INTO a1r5.snap SELECT 'installed',a1r5.state();

-- conflicting same-name keys: wrong target, wrong column, NO ACTION, CASCADE, NOT VALID, DEFERRABLE, not a key
BEGIN;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r5.expect('registry key to the list',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_registry_fk');
SELECT a1r5.expect('rollback: registry key to the list',:'r5_down','a1_r5_rollback_unexpected_constraint:paperworld_skill_runs_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_member_fk
 FOREIGN KEY (surface) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r5.expect('member key on another column',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id);
SELECT a1r5.expect('registry key NO ACTION',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_registry_fk');
SELECT a1r5.expect('rollback: registry key NO ACTION',:'r5_down','a1_r5_rollback_unexpected_constraint:paperworld_skill_runs_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE CASCADE ON DELETE CASCADE;
SELECT a1r5.expect('member key CASCADE',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r5.expect('member key NOT VALID',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_member_fk');
SELECT a1r5.expect('rollback: member key NOT VALID',:'r5_down','a1_r5_rollback_unexpected_constraint:paperworld_skill_runs_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
SELECT a1r5.expect('registry key DEFERRABLE',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_registry_fk CHECK (true);
SELECT a1r5.expect('registry key name on a CHECK',:'r5_up','a1_r5_unexpected_constraint:paperworld_skill_runs_v1_director_registry_fk');
SELECT a1r5.expect('rollback: registry key name on a CHECK',:'r5_down','a1_r5_rollback_unexpected_constraint:paperworld_skill_runs_v1_director_registry_fk');
ROLLBACK;
BEGIN; -- an extra key to the list under another name
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT a1r5_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r5.expect('extra key to the list',:'r5_up','a1_r5_unexpected_constraint:a1r5_extra_fk');
SELECT a1r5.expect('rollback: extra key to the list',:'r5_down','a1_r5_rollback_unexpected_constraint:a1r5_extra_fk');
ROLLBACK;

-- a same-name CHECK reappearing next to the keys
BEGIN; -- the same Directors in another order: not the saved definition
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check
 CHECK (director_id IN ('markets-director','shop-director','wellbeing-director','studio-director','pokemon-director','listening-director'));
SELECT a1r5.expect('re-apply: different CHECK',:'r5_up','a1_r5_unexpected_check');
SELECT a1r5.expect('rollback: different CHECK',:'r5_down','a1_r5_rollback_unexpected_check');
ROLLBACK;
BEGIN; -- the saved definition, NOT VALID
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check '||(SELECT check_def FROM a1r5.before)||' NOT VALID'; END $$;
SELECT a1r5.expect('re-apply: NOT VALID CHECK',:'r5_up','a1_r5_unexpected_check');
SELECT a1r5.expect('rollback: NOT VALID CHECK',:'r5_down','a1_r5_rollback_unexpected_check');
ROLLBACK;
BEGIN; -- the original name on another kind of constraint
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check UNIQUE (run_id);
SELECT a1r5.expect('rollback: same name, not a CHECK',:'r5_down','a1_r5_rollback_unexpected_check');
ROLLBACK;
BEGIN; -- exactly the saved definition, validated (e.g. a half-finished manual rollback): accepted by both
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check '||(SELECT check_def FROM a1r5.before); END $$;
SELECT a1r5.expect('re-apply: exact CHECK',:'r5_up','would_succeed');
SELECT a1r5.expect('rollback: exact CHECK',:'r5_down','would_succeed');
ROLLBACK;

-- malformed saved copy and list table
BEGIN;
ALTER TABLE public.paperworld_skill_runs_director_check_previous_v1 ADD COLUMN note text;
SELECT a1r5.expect('saved table extra column',:'r5_up','a1_r5_unexpected_object:saved_definition_table');
SELECT a1r5.expect('rollback: saved table extra column',:'r5_down','a1_r5_rollback_unexpected_object:saved_definition_table');
ROLLBACK;
BEGIN;
DELETE FROM public.paperworld_skill_runs_director_check_previous_v1;
SELECT a1r5.expect('saved table empty',:'r5_up','a1_r5_saved_definition_inconsistent');
SELECT a1r5.expect('rollback: saved table empty',:'r5_down','a1_r5_rollback_definition_missing');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_runs_director_check_previous_v1 SET conname='paperworld_skill_runs_v1_other_check';
SELECT a1r5.expect('saved name altered',:'r5_up','a1_r5_saved_definition_inconsistent');
SELECT a1r5.expect('rollback: saved name altered',:'r5_down','a1_r5_rollback_digest_mismatch');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_runs_director_check_previous_v1 SET definition='CHECK (true)',definition_md5=md5('CHECK (true)');
SELECT a1r5.expect('saved definition widened',:'r5_up','a1_r5_saved_definition_inconsistent');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_runs_directors_v1 ADD COLUMN note text;
SELECT a1r5.expect('list table extra column',:'r5_up','a1_r5_unexpected_object:list_table');
SELECT a1r5.expect('rollback: list table extra column',:'r5_down','a1_r5_rollback_unexpected_object:list_table');
ROLLBACK;
BEGIN;
DO $$ DECLARE n text; BEGIN
 SELECT conname INTO n FROM pg_constraint WHERE conrelid='public.paperworld_skill_runs_directors_v1'::regclass AND contype='f';
 EXECUTE format('ALTER TABLE public.paperworld_skill_runs_directors_v1 DROP CONSTRAINT %I',n);
 ALTER TABLE public.paperworld_skill_runs_directors_v1 ADD FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON DELETE CASCADE;
END $$;
SELECT a1r5.expect('list key CASCADE',:'r5_up','a1_r5_unexpected_object:list_table');
SELECT a1r5.expect('rollback: list key CASCADE',:'r5_down','a1_r5_rollback_unexpected_object:list_table');
ROLLBACK;

-- real runs over a conflicting object: refused, and nothing changes
ALTER TABLE public.paperworld_skill_runs_v1 ADD CONSTRAINT paperworld_skill_runs_v1_director_id_check
 CHECK (director_id IN ('markets-director','shop-director','wellbeing-director','studio-director','pokemon-director','listening-director'));
INSERT INTO a1r5.snap SELECT 'conflict',a1r5.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r5.state()=(SELECT state FROM a1r5.snap WHERE label='conflict'),'refused rollback and migration changed nothing'; END $$;
ALTER TABLE public.paperworld_skill_runs_v1 DROP CONSTRAINT paperworld_skill_runs_v1_director_id_check;
DO $$ BEGIN
 ASSERT a1r5.state()=(SELECT state FROM a1r5.snap WHERE label='installed'),'back to the installed state';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
END $$;
SELECT 'A1.R5 skill runs registry: OK' AS result;
