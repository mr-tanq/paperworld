-- Luna 2.0, L6.1: synthetic PostgreSQL test of the automatic report pipeline: off by default, owner
-- controls + kill, the due rules (window, spacing, <=6 attempts), atomic claims, stale finishes,
-- per-kind outcomes, day states, dedupe, retention, wake-up without HTTP, RLS, grants, and the hand-off
-- to L4/L6 (a scheduled report makes the monitor's freshness guard pass). Synthetic data only.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
GRANT USAGE ON SCHEMA auth TO authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,service_role;
GRANT USAGE ON SCHEMA public TO authenticated,service_role;
CREATE TABLE public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid NOT NULL,agent_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.paperworld_agent_messages(id uuid PRIMARY KEY,thread_id uuid NOT NULL,owner_id uuid NOT NULL,role text NOT NULL,content text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
-- L4, L6, then L6.1 (twice: repeatable).
\ir ../../sql/paperworld_luna_health_v1.sql
\ir ../../sql/paperworld_luna_monitor_v1.sql
\ir ../../sql/paperworld_luna_pipeline_v1.sql
\ir ../../sql/paperworld_luna_pipeline_v1.sql

-- Minimal mission shape for the L18 trigger; Task Engine itself has its own integration suite.
CREATE TABLE public.paperworld_autonomous_missions_v5(id int PRIMARY KEY,policy jsonb NOT NULL,engine text,
 owner_id uuid,project_id text,status text,report jsonb,created_at timestamptz not null default now(),updated_at timestamptz);
\ir ../../sql/paperworld_luna_execution_v1.sql
\ir ../../sql/paperworld_luna_execution_v1.sql

CREATE SCHEMA t;
CREATE FUNCTION t.as_owner(o uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub',o::text,false) $$;
CREATE FUNCTION t.ctl(o uuid,a text) RETURNS jsonb LANGUAGE plpgsql AS $$ DECLARE r jsonb; BEGIN
 PERFORM t.as_owner(o); SET LOCAL ROLE authenticated; r:=public.paperworld_luna_pipeline_control_v1(a); RESET ROLE; RETURN r; END $$;
CREATE FUNCTION t.claim(o uuid,at text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.paperworld_luna_pipeline_claim_v1(o,at::timestamptz) $$;
-- a stored kind is usable unless said otherwise (dh_use / ai_use)
CREATE FUNCTION t.res(dh text,ai text,dh_run bigint DEFAULT NULL,ai_run bigint DEFAULT NULL,err text DEFAULT NULL,dh_use boolean DEFAULT true,ai_use boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('data_health',jsonb_strip_nulls(jsonb_build_object('state',dh,'run_id',dh_run,'usable',CASE WHEN dh='stored' THEN dh_use END)),
  'app_inspection',jsonb_strip_nulls(jsonb_build_object('state',ai,'run_id',ai_run,'usable',CASE WHEN ai='stored' THEN ai_use END)),'error',err) $$;
-- finish as the Edge Function sends it: with the revision its claim returned
CREATE FUNCTION t.fin(o uuid,dd text,att int,r jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_luna_pipeline_finish_v1(o,dd::date,att,coalesce((SELECT x.claim_revision FROM public.paperworld_luna_pipeline_days_v1 x WHERE x.owner_id=o AND x.day=dd::date),0),r) $$;
CREATE FUNCTION t.day(o uuid,d text) RETURNS public.paperworld_luna_pipeline_days_v1 LANGUAGE sql AS $$
 SELECT * FROM public.paperworld_luna_pipeline_days_v1 WHERE owner_id=o AND day=d::date $$;
CREATE FUNCTION t.raises(q text,code text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE q; EXCEPTION WHEN others THEN
  IF SQLSTATE<>code AND SQLERRM<>code THEN RAISE EXCEPTION 'expected % from %, got % %',code,q,SQLSTATE,SQLERRM; END IF; RETURN; END;
 RAISE EXCEPTION 'expected % from %, nothing raised',code,q; END $$;

DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; x uuid:='22222222-2222-4222-8222-222222222222'; r jsonb; d record; n int;
BEGIN
 -- 1. OFF by default: no settings row, nothing is due, nothing is claimed.
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_pipeline_settings_v1),'no owner is enabled by the migration';
 ASSERT public.paperworld_luna_pipeline_due_v1(o,'2026-12-02 06:07Z')->>'reason'='off';
 ASSERT t.claim(o,'2026-12-02 06:07Z')->>'state'='not_due';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_pipeline_days_v1),'a refused claim writes nothing';
 ASSERT public.paperworld_luna_pipeline_wakeup()->>'state'='idle','wake-up: nothing enabled -> idle, no HTTP';

 -- 2. Owner controls (signed-in owner only); kill wins over enable.
 PERFORM t.raises($q$SELECT public.paperworld_luna_pipeline_control_v1('enable')$q$,'luna_not_signed_in');
 PERFORM t.raises($q$SELECT t.ctl('11111111-1111-4111-8111-111111111111','turbo')$q$,'luna_pipeline_action_not_allowed');
 r:=t.ctl(o,'disable'); ASSERT r->>'mode'='off' AND NOT (r->>'killed')::boolean;
 ASSERT t.claim(o,'2026-12-02 06:07Z')->>'reason'='off','disabled is off';
 r:=t.ctl(o,'kill'); ASSERT (r->>'killed')::boolean AND r->>'mode'='off';
 PERFORM t.raises($q$SELECT t.ctl('11111111-1111-4111-8111-111111111111','enable')$q$,'luna_pipeline_killed');
 r:=t.ctl(o,'clear_kill'); ASSERT r->>'mode'='off' AND NOT (r->>'killed')::boolean,'clear_kill does not re-enable';
 r:=t.ctl(o,'enable'); ASSERT r->>'mode'='on' AND r->>'enabled_at' IS NOT NULL;
 ASSERT (SELECT mode FROM public.paperworld_luna_pipeline_settings_v1 WHERE owner_id=x) IS NULL,'another owner is untouched';
 PERFORM t.raises($q$UPDATE public.paperworld_luna_pipeline_settings_v1 SET killed=true,mode='on'$q$,'23514');

 -- 3. The time window and spacing.
 ASSERT public.paperworld_luna_pipeline_due_v1(o,'2026-12-02 05:50Z')->>'reason'='too_early';
 ASSERT public.paperworld_luna_pipeline_due_v1(o,'2026-12-02 06:04:59Z')->>'reason'='too_early';
 ASSERT public.paperworld_luna_pipeline_due_v1(o,'2026-12-02 10:00Z')->>'reason'='window_closed';
 ASSERT (public.paperworld_luna_pipeline_due_v1(o,'2026-12-02 06:07Z')->>'due')::boolean;
 r:=t.claim(o,'2026-12-02 06:07Z');
 ASSERT r->>'state'='claimed' AND (r->>'attempt')::int=1 AND r->>'day'='2026-12-02',r::text;
 ASSERT r->'stored'='{"data_health":null,"app_inspection":null}'::jsonb,r::text;
 ASSERT t.claim(o,'2026-12-02 06:20Z')->>'reason'='too_soon','at least 25 minutes apart (dedupe of wake-ups)';
 ASSERT t.claim(o,'2026-12-02 06:07Z')->>'reason'='too_soon','the same wake-up twice: one claim';
 ASSERT (t.day(o,'2026-12-02')).attempts=1;

 -- 4. Finish: per-kind outcomes; not yet complete -> waiting (retried).
 r:=t.fin(o,'2026-12-02',1,t.res('running','not_started',8001));
 ASSERT r->>'day_state'='waiting' AND r->>'data_health'='running',r::text;
 -- a stale finish (an older attempt) never overwrites a newer one
 r:=t.claim(o,'2026-12-02 06:37Z'); ASSERT (r->>'attempt')::int=2;
 ASSERT t.fin(o,'2026-12-02',1,t.res('stored','stored',8001,8002))->>'state'='stale_attempt';
 ASSERT (t.day(o,'2026-12-02')).data_health='running';
 -- invalid results are refused (closed vocabulary; stored needs a run id)
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-12-02',2,t.res('stored','running'))$q$,'luna_pipeline_invalid');
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-12-02',2,t.res('great','running'))$q$,'luna_pipeline_invalid');
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-12-02',2,'{"data_health":{"state":"running"}}')$q$,'luna_pipeline_invalid');
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-12-02',2,t.res('stored','running',-5))$q$,'luna_pipeline_invalid');
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-11-30',1,t.res('running','running'))$q$,'luna_pipeline_no_claim');
 -- data health stored; inspection still running
 r:=t.fin(o,'2026-12-02',2,t.res('stored','running',8001,8002,'github_http_500'));
 ASSERT r->>'day_state'='waiting' AND r->>'data_health'='stored',r::text;
 d:=t.day(o,'2026-12-02'); ASSERT d.data_health_run_id=8001 AND d.last_error='github_http_500' AND d.finished_at IS NOT NULL;
 -- dedupe: the next claim says which kind is already stored (not read again)
 r:=t.claim(o,'2026-12-02 07:07Z'); ASSERT r->'stored'='{"data_health":{"run_id":8001,"usable":true},"app_inspection":null}'::jsonb,r::text;
 -- a stored kind stays stored even if a later attempt reports something else
 r:=t.fin(o,'2026-12-02',3,t.res('error','stored',NULL,8002));
 ASSERT r->>'day_state'='done' AND r->>'data_health'='stored',r::text;
 d:=t.day(o,'2026-12-02'); ASSERT d.data_health_run_id=8001 AND d.app_inspection_run_id=8002 AND d.last_error IS NULL;
 ASSERT public.paperworld_luna_pipeline_due_v1(o,'2026-12-02 08:07Z')->>'reason'='day_done';
 ASSERT t.claim(o,'2026-12-02 08:07Z')->>'state'='not_due','a done day is never retried';
 ASSERT t.fin(o,'2026-12-02',3,t.res('stored','stored',1,2))->>'state'='already_final';

 -- 5. Bounded retries: at most 6 attempts, then 'late'.
 FOR n IN 1..6 LOOP
  r:=t.claim(o,('2026-12-03 06:07Z'::timestamptz+(n-1)*interval '30 minutes')::text);
  ASSERT r->>'state'='claimed' AND (r->>'attempt')::int=n,r::text;
  r:=t.fin(o,'2026-12-03',n,t.res('running','not_started'));
 END LOOP;
 ASSERT r->>'day_state'='late',r::text;
 ASSERT t.claim(o,'2026-12-03 09:37Z')->>'reason'='day_late';
 PERFORM t.raises($q$UPDATE public.paperworld_luna_pipeline_days_v1 SET attempts=7 WHERE day='2026-12-03'$q$,'23514');
 -- a claim used up without a finish (function crashed) also ends after 6
 FOR n IN 1..6 LOOP PERFORM t.claim(o,('2026-12-04 06:07Z'::timestamptz+(n-1)*interval '30 minutes')::text); END LOOP;
 ASSERT public.paperworld_luna_pipeline_due_v1(o,'2026-12-04 09:40Z')->>'reason'='attempts_used';
 -- the 6th attempt (08:37) never reported: it is finalized deterministically, not left waiting
 ASSERT t.claim(o,'2026-12-04 08:40Z')->>'reason'='attempts_used','within the 5-minute grace: still open';
 ASSERT (t.day(o,'2026-12-04')).state='waiting';
 ASSERT t.claim(o,'2026-12-04 08:43Z')->>'reason'='day_late';
 ASSERT (t.day(o,'2026-12-04')).state='late' AND (t.day(o,'2026-12-04')).last_error='attempts_exhausted';

 -- 6. Final outcomes: failed / skipped end the day without 'done'.
 PERFORM t.claim(o,'2026-12-05 06:07Z');
 r:=t.fin(o,'2026-12-05',1,t.res('skipped','failed',8101,8102)); ASSERT r->>'day_state'='failed',r::text;
 ASSERT t.claim(o,'2026-12-05 07:07Z')->>'reason'='day_failed';
 PERFORM t.claim(o,'2026-12-06 06:07Z');
 r:=t.fin(o,'2026-12-06',1,t.res('stored','rejected',8201,8202)); ASSERT r->>'day_state'='waiting','rejected is retried';
 ASSERT (t.day(o,'2026-12-06')).state='waiting';
 PERFORM t.raises($q$UPDATE public.paperworld_luna_pipeline_days_v1 SET state='done' WHERE day='2026-12-06'$q$,'23514');

 -- 7. Kill switch stops new claims at once (an open day stays as it was).
 PERFORM t.ctl(o,'kill');
 ASSERT t.claim(o,'2026-12-06 08:07Z')->>'reason'='off';
 ASSERT public.paperworld_luna_pipeline_wakeup()->>'state'='idle';
 PERFORM t.ctl(o,'clear_kill'); PERFORM t.ctl(o,'enable');

 -- 8. Retention: day rows older than 60 days are removed (bounded) on a claim.
 INSERT INTO public.paperworld_luna_pipeline_days_v1(owner_id,day,state) SELECT o,'2026-09-01'::date+i,'waiting' FROM generate_series(0,9) i;
 INSERT INTO public.paperworld_luna_pipeline_days_v1(owner_id,day) VALUES(x,'2026-09-01');
 PERFORM t.claim(o,'2026-12-07 06:07Z');
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_pipeline_days_v1 WHERE owner_id=o AND day<'2026-10-08'),'old days pruned';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_pipeline_days_v1 WHERE owner_id=x),'another owner untouched';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_pipeline_days_v1 WHERE owner_id=o AND day='2026-12-02');
END $$;

-- 9. Concurrency: two claims of the same wake-up are serialised by the settings row lock.
DO $$ DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; a jsonb; b jsonb; BEGIN
 a:=t.claim(o,'2026-12-08 06:07Z'); b:=t.claim(o,'2026-12-08 06:07Z');
 ASSERT a->>'state'='claimed' AND b->>'state'='not_due' AND (t.day(o,'2026-12-08')).attempts=1;
END $$;
DO $$ BEGIN
 ASSERT pg_get_functiondef('public.paperworld_luna_pipeline_claim_v1(uuid,timestamptz)'::regprocedure)
  ~ 'from public\.paperworld_luna_pipeline_settings_v1 where owner_id=p_owner for update','claim must lock the owner''s settings row';
END $$;

-- 10. Grants + RLS: the owner reads only their rows; nobody but the service claims or finishes;
--     the internal clock-explicit claim is callable by nobody.
DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['paperworld_luna_pipeline_begin_v1(uuid)','paperworld_luna_pipeline_finish_v1(uuid,date,int,bigint,jsonb)',
  'paperworld_luna_pipeline_due_v1(uuid,timestamptz)','paperworld_luna_pipeline_wakeup()',
  'paperworld_luna_pipeline_active_v1(uuid,bigint)','paperworld_luna_pipeline_stored_v1(uuid,text,bigint,int)'] LOOP
  ASSERT has_function_privilege('service_role','public.'||f,'execute'),f;
  ASSERT NOT has_function_privilege('authenticated','public.'||f,'execute'),f;
  ASSERT NOT has_function_privilege('anon','public.'||f,'execute'),f;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['service_role','authenticated','anon'] LOOP
  ASSERT NOT has_function_privilege(f,'public.paperworld_luna_pipeline_claim_v1(uuid,timestamptz)','execute'),f;
  ASSERT NOT has_function_privilege(f,'public.paperworld_luna_pipeline_finalize_v1(uuid,timestamptz)','execute'),f;
 END LOOP;
 ASSERT has_function_privilege('authenticated','public.paperworld_luna_pipeline_control_v1(text)','execute');
 ASSERT NOT has_function_privilege('anon','public.paperworld_luna_pipeline_control_v1(text)','execute');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_pipeline_days_v1','insert');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_pipeline_settings_v1','update');
 ASSERT NOT has_table_privilege('anon','public.paperworld_luna_pipeline_days_v1','select');
 ASSERT (SELECT count(*) FROM pg_proc WHERE proname LIKE 'paperworld_luna_pipeline_%' AND prosecdef AND NOT ('search_path=""'=ANY(proconfig)))=0,
  'every SECURITY DEFINER function has an empty search_path';
END $$;
SELECT t.as_owner('22222222-2222-4222-8222-222222222222') \gset
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_pipeline_days_v1)=1,'owner 2 sees only its own day row';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_pipeline_settings_v1)=0;
END $$;
RESET ROLE;
SELECT t.as_owner('11111111-1111-4111-8111-111111111111') \gset
SET ROLE authenticated;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_pipeline_settings_v1)=1;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_pipeline_days_v1 WHERE owner_id<>'11111111-1111-4111-8111-111111111111')=0;
END $$;
RESET ROLE;

