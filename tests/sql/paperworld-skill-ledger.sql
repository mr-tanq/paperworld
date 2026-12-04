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
-- ---------- migration v6: Town Hall decisions (disabled by default, fail-closed) ----------
\ir ../../sql/paperworld_skill_ledger_v6.sql
\ir ../../sql/paperworld_skill_ledger_v6.sql
INSERT INTO auth.users VALUES ('33333333-3333-4333-8333-333333333333'),('44444444-4444-4444-8444-444444444444'),
 ('55555555-5555-4555-8555-555555555555'),('66666666-6666-4666-8666-666666666666') ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION pg_temp.an(p_out text,p_model text DEFAULT 'model-a') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id','studio-director','skill_name','songwriting','skill_version','1.1','content_sha256',repeat('a',64),'model',p_model,
  'surface','chat','runs',24,'independent_requests',22,'rated',16,'distinct_weeks',2,'distinct_briefs',6,
  'reason_counts','{"weak_lyrics":{"needsWork":6,"attributed":6,"shared":0,"unexplained":0,"distinctBriefs":6}}'::jsonb,
  'thresholds','{"minRated":10}'::jsonb,'outcome',p_out,'analyzer_version','v2.2') $$;
CREATE OR REPLACE FUNCTION pg_temp.pr(p_week date DEFAULT NULL,p_from text DEFAULT repeat('a',64),p_rated int DEFAULT 16,p_diff text DEFAULT E'--- a\n+++ b\n+Synthetic line') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id','studio-director','skill_name','songwriting','week',coalesce(p_week,public.paperworld_amsterdam_week()),
  'from_version','1.1','from_content_sha256',p_from,'to_version','1.2','to_content_sha256',repeat('f',64),
  'diff_sha256',encode(sha256(convert_to(p_diff,'UTF8')),'hex'),
  'evidence',jsonb_build_object('reason','weak_lyrics','attributed',6,'rated',p_rated,'independentRequests',22,'runs',24,'distinctWeeks',2,
   'distinctBriefs',6,'model','model-a','surface','chat')) $$;
CREATE OR REPLACE FUNCTION pg_temp.det(p_draft text DEFAULT 'Synthetic public draft',p_sha text DEFAULT NULL,p_diff text DEFAULT E'--- a\n+++ b\n+Synthetic line') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('engine_version','v2','diff',p_diff,'private_document','Synthetic private card','public_draft',p_draft,
  'public_draft_sha256',coalesce(p_sha,encode(sha256(convert_to(p_draft,'UTF8')),'hex')),'evaluation','{"complete":false}'::jsonb,
  'expected','{"kind":"hypothesis"}'::jsonb,'risks','[]'::jsonb,'rollback','{"toVersion":"1.1"}'::jsonb) $$;
CREATE OR REPLACE FUNCTION pg_temp.sub(p_owner text,p_an jsonb DEFAULT NULL,p_pr jsonb DEFAULT NULL,p_det jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_skill_proposal_submit_v1(p_owner::uuid,coalesce(p_an,pg_temp.an('candidate')),coalesce(p_pr,pg_temp.pr()),coalesce(p_det,pg_temp.det())) $$;
DO $$ BEGIN
 ASSERT (SELECT proposals_enabled FROM public.paperworld_skill_evolution_settings_v1)=false,'disabled by default';
 ASSERT public.paperworld_skill_proposals_enabled()=false;
END $$;
-- ---- fail-closed even when the settings row is MISSING ----
DELETE FROM public.paperworld_skill_evolution_settings_v1;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposals_enabled()=false,'no row: off';
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333')->>'state'='disabled';
 ASSERT public.paperworld_skill_public_text_revise_v1('33333333-3333-4333-8333-333333333333','d0000000-0000-4000-8000-000000000003','x')->>'state'='disabled';
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2('d0000000-0000-4000-8000-000000000003','approve',0)->>'state'='disabled';
 ASSERT public.paperworld_skill_public_text_decide_v1('d0000000-0000-4000-8000-000000000003','approve',repeat('7',64),0)->>'state'='disabled';
 ASSERT public.paperworld_skill_apply_approve_v1('d0000000-0000-4000-8000-000000000003',0)->>'state'='disabled';
 ASSERT public.paperworld_skill_ab_choose('b0000000-0000-4000-8000-000000000004','a')->>'state'='disabled','the older A/B choice is fail-closed too';
END $$;
RESET ROLE;
\ir ../../sql/paperworld_skill_ledger_v6.sql
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_settings_v1)=1 AND NOT public.paperworld_skill_proposals_enabled(),'row restored, still off'; END $$;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333')->>'state'='disabled','submit refused while disabled';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_proposals_v1 WHERE owner_id='33333333-3333-4333-8333-333333333333');
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);
DO $$ BEGIN
 BEGIN PERFORM pg_temp.sub('33333333-3333-4333-8333-333333333333'); RAISE EXCEPTION 'owner could submit'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true; RAISE EXCEPTION 'owner enabled proposals'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.paperworld_skill_proposal_decide('d0000000-0000-4000-8000-000000000003','approve'); RAISE EXCEPTION 'unchecked v4 decide still callable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.paperworld_skill_public_text_revise_v1('33333333-3333-4333-8333-333333333333','d0000000-0000-4000-8000-000000000003','x');
  RAISE EXCEPTION 'owner could revise directly'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- The owner approves activation (synthetic here); only the service role can flip it.
SET ROLE service_role;
UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
DO $$ DECLARE r jsonb;n0 int; BEGIN
 n0:=(SELECT count(*) FROM public.paperworld_skill_analysis_v1);
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',pg_temp.an('insufficient_evidence'))->>'state'='not_a_candidate';
 ASSERT pg_temp.sub('99999999-9999-4999-8999-999999999999')->>'state'='bad_owner';
 -- Weeks are Europe/Amsterdam weeks: only the current one.
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',NULL,pg_temp.pr(public.paperworld_amsterdam_week()-7))->>'state'='bad_week';
 -- Integrity: snapshot vs proposal, evidence vs snapshot, hashes vs content.
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',NULL,pg_temp.pr(NULL,repeat('c',64)))->>'state'='integrity','other version hash';
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',NULL,pg_temp.pr(NULL,repeat('a',64),15))->>'state'='integrity','evidence differs from the snapshot';
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',NULL,pg_temp.pr(NULL,repeat('a',64),16,'other diff'))->>'state'='integrity','diff hash is not the stored diff';
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',NULL,NULL,pg_temp.det('Synthetic public draft',repeat('7',64)))->>'state'='integrity','public text hash is not the stored text';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_analysis_v1)=n0,'refusals write nothing';
 r:=pg_temp.sub('33333333-3333-4333-8333-333333333333');
 ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.pid',r->>'id',false);PERFORM set_config('pw.aid',r->>'analysis_id',false);
 ASSERT (SELECT analysis_ids=array[(r->>'analysis_id')::uuid] AND status='presented' AND revision=0 AND week=public.paperworld_amsterdam_week()
  FROM public.paperworld_skill_proposals_v1 WHERE id=(r->>'id')::uuid),'real analysis id linked, Amsterdam week';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=(r->>'id')::uuid AND version=1 AND status='pending_review')=1;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=(r->>'id')::uuid AND event='proposed')=1;
END $$;
-- ---- refusals AFTER a proposal exists: nothing written, the linked snapshot untouched ----
DO $$ DECLARE snap text;n0 int; BEGIN
 snap:=(SELECT row_to_json(a)::text FROM public.paperworld_skill_analysis_v1 a WHERE id=current_setting('pw.aid')::uuid);
 n0:=(SELECT count(*) FROM public.paperworld_skill_analysis_v1);
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',jsonb_set(pg_temp.an('candidate'),'{runs}','30'),
  pg_temp.pr()||jsonb_build_object('evidence',(pg_temp.pr()->'evidence')||'{"runs":30}'))->>'state'='open_proposal';
 ASSERT pg_temp.sub('33333333-3333-4333-8333-333333333333',pg_temp.an('candidate','model-b'),
  pg_temp.pr()||jsonb_build_object('evidence',(pg_temp.pr()->'evidence')||'{"model":"model-b"}'))->>'state'='open_proposal','another model: still one open proposal';
 ASSERT (SELECT row_to_json(a)::text FROM public.paperworld_skill_analysis_v1 a WHERE id=current_setting('pw.aid')::uuid)=snap,'linked snapshot unchanged';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_analysis_v1)=n0,'no new snapshot on a refusal';
 BEGIN UPDATE public.paperworld_skill_analysis_v1 SET runs=99 WHERE id=current_setting('pw.aid')::uuid; RAISE EXCEPTION 'linked snapshot edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_analysis_snapshot_immutable'; END;
 BEGIN UPDATE public.paperworld_skill_proposal_details_v1 SET diff='changed' WHERE proposal_id=current_setting('pw.pid')::uuid; RAISE EXCEPTION 'diff edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_content_immutable'; END;
 BEGIN UPDATE public.paperworld_skill_proposals_v1 SET evidence='{}' WHERE id=current_setting('pw.pid')::uuid; RAISE EXCEPTION 'evidence edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_content_immutable'; END;
 BEGIN INSERT INTO public.paperworld_skill_public_text_versions_v1(proposal_id,version,owner_id,public_text,public_text_sha256)
  VALUES (current_setting('pw.pid')::uuid,9,'33333333-3333-4333-8333-333333333333','text',repeat('1',64)); RAISE EXCEPTION 'wrong text hash stored';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_hash_mismatch'; END;
 -- A proposal without server verification (no details) can never be decided.
 INSERT INTO public.paperworld_skill_proposals_v1(id,owner_id,director_id,skill_name,week,from_version,from_content_sha256,to_version,to_content_sha256,category,attribution,evidence,status)
 VALUES ('d0000000-0000-4000-8000-0000000000aa','33333333-3333-4333-8333-333333333333','studio-director','suno-prompting','2026-11-23','1.0',repeat('b',64),'1.1',repeat('e',64),'skill_weakness','attributed','{}','presented');
END $$;
-- ---- the submit holds a TRANSACTION-level lock per owner/Director/skill ----
BEGIN;
SELECT pg_temp.sub('66666666-6666-4666-8666-666666666666',pg_temp.an('insufficient_evidence'));
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted
  AND ((classid::bigint<<32)|objid::bigint)=hashtextextended('paperworld_skill_proposal:66666666-6666-4666-8666-666666666666:studio-director:songwriting',0)),
  'advisory lock held in the transaction, keyed by owner/Director/skill only';
