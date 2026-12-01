-- Synthetic PostgreSQL assessment and owner isolation.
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
\ir ../../sql/paperworld_dave_strength_v1.sql
\ir ../../sql/paperworld_dave_strength_v1.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
INSERT INTO public.paperworld_dave_strength_v1(measured_on,muscle,method,left_n,right_n)
 VALUES('2020-01-01','quadriceps','vald_dynamo_isometric_peak',200,250);
UPDATE public.paperworld_dave_strength_v1 SET target_left_n=225 WHERE measured_on='2020-01-01';
DO $$ BEGIN
 ASSERT (SELECT target_left_n=225 AND left_n=200 FROM public.paperworld_dave_strength_v1);
 BEGIN INSERT INTO public.paperworld_dave_strength_v1(measured_on,muscle,method,left_n,right_n) VALUES('2020-01-02','quadriceps','vald_dynamo_isometric_peak',0,250);
 RAISE EXCEPTION 'invalid force'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_dave_strength_v1(owner_id,measured_on,muscle,method,left_n,right_n) VALUES('22222222-2222-4222-8222-222222222222','2020-01-02','quadriceps','vald_dynamo_isometric_peak',200,250);
 RAISE EXCEPTION 'foreign insert'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_dave_strength_v1(measured_on,muscle,method,left_n,right_n) VALUES('2100-01-02','quadriceps','vald_dynamo_isometric_peak',200,250);
 RAISE EXCEPTION 'future insert'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ DECLARE n int; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_dave_strength_v1)=0;
 UPDATE public.paperworld_dave_strength_v1 SET left_n=400; GET DIAGNOSTICS n=ROW_COUNT; ASSERT n=0;
 DELETE FROM public.paperworld_dave_strength_v1; GET DIAGNOSTICS n=ROW_COUNT; ASSERT n=0;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_dave_strength_v1)=1;
 ASSERT NOT has_table_privilege('anon','public.paperworld_dave_strength_v1','select');
 ASSERT NOT has_column_privilege('authenticated','public.paperworld_dave_strength_v1','owner_id','update');
END $$;
SELECT 'Dave strength SQL OK';