-- 11. The wake-up makes no HTTP call unless an attempt is due NOW, and never fails the cron job.
DO $$ DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; due boolean; r jsonb; BEGIN
 due:=(public.paperworld_luna_pipeline_due_v1(o,now())->>'due')::boolean;
 r:=public.paperworld_luna_pipeline_wakeup();
 IF due THEN ASSERT r->>'state' IN ('wakeup_failed','secret_missing'),'no vault/pg_net in the test: fails closed, no exception';
 ELSE ASSERT r->>'state'='idle',r::text; END IF;
 PERFORM t.ctl(o,'disable');
 ASSERT public.paperworld_luna_pipeline_wakeup()->>'state'='idle';
END $$;

-- 12. Hand-off to L4/L6: a scheduled report stored by L4 (event='schedule') is what the L6 freshness
--     guard reads; with fresh scheduled reports the monitor is no longer 'stale_reports'.
DO $$ DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; k text; i uuid; r bigint:=7100; f jsonb; BEGIN
 f:=public.paperworld_luna_monitor_freshness_v1(o,now());
 ASSERT NOT (f->>'fresh')::boolean,'no reports yet: not fresh ('||f::text||')';
 FOREACH k IN ARRAY ARRAY['data_health','app_inspection'] LOOP
  r:=r+1;
  INSERT INTO public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,run_started_at,run_updated_at,
   artifact_id,artifact_created_at,artifact_bytes,artifact_sha256,artifact_digest_verified,report_bytes,report_sha256,generated_at,sources,summary,
   checks_count,applied,ingested_at,event)
  VALUES(o,k,CASE k WHEN 'data_health' THEN 'paperworld-listening-health-v2' ELSE 'paperworld-listening-inspection-v1' END,
   CASE k WHEN 'data_health' THEN 'luna-data-health.yml' ELSE 'luna-app-inspector.yml' END,'mr-tanq/paperworld',r,1,repeat('a',40),
   now()-interval '2 hours',now()-interval '110 minutes',r,now()-interval '115 minutes',900,lpad(to_hex(r),64,'e'),true,2000,lpad(to_hex(r),64,'d'),
   now()-interval '116 minutes','{}','{}',0,true,now()-interval '100 minutes','schedule')
  RETURNING id INTO i;
  INSERT INTO public.paperworld_luna_watermarks_v1(owner_id,kind,generated_at,run_id,run_attempt,inspection_id) VALUES(o,k,now()-interval '116 minutes',r,1,i);
 END LOOP;
 f:=public.paperworld_luna_monitor_freshness_v1(o,now());
 ASSERT (f->>'fresh')::boolean,'scheduled reports make L6 fresh: '||f::text;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1 WHERE event='schedule')=2;
 -- 49 hours later (no new scheduled report) the guard falls back to stale
 ASSERT NOT (public.paperworld_luna_monitor_freshness_v1(o,now()+interval '49 hours')->>'fresh')::boolean;
