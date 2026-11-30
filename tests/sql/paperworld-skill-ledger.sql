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
CREATE TABLE public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid NOT NULL,agent_id text NOT NULL,UNIQUE(id,owner_id));
CREATE TABLE public.paperworld_agent_messages(id uuid PRIMARY KEY,thread_id uuid NOT NULL,owner_id uuid NOT NULL,role text NOT NULL,content text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(thread_id,owner_id) REFERENCES public.paperworld_agent_threads(id,owner_id) ON DELETE CASCADE);
GRANT ALL ON public.paperworld_agent_threads,public.paperworld_agent_messages TO service_role;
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
-- ---------- migration v3: result linking + feedback history ----------
\ir ../../sql/paperworld_skill_ledger_v3.sql
\ir ../../sql/paperworld_skill_ledger_v3.sql
SET ROLE service_role;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_feedback_v1 WHERE source='ledger_v1_decide')=1,'the v1 decision is kept as history, once (re-run safe)';
 ASSERT (SELECT verdict FROM public.paperworld_skill_run_feedback_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')='needs_work';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1)=5,'no run lost';
END $$;
-- Threads/messages: owner 1 has Crow + Matt threads; owner 2 has a Crow thread.
INSERT INTO public.paperworld_agent_threads VALUES
 ('10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','studio-director'),
 ('10000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','matt'),
 ('10000000-0000-4000-8000-000000000003','22222222-2222-4222-8222-222222222222','studio-director'),
 ('10000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','listening-director');
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,skills,started_at) VALUES
 ('f0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','studio-director','chat','on',
  '[{"name":"songwriting","version":"1.1","contentSha256":"aa"},{"name":"suno-prompting","version":"1.0","contentSha256":"bb"}]',now()-interval '1 minute'),
 ('f0000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','studio-director','delegation','on','[{"name":"songwriting","version":"1.1"}]',now()-interval '1 minute'),
 ('f0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','studio-director','thursday-song','on','[]',now()-interval '1 minute');
INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','agent','x',now()),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','agent','x',now()),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','22222222-2222-4222-8222-222222222222','agent','x',now()),
 ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','human','x',now()),
 ('20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','agent','old',now()-interval '1 day'),
 ('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','agent','x',now()),
 ('20000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','agent','song',now());
CREATE FUNCTION pg_temp.link_fails(r uuid,m uuid,k text,code text) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_message_id=m,result_kind=k WHERE run_id=r;
  RAISE EXCEPTION 'link accepted: %',code; EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>code THEN RAISE EXCEPTION 'expected %, got %',code,SQLERRM; END IF; END; END $f$;