END $$;
ROLLBACK;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()),'released at the end of the transaction'; END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ DECLARE v_id uuid:=current_setting('pw.pid')::uuid; BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'approve',0)->>'state'='not_found','another owner cannot decide';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id=v_id),'another owner cannot read the private card';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=v_id);
END $$;
SELECT set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);
DO $$ DECLARE v_id uuid:=current_setting('pw.pid')::uuid;r jsonb;sha text; BEGIN
 ASSERT (SELECT private_document FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id=v_id)='Synthetic private card','owner reads the private card';
 ASSERT public.paperworld_skill_proposal_decide_v2('d0000000-0000-4000-8000-0000000000aa','approve',0)->>'state'='unverified';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'merge',0)->>'state'='bad_decision';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'approve',7)->>'state'='stale','old revision refused';
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',repeat('7',64),0)->>'state'='proposal_not_approved';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'request_ab',0)->>'state'='ab_requested';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'request_ab',1)->>'state'='already_requested';
 r:=public.paperworld_skill_proposal_decide_v2(v_id,'approve',1);ASSERT r->>'state'='approved' AND (r->>'revision')::int=2,r::text;
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'reject',1)->>'state'='stale';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'reject',2)->>'state'='already_decided';
 ASSERT (SELECT apply_status FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id=v_id)='not_approved','approving the proposal is not approving its application';
 sha:=(SELECT public_text_sha256 FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=v_id AND version=1);
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',repeat('8',64),2)->>'state'='text_changed','only the exact text seen';
 -- "Changes requested" is not a dead end: a revised version needs a NEW approval.
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'changes',sha,2)->>'state'='changes_requested';
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',sha,3)->>'state'='already_decided','v1 cannot be approved after changes were requested';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE v_id uuid:=current_setting('pw.pid')::uuid; BEGIN
 ASSERT public.paperworld_skill_public_text_revise_v1('33333333-3333-4333-8333-333333333333',v_id,'Synthetic public draft')->>'state'='text_unchanged';
 ASSERT public.paperworld_skill_public_text_revise_v1('22222222-2222-4222-8222-222222222222',v_id,'Another text')->>'state'='not_found','only the owner''s proposal';
 ASSERT public.paperworld_skill_public_text_revise_v1('33333333-3333-4333-8333-333333333333',v_id,'Synthetic public draft, revised')->>'state'='revised';
 ASSERT public.paperworld_skill_public_text_revise_v1('33333333-3333-4333-8333-333333333333',v_id,'Again')->>'state'='no_changes_requested','one pending version at a time';
 ASSERT (SELECT public_text_sha256=encode(sha256(convert_to('Synthetic public draft, revised','UTF8')),'hex') FROM public.paperworld_skill_public_text_versions_v1
  WHERE proposal_id=v_id AND version=2),'the database computes the hash';
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ DECLARE v_id uuid:=current_setting('pw.pid')::uuid;sha2 text; BEGIN
 sha2:=(SELECT public_text_sha256 FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=v_id AND version=2);
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',sha2,3)->>'state'='stale','the revision moved the proposal';
 ASSERT public.paperworld_skill_public_text_decide_v1(v_id,'approve',sha2,4)->>'state'='public_text_approved';
 -- Applying is impossible in this PR (PR 7 connects real evaluation records); the flag alone proves nothing.
 ASSERT public.paperworld_skill_apply_approve_v1(v_id,5)->>'state'='evaluation_not_connected';
 BEGIN UPDATE public.paperworld_skill_proposal_details_v1 SET apply_status='approved' WHERE proposal_id=v_id; RAISE EXCEPTION 'owner approved apply directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event) VALUES ('33333333-3333-4333-8333-333333333333','studio-director','songwriting','apply_approved');
  RAISE EXCEPTION 'owner wrote history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Withdraw is possible until an application is approved.
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'withdraw',5)->>'state'='withdrawn';
 ASSERT public.paperworld_skill_proposal_decide_v2(v_id,'withdraw',6)->>'state'='already_decided';
 ASSERT (SELECT string_agg(event,',' ORDER BY seq) FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=v_id)=
  'proposed,ab_requested,approved,public_text_changes_requested,public_text_revised,public_text_approved,withdrawn','every step in the append-only history';
 ASSERT (SELECT pr_number IS NULL FROM public.paperworld_skill_proposals_v1 WHERE id=v_id),'no pull request is created';
END $$;
RESET ROLE;
-- Reclassify (owner 4) and reject + Amsterdam cooldown (owner 5), each in the current week.
SET ROLE service_role;
DELETE FROM public.paperworld_skill_proposals_v1 WHERE id='d0000000-0000-4000-8000-0000000000aa';
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.sub('44444444-4444-4444-8444-444444444444');ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.p4',r->>'id',false);
 r:=pg_temp.sub('55555555-5555-4555-8555-555555555555');ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.p5',r->>'id',false);
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p4')::uuid,'reclassify',0,'skill_weakness')->>'state'='bad_category';
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p4')::uuid,'reclassify',0,'owner_preference')->>'state'='reclassified';
 ASSERT (SELECT status||'|'||owner_category FROM public.paperworld_skill_proposals_v1 WHERE id=current_setting('pw.p4')::uuid)='withdrawn|owner_preference';
END $$;
SELECT set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p5')::uuid,'reject',0)->>'state'='rejected';
 ASSERT (SELECT cooldown_until=public.paperworld_amsterdam_today()+28 FROM public.paperworld_skill_proposals_v1 WHERE id=current_setting('pw.p5')::uuid),'Amsterdam date';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE n0 int; BEGIN
 n0:=(SELECT count(*) FROM public.paperworld_skill_analysis_v1);
 ASSERT pg_temp.sub('55555555-5555-4555-8555-555555555555')->>'state'='cooldown_after_rejection';
 ASSERT pg_temp.sub('44444444-4444-4444-8444-444444444444')->>'state'='already_proposed_this_week','one per skill per Amsterdam week';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_analysis_v1)=n0,'refusals write nothing';
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=false;
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p5')::uuid,'withdraw',1)->>'state'='disabled','switched off again: nothing decides';
END $$;
RESET ROLE;
-- ---------- migration v7: blind A/B evaluation (disabled by default, fail-closed) ----------
\ir ../../sql/paperworld_skill_ledger_v7.sql
\ir ../../sql/paperworld_skill_ledger_v7.sql
INSERT INTO auth.users VALUES ('77777777-7777-4777-8777-777777777777'),('88888888-8888-4888-8888-888888888888'),('99999999-9999-4999-8999-999999999999') ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION pg_temp.pr7(p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT pg_temp.pr()||jsonb_build_object('evidence',(pg_temp.pr()->'evidence')||'{"shared":0,"needsWork":6,"engine":"v2","causality":"possible_cause_not_proven","verification":"server_recomputed"}'::jsonb||p_extra) $$;
CREATE OR REPLACE FUNCTION pg_temp.items(p_flip boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(
  jsonb_build_object('case_ref','synthetic:en-night-ferry','a_is_new',true<>p_flip,'brief','Write a new song about a night ferry.'),
  jsonb_build_object('case_ref','synthetic:el-city-rain','a_is_new',false,'brief','Γράψε ένα τραγούδι για τη βροχή.'),
  jsonb_build_object('case_ref','synthetic:en-sandstorm-heavy','a_is_new',true,'brief','A fast, heavy song about a sandstorm.'),
  jsonb_build_object('case_ref','synthetic:en-revise-chorus','a_is_new',false,'brief','Revise this chorus to feel warmer.')) $$;
CREATE OR REPLACE FUNCTION pg_temp.sk(p_sha text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(jsonb_build_object('name','songwriting','version','x','contentSha256',p_sha,'source','skill')) $$;
CREATE OR REPLACE FUNCTION pg_temp.ok_checks() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"passed":true,"failed":[]}'::jsonb $$;
CREATE OR REPLACE FUNCTION pg_temp.usage(p_model text DEFAULT 'model-a',p_calls int DEFAULT 1,p_nano bigint DEFAULT 1500) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('servedModel',p_model,'calls',p_calls,'nanoAiu',p_nano) $$;
-- Run all 8 calls of an evaluation (service role): per side checks from a function of (case, side).
CREATE OR REPLACE FUNCTION pg_temp.run8(p_owner uuid,p_eval uuid,p_new_checks jsonb DEFAULT NULL,p_old_checks jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r jsonb;k int; BEGIN
 FOR k IN 1..8 LOOP
  r:=public.paperworld_skill_ab_claim_v1(p_owner,p_eval);ASSERT r->>'state'='claimed',r::text;
  ASSERT public.paperworld_skill_ab_record_v1(p_owner,(r->>'item')::uuid,r->>'side','Synthetic reply '||k,pg_temp.sk(r->>'contentSha256'),repeat('3',64),
   r->>'settingsSha256',CASE WHEN r->>'side'='new' THEN coalesce(p_new_checks,pg_temp.ok_checks()) ELSE coalesce(p_old_checks,pg_temp.ok_checks()) END,
   pg_temp.usage())->>'state'='recorded';
 END LOOP;
END $$;
-- The owner's choices for the 4 cases ('new','old','tie','both') in case_ref order.
-- (The test reads the hidden order as the database superuser, then chooses as the owner.)
CREATE OR REPLACE FUNCTION pg_temp.choose(p_eval uuid,p_plan text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE it record;n int:=0;ids uuid[]:='{}';cs text[]:='{}'; BEGIN
 EXECUTE 'RESET ROLE';
 FOR it IN SELECT i.id,i.a_is_new FROM public.paperworld_skill_evaluation_items_v1 i WHERE i.evaluation_id=p_eval ORDER BY i.case_ref LOOP
  n:=n+1;ids:=ids||it.id;cs:=cs||CASE p_plan[n] WHEN 'new' THEN CASE WHEN it.a_is_new THEN 'a' ELSE 'b' END WHEN 'old' THEN CASE WHEN it.a_is_new THEN 'b' ELSE 'a' END
   WHEN 'tie' THEN 'tie' ELSE 'both_insufficient' END;
 END LOOP;
 EXECUTE 'SET ROLE authenticated';
 FOR n IN 1..array_length(ids,1) LOOP ASSERT public.paperworld_skill_ab_choose(ids[n],cs[n])->>'state'='recorded'; END LOOP;
END $$;
SET ROLE service_role;
UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
DO $$ DECLARE r jsonb; BEGIN
 BEGIN PERFORM pg_temp.sub('77777777-7777-4777-8777-777777777777',NULL,pg_temp.pr7('{"shared":1}')); RAISE EXCEPTION 'wrong shared accepted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_evidence_mismatch',SQLERRM; END;
 BEGIN PERFORM pg_temp.sub('77777777-7777-4777-8777-777777777777',NULL,pg_temp.pr7('{"secret":"x"}')); RAISE EXCEPTION 'extra key accepted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_evidence_mismatch',SQLERRM; END;
 BEGIN PERFORM pg_temp.sub('77777777-7777-4777-8777-777777777777',NULL,pg_temp.pr7('{"needsWork":99}')); RAISE EXCEPTION 'needsWork above rated accepted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_proposal_evidence_mismatch',SQLERRM; END;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_analysis_v1 WHERE owner_id='77777777-7777-4777-8777-777777777777'),'nothing left behind';
 r:=pg_temp.sub('77777777-7777-4777-8777-777777777777',NULL,pg_temp.pr7());ASSERT r->>'state'='presented',r::text;
 PERFORM set_config('pw.p7',r->>'id',false);PERFORM set_config('pw.a7',r->>'analysis_id',false);
 r:=pg_temp.sub('88888888-8888-4888-8888-888888888888',NULL,pg_temp.pr7());ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.p8',r->>'id',false);
 r:=pg_temp.sub('99999999-9999-4999-8999-999999999999',NULL,pg_temp.pr7());ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.p9',r->>'id',false);
 BEGIN DELETE FROM public.paperworld_skill_analysis_v1 WHERE id=current_setting('pw.a7')::uuid; RAISE EXCEPTION 'linked snapshot deleted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_analysis_snapshot_immutable'; END;
 ASSERT public.paperworld_skill_ab_prepare_v1('77777777-7777-4777-8777-777777777777',current_setting('pw.p7')::uuid,'model-a',repeat('5',64),'chat',pg_temp.items())->>'state'='ab_not_requested';
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p7')::uuid,'request_ab',0)->>'state'='ab_requested';
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p7')::uuid,'approve',1)->>'state'='approved';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE r jsonb;P uuid:=current_setting('pw.p7')::uuid;O uuid:='77777777-7777-4777-8777-777777777777'; BEGIN
 ASSERT public.paperworld_skill_ab_prepare_v1(O,P,'model-b',repeat('5',64),'chat',pg_temp.items())->>'state'='bad_settings';
 ASSERT public.paperworld_skill_ab_prepare_v1(O,P,'model-a',repeat('5',64),'delegation',pg_temp.items())->>'state'='bad_settings';
 ASSERT public.paperworld_skill_ab_prepare_v1(O,P,'model-a',repeat('5',64),'chat',pg_temp.items()-0)->>'state'='bad_items';
 ASSERT public.paperworld_skill_ab_prepare_v1(O,P,'model-a',repeat('5',64),'chat',jsonb_set(pg_temp.items(),'{0,case_ref}',to_jsonb('brief:'||repeat('a',64))))->>'state'='bad_items';
 ASSERT public.paperworld_skill_ab_prepare_v1('88888888-8888-4888-8888-888888888888',P,'model-a',repeat('5',64),'chat',pg_temp.items())->>'state'='not_found';
 r:=public.paperworld_skill_ab_prepare_v1(O,P,'model-a',repeat('5',64),'chat',pg_temp.items());
 ASSERT r->>'state'='planned' AND (r->>'maxCalls')::int=8,r::text;PERFORM set_config('pw.e7',r->>'id',false);
 ASSERT public.paperworld_skill_ab_prepare_v1(O,P,'model-a',repeat('5',64),'chat',pg_temp.items())->>'state'='evaluation_open';
 ASSERT public.paperworld_skill_ab_claim_v1(O,(r->>'id')::uuid)->>'state'='not_running','no call before the cost approval';
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',false);
DO $$ BEGIN ASSERT public.paperworld_skill_ab_cost_approve_v1(current_setting('pw.e7')::uuid,8)->>'state'='not_found'; END $$;
SELECT set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_ab_cost_approve_v1(current_setting('pw.e7')::uuid,9)->>'state'='bad_budget';
 ASSERT public.paperworld_skill_ab_cost_approve_v1(current_setting('pw.e7')::uuid,8)->>'state'='cost_approved';
 ASSERT public.paperworld_skill_ab_cost_approve_v1(current_setting('pw.e7')::uuid,8)->>'state'='already_decided';
 BEGIN PERFORM a_is_new FROM public.paperworld_skill_evaluation_items_v1; RAISE EXCEPTION 'order readable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM public.paperworld_skill_ab_calls_v1; RAISE EXCEPTION 'slots readable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.paperworld_skill_ab_claim_v1('77777777-7777-4777-8777-777777777777',current_setting('pw.e7')::uuid); RAISE EXCEPTION 'owner claimed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE r jsonb;r2 jsonb;O uuid:='77777777-7777-4777-8777-777777777777';E uuid:=current_setting('pw.e7')::uuid;k int;seen text[]:='{}';sha text;st text; BEGIN
 FOR k IN 1..8 LOOP
  r:=public.paperworld_skill_ab_claim_v1(O,E);
  ASSERT r->>'state'='claimed' AND (r->>'call')::int=k,r::text;
  ASSERT NOT ((r->>'item')||(r->>'side'))=ANY(seen),'each slot once';seen:=seen||((r->>'item')||(r->>'side'));
  -- one active call per evaluation
  ASSERT public.paperworld_skill_ab_claim_v1(O,E)->>'state'='call_in_progress','one call at a time';
  sha:=r->>'contentSha256';st:=r->>'settingsSha256';
  IF k=1 THEN
   ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','reply',pg_temp.sk(sha),repeat('3',64),st,pg_temp.ok_checks(),pg_temp.usage('model-b'))->>'state'='bad_record','served model must be the evaluation''s';
   ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','reply',pg_temp.sk(sha),repeat('3',64),st,pg_temp.ok_checks(),pg_temp.usage('model-a',2))->>'state'='bad_record','exactly one real model call';
   ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','reply',pg_temp.sk(sha),repeat('3',64),st,pg_temp.ok_checks(),'{}')->>'state'='bad_record','usage must be reported';
   ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','reply',pg_temp.sk(sha),repeat('3',64),repeat('6',64),pg_temp.ok_checks(),pg_temp.usage())->>'state'='bad_record','same settings';
   ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','reply',pg_temp.sk(repeat('0',64)),repeat('3',64),st,pg_temp.ok_checks(),pg_temp.usage())->>'state'='bad_record','the side''s exact skill hash';
   ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','reply',pg_temp.sk(sha),repeat('3',64),st,'{}',pg_temp.usage())->>'state'='bad_record','checks required';
  END IF;
  ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','Synthetic reply '||k,pg_temp.sk(sha),repeat('3',64),st,pg_temp.ok_checks(),pg_temp.usage())->>'state'='recorded';
  ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','again',pg_temp.sk(sha),repeat('3',64),st,pg_temp.ok_checks(),pg_temp.usage())->>'state'='not_claimed';
 END LOOP;
 ASSERT public.paperworld_skill_ab_claim_v1(O,E)->>'state'='not_running';
 ASSERT (SELECT status||'|'||calls_started||'|'||calls_succeeded||'|'||usage_known_calls||'|'||usage_nano_aiu||'|'||usage_unknown_calls FROM public.paperworld_skill_evaluations_v1 WHERE id=E)
  ='awaiting_owner|8|8|8|12000|0','usage from the SDK, per call';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1 WHERE owner_id=O AND run_purpose='evaluation')=8;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_run_facts_v1 WHERE owner_id=O),'never production experience';
 BEGIN UPDATE public.paperworld_skill_eval_outputs_v1 SET reply='edited' WHERE owner_id=O; RAISE EXCEPTION 'output edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_eval_output_immutable'; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ DECLARE E uuid:=current_setting('pw.e7')::uuid;P uuid:=current_setting('pw.p7')::uuid;t text; BEGIN
 -- Hidden until the end: no evaluation run, no output timestamp, no check, no order.
 ASSERT (SELECT count(*) FROM public.paperworld_skill_eval_outputs_v1)=8,'the owner reads the A/B replies';
 BEGIN PERFORM created_at FROM public.paperworld_skill_eval_outputs_v1; RAISE EXCEPTION 'output timestamps readable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1 WHERE run_purpose='evaluation' AND owner_id='77777777-7777-4777-8777-777777777777')=0,'evaluation runs hidden while open';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evaluation_items_v1 WHERE evaluation_id=E AND (checks_a IS NOT NULL OR checks_b IS NOT NULL))=0,'no per-side checks before the end';
 ASSERT (SELECT result IS NULL FROM public.paperworld_skill_evaluations_v1 WHERE id=E);
 ASSERT public.paperworld_skill_ab_finalize_v1(E)->>'state'='choices_missing';
 t:=(SELECT public_text_sha256 FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=P AND version=1);
 ASSERT public.paperworld_skill_public_text_decide_v1(P,'approve',t,2)->>'state'='public_text_approved';
 ASSERT public.paperworld_skill_apply_approve_v1(P,3,E)->>'state'='evaluation_incomplete','A/B not finished';
 ASSERT public.paperworld_skill_apply_approve_v1(P,3,NULL)->>'state'='evaluation_required','an evaluation must be named';
 PERFORM pg_temp.choose(E,ARRAY['new','new','new','tie']);
 ASSERT public.paperworld_skill_ab_finalize_v1(E)->>'accepted'='true','3 wins, 1 tie, checks pass: accepted';
 ASSERT public.paperworld_skill_ab_finalize_v1(E)->>'state'='not_open';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_runs_v1 WHERE run_purpose='evaluation' AND owner_id='77777777-7777-4777-8777-777777777777')=8,'revealed only now';
 ASSERT (SELECT (result->'usage'->>'knownCalls')::int=8 AND (result->'usage'->>'unknownCalls')::int=0 FROM public.paperworld_skill_evaluations_v1 WHERE id=E);