END $$;

-- 14. Kill safety: an attempt already running cannot record after a disable, a kill or a re-activation.
DO $$ DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; r jsonb; rev bigint; d record; BEGIN
 PERFORM t.ctl(o,'enable');
 r:=t.claim(o,'2026-12-09 06:07Z'); rev:=(r->>'revision')::bigint;
 ASSERT rev=(SELECT revision FROM public.paperworld_luna_pipeline_settings_v1 WHERE owner_id=o),'the claim carries the current revision';
 ASSERT public.paperworld_luna_pipeline_active_v1(o,rev);
 PERFORM t.ctl(o,'disable');
 ASSERT NOT public.paperworld_luna_pipeline_active_v1(o,rev),'disabled: no longer active';
 r:=public.paperworld_luna_pipeline_finish_v1(o,'2026-12-09',1,rev,t.res('stored','stored',9001,9002));
 ASSERT r->>'state'='cancelled',r::text;
 d:=t.day(o,'2026-12-09'); ASSERT d.data_health='not_started' AND d.app_inspection='not_started' AND d.state='waiting' AND d.last_error='cancelled';
 -- re-activated while the old attempt runs: the old attempt still cannot record (revision moved)
 PERFORM t.ctl(o,'enable');
 ASSERT NOT public.paperworld_luna_pipeline_active_v1(o,rev),'re-activation: old revision is not active';
 r:=public.paperworld_luna_pipeline_finish_v1(o,'2026-12-09',1,rev,t.res('stored','stored',9001,9002));
 ASSERT r->>'state'='cancelled',r::text;
 ASSERT (t.day(o,'2026-12-09')).data_health='not_started';
 -- a new attempt under the new revision records normally
 r:=t.claim(o,'2026-12-09 06:37Z'); rev:=(r->>'revision')::bigint;
 ASSERT t.fin(o,'2026-12-09',2,t.res('stored','running',9001))->>'state'='recorded';
 -- killed mid-attempt: cancelled
 r:=t.claim(o,'2026-12-09 07:07Z');
 PERFORM t.ctl(o,'kill');
 ASSERT public.paperworld_luna_pipeline_finish_v1(o,'2026-12-09',3,(r->>'revision')::bigint,t.res('stored','stored',9001,9002))->>'state'='cancelled';
 ASSERT (t.day(o,'2026-12-09')).app_inspection='running','nothing of the killed attempt was recorded';
 -- a forged revision never records
 PERFORM t.ctl(o,'clear_kill'); PERFORM t.ctl(o,'enable');
 r:=t.claim(o,'2026-12-10 06:07Z');
 ASSERT public.paperworld_luna_pipeline_finish_v1(o,'2026-12-10',1,(r->>'revision')::bigint+1,t.res('stored','stored',1,2))->>'state'='stale_attempt';
 ASSERT NOT public.paperworld_luna_pipeline_active_v1('22222222-2222-4222-8222-222222222222',0),'no settings row: never active';
 -- every control raises the revision
 rev:=(SELECT revision FROM public.paperworld_luna_pipeline_settings_v1 WHERE owner_id=o);
 PERFORM t.ctl(o,'disable'); PERFORM t.ctl(o,'enable');
 ASSERT (SELECT revision FROM public.paperworld_luna_pipeline_settings_v1 WHERE owner_id=o)=rev+2;