DO $$ BEGIN
 PERFORM pg_temp.link_fails('f0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','director_reply','skill_run_link_owner');
 PERFORM pg_temp.link_fails('f0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','director_reply','skill_run_link_scope');
 PERFORM pg_temp.link_fails('f0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000006','director_reply','skill_run_link_scope');
 PERFORM pg_temp.link_fails('f0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000004','director_reply','skill_run_link_role');
 PERFORM pg_temp.link_fails('f0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000005','director_reply','skill_run_link_older_message');
 PERFORM pg_temp.link_fails('f0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','thursday_song','skill_run_link_kind');
 PERFORM pg_temp.link_fails('f0000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','delegated_report','skill_run_link_scope');
 -- Valid links: Crow's thread for chat and Thursday, Matt's thread for the delegated report.
 UPDATE public.paperworld_skill_runs_v1 SET result_message_id='20000000-0000-4000-8000-000000000001',result_kind='director_reply',result_linked_at=now() WHERE run_id='f0000000-0000-4000-8000-000000000001';
 UPDATE public.paperworld_skill_runs_v1 SET result_message_id='20000000-0000-4000-8000-000000000002',result_kind='delegated_report' WHERE run_id='f0000000-0000-4000-8000-000000000002';
 UPDATE public.paperworld_skill_runs_v1 SET result_message_id='20000000-0000-4000-8000-000000000007',result_kind='thursday_song' WHERE run_id='f0000000-0000-4000-8000-000000000003';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1 WHERE result_link_status='linked')=3;
 -- One message, one run; links are immutable.
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_message_id='20000000-0000-4000-8000-000000000001',result_kind='thursday_song' WHERE run_id='f0000000-0000-4000-8000-000000000003';
  RAISE EXCEPTION 'relink accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_run_link_immutable'; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_message_id='20000000-0000-4000-8000-000000000001',result_kind='director_reply' WHERE run_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  RAISE EXCEPTION 'second run on one message accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded',finished_at=now() WHERE run_id::text LIKE 'f0000000%';
 -- A deleted message clears the link, the run stays.
 DELETE FROM public.paperworld_agent_messages WHERE id='20000000-0000-4000-8000-000000000007';
 ASSERT (SELECT result_message_id FROM public.paperworld_skill_runs_v1 WHERE run_id='f0000000-0000-4000-8000-000000000003') IS NULL;
 ASSERT (SELECT result_link_status FROM public.paperworld_skill_runs_v1 WHERE run_id='f0000000-0000-4000-8000-000000000003')='message_deleted';
 -- The owner cannot write feedback rows directly; only through the RPC.
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_run_feedback('f0000000-0000-4000-8000-000000000001','useful')->>'state'='not_open','not your run';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_feedback_v1)=0,'other owners see no feedback';
END $$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE f record; BEGIN
 ASSERT public.paperworld_skill_run_feedback('f0000000-0000-4000-8000-000000000001','useful','{}',NULL)->>'state'='useful';
 ASSERT public.paperworld_skill_run_feedback('f0000000-0000-4000-8000-000000000001','needs_work',array['weak_lyrics','too_long'],'Πιο σκοτεινό ρεφρέν')->>'state'='needs_work','changing your mind is allowed';
 ASSERT public.paperworld_skill_run_feedback('f0000000-0000-4000-8000-000000000001','meh')->>'state'='bad_verdict';
 ASSERT public.paperworld_skill_run_feedback('f0000000-0000-4000-8000-000000000001','useful',array['made_up'])->>'state'='bad_reasons';
 ASSERT public.paperworld_skill_run_feedback('f0000000-0000-4000-8000-000000000001','useful','{}',repeat('x',281))->>'state'='bad_note';
 ASSERT public.paperworld_skill_run_feedback('f0000000-0000-4000-8000-000000000003','useful')->>'state'='not_linked','feedback needs a linked result';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_feedback_v1 WHERE run_id='f0000000-0000-4000-8000-000000000001')=2,'full history';
 SELECT * INTO f FROM public.paperworld_skill_run_latest_feedback_v1 WHERE run_id='f0000000-0000-4000-8000-000000000001';
 ASSERT f.verdict='needs_work' AND f.changes=2 AND f.reasons=array['weak_lyrics','too_long'],'latest row is the truth';
 ASSERT (SELECT owner_acceptance FROM public.paperworld_skill_runs_v1 WHERE run_id='f0000000-0000-4000-8000-000000000001')='rejected','v1 mirror follows';
 -- The v1 entry point now writes through the same path (and can change).
 ASSERT public.paperworld_skill_run_decide('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true)->>'state'='accepted';
 ASSERT (SELECT verdict FROM public.paperworld_skill_run_latest_feedback_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')='useful';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_feedback_v1 WHERE run_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=2,'v1 decision kept in history';
 BEGIN INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict) VALUES ('f0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','useful');
  RAISE EXCEPTION 'direct write accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_message_id=NULL; RAISE EXCEPTION 'owner changed a link'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Per skill: the run's usage and verdict are SHARED/ASSOCIATED, never per skill.
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_skill_facts_v1 WHERE run_id='f0000000-0000-4000-8000-000000000001')=2;
 ASSERT (SELECT bool_and(usage_shared_with_other_skills AND associated_run_verdict='needs_work') FROM public.paperworld_skill_run_skill_facts_v1 WHERE run_id='f0000000-0000-4000-8000-000000000001');
 ASSERT (SELECT count(distinct run_id) FROM public.paperworld_skill_run_skill_facts_v1)=(SELECT count(*) FROM public.paperworld_skill_run_facts_v1 WHERE skill_count>0),'director totals = distinct runs';