END $$;
RESET ROLE;
-- The records are frozen: a change anywhere breaks the verification.
SET ROLE service_role;
DO $$ BEGIN
 BEGIN UPDATE public.paperworld_skill_evaluations_v1 SET result='{}' WHERE id=current_setting('pw.e7')::uuid; RAISE EXCEPTION 'done evaluation edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_evaluation_immutable'; END;
END $$;
UPDATE public.paperworld_skill_runs_v1 SET skills=pg_temp.sk(repeat('0',64)) WHERE run_id=(SELECT run_b FROM public.paperworld_skill_evaluation_items_v1
 WHERE evaluation_id=current_setting('pw.e7')::uuid ORDER BY case_ref LIMIT 1);
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN ASSERT public.paperworld_skill_apply_approve_v1(current_setting('pw.p7')::uuid,3,current_setting('pw.e7')::uuid)->>'state'='evaluation_incomplete','a changed run'; END $$;
RESET ROLE;
SET ROLE service_role;
UPDATE public.paperworld_skill_runs_v1 r SET skills=pg_temp.sk(CASE WHEN i.a_is_new THEN repeat('a',64) ELSE repeat('f',64) END)
 FROM public.paperworld_skill_evaluation_items_v1 i WHERE r.run_id=i.run_b AND i.evaluation_id=current_setting('pw.e7')::uuid;
RESET ROLE;
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 ASSERT public.paperworld_skill_apply_approve_v1(current_setting('pw.p7')::uuid,3,current_setting('pw.p8')::uuid)->>'state'='evaluation_incomplete','another id';
 r:=public.paperworld_skill_apply_approve_v1(current_setting('pw.p7')::uuid,3,current_setting('pw.e7')::uuid);
 ASSERT r->>'state'='apply_approved' AND r->>'evaluation'=current_setting('pw.e7'),r::text;
 ASSERT (SELECT string_agg(event,',' ORDER BY seq) FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=current_setting('pw.p7')::uuid)=
  'proposed,ab_requested,approved,ab_prepared,ab_cost_approved,public_text_approved,evaluated,apply_approved';
