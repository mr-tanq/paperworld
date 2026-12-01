-- Synthetic PostgreSQL RLS and validation; no network or private data.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
\ir ../../sql/paperworld_dave_training_log_v1.sql
\ir ../../sql/paperworld_dave_training_log_v1.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
INSERT INTO public.paperworld_dave_training_log_v1(session_date,status,exercises,pain_before)
 VALUES('2020-01-01','completed','[{"name":"synthetic","side":"left","sets":3,"reps":10,"kg":0}]',0);
UPDATE public.paperworld_dave_training_log_v1 SET pain_next_day=2,swelling_next_day=false WHERE session_date='2020-01-01';
DO $$ BEGIN
 ASSERT (SELECT pain_before=0 AND pain_after IS NULL AND pain_next_day=2 AND NOT swelling_next_day FROM public.paperworld_dave_training_log_v1);
 BEGIN INSERT INTO public.paperworld_dave_training_log_v1(session_date,status,exercises) VALUES('2020-01-02','completed','[{"name":"x","side":"left","sets":3,"reps":10,"seconds":30}]');
  RAISE EXCEPTION 'invalid exercise accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_dave_training_log_v1(session_date,status,pain_after) VALUES('2020-01-02','completed',11);
  RAISE EXCEPTION 'invalid pain accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_dave_training_log_v1(session_date,status) VALUES('2100-01-02','completed');
  RAISE EXCEPTION 'future log accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_dave_training_log_v1(owner_id,session_date,status) VALUES('22222222-2222-4222-8222-222222222222','2020-01-02','partial');
  RAISE EXCEPTION 'other owner insert accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ DECLARE n int; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_dave_training_log_v1)=0;
 UPDATE public.paperworld_dave_training_log_v1 SET pain_after=5; GET DIAGNOSTICS n=ROW_COUNT; ASSERT n=0;
 DELETE FROM public.paperworld_dave_training_log_v1; GET DIAGNOSTICS n=ROW_COUNT; ASSERT n=0;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_dave_training_log_v1)=1;
 ASSERT NOT has_table_privilege('anon','public.paperworld_dave_training_log_v1','select');
END $$;
SELECT 'Dave log SQL OK';