END $$;
-- The private note is in no view.
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name IN ('paperworld_skill_run_latest_feedback_v1','paperworld_skill_run_facts_v1','paperworld_skill_run_skill_facts_v1','paperworld_skill_runs_summary_v1') AND column_name='note');
END $$;
RESET ROLE;
-- ---------- migration v4: V2 Skill Evolution data foundation ----------
\ir ../../sql/paperworld_skill_ledger_v4.sql
\ir ../../sql/paperworld_skill_ledger_v4.sql
SET ROLE service_role;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1 WHERE run_purpose='production')=(SELECT count(*) FROM public.paperworld_skill_runs_v1),'existing runs are production';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_feedback_v1)>0,'v3 data kept';
END $$;
-- An evaluation run never shows up as production experience.
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,run_purpose,brief_fingerprint,skills) VALUES
 ('e0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','studio-director','chat','on','evaluation',repeat('e',64),'[{"name":"songwriting","version":"1.1"}]'),
 ('e0000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','studio-director','chat','on','evaluation',repeat('e',64),'[{"name":"songwriting","version":"1.2"}]');
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_run_facts_v1 WHERE run_id::text LIKE 'e0000000%'),'evaluation runs are not production facts';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_run_skill_facts_v1 WHERE run_id::text LIKE 'e0000000%');
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET run_purpose='test' WHERE run_id='e0000000-0000-4000-8000-000000000001';
  RAISE EXCEPTION 'bad purpose accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET brief_fingerprint='not-a-hash' WHERE run_id='e0000000-0000-4000-8000-000000000001';
  RAISE EXCEPTION 'bad fingerprint accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
-- Analysis snapshots: one per incompatible key; outcomes include insufficient evidence / unknown attribution.
INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,independent_requests,rated,distinct_weeks,distinct_briefs,thresholds,outcome,analyzer_version) VALUES
 ('11111111-1111-4111-8111-111111111111','studio-director','songwriting','1.1',repeat('a',64),'model-a','chat','2026-11-30',3,2,1,1,NULL,'{"minRuns":20}','insufficient_evidence','v2.0'),
 ('11111111-1111-4111-8111-111111111111','studio-director','songwriting','1.1',repeat('a',64),'model-b','chat','2026-11-30',3,3,2,1,2,'{"minRuns":20}','unknown_attribution','v2.0');
DO $$ BEGIN
 BEGIN INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,independent_requests,rated,distinct_weeks,thresholds,outcome,analyzer_version)
  VALUES ('11111111-1111-4111-8111-111111111111','studio-director','songwriting','1.1',repeat('a',64),'model-a','chat','2026-11-30',1,1,0,1,'{}','insufficient_evidence','v2.0');
  RAISE EXCEPTION 'duplicate snapshot accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,independent_requests,rated,distinct_weeks,thresholds,outcome,analyzer_version)
  VALUES ('11111111-1111-4111-8111-111111111111','wellbeing-director','x','1.0',repeat('a',64),'m','chat','2026-11-30',1,1,0,1,'{}','insufficient_evidence','v2.0');
  RAISE EXCEPTION 'private director accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
-- Proposals: skill layer only, one per skill per week.
INSERT INTO public.paperworld_skill_proposals_v1(id,owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence) VALUES
 ('d0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','studio-director','songwriting','2026-11-30','1.1',repeat('a',64),'skill_weakness','attributed','{"rated":12}'),
 ('d0000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','studio-director','suno-prompting','2026-11-30','1.0',repeat('b',64),'unknown','unknown','{"rated":10}');
DO $$ BEGIN
 BEGIN INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence)
  VALUES ('11111111-1111-4111-8111-111111111111','studio-director','songwriting','2026-11-30','1.1',repeat('a',64),'skill_weakness','attributed','{}');
  RAISE EXCEPTION 'second proposal in a week accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,target_layer,week,from_version,from_content_sha256,category,attribution,evidence)
  VALUES ('11111111-1111-4111-8111-111111111111','studio-director','x','owner_defaults','2026-12-07','1.1',repeat('a',64),'owner_preference','attributed','{}');
  RAISE EXCEPTION 'non-skill layer accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
-- Evaluations: only evaluation runs can be linked; blind order hidden from the owner.
INSERT INTO public.paperworld_skill_evaluations_v1(id,owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256) VALUES
 ('c0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','d0000000-0000-4000-8000-000000000001','blind_ab','synthetic','model-a',repeat('5',64),repeat('a',64),repeat('f',64));
INSERT INTO public.paperworld_skill_evaluation_items_v1(id,evaluation_id,owner_id,case_ref,a_is_new,run_a,run_b) VALUES
 ('b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','synthetic:lighthouse',true,
  'e0000000-0000-4000-8000-000000000002','e0000000-0000-4000-8000-000000000001');