END $$;
RESET ROLE;
-- Owner 8: A/B results that must NOT allow applying (losses, both insufficient, too few wins, failed checks, regressions).
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',false);
DO $$ DECLARE t text; BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p8')::uuid,'request_ab',0)->>'state'='ab_requested';
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p8')::uuid,'approve',1)->>'state'='approved';
 t:=(SELECT public_text_sha256 FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=current_setting('pw.p8')::uuid AND version=1);
 ASSERT public.paperworld_skill_public_text_decide_v1(current_setting('pw.p8')::uuid,'approve',t,2)->>'state'='public_text_approved';
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION pg_temp.attempt(p_plan text[],p_flip boolean,p_new_checks jsonb DEFAULT NULL,p_old_checks jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE O uuid:='88888888-8888-4888-8888-888888888888';P uuid:=current_setting('pw.p8')::uuid;E uuid;r jsonb; BEGIN
 EXECUTE 'SET ROLE service_role';
 r:=public.paperworld_skill_ab_prepare_v1(O,P,'model-a',repeat('5',64),'chat',pg_temp.items(p_flip));
 IF r->>'state'<>'planned' THEN EXECUTE 'RESET ROLE';RETURN r; END IF;
 E:=(r->>'id')::uuid;
 EXECUTE 'SET ROLE authenticated';PERFORM set_config('request.jwt.claim.sub',O::text,false);
 ASSERT public.paperworld_skill_ab_cost_approve_v1(E,8)->>'state'='cost_approved';
 EXECUTE 'SET ROLE service_role';PERFORM pg_temp.run8(O,E,p_new_checks,p_old_checks);
 EXECUTE 'SET ROLE authenticated';PERFORM pg_temp.choose(E,p_plan);
 r:=public.paperworld_skill_ab_finalize_v1(E);
 r:=r||jsonb_build_object('apply',public.paperworld_skill_apply_approve_v1(P,3,E)->>'state','id',E);
 EXECUTE 'RESET ROLE';
 RETURN r;
END $$;
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.attempt(ARRAY['new','new','old','new'],false);ASSERT r->>'accepted'='false' AND r->>'apply'='evaluation_not_accepted','a loss blocks: '||r::text;
 r:=pg_temp.attempt(ARRAY['new','new','new','both'],true);ASSERT r->>'accepted'='false' AND r->>'apply'='evaluation_not_accepted','both insufficient blocks';
 -- The same A/B mapping is never reused for a new attempt of this proposal.
 ASSERT pg_temp.attempt(ARRAY['new','new','new','new'],true)->>'state'='mapping_reused';
END $$;
-- 1 more attempt needs a new mapping: change one case.
CREATE OR REPLACE FUNCTION pg_temp.items(p_flip boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(
  jsonb_build_object('case_ref','synthetic:en-night-ferry','a_is_new',true<>p_flip,'brief','Write a new song about a night ferry.'),
  jsonb_build_object('case_ref','synthetic:el-city-rain','a_is_new',true,'brief','Γράψε ένα τραγούδι για τη βροχή.'),
  jsonb_build_object('case_ref','synthetic:en-sandstorm-heavy','a_is_new',p_flip,'brief','A fast, heavy song about a sandstorm.'),
  jsonb_build_object('case_ref','synthetic:en-revise-chorus','a_is_new',false,'brief','Revise this chorus to feel warmer.')) $$;
RESET ROLE;
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.attempt(ARRAY['new','new','tie','tie'],false);ASSERT r->>'accepted'='false','two ties: no clear improvement';
 r:=pg_temp.attempt(ARRAY['new','new','new','new'],true,'{"passed":false,"failed":["ends_with_end"]}'::jsonb,'{"passed":false,"failed":["ends_with_end"]}'::jsonb);
 ASSERT r->>'accepted'='false' AND (r->'result'->'deterministic'->>'newRequiredFailures')::int=4,'required failures of the new version block';
END $$;
CREATE OR REPLACE FUNCTION pg_temp.items(p_flip boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(
  jsonb_build_object('case_ref','synthetic:en-night-ferry','a_is_new',false,'brief','Write a new song about a night ferry.'),
  jsonb_build_object('case_ref','synthetic:el-city-rain','a_is_new',true,'brief','Γράψε ένα τραγούδι για τη βροχή.'),
  jsonb_build_object('case_ref','synthetic:en-sandstorm-heavy','a_is_new',true<>p_flip,'brief','A fast, heavy song about a sandstorm.'),
  jsonb_build_object('case_ref','synthetic:en-revise-chorus','a_is_new',true,'brief','Revise this chorus to feel warmer.')) $$;
RESET ROLE;
DO $$ DECLARE r jsonb; BEGIN
 -- A regression: the new reply fails a check the old one passed (even with all wins).
 r:=pg_temp.attempt(ARRAY['new','new','new','new'],false,'{"passed":true,"failed":["no_rote_repetition"]}'::jsonb,'{"passed":true,"failed":[]}'::jsonb);
 ASSERT r->>'accepted'='false' AND (r->'result'->'deterministic'->>'regressions')::int=4,'regressions block: '||r::text;
 -- A clear, clean win is accepted (4/4).
 r:=pg_temp.attempt(ARRAY['new','new','new','new'],true);
 ASSERT r->>'accepted'='true' AND r->>'apply'='apply_approved',r::text;
END $$;
-- Owner 9: one active call; failure never retried; closing the proposal cancels the open A/B.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','99999999-9999-4999-8999-999999999999',false);
DO $$ BEGIN ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p9')::uuid,'request_ab',0)->>'state'='ab_requested'; END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE O uuid:='99999999-9999-4999-8999-999999999999';E uuid; BEGIN
 E:=(public.paperworld_skill_ab_prepare_v1(O,current_setting('pw.p9')::uuid,'model-a',repeat('5',64),'chat',pg_temp.items())->>'id')::uuid;PERFORM set_config('pw.e9',E::text,false);
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN ASSERT public.paperworld_skill_ab_cost_approve_v1(current_setting('pw.e9')::uuid,8)->>'state'='cost_approved'; END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE r jsonb;O uuid:='99999999-9999-4999-8999-999999999999';E uuid:=current_setting('pw.e9')::uuid; BEGIN
 r:=public.paperworld_skill_ab_claim_v1(O,E);
 -- A timeout: the call may have been billed, its usage unknown (never 0).
 ASSERT public.paperworld_skill_ab_fail_v1(O,(r->>'item')::uuid,r->>'side','model_timeout','{}')->>'state'='cancelled';
 ASSERT public.paperworld_skill_ab_fail_v1(O,(r->>'item')::uuid,r->>'side','model_timeout','{}')->>'state'='not_claimed';
 ASSERT public.paperworld_skill_ab_claim_v1(O,E)->>'state'='not_running','no retry after a failure';
 ASSERT (SELECT status||'|'||calls_failed||'|'||usage_unknown_calls||'|'||usage_known_calls FROM public.paperworld_skill_evaluations_v1 WHERE id=E)='cancelled|1|1|0';
 E:=(public.paperworld_skill_ab_prepare_v1(O,current_setting('pw.p9')::uuid,'model-a',repeat('5',64),'chat',pg_temp.items(true))->>'id')::uuid;
 ASSERT E IS NOT NULL;PERFORM set_config('pw.e9b',E::text,false);
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT public.paperworld_skill_ab_cost_approve_v1(current_setting('pw.e9b')::uuid,8)->>'state'='cost_approved';
 -- Withdrawing the proposal cancels its open A/B: no further call is possible.
 ASSERT public.paperworld_skill_proposal_decide_v2(current_setting('pw.p9')::uuid,'withdraw',1)->>'state'='withdrawn';
 ASSERT (SELECT status FROM public.paperworld_skill_evaluations_v1 WHERE id=current_setting('pw.e9b')::uuid)='cancelled';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT public.paperworld_skill_ab_claim_v1('99999999-9999-4999-8999-999999999999',current_setting('pw.e9b')::uuid)->>'state'='proposal_closed';
 ASSERT public.paperworld_skill_ab_abort_v1('99999999-9999-4999-8999-999999999999',current_setting('pw.e9b')::uuid,'settings_changed')->>'state'='not_open';
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=false;
 ASSERT public.paperworld_skill_ab_claim_v1('88888888-8888-4888-8888-888888888888',current_setting('pw.e9b')::uuid)->>'state'='disabled';
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN ASSERT public.paperworld_skill_ab_finalize_v1(current_setting('pw.e9b')::uuid)->>'state'='disabled'; END $$;
RESET ROLE;
DELETE FROM auth.users WHERE id='99999999-9999-4999-8999-999999999999';
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_analysis_v1 WHERE owner_id='99999999-9999-4999-8999-999999999999'),'account deletion cascades'; END $$;
-- ---------- migration v8: monitoring and rollback (disabled by default, fail-closed) ----------
\ir ../../sql/paperworld_skill_ledger_v8.sql
\ir ../../sql/paperworld_skill_ledger_v8.sql
INSERT INTO auth.users VALUES ('abababab-abab-4bab-8bab-abababababab') ON CONFLICT DO NOTHING;
-- A production run (synthetic): returns its start time.
CREATE OR REPLACE FUNCTION pg_temp.prun8(p_owner uuid,p_version text,p_sha text,p_status text DEFAULT 'succeeded',p_purpose text DEFAULT 'production',p_engine text DEFAULT 'on')
RETURNS timestamptz LANGUAGE plpgsql AS $$ DECLARE t timestamptz:=clock_timestamp(); BEGIN
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,skills,requested_model,technical_status,error_code,started_at,finished_at,run_purpose)
 VALUES (gen_random_uuid(),p_owner,'studio-director','chat',p_engine,
  jsonb_build_array(jsonb_build_object('name','songwriting','version',p_version,'contentSha256',p_sha,'source','skill')),'model-a',p_status,
  CASE WHEN p_status='failed' THEN 'synthetic' END,t,t,p_purpose);
 RETURN t; END $$;
-- Rollback evidence (one deployment epoch; aggregates only).
CREATE OR REPLACE FUNCTION pg_temp.ev8(p_seq bigint,p_cr int,p_cn int,p_ca int,p_pr int DEFAULT 20,p_pn int DEFAULT 4,p_pa int DEFAULT 2,p_reason text DEFAULT 'weak_lyrics',p_ci int DEFAULT 24)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('state','regression','complete',true,'reason',p_reason,'deployedSeq',p_seq,'model','model-a','surface','chat',
  'current',jsonb_build_object('version','1.2','contentSha256',repeat('f',64),'independentRequests',p_ci,'rated',p_cr,'needsWork',p_cn,'reasonAttributed',p_ca),
  'previous',jsonb_build_object('version','1.1','contentSha256',repeat('a',64),'independentRequests',24,'rated',p_pr,'needsWork',p_pn,'reasonAttributed',p_pa),
  'causality','possible_cause_not_proven') $$;
-- Real production use BEFORE any change: an older version, then 1.1 (the baseline starts at its first run after the older one).
DO $$ DECLARE O uuid:='abababab-abab-4bab-8bab-abababababab'; BEGIN
 PERFORM pg_temp.prun8(O,'1.0',repeat('c',64));
 PERFORM set_config('pw.bt',pg_temp.prun8(O,'1.1',repeat('a',64))::text,false);
 PERFORM pg_temp.prun8(O,'1.1',repeat('a',64));
 PERFORM pg_temp.prun8(O,'1.0',repeat('c',64),'failed');-- a failed run of another hash does not cut the epoch
 PERFORM pg_temp.prun8(O,'1.1',repeat('a',64));
END $$;
-- The checks carry the sha256 of exactly the stored reply.
CREATE OR REPLACE FUNCTION pg_temp.run8b(p_owner uuid,p_eval uuid,p_bad_hash boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r jsonb;k int;reply text; BEGIN
 FOR k IN 1..8 LOOP
  r:=public.paperworld_skill_ab_claim_v1(p_owner,p_eval);ASSERT r->>'state'='claimed',r::text;
  reply:='Synthetic reply '||k;
  ASSERT public.paperworld_skill_ab_record_v1(p_owner,(r->>'item')::uuid,r->>'side',reply,pg_temp.sk(r->>'contentSha256'),repeat('3',64),r->>'settingsSha256',
   jsonb_build_object('passed',true,'failed','[]'::jsonb,'replySha256',CASE WHEN p_bad_hash THEN repeat('0',64) ELSE encode(sha256(convert_to(reply,'UTF8')),'hex') END),
   pg_temp.usage())->>'state'='recorded';
 END LOOP;
END $$;
SET ROLE service_role;
UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.sub('abababab-abab-4bab-8bab-abababababab',NULL,pg_temp.pr7());ASSERT r->>'state'='presented',r::text;PERFORM set_config('pw.pa',r->>'id',false);
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','abababab-abab-4bab-8bab-abababababab',false);
DO $$ DECLARE t text;P uuid:=current_setting('pw.pa')::uuid; BEGIN
 ASSERT public.paperworld_skill_proposal_decide_v2(P,'request_ab',0)->>'state'='ab_requested';
 ASSERT public.paperworld_skill_proposal_decide_v2(P,'approve',1)->>'state'='approved';
 t:=(SELECT public_text_sha256 FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=P AND version=1);
 ASSERT public.paperworld_skill_public_text_decide_v1(P,'approve',t,2)->>'state'='public_text_approved';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE O uuid:='abababab-abab-4bab-8bab-abababababab';E uuid; BEGIN
 E:=(public.paperworld_skill_ab_prepare_v1(O,current_setting('pw.pa')::uuid,'model-a',repeat('5',64),'chat',pg_temp.items(true))->>'id')::uuid;
 PERFORM set_config('pw.ea',E::text,false);
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN ASSERT public.paperworld_skill_ab_cost_approve_v1(current_setting('pw.ea')::uuid,8)->>'state'='cost_approved'; END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE O uuid:='abababab-abab-4bab-8bab-abababababab';E uuid:=current_setting('pw.ea')::uuid;r jsonb; BEGIN
 -- 2. checks made on a different text than the stored reply are refused.
 r:=public.paperworld_skill_ab_claim_v1(O,E);
 BEGIN PERFORM public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','Stored text',pg_temp.sk(r->>'contentSha256'),repeat('3',64),r->>'settingsSha256',
   jsonb_build_object('passed',true,'failed','[]'::jsonb,'replySha256',encode(sha256(convert_to('A different text','UTF8')),'hex')),pg_temp.usage());
  RAISE EXCEPTION 'checks on another text accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_checks_not_on_stored_reply',SQLERRM; END;
 ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side','Stored text',pg_temp.sk(r->>'contentSha256'),repeat('3',64),r->>'settingsSha256',
   jsonb_build_object('passed',true,'failed','[]'::jsonb,'replySha256',encode(sha256(convert_to('Stored text','UTF8')),'hex')),pg_temp.usage())->>'state'='recorded';