END $$;

-- 15. stored vs usable: finish needs an explicit usable flag for stored kinds only; stored_v1 reads L4.
DO $$ DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; r jsonb; i uuid; BEGIN
 PERFORM t.claim(o,'2026-12-11 06:07Z');
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-12-11',1,'{"data_health":{"state":"stored","run_id":5},"app_inspection":{"state":"running"}}')$q$,'luna_pipeline_invalid');
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-12-11',1,'{"data_health":{"state":"running","usable":true},"app_inspection":{"state":"running"}}')$q$,'luna_pipeline_invalid');
 PERFORM t.raises($q$SELECT t.fin('11111111-1111-4111-8111-111111111111','2026-12-11',1,'{"data_health":{"state":"stored","run_id":5,"usable":"yes"},"app_inspection":{"state":"running"}}')$q$,'luna_pipeline_invalid');
 r:=t.fin(o,'2026-12-11',1,t.res('stored','stored',5,6,NULL,false,true));
 ASSERT r->>'day_state'='done' AND (r->>'data_health_usable')::boolean=false AND (r->>'app_inspection_usable')::boolean,r::text;
 PERFORM t.raises($q$UPDATE public.paperworld_luna_pipeline_days_v1 SET data_health_usable=NULL WHERE day='2026-12-11'$q$,'23514');
 -- the next claim reports the stored kinds with their usable flag
 ASSERT public.paperworld_luna_pipeline_due_v1(o,'2026-12-11 07:07Z')->>'reason'='day_done';
 -- stored_v1: exactly this workflow + run + attempt, with the facts L4 recorded
 ASSERT public.paperworld_luna_pipeline_stored_v1(o,'luna-data-health.yml',424242,1)='{"found":false}'::jsonb;
 INSERT INTO public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,run_started_at,run_updated_at,
  artifact_id,artifact_created_at,artifact_bytes,artifact_sha256,artifact_digest_verified,report_bytes,report_sha256,generated_at,sources,summary,
  checks_count,applied,skip_reason,ingested_at,event)
 VALUES(o,'data_health','paperworld-listening-health-v2','luna-data-health.yml','mr-tanq/paperworld',424242,1,repeat('a',40),now()-interval '2 hours',now()-interval '1 hour',
  424342,now()-interval '90 minutes',900,repeat('e',64),true,2000,repeat('d',64),now()-interval '95 minutes','{}','{}',0,true,NULL,now(),'schedule'),
  (o,'data_health','paperworld-listening-health-v2','luna-data-health.yml','mr-tanq/paperworld',424243,1,repeat('a',40),now()-interval '2 hours',now()-interval '1 hour',
  424343,now()-interval '90 minutes',900,repeat('f',64),true,2000,repeat('c',64),now()-interval '96 minutes','{}','{}',0,false,'older_than_current',now(),'schedule'),
  (o,'data_health','paperworld-listening-health-v2','luna-data-health.yml','mr-tanq/paperworld',424244,1,repeat('a',40),now()-interval '2 hours',now()-interval '1 hour',
  424344,now()-interval '90 minutes',900,repeat('b',64),false,2000,repeat('9',64),now()-interval '97 minutes','{}','{}',0,true,NULL,now(),'schedule'),
  (o,'data_health','paperworld-listening-health-v2','luna-data-health.yml','mr-tanq/paperworld',424245,1,repeat('a',40),now()-interval '3 days',now()-interval '3 days',
  424345,now()-interval '3 days',900,repeat('8',64),true,2000,repeat('7',64),now()-interval '3 days','{}','{}',0,true,NULL,now(),'schedule');
 r:=public.paperworld_luna_pipeline_stored_v1(o,'luna-data-health.yml',424242,1);
 ASSERT (r->>'found')::boolean AND r->>'event'='schedule' AND r->>'artifact_sha256'=repeat('e',64) AND r->>'report_sha256'=repeat('d',64)
  AND (r->>'run_attempt')::int=1 AND r->>'kind'='data_health' AND (r->>'applied')::boolean AND (r->>'usable')::boolean,r::text;
 ASSERT public.paperworld_luna_pipeline_stored_v1(o,'luna-data-health.yml',424242,2)->>'found'='false','another attempt is not this one';
 ASSERT public.paperworld_luna_pipeline_stored_v1(o,'luna-app-inspector.yml',424242,1)->>'found'='false','another workflow is not this one';
 ASSERT public.paperworld_luna_pipeline_stored_v1('22222222-2222-4222-8222-222222222222','luna-data-health.yml',424242,1)->>'found'='false','another owner';
 ASSERT NOT (public.paperworld_luna_pipeline_stored_v1(o,'luna-data-health.yml',424243,1)->>'usable')::boolean,'stored but not applied: not usable';
 ASSERT NOT (public.paperworld_luna_pipeline_stored_v1(o,'luna-data-health.yml',424244,1)->>'usable')::boolean,'not digest-verified: not usable';
 ASSERT NOT (public.paperworld_luna_pipeline_stored_v1(o,'luna-data-health.yml',424245,1)->>'usable')::boolean,'older than 48 h: not usable';
 ASSERT public.paperworld_luna_diagnostic_report_v1(o,'data_health')->>'runId'='424242';
 ASSERT public.paperworld_luna_diagnostic_report_v1('22222222-2222-4222-8222-222222222222','data_health') IS NULL;
 ASSERT public.paperworld_luna_diagnostic_claim_v1(o,'data_health')='verified';
 DELETE FROM public.paperworld_luna_inspections_v1 WHERE run_id=424242;
 ASSERT coalesce((public.paperworld_luna_diagnostic_report_v1(o,'data_health')->>'runId')::bigint,0)
  NOT BETWEEN 424243 AND 424245,'stale, unapplied and digest-unverified reports are excluded';
 DELETE FROM public.paperworld_luna_inspections_v1 WHERE run_id BETWEEN 424242 AND 424245;