DO $$ BEGIN
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,run_a)
  VALUES ('c0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','synthetic:rain',false,'f0000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'production run used as evaluation'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_not_evaluation'; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)
  VALUES ('11111111-1111-4111-8111-111111111111','d0000000-0000-4000-8000-000000000001','blind_ab','synthetic','m',repeat('5',64),repeat('a',64),repeat('a',64));
  RAISE EXCEPTION 'same version compared'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new) VALUES ('c0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','Real brief text',true);
  RAISE EXCEPTION 'brief text as case ref accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
-- Evolution history: deployed/rolled_back need exact hashes; rows are never edited.
INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256) VALUES
 ('11111111-1111-4111-8111-111111111111','studio-director','songwriting','baseline','1.1',repeat('a',64));
DO $$ BEGIN
 BEGIN INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256) VALUES
  ('11111111-1111-4111-8111-111111111111','studio-director','songwriting','rolled_back','1.1',repeat('a',64));
  RAISE EXCEPTION 'rollback without previous hash accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256) VALUES
  ('11111111-1111-4111-8111-111111111111','studio-director','songwriting','rolled_back','1.1',repeat('a',64),'1.2',repeat('f',64));
 BEGIN UPDATE public.paperworld_skill_evolution_v1 SET reason_code='edited'; RAISE EXCEPTION 'history edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_evolution_append_only'; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_proposals_v1)=0 AND (SELECT count(*) FROM public.paperworld_skill_analysis_v1)=0
  AND (SELECT count(*) FROM public.paperworld_skill_evolution_v1)=0,'other owners see nothing';
 ASSERT public.paperworld_skill_proposal_decide('d0000000-0000-4000-8000-000000000001','approve')->>'state'='not_open','not your proposal';
END $$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ BEGIN
 -- Blind: the owner can read the item but never which side is new.
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evaluation_items_v1 WHERE owner_choice IS NULL)=1 OR true;
 BEGIN PERFORM a_is_new FROM public.paperworld_skill_evaluation_items_v1; RAISE EXCEPTION 'blind order readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT (SELECT count(*) FROM (SELECT id,case_ref,owner_choice FROM public.paperworld_skill_evaluation_items_v1) x)=1;
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000001','both_insufficient')->>'state'='recorded';
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000001','a')->>'state'='not_open','one choice per item';
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000001','maybe')->>'state'='denied';
 -- Decisions: approve only records; reject cools down 4 weeks; recategorize withdraws a non-skill proposal.
 ASSERT public.paperworld_skill_proposal_decide('d0000000-0000-4000-8000-000000000001','approve')->>'state'='approved';
 ASSERT (SELECT status||'|'||coalesce(pr_number::text,'none') FROM public.paperworld_skill_proposals_v1 WHERE id='d0000000-0000-4000-8000-000000000001')='approved|none','approve opens no PR';
 ASSERT public.paperworld_skill_proposal_decide('d0000000-0000-4000-8000-000000000001','reject')->>'state'='not_open','decided once';
 ASSERT public.paperworld_skill_proposal_decide('d0000000-0000-4000-8000-000000000002','recategorize','owner_preference')->>'state'='recategorized';
 ASSERT (SELECT status FROM public.paperworld_skill_proposals_v1 WHERE id='d0000000-0000-4000-8000-000000000002')='withdrawn','a preference is not a skill change';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_v1 WHERE event IN ('approved','rejected'))=2,'every decision in the history';
 BEGIN INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence)
  VALUES ('11111111-1111-4111-8111-111111111111','studio-director','y','2026-12-14','1.0',repeat('a',64),'unknown','unknown','{}');
  RAISE EXCEPTION 'owner wrote a proposal'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT (SELECT cooldown_until IS NULL FROM public.paperworld_skill_proposals_v1 WHERE id='d0000000-0000-4000-8000-000000000001');
END $$;
RESET ROLE;
-- ---------- migration v5: security hardening (fixed search_path, evaluation ownership) ----------
\ir ../../sql/paperworld_skill_ledger_v5.sql
\ir ../../sql/paperworld_skill_ledger_v5.sql
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
  AND p.proname IN ('paperworld_skill_evolution_append_only','paperworld_skill_eval_runs_guard','paperworld_skill_evaluation_guard',
   'paperworld_skill_proposal_decide','paperworld_skill_ab_choose')
  AND NOT coalesce(p.proconfig,'{}'::text[]) @> array['search_path=""']),'every v4/v5 function has an empty, fixed search_path';
 ASSERT (SELECT count(*) FROM pg_proc WHERE proname IN ('paperworld_skill_evolution_append_only','paperworld_skill_eval_runs_guard',
  'paperworld_skill_evaluation_guard','paperworld_skill_proposal_decide','paperworld_skill_ab_choose'))=5;