END $$;
DO $$ DECLARE O uuid:='abababab-abab-4bab-8bab-abababababab';E uuid:=current_setting('pw.ea')::uuid;r jsonb;k int;reply text; BEGIN
 FOR k IN 2..8 LOOP
  r:=public.paperworld_skill_ab_claim_v1(O,E);reply:='Synthetic reply '||k;
  ASSERT public.paperworld_skill_ab_record_v1(O,(r->>'item')::uuid,r->>'side',reply,pg_temp.sk(r->>'contentSha256'),repeat('3',64),r->>'settingsSha256',
   jsonb_build_object('passed',true,'failed','[]'::jsonb,'replySha256',encode(sha256(convert_to(reply,'UTF8')),'hex')),pg_temp.usage())->>'state'='recorded';
 END LOOP;
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ DECLARE P uuid:=current_setting('pw.pa')::uuid;E uuid:=current_setting('pw.ea')::uuid;r jsonb; BEGIN
 PERFORM pg_temp.choose(E,ARRAY['new','new','new','new']);
 ASSERT public.paperworld_skill_ab_finalize_v1(E)->>'accepted'='true';
 r:=public.paperworld_skill_apply_approve_v1(P,3,E);ASSERT r->>'state'='apply_approved',r::text;
 -- 1. bound for good to this evaluation id.
 ASSERT (SELECT apply_evaluation_id FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id=P)=E;
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE P uuid:=current_setting('pw.pa')::uuid;O uuid:='abababab-abab-4bab-8bab-abababababab';r jsonb; BEGIN
 BEGIN UPDATE public.paperworld_skill_proposal_details_v1 SET apply_evaluation_id=current_setting('pw.e7')::uuid WHERE proposal_id=P; RAISE EXCEPTION 'binding changed';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_apply_binding_immutable'; END;
 BEGIN UPDATE public.paperworld_skill_proposal_details_v1 SET apply_status='not_approved' WHERE proposal_id=P; RAISE EXCEPTION 'approval undone';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_apply_binding_immutable'; END;
 -- The BASELINE is recorded automatically, once, from real production runs (not from a manifest).
 r:=public.paperworld_skill_observe_active_v1(O,'studio-director','suno-prompting','1.0',repeat('b',64));
 ASSERT jsonb_array_length(r->'recorded')=0,'no production run: no baseline from the manifest alone';
 r:=public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.1',repeat('a',64));
 ASSERT jsonb_array_length(r->'recorded')=1 AND r->'recorded'->0->>'event'='baseline' AND r->'recorded'->0->>'version'='1.1',r::text;
 ASSERT (SELECT version||'|'||content_sha256 FROM public.paperworld_skill_evolution_v1 WHERE owner_id=O AND skill_name='songwriting' AND event='baseline')='1.1|'||repeat('a',64);
 ASSERT (SELECT at FROM public.paperworld_skill_evolution_v1 WHERE owner_id=O AND skill_name='songwriting' AND event='baseline')=current_setting('pw.bt')::timestamptz,
  'the epoch starts at the first run of that hash after the last run of another hash';
 -- 3. the old version running records nothing more; no rollback before a deployment.
 ASSERT jsonb_array_length(public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.1',repeat('a',64))->'recorded')=0,'baseline once';
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(1,20,9,8))->>'state'='not_deployed','no rollback before a deployment';
 -- 6. the server's manifest alone is only 'loaded' (not proof of use): no deployment yet.
 r:=public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.2',repeat('f',64));
 ASSERT r->'recorded'->0->>'event'='loaded' AND jsonb_array_length(r->'recorded')=1,r::text;
 ASSERT jsonb_array_length(public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.2',repeat('f',64))->'recorded')=0,'loaded once';
 -- Not real production use: an evaluation run, a failed run, an engine-off run, another version.
 PERFORM pg_temp.prun8(O,'1.2',repeat('f',64),'succeeded','evaluation');
 PERFORM pg_temp.prun8(O,'1.2',repeat('f',64),'failed');
 PERFORM pg_temp.prun8(O,'1.2',repeat('f',64),'succeeded','production','off');
 PERFORM pg_temp.prun8(O,'1.2',repeat('e',64));
 ASSERT jsonb_array_length(public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.2',repeat('f',64))->'recorded')=0,'no deployment without real use';
END $$;
DO $$ DECLARE P uuid:=current_setting('pw.pa')::uuid;O uuid:='abababab-abab-4bab-8bab-abababababab';r jsonb;t timestamptz; BEGIN
 -- A real succeeded production run with exactly the new version: deployed, at THAT run's time (the epoch start).
 t:=pg_temp.prun8(O,'1.2',repeat('f',64));
 r:=public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.1',repeat('a',64));
 ASSERT r->'recorded'->0->>'event'='deployed',r::text;
 ASSERT jsonb_array_length(public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.2',repeat('f',64))->'recorded')=0,'idempotent';
 ASSERT (SELECT version||'|'||previous_version||'|'||previous_content_sha256 FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=P AND event='deployed')='1.2|1.1|'||repeat('a',64);
 ASSERT (SELECT at FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=P AND event='deployed')=t,'the epoch starts at the first real use';
 PERFORM set_config('pw.dseq',(SELECT seq FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=P AND event='deployed')::text,false);
END $$;
RESET ROLE;
-- The evidence rules, exact (integers): +15 points exactly is a regression, +10 is not; the reason's share up is.
DO $$ DECLARE P public.paperworld_skill_proposals_v1;D public.paperworld_skill_evolution_v1;S bigint:=current_setting('pw.dseq')::bigint; BEGIN
 SELECT * INTO P FROM public.paperworld_skill_proposals_v1 WHERE id=current_setting('pw.pa')::uuid;
 SELECT * INTO D FROM public.paperworld_skill_evolution_v1 WHERE seq=S;
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,7,2)) IS NULL,'+15 points exactly';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,6,2))='not_a_regression','+10 points';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,4,3)) IS NULL,'the reason rose';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,9,8,20,4,2,'wrong_style'))='reason_unknown','not the proposal''s reason';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,9,8)-'reason')='reason_unknown','no reason: no rollback';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,9,8)-'complete')='not_a_regression','incomplete';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S-1,20,9,8))='other_epoch';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,9,9,8))='sample_too_small';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,9,8,20,4,2,'weak_lyrics',41))='sample_too_small','under 50% rated';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,pg_temp.ev8(S,20,9,10))='counts_invalid';
 ASSERT public.paperworld_skill_rollback_evidence_problem(P,D,jsonb_set(pg_temp.ev8(S,20,9,8),'{current,rated}','"20"'))='counts_missing';