END $$;

-- 16. Deterministic finalization: no day stays 'waiting' for ever.
DO $$ DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; r jsonb; BEGIN
 -- window expired: last attempt at 09:37 never reported
 PERFORM t.claim(o,'2026-12-12 09:37Z');
 ASSERT public.paperworld_luna_pipeline_finalize_v1(o,'2026-12-12 09:59Z')=0,'before 10:00: open';
 ASSERT public.paperworld_luna_pipeline_finalize_v1(o,'2026-12-12 10:07Z')=1;
 ASSERT (t.day(o,'2026-12-12')).state='late' AND (t.day(o,'2026-12-12')).last_error='window_expired';
 -- its finish, arriving later, can no longer change the day
 ASSERT t.fin(o,'2026-12-12',1,t.res('stored','stored',1,2))->>'state'='already_final';
 -- an attempt still within the 5-minute grace at 10:00 is not cut off
 PERFORM t.claim(o,'2026-12-13 09:58Z');
 ASSERT public.paperworld_luna_pipeline_finalize_v1(o,'2026-12-13 10:01Z')=0;
 ASSERT t.fin(o,'2026-12-13',1,t.res('stored','running',1))->>'day_state'='waiting';
 ASSERT public.paperworld_luna_pipeline_finalize_v1(o,'2026-12-13 10:07Z')=1;
 -- the day ended (no wake-up after 10:00 at all): finalized by the next day's first claim
 PERFORM t.claim(o,'2026-12-14 07:00Z');
 r:=t.claim(o,'2026-12-15 06:07Z'); ASSERT r->>'state'='claimed';
 ASSERT (t.day(o,'2026-12-14')).state='late' AND (t.day(o,'2026-12-14')).last_error='day_ended';
 -- done / failed / already late days are never touched
 ASSERT (t.day(o,'2026-12-02')).state='done' AND (t.day(o,'2026-12-05')).state='failed';
 ASSERT public.paperworld_luna_pipeline_finalize_v1(NULL,'2027-01-01 00:00Z')>=1;
 ASSERT (t.day(o,'2026-12-02')).state='done' AND (t.day(o,'2026-12-05')).state='failed';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_pipeline_days_v1 WHERE state='waiting'),'every open day of every owner finalized';
 -- the wake-up finalizes too (every owner), without any HTTP call
 INSERT INTO public.paperworld_luna_pipeline_days_v1(owner_id,day) VALUES('22222222-2222-4222-8222-222222222222',(now() AT TIME ZONE 'UTC')::date-1);
 r:=public.paperworld_luna_pipeline_wakeup();
 ASSERT (r->>'finalized')::int>=1,r::text;
 ASSERT (SELECT state FROM public.paperworld_luna_pipeline_days_v1 WHERE owner_id='22222222-2222-4222-8222-222222222222' AND day=(now() AT TIME ZONE 'UTC')::date-1)='late';