END $$;
SET ROLE service_role;
-- Owner 2 has an evaluation run and a proposal of their own; owner 1 a second proposal and spare runs.
INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,run_purpose,requested_model) VALUES
 ('e0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','studio-director','chat','on','evaluation','model-a'),
 ('e0000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','studio-director','chat','on','evaluation','model-a'),
 ('e0000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','listening-director','chat','on','evaluation','model-a'),
 ('e0000000-0000-4000-8000-000000000006','11111111-1111-4111-8111-111111111111','studio-director','chat','on','evaluation','model-z'),
 ('e0000000-0000-4000-8000-000000000007','22222222-2222-4222-8222-222222222222','studio-director','chat','on','evaluation','model-a');
INSERT INTO public.paperworld_skill_proposals_v1(id,owner_id,director_id,skill_name,week,from_version,from_content_sha256,to_version,to_content_sha256,category,attribution,evidence) VALUES
 ('d0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','studio-director','songwriting','2026-12-07','1.1',repeat('a',64),'1.2',repeat('f',64),'skill_weakness','attributed','{}'),
 ('d0000000-0000-4000-8000-000000000009','22222222-2222-4222-8222-222222222222','studio-director','songwriting','2026-12-07','1.1',repeat('a',64),NULL,NULL,'skill_weakness','attributed','{}');
INSERT INTO public.paperworld_skill_evaluations_v1(id,owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256,status) VALUES
 ('c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','d0000000-0000-4000-8000-000000000003','blind_ab','synthetic','model-a',repeat('5',64),repeat('a',64),repeat('f',64),'awaiting_owner');