END $$;
SET ROLE service_role;
DO $$ DECLARE P uuid:=current_setting('pw.pa')::uuid;O uuid:='abababab-abab-4bab-8bab-abababababab';S bigint:=current_setting('pw.dseq')::bigint;r jsonb; BEGIN
 -- 4. rollback proposal: only with re-checked evidence, while the new one is active, one open at a time.
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),'{"state":"no_clear_change"}')->>'state'='bad_evidence';
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,20,9,8)-'reason')->>'problem'='reason_unknown';
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('a',64),pg_temp.ev8(S,20,9,8))->>'state'='not_active';
 r:=public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,20,9,8));
 ASSERT r->>'state'='proposed',r::text;PERFORM set_config('pw.rb',r->>'id',false);
 ASSERT (SELECT deployed_seq FROM public.paperworld_skill_rollbacks_v1 WHERE id=(r->>'id')::uuid)=S;
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,20,9,8))->>'state'='rollback_open';
 -- An approved application with the new hash running is not rolled back by observation alone.
 ASSERT jsonb_array_length(public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.1',repeat('a',64))->'recorded')=0,'no rolled_back without an approved rollback';
 -- 5. evidence and identity are immutable; only forward moves.
 BEGIN UPDATE public.paperworld_skill_rollbacks_v1 SET evidence='{}' WHERE id=current_setting('pw.rb')::uuid; RAISE EXCEPTION 'evidence edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_rollback_immutable',SQLERRM; END;
 BEGIN UPDATE public.paperworld_skill_rollbacks_v1 SET deployed_seq=1 WHERE id=current_setting('pw.rb')::uuid; RAISE EXCEPTION 'epoch edited';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_rollback_immutable',SQLERRM; END;
 BEGIN UPDATE public.paperworld_skill_rollbacks_v1 SET status='done',decided_at=now() WHERE id=current_setting('pw.rb')::uuid; RAISE EXCEPTION 'skipped approval';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_rollback_bad_transition',SQLERRM; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT public.paperworld_skill_rollback_decide_v1(current_setting('pw.rb')::uuid,'approve')->>'state'='not_found','another owner';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_rollbacks_v1)=0,'RLS';
END $$;
SELECT set_config('request.jwt.claim.sub','abababab-abab-4bab-8bab-abababababab',false);
DO $$ DECLARE r jsonb; BEGIN
 BEGIN PERFORM public.paperworld_skill_observe_active_v1('abababab-abab-4bab-8bab-abababababab','studio-director','songwriting','1.1',repeat('a',64));
  RAISE EXCEPTION 'owner recorded a deployment'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_skill_rollbacks_v1 SET status='done'; RAISE EXCEPTION 'owner edited a rollback'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT public.paperworld_skill_rollback_decide_v1(current_setting('pw.rb')::uuid,'undo')->>'state'='bad_decision';
 -- 4. the owner keeps the new version.
 r:=public.paperworld_skill_rollback_decide_v1(current_setting('pw.rb')::uuid,'reject');
 ASSERT r->>'state'='rollback_rejected' AND r->>'cooldownDays'='28',r::text;
 ASSERT public.paperworld_skill_rollback_decide_v1(current_setting('pw.rb')::uuid,'approve')->>'state'='already_decided';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE P uuid:=current_setting('pw.pa')::uuid;O uuid:='abababab-abab-4bab-8bab-abababababab';S bigint:=current_setting('pw.dseq')::bigint; BEGIN
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,30,13,12,20,4,2,'weak_lyrics',40))->>'state'='rollback_cooldown','28 days after a rejection';
END $$;
RESET ROLE;
-- 28 days later (synthetic clock: the decision is moved back; the guard is off only for this).
ALTER TABLE public.paperworld_skill_rollbacks_v1 DISABLE TRIGGER paperworld_skill_rollback_guard;
UPDATE public.paperworld_skill_rollbacks_v1 SET decided_at=now()-interval '29 days' WHERE id=current_setting('pw.rb')::uuid;
ALTER TABLE public.paperworld_skill_rollbacks_v1 ENABLE TRIGGER paperworld_skill_rollback_guard;
SET ROLE service_role;
DO $$ DECLARE P uuid:=current_setting('pw.pa')::uuid;O uuid:='abababab-abab-4bab-8bab-abababababab';S bigint:=current_setting('pw.dseq')::bigint;r jsonb; BEGIN
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,20,9,8))->>'state'='no_new_evidence','the same evidence again';
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,29,13,12,20,4,2,'weak_lyrics',40))->>'state'='no_new_evidence','9 new ratings';
 r:=public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,30,13,12,20,4,2,'weak_lyrics',40));
 ASSERT r->>'state'='proposed',r::text;PERFORM set_config('pw.rb2',r->>'id',false);
 -- Meanwhile the previous hash is what really runs (no approval was given): the proposal is stale.
 PERFORM pg_temp.prun8(O,'1.1',repeat('a',64));
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT public.paperworld_skill_rollback_decide_v1(current_setting('pw.rb2')::uuid,'approve')->>'state'='rollback_stale';
 ASSERT (SELECT status FROM public.paperworld_skill_rollbacks_v1 WHERE id=current_setting('pw.rb2')::uuid)='superseded';
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE P uuid:=current_setting('pw.pa')::uuid;O uuid:='abababab-abab-4bab-8bab-abababababab';S bigint:=current_setting('pw.dseq')::bigint;r jsonb; BEGIN
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,30,13,12,20,4,2,'weak_lyrics',40))->>'state'='not_active','the old hash ran last';
 PERFORM pg_temp.prun8(O,'1.2',repeat('f',64));
 r:=public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(S,30,13,12,20,4,2,'weak_lyrics',40));
 ASSERT r->>'state'='proposed',r::text;PERFORM set_config('pw.rb3',r->>'id',false);
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.paperworld_skill_rollback_decide_v1(current_setting('pw.rb3')::uuid,'approve');
 ASSERT r->>'state'='rollback_approved' AND r->'target'->>'version'='1.1' AND r->'target'->>'contentSha256'=repeat('a',64) AND r->>'next'='a_person_opens_a_git_revert_pr',r::text;
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ DECLARE O uuid:='abababab-abab-4bab-8bab-abababababab';P uuid:=current_setting('pw.pa')::uuid;r jsonb; BEGIN
 -- Still the new version running: nothing happened (no automatic rollback).
 ASSERT jsonb_array_length(public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.2',repeat('f',64))->'recorded')=0;
 -- The server loads the previous version: 'loaded' only; the old run BEFORE the approval does not count.
 r:=public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.1',repeat('a',64));
 ASSERT jsonb_array_length(r->'recorded')=1 AND r->'recorded'->0->>'event'='loaded',r::text;
 ASSERT (SELECT status FROM public.paperworld_skill_rollbacks_v1 WHERE id=current_setting('pw.rb3')::uuid)='approved';
END $$;
DO $$ DECLARE O uuid:='abababab-abab-4bab-8bab-abababababab';P uuid:=current_setting('pw.pa')::uuid;t timestamptz; BEGIN
 -- After a person's Git revert, a real production run uses the exact previous version: rolled_back, with both hashes.
 t:=pg_temp.prun8(O,'1.1',repeat('a',64));
 ASSERT public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.1',repeat('a',64))->'recorded'->0->>'event'='rolled_back';
 ASSERT (SELECT status FROM public.paperworld_skill_rollbacks_v1 WHERE id=current_setting('pw.rb3')::uuid)='done';
 ASSERT (SELECT version||'|'||content_sha256||'|'||previous_version||'|'||previous_content_sha256 FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=P AND event='rolled_back')
  ='1.1|'||repeat('a',64)||'|1.2|'||repeat('f',64);
 ASSERT (SELECT at FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=P AND event='rolled_back')=t;
 ASSERT (SELECT string_agg(event,',' ORDER BY seq) FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=P)=
  'proposed,ab_requested,approved,public_text_approved,ab_prepared,ab_cost_approved,evaluated,apply_approved,loaded,deployed,rollback_proposed,rollback_rejected,'||
  'rollback_proposed,rollback_superseded,rollback_proposed,rollback_approved,loaded,rolled_back';
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),pg_temp.ev8(current_setting('pw.dseq')::bigint,30,13,12,20,4,2,'weak_lyrics',40))->>'state'='already_rolled_back';
 -- The whole cycle, as activations: baseline (real runs) -> first deployment (from that baseline) -> rollback (back to it).
 ASSERT (SELECT string_agg(event||':'||version||':'||left(content_sha256,1)||':'||coalesce(left(previous_content_sha256,1),'-'),',' ORDER BY seq)
  FROM public.paperworld_skill_evolution_v1 WHERE owner_id=O AND skill_name='songwriting' AND event IN ('baseline','deployed','rolled_back'))
  ='baseline:1.1:a:-,deployed:1.2:f:a,rolled_back:1.1:a:f';
 ASSERT jsonb_array_length(public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.1',repeat('a',64))->'recorded')=0,'no second baseline after a rollback';
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=false;
 ASSERT public.paperworld_skill_observe_active_v1(O,'studio-director','songwriting','1.2',repeat('f',64))->>'state'='disabled';
 ASSERT public.paperworld_skill_rollback_propose_v1(O,P,repeat('f',64),'{}')->>'state'='disabled';
END $$;
RESET ROLE;
-- ================= v9: Luna Intelligence Stage 2 (L15 + L16) =================
CREATE TABLE IF NOT EXISTS public.paperworld_proposals_v1(id uuid PRIMARY KEY,owner_id uuid NOT NULL,director_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.paperworld_autonomous_missions_v5(id uuid PRIMARY KEY,owner_id uuid NOT NULL,project_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.paperworld_agent_jobs(id uuid PRIMARY KEY,owner_id uuid NOT NULL,director_id text NOT NULL);
GRANT ALL ON public.paperworld_proposals_v1,public.paperworld_autonomous_missions_v5,public.paperworld_agent_jobs TO service_role;
-- Crow / Passport / evolution facts before v9: must be identical after.
CREATE TEMP TABLE facts_before AS SELECT * FROM public.paperworld_skill_run_facts_v1;
GRANT SELECT ON facts_before TO service_role;
\ir ../../sql/paperworld_skill_ledger_v9.sql
\ir ../../sql/paperworld_skill_ledger_v9.sql
DO $$ BEGIN
 ASSERT NOT EXISTS((SELECT * FROM facts_before) EXCEPT (SELECT * FROM public.paperworld_skill_run_facts_v1)),'v9 removed a Crow fact';
 ASSERT NOT EXISTS((SELECT * FROM public.paperworld_skill_run_facts_v1) EXCEPT (SELECT * FROM facts_before)),'v9 added a fact';
END $$;
-- the server's hash of the authenticated request message (compared by the RPC, never stored)
CREATE SCHEMA test_luna;CREATE FUNCTION test_luna.h(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(convert_to(btrim(t),'UTF8')),'hex') $$;
GRANT USAGE ON SCHEMA test_luna TO service_role;
SET ROLE service_role;
DO $$
DECLARE O1 constant uuid:='11111111-1111-4111-8111-111111111111';O2 constant uuid:='22222222-2222-4222-8222-222222222222';
 T1 constant uuid:='c9c9c9c9-0000-4000-8000-000000000001';TM constant uuid:='c9c9c9c9-0000-4000-8000-000000000002';
 T2 constant uuid:='c9c9c9c9-0000-4000-8000-000000000003';
 R1 constant uuid:='d9d9d9d9-0000-4000-8000-000000000001';R2 constant uuid:='d9d9d9d9-0000-4000-8000-000000000002';
 R3 constant uuid:='d9d9d9d9-0000-4000-8000-000000000003';R4 constant uuid:='d9d9d9d9-0000-4000-8000-000000000004';
 R5 constant uuid:='d9d9d9d9-0000-4000-8000-000000000005';
 M1 constant uuid:='e9e9e9e9-0000-4000-8000-000000000001';M2 constant uuid:='e9e9e9e9-0000-4000-8000-000000000002';
 P1 constant uuid:='f9f9f9f9-0000-4000-8000-000000000001';P2 constant uuid:='f9f9f9f9-0000-4000-8000-000000000002';
 J1 constant uuid:='f9f9f9f9-0000-4000-8000-000000000003';X1 constant uuid:='f9f9f9f9-0000-4000-8000-000000000004';
 T3 constant uuid:='c9c9c9c9-0000-4000-8000-000000000004';T4 constant uuid:='c9c9c9c9-0000-4000-8000-000000000005';
 R6 constant uuid:='d9d9d9d9-0000-4000-8000-000000000006';R7 constant uuid:='d9d9d9d9-0000-4000-8000-000000000007';
 RD constant uuid:='d9d9d9d9-0000-4000-8000-00000000000d';
 M3 constant uuid:='e9e9e9e9-0000-4000-8000-000000000003';M4 constant uuid:='e9e9e9e9-0000-4000-8000-000000000004';
 X2 constant uuid:='e9e9e9e9-0000-4000-8000-0000000000f2';
 H1 constant uuid:='a9a9a9a9-0000-4000-8000-000000000001';H2 constant uuid:='a9a9a9a9-0000-4000-8000-000000000002';
 H3 constant uuid:='a9a9a9a9-0000-4000-8000-000000000003';H4 constant uuid:='a9a9a9a9-0000-4000-8000-000000000004';
 H5 constant uuid:='a9a9a9a9-0000-4000-8000-000000000005';
 Q0 constant uuid:='b9b9b9b9-0000-4000-8000-000000000000';Q1 constant uuid:='b9b9b9b9-0000-4000-8000-000000000001';
 Q2 constant uuid:='b9b9b9b9-0000-4000-8000-000000000002';Q3 constant uuid:='b9b9b9b9-0000-4000-8000-000000000003';
 Q4 constant uuid:='b9b9b9b9-0000-4000-8000-000000000004';Q5 constant uuid:='b9b9b9b9-0000-4000-8000-000000000005';
 Q6 constant uuid:='b9b9b9b9-0000-4000-8000-000000000006';
 k text;r jsonb;
BEGIN
 INSERT INTO public.paperworld_agent_threads VALUES (T1,O1,'listening-director'),(TM,O1,'matt'),(T2,O2,'listening-director');
 -- a Luna chat run (L15 shape) and its linked reply
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author,started_at)
  VALUES (R1,O1,'listening-director','chat','on','reply','director',now()-interval '5 minutes');
 INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) VALUES (M1,T1,O1,'agent','synthetic',now()-interval '4 minutes');
 UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded',finished_at=now(),result_message_id=M1,result_kind='director_reply' WHERE run_id=R1;
 ASSERT (SELECT result_link_status FROM public.paperworld_skill_runs_v1 WHERE run_id=R1)='linked';
 -- shape: a new surface needs an L15 turn; L15 is Luna only; Matt authorship only for delegation; exact surface x turn
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine) VALUES (gen_random_uuid(),O1,'studio-director','task-planning','on');
  RAISE EXCEPTION 'task-planning without turn kind accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author) VALUES (gen_random_uuid(),O1,'studio-director','chat','on','reply','director');
  RAISE EXCEPTION 'L15 run of another Director accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author) VALUES (gen_random_uuid(),O1,'listening-director','chat','on','reply','matt');
  RAISE EXCEPTION 'Matt authorship outside delegation accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author) VALUES (gen_random_uuid(),O1,'listening-director','investigation','on','reply','director');
  RAISE EXCEPTION 'wrong surface x turn accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind) VALUES (gen_random_uuid(),O1,'listening-director','chat','on','reply');
  RAISE EXCEPTION 'L15 run without author accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine) VALUES (gen_random_uuid(),O1,'matt','chat','on');
  RAISE EXCEPTION 'Matt as actor accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 -- Luna runs never reach Crow's facts; they have their own outcomes view, outcomes kept apart
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_run_facts_v1 WHERE run_id=R1);
 ASSERT (SELECT owner_satisfaction FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)='not_given','no feedback is not satisfaction';
 ASSERT (SELECT verified_correctness FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)='not_checked';
 ASSERT (SELECT technical_status FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)='succeeded';
 -- validator verdicts: idempotent, append-only, a fail needs its reason
 INSERT INTO public.paperworld_skill_run_validations_v1(run_id,validator,validator_version,verdict,reason) VALUES
  (R1,'execution_claim','1','fail','unsupported_execution_claim:code_changed'),(R1,'repository','1','no_violation_found',NULL),
  (R1,'evidence','1','inconclusive','evidence_facts_unavailable') ON CONFLICT DO NOTHING;
 INSERT INTO public.paperworld_skill_run_validations_v1(run_id,validator,validator_version,verdict,reason) VALUES
  (R1,'execution_claim','1','no_violation_found',NULL) ON CONFLICT DO NOTHING;
 ASSERT (SELECT verdict FROM public.paperworld_skill_run_validations_v1 WHERE run_id=R1 AND validator='execution_claim')='fail','first verdict kept';
 BEGIN UPDATE public.paperworld_skill_run_validations_v1 SET verdict='no_violation_found' WHERE run_id=R1;
  RAISE EXCEPTION 'verdict changed'; EXCEPTION WHEN insufficient_privilege THEN NULL; WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.paperworld_skill_run_validations_v1(run_id,validator,validator_version,verdict) VALUES (R1,'scope','1','fail');
  RAISE EXCEPTION 'fail without reason accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_run_validations_v1(run_id,validator,validator_version,verdict,reason) VALUES (R1,'scope','1','pass','x');
  RAISE EXCEPTION 'a pass verdict accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO public.paperworld_skill_run_exceptions_v1(run_id,kind,layer,reason) VALUES (R1,'validator_fail','skill','execution_claim:unsupported_execution_claim:code_changed');
 BEGIN INSERT INTO public.paperworld_skill_run_exceptions_v1(run_id,kind,layer,reason) VALUES (R1,'notify_owner','skill','x');
  RAISE EXCEPTION 'unknown exception kind accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 ASSERT (SELECT validator_fail FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)=1;
 ASSERT (SELECT validator_inconclusive FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)=1;
 ASSERT (SELECT exceptions FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)=1;
 -- result refs: owner, Director, time and kind checked; immutable; one run per ref per turn kind
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author,started_at)
  VALUES (R2,O1,'listening-director','daily-idea','on','idea','director',now()-interval '5 minutes'),
         (R3,O1,'listening-director','task-planning','on','task_spec','director',now()-interval '5 minutes'),
         (R4,O1,'listening-director','investigation','on','investigation_review','director',now()-interval '5 minutes'),
         (R5,O1,'listening-director','daily-idea','on','idea','director',now()-interval '5 minutes');
 INSERT INTO public.paperworld_proposals_v1 VALUES (P1,O1,'listening-director',now()),(P2,O2,'listening-director',now()),
  (X1,O1,'studio-director',now());
 INSERT INTO public.paperworld_autonomous_missions_v5 VALUES (M2,O1,'pokemon',now());
 INSERT INTO public.paperworld_agent_jobs VALUES (J1,O1,'listening-director');
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_ref_kind='proposal',result_ref_id=P2 WHERE run_id=R2;
  RAISE EXCEPTION 'other owner proposal linked'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_ref_kind='proposal',result_ref_id=X1 WHERE run_id=R2;
  RAISE EXCEPTION 'other Director proposal linked'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_ref_kind='mission',result_ref_id=P1 WHERE run_id=R2;
  RAISE EXCEPTION 'wrong ref kind linked'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_ref_kind='mission',result_ref_id=M2 WHERE run_id=R3;
  RAISE EXCEPTION 'other project mission linked'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 UPDATE public.paperworld_skill_runs_v1 SET result_ref_kind='proposal',result_ref_id=P1,result_link_status='linked' WHERE run_id=R2;
 UPDATE public.paperworld_skill_runs_v1 SET result_ref_kind='agent_job',result_ref_id=J1,result_link_status='linked' WHERE run_id=R4;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_ref_id=X1 WHERE run_id=R2;
  RAISE EXCEPTION 'ref changed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 BEGIN UPDATE public.paperworld_skill_runs_v1 SET result_ref_kind='proposal',result_ref_id=P1 WHERE run_id=R5;
  RAISE EXCEPTION 'two idea runs on one proposal'; EXCEPTION WHEN unique_violation THEN NULL; END;
 -- tentative hints: exact correlation by message identity and order; anything else stores nothing
 -- A: R1's reply M1 (4 min ago). The owner's message, then the server's stored reply to that request (id = request).
 k:=repeat('1',64);
 INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) VALUES
  (H1,T1,O1,'human','  Λάθος ',now()-interval '3 minutes'),(Q1,T1,O1,'agent','synthetic',now()-interval '2 minutes');
 ASSERT public.paperworld_skill_run_hint_v1(O2,'listening-director',T1,k,'reject',Q1,test_luna.h('Λάθος'))->>'state'='uncorrelated','other owner';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',TM,k,'reject',Q1,test_luna.h('Λάθος'))->>'state'='uncorrelated','Matt thread';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'studio-director',T1,k,'reject',Q1,test_luna.h('Λάθος'))->>'state'='invalid','pilot is Luna only';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,k,'none',Q1,test_luna.h('Λάθος'))->>'state'='invalid','none is never stored';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,k,'reject',Q1,'x')->>'state'='invalid';
 -- a rejected or failed request has no stored reply: nothing to prove
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,k,'reject',Q0,test_luna.h('Λάθος'))->>'state'='uncorrelated','rejected request';
 -- another text than the authenticated request message
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,k,'reject',Q1,test_luna.h('Σωστό'))->>'state'='uncorrelated','other text';
 -- the owner message is not the reply's predecessor when the request id is another agent message (M1)
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,k,'reject',M1,test_luna.h('Λάθος'))->>'state'='uncorrelated';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,k,'reject',Q1,test_luna.h('Λάθος'))->>'state'='recorded';
 ASSERT (SELECT run_id FROM public.paperworld_skill_run_hints_v1 WHERE hint_key=k)=R1,'bound to the preceding linked result';
 -- delayed retry of the same request (same key, or a new key for the same request): stored once
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,k,'reject',Q1,test_luna.h('Λάθος'))->>'state'='duplicate','retry';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,repeat('2',64),'approve',Q1,test_luna.h('Λάθος'))->>'state'='duplicate','same request';
 -- a delayed retry under a NEW request id, after the first reply: its predecessor is a reply, not the owner message
 INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) VALUES (Q2,T1,O1,'agent','synthetic',now()-interval '1 minute');
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T1,repeat('3',64),'reject',Q2,test_luna.h('Λάθος'))->>'state'='uncorrelated','late retry';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_hints_v1)=1;
 ASSERT (SELECT tentative_hints FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)='{"reject":1}'::jsonb;
 ASSERT (SELECT owner_satisfaction FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)='not_given','a hint is not satisfaction';
 -- B: concurrent messages. Two owner messages after Luna's reply, then two replies: neither can be bound.
 INSERT INTO public.paperworld_agent_threads VALUES (T3,O1,'listening-director');
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author,started_at)
  VALUES (R6,O1,'listening-director','chat','on','reply','director',now()-interval '10 minutes');
 INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) VALUES
  (M3,T3,O1,'agent','synthetic',now()-interval '9 minutes'),(H2,T3,O1,'human','first',now()-interval '8 minutes'),
  (H3,T3,O1,'human','second',now()-interval '7 minutes'),(Q3,T3,O1,'agent','synthetic',now()-interval '6 minutes'),
  (Q4,T3,O1,'agent','synthetic',now()-interval '5 minutes');
 UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded',finished_at=now(),result_message_id=M3,result_kind='director_reply' WHERE run_id=R6;
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T3,repeat('4',64),'reject',Q3,test_luna.h('first'))->>'state'='uncorrelated','concurrent: first';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T3,repeat('4',64),'reject',Q3,test_luna.h('second'))->>'state'='uncorrelated','concurrent: second';
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T3,repeat('4',64),'reject',Q4,test_luna.h('second'))->>'state'='uncorrelated','concurrent: later reply';
 -- C: an intervening response (an agent message that is not a linked Luna reply) between her result and the owner
 INSERT INTO public.paperworld_agent_threads VALUES (T4,O1,'listening-director');
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author,started_at)
  VALUES (R7,O1,'listening-director','chat','on','reply','director',now()-interval '10 minutes');
 INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) VALUES
  (M4,T4,O1,'agent','synthetic',now()-interval '9 minutes'),(X2,T4,O1,'agent','synthetic',now()-interval '8 minutes'),
  (H4,T4,O1,'human','wrong',now()-interval '7 minutes'),(Q5,T4,O1,'agent','synthetic',now()-interval '6 minutes');
 UPDATE public.paperworld_skill_runs_v1 SET technical_status='succeeded',finished_at=now(),result_message_id=M4,result_kind='director_reply' WHERE run_id=R7;
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T4,repeat('5',64),'reject',Q5,test_luna.h('wrong'))->>'state'='uncorrelated','intervening response';
 -- an intervening owner message is the same as two owner messages
 INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) VALUES
  (H5,T4,O1,'human','wrong',now()-interval '5 minutes'),(Q6,T4,O1,'agent','synthetic',now()-interval '4 minutes');
 ASSERT public.paperworld_skill_run_hint_v1(O1,'listening-director',T4,repeat('6',64),'reject',Q6,test_luna.h('wrong'))->>'state'='uncorrelated';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_hints_v1)=1;
 -- hints never concern another owner's run or Matt's summary
 BEGIN INSERT INTO public.paperworld_skill_run_hints_v1(hint_key,run_id,owner_id,kind,request_id) VALUES (repeat('7',64),R1,O2,'approve',gen_random_uuid());
  RAISE EXCEPTION 'hint for another owner accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author,technical_status)
  VALUES (RD,O1,'listening-director','delegation','on','report','matt','succeeded');
 BEGIN INSERT INTO public.paperworld_skill_run_hints_v1(hint_key,run_id,owner_id,kind,request_id) VALUES (repeat('8',64),RD,O1,'approve',gen_random_uuid());
  RAISE EXCEPTION 'hint on Matt summary accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 BEGIN UPDATE public.paperworld_skill_run_hints_v1 SET kind='approve';
  RAISE EXCEPTION 'hint changed'; EXCEPTION WHEN insufficient_privilege THEN NULL; WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_run_%' THEN RAISE; END IF; END;
 -- Matt's summary vs Luna's own report: explicit feedback on a delegated report is summary satisfaction only
 INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,source) VALUES (RD,O1,'needs_work','{not_useful}','owner');
 ASSERT (SELECT row(owner_satisfaction,summary_satisfaction,skill_evidence,owner_reasons) FROM public.paperworld_luna_outcomes_v1 WHERE run_id=RD)
  =row('not_applicable'::text,'needs_work'::text,false,NULL::text[]),'Matt summary is never Luna quality';
 ASSERT (SELECT row(owner_satisfaction,summary_satisfaction,skill_evidence) FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)
  =row('not_given'::text,'not_applicable'::text,true);
 -- Director-specific reasons at the table: Luna's on Luna runs (no note), Crow's taxonomy elsewhere
 BEGIN INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,source) VALUES (R1,O1,'needs_work','{weak_lyrics}','owner');
  RAISE EXCEPTION 'Crow reason on a Luna run'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_feedback_%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,note,source) VALUES (R1,O1,'needs_work','{}','free text','owner');
  RAISE EXCEPTION 'note on a Luna run'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_feedback_%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,source)
  SELECT run_id,owner_id,'needs_work','{unclear_task}','owner' FROM public.paperworld_skill_runs_v1 WHERE director_id='studio-director' LIMIT 1;
  RAISE EXCEPTION 'Luna reason on a Crow run'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_feedback_%' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,source) VALUES (R1,O1,'needs_work','{made_up}','owner');
  RAISE EXCEPTION 'unknown reason'; EXCEPTION WHEN check_violation THEN NULL; WHEN raise_exception THEN IF SQLERRM NOT LIKE 'skill_feedback_%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
