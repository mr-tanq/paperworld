\set ON_ERROR_STOP on
-- Skills Engine V1 step 4: Outcome Ledger on a throwaway PostgreSQL (synthetic ids only).
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth;CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
GRANT USAGE ON SCHEMA auth TO authenticated;GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
GRANT USAGE ON SCHEMA public TO authenticated,service_role;
\ir ../../sql/paperworld_skill_ledger_v1.sql
\ir ../../sql/paperworld_skill_ledger_v1.sql
SET ROLE service_role;
-- A run, inserted twice (retry): one row.
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,skills,requested_model,prompt_sha256,prompt_chars)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','studio-director','chat','on',
 '[{"name":"songwriting","version":"1.1"}]','test-model',repeat('a',64),120) ON CONFLICT (run_id) DO NOTHING;
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','studio-director','chat','on') ON CONFLICT (run_id) DO NOTHING;
-- Two real calls, one reported twice: counted once. One call without an amount.
INSERT INTO public.paperworld_skill_run_usage_v1(run_id,usage_id,model,input_tokens,output_tokens,nano_aiu) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','use-1','test-model',100,20,3000),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','use-2','test-model',50,10,NULL) ON CONFLICT (run_id,usage_id) DO NOTHING;
INSERT INTO public.paperworld_skill_run_usage_v1(run_id,usage_id,model,input_tokens,output_tokens,nano_aiu) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','use-1','test-model',100,20,3000) ON CONFLICT (run_id,usage_id) DO NOTHING;
-- A second run with no usage reported at all.
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine)
VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','11111111-1111-4111-8111-111111111111','studio-director','delegation','off');
-- Finish moves a run out of 'started' once only.
UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded',finished_at=now()
 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND technical_status='started';
UPDATE public.paperworld_skill_runs_v1 SET technical_status='failed',error_code='late',finished_at=now()
 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND technical_status='started';
DO $$ DECLARE s record; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1)=2;
 ASSERT (SELECT technical_status FROM public.paperworld_skill_runs_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')='succeeded';
 SELECT * INTO s FROM public.paperworld_skill_runs_summary_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 ASSERT s.model_calls=2,'usage counted once per call';
 ASSERT s.input_tokens=150 AND s.output_tokens=30;
 ASSERT s.ai_credits_status='partial' AND s.nano_aiu=3000,'partial subtotal, not a total';
 SELECT * INTO s FROM public.paperworld_skill_runs_summary_v1 WHERE run_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 ASSERT s.model_calls IS NULL AND s.input_tokens IS NULL AND s.nano_aiu IS NULL,'missing usage is NULL, never 0';
 ASSERT s.ai_credits_status='unavailable';
END $$;
-- Constraints: a failed run needs a code; bad values are refused.
DO $$ BEGIN
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET technical_status='failed' WHERE run_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  RAISE EXCEPTION 'failed without a code was accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_run_usage_v1(run_id,usage_id,input_tokens) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','u',-1);
  RAISE EXCEPTION 'negative tokens accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine) VALUES (gen_random_uuid(),'11111111-1111-4111-8111-111111111111','matt','chat','on');
  RAISE EXCEPTION 'unknown director accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
-- Owners read only their own runs and usage; they cannot write.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1)=0,'other owners see no runs';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_usage_v1)=0,'other owners see no usage';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_summary_v1)=0,'summary follows RLS';
 ASSERT public.paperworld_skill_run_decide('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true)->>'state'='not_open','not your run';
END $$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1)=2;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_usage_v1)=2;
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine) VALUES (gen_random_uuid(),'11111111-1111-4111-8111-111111111111','studio-director','chat','on');
  RAISE EXCEPTION 'owner wrote a run'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded';
  RAISE EXCEPTION 'owner changed a run'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT public.paperworld_skill_run_decide('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true)->>'state'='not_open','a run still started cannot be judged';
 ASSERT public.paperworld_skill_run_decide('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false)->>'state'='rejected';
 ASSERT public.paperworld_skill_run_decide('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true)->>'state'='not_open','decided once';
 ASSERT (SELECT owner_acceptance FROM public.paperworld_skill_runs_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')='rejected';
 ASSERT (SELECT technical_status FROM public.paperworld_skill_runs_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')='succeeded','acceptance is separate';
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM 1 FROM public.paperworld_skill_runs_v1; RAISE EXCEPTION 'anon read runs'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- ---------- migration v2: additive, existing rows kept ----------
\ir ../../sql/paperworld_skill_ledger_v2.sql
\ir ../../sql/paperworld_skill_ledger_v2.sql
SET ROLE service_role;
DO $$ DECLARE s record; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1)=2,'v1 rows kept';
 ASSERT (SELECT owner_acceptance FROM public.paperworld_skill_runs_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')='rejected','v1 values kept';
 SELECT * INTO s FROM public.paperworld_skill_runs_summary_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 ASSERT s.model_calls=2 AND s.input_tokens=150 AND s.nano_aiu=3000,'v1 run summarised as before (usage_status NULL)';
END $$;
-- Two real executions of ONE request: two runs, grouped by request key.
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,request_key_sha256,prompt_sha256,requested_model,usage_status) VALUES
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','11111111-1111-4111-8111-111111111111','studio-director','chat','on',repeat('c',64),repeat('1',64),'model-a','pending'),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','11111111-1111-4111-8111-111111111111','studio-director','chat','on',repeat('c',64),repeat('2',64),'model-b','pending');
INSERT INTO public.paperworld_skill_run_usage_v1(run_id,usage_id,input_tokens,output_tokens,nano_aiu) VALUES
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','use-x',10,1,100),('dddddddd-dddd-4ddd-8ddd-dddddddddddd','use-y',20,2,200);
UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded',finished_at=now(),usage_status='recorded',
 sdk_reported_calls=1,sdk_reported_nano_aiu=100,usage_reconciliation='match' WHERE run_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
-- Usage write failed: the task result is kept, the usage is unknown (NULL), not 0.
UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded',finished_at=now(),usage_status='write_failed',
 usage_reconciliation='unavailable' WHERE run_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
-- A run that never finished, 2 hours old.
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,started_at,usage_status) VALUES
 ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','11111111-1111-4111-8111-111111111111','studio-director','thursday-song','on',now()-interval '2 hours','pending');
DO $$ DECLARE s record; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1 WHERE request_key_sha256=repeat('c',64))=2,'retries grouped, not merged';
 SELECT * INTO s FROM public.paperworld_skill_runs_summary_v1 WHERE run_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
 ASSERT s.model_calls=1 AND s.nano_aiu=100 AND s.usage_reconciliation='match' AND s.effective_status='succeeded';
 SELECT * INTO s FROM public.paperworld_skill_runs_summary_v1 WHERE run_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
 ASSERT s.technical_status='succeeded' AND s.model_calls IS NULL AND s.nano_aiu IS NULL AND s.ai_credits_status='unavailable','failed usage write = unknown';
 SELECT * INTO s FROM public.paperworld_skill_runs_summary_v1 WHERE run_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
 ASSERT s.technical_status='started' AND s.effective_status='stale','never stuck as running';
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET usage_status='lost' WHERE run_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  RAISE EXCEPTION 'bad usage_status accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_summary_v1)=0,'v2 summary still follows RLS'; END $$;
RESET ROLE;
SELECT 'skill ledger sql ok';