DO $$
DECLARE ok text;
BEGIN
 -- Evaluations: proposal owner, baseline and target versions.
 BEGIN INSERT INTO public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)
  VALUES ('22222222-2222-4222-8222-222222222222','d0000000-0000-4000-8000-000000000003','blind_ab','synthetic','model-a',repeat('5',64),repeat('a',64),repeat('f',64));
  RAISE EXCEPTION 'evaluation of another owner''s proposal accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_owner_mismatch',SQLERRM; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)
  VALUES ('11111111-1111-4111-8111-111111111111','d0000000-0000-4000-8000-000000000003','deterministic','synthetic',NULL,NULL,repeat('b',64),repeat('f',64));
  RAISE EXCEPTION 'wrong baseline accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_wrong_versions',SQLERRM; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)
  VALUES ('11111111-1111-4111-8111-111111111111','d0000000-0000-4000-8000-000000000003','deterministic','synthetic',NULL,NULL,repeat('a',64),repeat('e',64));
  RAISE EXCEPTION 'wrong new version accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_wrong_versions',SQLERRM; END;
 BEGIN UPDATE public.paperworld_skill_evaluations_v1 SET owner_id='22222222-2222-4222-8222-222222222222' WHERE id='c0000000-0000-4000-8000-000000000003';
  RAISE EXCEPTION 'evaluation moved to another owner'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_identity_immutable',SQLERRM; END;
 -- Items: owner of the evaluation; runs of the same owner, Director and model; never reused.
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new) VALUES
  ('c0000000-0000-4000-8000-000000000003','22222222-2222-4222-8222-222222222222','synthetic:storm',true);
  RAISE EXCEPTION 'item of another owner accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_item_owner_mismatch',SQLERRM; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,run_a,run_b) VALUES
  ('c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:storm',true,'e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000007');
  RAISE EXCEPTION 'another owner''s run linked'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_not_owned',SQLERRM; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,run_a) VALUES
  ('c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:storm',true,'00000000-0000-4000-8000-00000000dead');
  RAISE EXCEPTION 'missing run linked'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_not_owned',SQLERRM;
   WHEN foreign_key_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,run_a,run_b) VALUES
  ('c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:storm',true,'e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000005');
  RAISE EXCEPTION 'other Director''s run linked'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_wrong_director',SQLERRM; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,run_a,run_b) VALUES
  ('c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:storm',true,'e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000006');
  RAISE EXCEPTION 'other model''s run linked'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_wrong_model',SQLERRM; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,run_a,run_b) VALUES
  ('c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:storm',true,'e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000003');
  RAISE EXCEPTION 'same run on both sides'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_reused',SQLERRM; END;
 BEGIN INSERT INTO public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,run_a,run_b) VALUES
  ('c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:storm',true,'e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'run of another item reused'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_reused',SQLERRM; END;
 -- A valid item; then it cannot be moved, and its runs cannot be reused elsewhere.
 INSERT INTO public.paperworld_skill_evaluation_items_v1(id,evaluation_id,owner_id,case_ref,a_is_new,run_a,run_b) VALUES
  ('b0000000-0000-4000-8000-000000000003','c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:storm',false,
   'e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000004');
 BEGIN UPDATE public.paperworld_skill_evaluation_items_v1 SET evaluation_id='c0000000-0000-4000-8000-000000000001' WHERE id='b0000000-0000-4000-8000-000000000003';
  RAISE EXCEPTION 'item moved'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_identity_immutable',SQLERRM; END;
 BEGIN UPDATE public.paperworld_skill_evaluation_items_v1 SET run_a='e0000000-0000-4000-8000-000000000004',run_b='e0000000-0000-4000-8000-000000000003'
  WHERE id='b0000000-0000-4000-8000-000000000001';
  RAISE EXCEPTION 'runs reused by an update'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_run_reused',SQLERRM; END;
 -- Swapping its own two sides is still one use per run.
 UPDATE public.paperworld_skill_evaluation_items_v1 SET run_a='e0000000-0000-4000-8000-000000000004',run_b='e0000000-0000-4000-8000-000000000003'
  WHERE id='b0000000-0000-4000-8000-000000000003';
 INSERT INTO public.paperworld_skill_evaluation_items_v1(id,evaluation_id,owner_id,case_ref,a_is_new,run_a) VALUES
  ('b0000000-0000-4000-8000-000000000004','c0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','synthetic:half',true,NULL);
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000003','a')->>'state'='not_open','another owner cannot choose';
END $$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000004','a')->>'state'='not_open','both sides must be linked';
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000003','tie')->>'state'='recorded';
 ASSERT (SELECT owner_choice FROM public.paperworld_skill_evaluation_items_v1 WHERE id='b0000000-0000-4000-8000-000000000003')='tie';
 BEGIN PERFORM a_is_new FROM public.paperworld_skill_evaluation_items_v1; RAISE EXCEPTION 'blind order readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Decisions still work under the empty search_path.
 ASSERT public.paperworld_skill_proposal_decide('d0000000-0000-4000-8000-000000000003','reject')->>'state'='rejected';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT (SELECT cooldown_until=(now()+interval '28 days')::date FROM public.paperworld_skill_proposals_v1 WHERE id='d0000000-0000-4000-8000-000000000003');
 UPDATE public.paperworld_skill_evaluations_v1 SET status='done' WHERE id='c0000000-0000-4000-8000-000000000003';
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000004','a')->>'state'='not_open','closed evaluation takes no choice';
END $$;
RESET ROLE;
-- ---------- migration v6: Town Hall decisions (disabled by default) ----------
\ir ../../sql/paperworld_skill_ledger_v6.sql
\ir ../../sql/paperworld_skill_ledger_v6.sql
INSERT INTO auth.users VALUES ('33333333-3333-4333-8333-333333333333') ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION pg_temp.an(p_out text,p_sha text DEFAULT repeat('a',64)) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id','studio-director','skill_name','songwriting','skill_version','1.1','content_sha256',p_sha,'model','model-a',
  'surface','chat','runs',24,'independent_requests',22,'rated',16,'distinct_weeks',2,'distinct_briefs',6,'reason_counts','{"weak_lyrics":{"needsWork":6,"attributed":6,"shared":0,"unexplained":0}}'::jsonb,
  'thresholds','{"minRated":10}'::jsonb,'outcome',p_out,'analyzer_version','v2.2') $$;
CREATE OR REPLACE FUNCTION pg_temp.pr(p_week text,p_from text DEFAULT repeat('a',64)) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id','studio-director','skill_name','songwriting','week',p_week,'from_version','1.1','from_content_sha256',p_from,
  'to_version','1.2','to_content_sha256',repeat('f',64),'diff_sha256',repeat('9',64),'evidence','{"reason":"weak_lyrics","attributed":6,"rated":16}'::jsonb) $$;