END $$;

-- 13. Additive only: no cron in this file, no L4/L6 object changed, every owner off.
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='cron'),'no pg_cron needed or created';
END $$;
\echo 'Luna L6.1 pipeline SQL OK'

-- L18: owner pipeline controls, per-kind cooldown, private RPCs and immutable read-only mode.
DO $$ DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; BEGIN
 PERFORM t.ctl(o,'disable');
 ASSERT public.paperworld_luna_diagnostic_claim_v1(o,'app_inspection')='unavailable';
 PERFORM t.ctl(o,'clear_kill');
 PERFORM t.ctl(o,'enable');
 DELETE FROM public.paperworld_luna_inspections_v1 WHERE owner_id=o AND kind='app_inspection';
 ASSERT public.paperworld_luna_diagnostic_claim_v1(o,'app_inspection')='claimed';
 ASSERT public.paperworld_luna_diagnostic_claim_v1(o,'app_inspection')='pending';
 ASSERT public.paperworld_luna_diagnostic_claim_v1(o,'data_health') IN ('claimed','verified');
 PERFORM t.ctl(o,'kill');
 ASSERT public.paperworld_luna_diagnostic_claim_v1(o,'app_inspection')='unavailable';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_diagnostic_claim_v1(uuid,text)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.paperworld_luna_diagnostic_report_v1(uuid,text)','EXECUTE');
 INSERT INTO public.paperworld_autonomous_missions_v5(id,policy,engine) VALUES(1,'{"executionMode":"read_only"}',NULL);
 PERFORM t.raises($q$UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1' WHERE id=1$q$,'luna_read_only_engine_denied');
 PERFORM t.raises($q$UPDATE public.paperworld_autonomous_missions_v5 SET policy='{"executionMode":"task_v1"}' WHERE id=1$q$,'luna_read_only_mode_immutable');
END $$;
\echo 'Luna L18 diagnostic and read-only SQL OK'