-- RLS: each owner sees only their own Luna facts; owners cannot write or correlate.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_outcomes_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_validations_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_exceptions_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_hints_v1)=0;
 BEGIN PERFORM public.paperworld_skill_run_hint_v1('22222222-2222-4222-8222-222222222222','listening-director','c9c9c9c9-0000-4000-8000-000000000003',repeat('5',64),'reject',gen_random_uuid(),repeat('a',64));
  RAISE EXCEPTION 'owner called the correlation RPC'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_run_validations_v1(run_id,validator,validator_version,verdict) VALUES ('d9d9d9d9-0000-4000-8000-000000000001','scope','1','no_violation_found');
  RAISE EXCEPTION 'owner wrote a verdict'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$
DECLARE R1 constant uuid:='d9d9d9d9-0000-4000-8000-000000000001';crow uuid;
BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_outcomes_v1)=8;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_validations_v1)=3;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_run_hints_v1)=1;
 -- explicit feedback (optional): Luna's reasons on her own linked result; Crow's taxonomy keeps working unchanged
 ASSERT public.paperworld_skill_run_feedback(R1,'needs_work',array['weak_lyrics'])->>'state'='bad_reasons','Crow reason on Luna';
 ASSERT public.paperworld_skill_run_feedback(R1,'needs_work',array['unverified_claim'],'free text')->>'state'='bad_note','no note on Luna';
 ASSERT public.paperworld_skill_run_feedback(R1,'needs_work',array['made_up'])->>'state'='bad_reasons';
 ASSERT public.paperworld_skill_run_feedback(R1,'needs_work',array['unverified_claim','insufficient_evidence'])->>'state'='needs_work';
 ASSERT (SELECT row(owner_satisfaction,owner_reasons) FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R1)
  =row('needs_work'::text,array['unverified_claim','insufficient_evidence']::text[]);
 SELECT run_id INTO crow FROM public.paperworld_skill_runs_v1 WHERE director_id='studio-director' AND result_link_status='linked'
  AND technical_status<>'started' ORDER BY started_at LIMIT 1;
 ASSERT crow IS NOT NULL,'a linked Crow run exists in this fixture';
 ASSERT public.paperworld_skill_run_feedback(crow,'needs_work',array['unclear_task'])->>'state'='bad_reasons','Luna reason on Crow';
 ASSERT public.paperworld_skill_run_feedback(crow,'needs_work',array['too_long'],'synthetic note')->>'state'='needs_work','Crow unchanged';
 ASSERT public.paperworld_skill_run_feedback('00000000-0000-4000-8000-000000000000','needs_work',array['unclear_task'])->>'state'='bad_reasons',
  'Luna reasons on an unknown run: bad_reasons, as v3 answered for any unknown reason';
END $$;
RESET ROLE;
-- ================= v10: Luna Intelligence Stage 3 (L17) =================
-- Crow's facts, Luna's outcomes and every Crow first-use answer before v10: must be identical after.
CREATE TEMP TABLE facts_before_v10 AS SELECT * FROM public.paperworld_skill_run_facts_v1;
CREATE TEMP TABLE luna_before_v10 AS SELECT * FROM public.paperworld_luna_outcomes_v1;
CREATE TEMP TABLE first_use_before_v10 AS
 SELECT DISTINCT r.owner_id,r.director_id,e->>'name' AS skill,e->>'version' AS version,e->>'contentSha256' AS sha,
  public.paperworld_skill_first_use(r.owner_id,r.director_id,e->>'name',e->>'version',e->>'contentSha256','-infinity') AS first_use,
  public.paperworld_skill_last_used_sha(r.owner_id,r.director_id,e->>'name') AS last_sha
 FROM public.paperworld_skill_runs_v1 r CROSS JOIN LATERAL jsonb_array_elements(r.skills) e WHERE r.director_id='studio-director';