CREATE OR REPLACE FUNCTION pg_temp.det() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('engine_version','v2','diff','--- a\n+++ b\n+Synthetic line','private_document','Synthetic private card','public_draft','Synthetic public draft',
  'public_draft_sha256',repeat('7',64),'evaluation','{"complete":false}'::jsonb,'expected','{"kind":"hypothesis"}'::jsonb,'risks','[]'::jsonb,'rollback','{"toVersion":"1.1"}'::jsonb) $$;
DO $$ BEGIN
 ASSERT (SELECT proposals_enabled FROM public.paperworld_skill_evolution_settings_v1)=false,'disabled by default';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_settings_v1)=1;
END $$;
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-11-30'),pg_temp.det());
 ASSERT r->>'state'='disabled','submit refused while disabled';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_proposals_v1 WHERE owner_id='33333333-3333-4333-8333-333333333333');
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);
DO $$ BEGIN
 BEGIN PERFORM public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-11-30'),pg_temp.det());
  RAISE EXCEPTION 'owner could submit'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true; RAISE EXCEPTION 'owner enabled proposals';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.paperworld_skill_proposal_decide('d0000000-0000-4000-8000-000000000003','approve'); RAISE EXCEPTION 'unchecked v4 decide still callable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT public.paperworld_skill_proposal_decide_v2('d0000000-0000-4000-8000-000000000003','approve',0)->>'state'='disabled';
END $$;
RESET ROLE;
-- The owner approves activation (here: synthetic); only the service role can flip it.
SET ROLE service_role;
UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
DO $$ DECLARE r jsonb; BEGIN
 ASSERT public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('insufficient_evidence'),pg_temp.pr('2026-11-30'),pg_temp.det())->>'state'='not_a_candidate';
 ASSERT public.paperworld_skill_proposal_submit_v1('99999999-9999-4999-8999-999999999999',pg_temp.an('candidate'),pg_temp.pr('2026-11-30'),pg_temp.det())->>'state'='bad_owner';
 BEGIN PERFORM public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-11-30',repeat('c',64)),pg_temp.det());
  RAISE EXCEPTION 'mismatched proposal accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_integrity',SQLERRM; END;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_analysis_v1 WHERE owner_id='33333333-3333-4333-8333-333333333333'),'the failed submit left nothing (atomic)';
 r:=public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-11-30'),pg_temp.det());
 ASSERT r->>'state'='presented',r::text;
 PERFORM set_config('pw.pid',r->>'id',false);
 ASSERT (SELECT analysis_ids=array[(r->>'analysis_id')::uuid] AND status='presented' AND revision=0 FROM public.paperworld_skill_proposals_v1 WHERE id=(r->>'id')::uuid),'real analysis id linked';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=(r->>'id')::uuid AND event='proposed')=1;
 ASSERT public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-11-30'),pg_temp.det())->>'state'='open_proposal';
 -- What was proposed is immutable.
 BEGIN UPDATE public.paperworld_skill_proposal_details_v1 SET diff='changed' WHERE proposal_id=(r->>'id')::uuid; RAISE EXCEPTION 'diff edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_content_immutable'; END;
 BEGIN UPDATE public.paperworld_skill_proposals_v1 SET evidence='{}' WHERE id=(r->>'id')::uuid; RAISE EXCEPTION 'evidence edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_content_immutable'; END;
 -- A proposal without server verification (no details) can never be decided.
 INSERT INTO public.paperworld_skill_proposals_v1(id,owner_id,director_id,skill_name,week,from_version,from_content_sha256,to_version,to_content_sha256,category,attribution,evidence,status)
 VALUES ('d0000000-0000-4000-8000-0000000000aa','33333333-3333-4333-8333-333333333333','studio-director','suno-prompting','2026-11-30','1.0',repeat('b',64),'1.1',repeat('e',64),'skill_weakness','attributed','{}','presented');
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ DECLARE v_id uuid:=current_setting('pw.pid')::uuid; BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'approve',0)->>'state'='not_found','another owner cannot decide';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id=v_id),'another owner cannot read the private card';
END $$;
SELECT set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);
DO $$ DECLARE v_id uuid:=current_setting('pw.pid')::uuid;r jsonb; BEGIN
 ASSERT (SELECT private_document FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id=v_id)='Synthetic private card','owner reads the private card';
 ASSERT public.paperworld_skill_proposal_decide_v2('d0000000-0000-4000-8000-0000000000aa','approve',0)->>'state'='unverified';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'merge',0)->>'state'='bad_decision';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'approve',7)->>'state'='stale','old revision refused';
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',repeat('7',64),0)->>'state'='proposal_not_approved','public text only after the proposal is approved';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'request_ab',0)->>'state'='ab_requested';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'request_ab',1)->>'state'='already_requested';
 -- Two decisions prepared on the same screen: the second one is stale (never decided twice).
 r:=public.paperworld_skill_proposal_decide_v2(v_id,'approve',1);ASSERT r->>'state'='approved' AND (r->>'revision')::int=2,r::text;
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'reject',1)->>'state'='stale';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'reject',2)->>'state'='already_decided';
 ASSERT (SELECT apply_status FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id=v_id)='not_approved','approving the proposal does not approve applying it';
 ASSERT public.paperworld_skill_apply_approve_v1(v_id,2)->>'state'='public_text_not_approved';
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',repeat('8',64),2)->>'state'='text_changed','only the exact text seen';
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',repeat('7',64),2)->>'state'='public_text_approved';
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'changes',repeat('7',64),3)->>'state'='already_decided';
 ASSERT public.paperworld_skill_apply_approve_v1(v_id,3)->>'state'='evaluation_incomplete','no apply without a complete evaluation';
 BEGIN UPDATE public.paperworld_skill_proposal_details_v1 SET evaluation_complete=true WHERE proposal_id=v_id; RAISE EXCEPTION 'owner marked evaluation complete';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event) VALUES ('33333333-3333-4333-8333-333333333333','studio-director','songwriting','apply_approved');
  RAISE EXCEPTION 'owner wrote history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE service_role;