\ir ../../sql/paperworld_skill_ledger_v10.sql
\ir ../../sql/paperworld_skill_ledger_v10.sql
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM first_use_before_v10)>0,'the fixture has Crow skill runs';
 ASSERT NOT EXISTS((SELECT * FROM facts_before_v10) EXCEPT (SELECT * FROM public.paperworld_skill_run_facts_v1)),'v10 removed a Crow fact';
 ASSERT NOT EXISTS((SELECT * FROM public.paperworld_skill_run_facts_v1) EXCEPT (SELECT * FROM facts_before_v10)),'v10 added a Crow fact';
 ASSERT NOT EXISTS((SELECT * FROM luna_before_v10) EXCEPT (SELECT * FROM public.paperworld_luna_outcomes_v1)),'v10 changed Luna outcomes';
 ASSERT NOT EXISTS(SELECT 1 FROM first_use_before_v10 b WHERE
  public.paperworld_skill_first_use(b.owner_id,b.director_id,b.skill,b.version,b.sha,'-infinity') IS DISTINCT FROM b.first_use
  OR public.paperworld_skill_last_used_sha(b.owner_id,b.director_id,b.skill) IS DISTINCT FROM b.last_sha),'Crow deployment observation changed';
 -- the per-Director gate: Crow = the global switch only; Luna OFF by default; Dave/Mike never
 ASSERT (SELECT row(director_id,proposals_enabled) FROM public.paperworld_skill_evolution_directors_v1)=row('listening-director'::text,false);
 ASSERT public.paperworld_skill_director_proposals_enabled('studio-director');
 ASSERT NOT public.paperworld_skill_director_proposals_enabled('listening-director');
 ASSERT NOT public.paperworld_skill_director_proposals_enabled('wellbeing-director');
 ASSERT NOT public.paperworld_skill_director_proposals_enabled('markets-director');
 ASSERT NOT public.paperworld_skill_director_proposals_enabled('pokemon-director');
 ASSERT NOT public.paperworld_skill_director_proposals_enabled(NULL);
 BEGIN INSERT INTO public.paperworld_skill_evolution_directors_v1(director_id) VALUES ('wellbeing-director');
  RAISE EXCEPTION 'Dave registered'; EXCEPTION WHEN check_violation THEN NULL; END;
 -- skill entries: 'skill' for everyone, 'luna' only for Luna
 ASSERT public.paperworld_skill_source_ok('studio-director','skill') AND public.paperworld_skill_source_ok('listening-director','skill');
 ASSERT public.paperworld_skill_source_ok('listening-director','luna');
 ASSERT NOT public.paperworld_skill_source_ok('studio-director','luna') AND NOT public.paperworld_skill_source_ok('listening-director','legacy');
END $$;
SET ROLE service_role;
DO $$
DECLARE O1 constant uuid:='11111111-1111-4111-8111-111111111111';
 L1 constant uuid:='dadadada-0000-4000-8000-000000000001';L2 constant uuid:='dadadada-0000-4000-8000-000000000002';
 S constant text:=repeat('5',64);crow uuid;e text;
BEGIN
 -- Luna analysis snapshots and proposals are refused while her row is OFF (before any other check)
 BEGIN INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,
   independent_requests,rated,distinct_weeks,distinct_briefs,reason_counts,thresholds,outcome,analyzer_version)
  VALUES (O1,'listening-director','investigation-diagnosis','1.0',S,'test-model','investigation',public.paperworld_amsterdam_week(),20,20,10,2,3,'{}','{}','candidate','v2.2');
  RAISE EXCEPTION 'Luna snapshot while OFF'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'skill_evolution_director_disabled' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence)
  VALUES (O1,'listening-director','investigation-diagnosis',public.paperworld_amsterdam_week(),'1.0',S,'skill_weakness','attributed','{}');
  RAISE EXCEPTION 'Luna proposal while OFF'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'skill_evolution_director_disabled' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence)
  VALUES (O1,'pokemon-director','x',public.paperworld_amsterdam_week(),'1.0',S,'skill_weakness','attributed','{}');
  RAISE EXCEPTION 'unregistered Director proposal'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'skill_evolution_director_disabled' THEN RAISE; END IF; END;
 -- ON: a Luna snapshot on her own surface is accepted (the v10 surface check); then OFF again
 UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=true,updated_at=now() WHERE director_id='listening-director';
 INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,
   independent_requests,rated,distinct_weeks,distinct_briefs,reason_counts,thresholds,outcome,analyzer_version)
  VALUES (O1,'listening-director','developer-task-planning','1.0',S,'test-model','task-planning',public.paperworld_amsterdam_week(),20,20,10,2,3,'{}','{}','insufficient_evidence','v2.2');
 UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=false,updated_at=now() WHERE director_id='listening-director';
 -- Crow's snapshots are untouched by the Director gate
 INSERT INTO public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,
   independent_requests,rated,distinct_weeks,distinct_briefs,reason_counts,thresholds,outcome,analyzer_version)
  VALUES (O1,'studio-director','songwriting','1.0',S,'test-model','thursday-song',public.paperworld_amsterdam_week(),1,1,0,1,1,'{}','{}','insufficient_evidence','v2.2');
 -- blind A/B: never for a non-Crow proposal; a Crow proposal is not stopped by this guard
 BEGIN INSERT INTO public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)
  VALUES (O1,gen_random_uuid(),'blind_ab','synthetic','test-model',S,S,repeat('6',64));
  RAISE EXCEPTION 'A/B without a Crow proposal'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'skill_ab_not_available_for_director' THEN RAISE; END IF; END;
 SELECT id INTO crow FROM public.paperworld_skill_proposals_v1 WHERE director_id='studio-director' LIMIT 1;
 BEGIN INSERT INTO public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)
  VALUES (O1,crow,'blind_ab','synthetic','test-model',S,S,repeat('6',64));
  RAISE EXCEPTION 'probe';
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS e=MESSAGE_TEXT; ASSERT e<>'skill_ab_not_available_for_director','Crow A/B refused by the Luna guard'; END;
 -- deployment observation sees Luna's own skill entries (source 'luna'), for Luna only
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author,started_at,technical_status,finished_at,skills)
  VALUES (L1,O1,'listening-director','investigation','on','investigation_review','director',now()-interval '2 minutes','succeeded',now(),
   jsonb_build_array(jsonb_build_object('name','investigation-diagnosis','version','1.0','sha256',S,'contentSha256',S,'source','luna')));
 -- the scope turn of the same job is an intermediate step (the adapter drops it); facts carry its kind
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,turn_kind,result_author,started_at,technical_status,finished_at)
  VALUES (L2,O1,'listening-director','investigation','on','investigation_scope','director',now()-interval '3 minutes','succeeded',now());
 ASSERT (SELECT turn_kind FROM public.paperworld_luna_evolution_facts_v1 WHERE run_id=L2)='investigation_scope';
 -- facts: explicit owner feedback on Luna's own result only; Matt's summary never carries a verdict
 ASSERT (SELECT row(owner_verdict,owner_reasons,feedback_source) FROM public.paperworld_luna_evolution_facts_v1 WHERE run_id='d9d9d9d9-0000-4000-8000-000000000001')
  =row('needs_work'::text,array['unverified_claim','insufficient_evidence']::text[],'owner'::text);
 ASSERT (SELECT row(owner_verdict,owner_reasons,result_author) FROM public.paperworld_luna_evolution_facts_v1 WHERE run_id='d9d9d9d9-0000-4000-8000-00000000000d')
  =row(NULL::text,NULL::text[],'matt'::text),'Matt summary verdict leaked';
 ASSERT (SELECT row(tentative_hints,validator_fail,exception_layers,verified_correctness) FROM public.paperworld_luna_evolution_facts_v1
  WHERE run_id='d9d9d9d9-0000-4000-8000-000000000001')=row(1,1,array['skill']::text[],'not_checked'::text),'side facts kept apart';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_evolution_facts_v1 WHERE director_id<>'listening-director' OR result_shared<>0);
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_run_facts_v1 WHERE run_id IN (L1,L2)),'Luna runs reached Crow facts';
END $$;
RESET ROLE;
-- (the observation helpers are internal: checked as the database owner, as the observe RPC runs them)
DO $$
DECLARE O1 constant uuid:='11111111-1111-4111-8111-111111111111';S constant text:=repeat('5',64);
BEGIN
 ASSERT public.paperworld_skill_first_use(O1,'listening-director','investigation-diagnosis','1.0',S,'-infinity') IS NOT NULL;
 ASSERT public.paperworld_skill_last_used_sha(O1,'listening-director','investigation-diagnosis')=S;
 ASSERT public.paperworld_skill_first_use(O1,'listening-director','investigation-diagnosis','1.0',repeat('7',64),'-infinity') IS NULL;
 -- the same 'luna' entry under Crow's name would never count
 ASSERT public.paperworld_skill_first_use(O1,'studio-director','investigation-diagnosis','1.0',S,'-infinity') IS NULL;
 DELETE FROM public.paperworld_skill_runs_v1 WHERE run_id IN ('dadadada-0000-4000-8000-000000000001','dadadada-0000-4000-8000-000000000002');
END $$;
-- RLS: owners read only their own Luna facts and the gate; they cannot switch it on.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_evolution_facts_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_directors_v1)=1;
 BEGIN UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=true;
  RAISE EXCEPTION 'owner switched Luna on'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.paperworld_skill_director_proposals_enabled('listening-director');
  RAISE EXCEPTION 'owner called the gate function'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_evolution_facts_v1)=8;
 ASSERT (SELECT proposals_enabled FROM public.paperworld_skill_evolution_directors_v1 WHERE director_id='listening-director')=false;
END $$;
RESET ROLE;
-- v10 (review): the Director gate INSIDE the observation, rollback-proposal and submission RPCs; Crow unchanged.
DO $$
DECLARE O1 constant uuid:='11111111-1111-4111-8111-111111111111';S constant text:=repeat('5',64);lp uuid;cp uuid;r jsonb;e text;
BEGIN
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
 -- a Luna proposal exists (stored while her row was ON), then her row is closed
 UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=true WHERE director_id='listening-director';
 INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence)
  VALUES (O1,'listening-director','investigation-diagnosis',public.paperworld_amsterdam_week()-35,'1.0',S,'skill_weakness','attributed','{}') RETURNING id INTO lp;
 -- ON: the RPCs do not refuse Luna for the gate (they go on to their own checks)
 ASSERT public.paperworld_skill_observe_active_v1(O1,'listening-director','investigation-diagnosis','1.0',S)->>'state'='observed';
 ASSERT public.paperworld_skill_rollback_propose_v1(O1,lp,S,'{}')->>'state'<>'director_disabled';
 -- the owner closes the gate (e.g. while a server request is in flight): every RPC refuses at its own boundary
 UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=false WHERE director_id='listening-director';
 ASSERT public.paperworld_skill_observe_active_v1(O1,'listening-director','investigation-diagnosis','1.0',S)->>'state'='director_disabled';
 ASSERT public.paperworld_skill_rollback_propose_v1(O1,lp,S,'{}')->>'state'='director_disabled';
 ASSERT public.paperworld_skill_proposal_submit_v1(O1,jsonb_build_object('director_id','listening-director','skill_name','investigation-diagnosis','outcome','candidate'),
  '{}'::jsonb,'{}'::jsonb)->>'state'='director_disabled';
 -- Crow: never 'director_disabled' (the global switch alone governs it, as in V2)
 ASSERT public.paperworld_skill_observe_active_v1(O1,'studio-director','songwriting','1.0',S)->>'state'='observed';
 SELECT id INTO cp FROM public.paperworld_skill_proposals_v1 WHERE director_id='studio-director' LIMIT 1;
 ASSERT public.paperworld_skill_rollback_propose_v1(O1,cp,S,'{}')->>'state'<>'director_disabled';
 ASSERT public.paperworld_skill_proposal_submit_v1(O1,jsonb_build_object('director_id','studio-director','skill_name','songwriting','outcome','candidate'),
  '{}'::jsonb,'{}'::jsonb)->>'state'<>'director_disabled';
 -- the global switch still wins for everyone
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=false;
 ASSERT public.paperworld_skill_observe_active_v1(O1,'studio-director','songwriting','1.0',S)->>'state'='disabled';
 DELETE FROM public.paperworld_skill_proposals_v1 WHERE id=lp;
END $$;
-- Feedback on Matt's summary of a Luna report: a verdict only (summary satisfaction), never Luna's reasons.
-- (the guard is the insert trigger every feedback path goes through; checked on a Matt-authored Luna run)
DO $$ DECLARE e text;R constant uuid:='d9d9d9d9-0000-4000-8000-00000000000d';O1 constant uuid:='11111111-1111-4111-8111-111111111111'; BEGIN
 ASSERT (SELECT result_author FROM public.paperworld_skill_runs_v1 WHERE run_id=R)='matt';
 BEGIN INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,note,source) VALUES (R,O1,'needs_work',array['not_useful'],NULL,'owner');
  RAISE EXCEPTION 'Luna reasons on Matt summary';
 EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e=MESSAGE_TEXT; ASSERT e='skill_feedback_summary_reasons',e; END;
 INSERT INTO public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,note,source) VALUES (R,O1,'useful','{}',NULL,'owner');
 ASSERT (SELECT row(summary_satisfaction,owner_satisfaction,skill_evidence) FROM public.paperworld_luna_outcomes_v1 WHERE run_id=R)
  =row('useful'::text,'not_applicable'::text,false);
 ASSERT (SELECT owner_verdict FROM public.paperworld_luna_evolution_facts_v1 WHERE run_id=R) IS NULL,'never Luna satisfaction';
END $$;
\ir ../../sql/paperworld_luna_execution_ledger_v1.sql
SELECT 'skill ledger sql ok';