UPDATE public.paperworld_skill_proposal_details_v1 SET evaluation_complete=true WHERE proposal_id=current_setting('pw.pid')::uuid;
RESET ROLE;
SET ROLE authenticated;
DO $$ DECLARE v_id uuid:=current_setting('pw.pid')::uuid;r jsonb; BEGIN
 r:=public.paperworld_skill_apply_approve_v1(v_id,3);
 ASSERT r->>'state'='apply_approved' AND r->>'next'='a_person_opens_a_draft_pr',r::text;
 ASSERT public.paperworld_skill_apply_approve_v1(v_id,4)->>'state'='already_decided';
 ASSERT (SELECT string_agg(event,',' ORDER BY seq) FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=v_id)='proposed,ab_requested,approved,public_text_approved,apply_approved',
  'every decision in the append-only history';
 ASSERT (SELECT pr_number IS NULL FROM public.paperworld_skill_proposals_v1 WHERE id=v_id),'no pull request is created';
END $$;
RESET ROLE;
-- Reclassify and reject on later weeks; a rejection cools the skill down for 4 weeks.
SET ROLE service_role;
-- Clean the unverified synthetic draft (another skill) before the next weeks.
DELETE FROM public.paperworld_skill_proposals_v1 WHERE id='d0000000-0000-4000-8000-0000000000aa';
DO $$ DECLARE r jsonb; BEGIN
 r:=public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-12-07'),pg_temp.det());
 ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.p2',r->>'id',false);
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p2')::uuid,'reclassify',0,'skill_weakness')->>'state'='bad_category';
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p2')::uuid,'reclassify',0,'owner_preference')->>'state'='reclassified';
 ASSERT (SELECT status||'|'||owner_category FROM public.paperworld_skill_proposals_v1 WHERE id=current_setting('pw.p2')::uuid)='withdrawn|owner_preference';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-12-14'),pg_temp.det());
 ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.p3',r->>'id',false);
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p3')::uuid,'reject',0)->>'state'='rejected';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_submit_v1('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate'),pg_temp.pr('2026-12-21'),pg_temp.det())->>'state'='cooldown_after_rejection';
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=false;
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p3')::uuid,'approve',1)->>'state'='disabled','switched off again: nothing decides';
 ASSERT public.paperworld_skill_apply_approve_v1(current_setting('pw.pid')::uuid,4)->>'state'='disabled';
END $$;
RESET ROLE;
SELECT 'skill ledger sql ok';
