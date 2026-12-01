-- Isolated PostgreSQL integration; synthetic identities, no network/AI.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth; CREATE SCHEMA cron;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
CREATE TABLE cron.job(jobid bigint PRIMARY KEY,jobname text UNIQUE,schedule text,command text,active boolean);
INSERT INTO cron.job VALUES(1,'paperworld-push','* * * * *','select public.paperworld_push_wakeup()',true);
CREATE FUNCTION cron.alter_job(job_id bigint,command text) RETURNS void LANGUAGE sql AS $$ UPDATE cron.job SET command=$2 WHERE jobid=$1 $$;
CREATE TABLE public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid REFERENCES auth.users(id),agent_id text,unique(id,owner_id));
INSERT INTO public.paperworld_agent_threads VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','matt'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222','matt');
CREATE TABLE public.paperworld_agent_messages(id uuid PRIMARY KEY,thread_id uuid,owner_id uuid,role text,content text,created_at timestamptz default now(),foreign key(thread_id,owner_id) references public.paperworld_agent_threads(id,owner_id));
CREATE FUNCTION public.paperworld_push_wakeup() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"state":"idle"}'::jsonb $$;
\ir ../../sql/paperworld_dave_calendar_v1.sql
\ir ../../sql/paperworld_dave_reminders_v1.sql
\ir ../../sql/paperworld_dave_reminders_v1.sql
INSERT INTO public.paperworld_dave_calendar_v1(owner_id,anchor_date,anchor_day,timezone,days,paused) VALUES
 ('11111111-1111-4111-8111-111111111111','2030-03-30',1,'Europe/Amsterdam',
 '[{"label":"private fixture A","training":true,"time":"12:00"},{"label":"rest","training":false},{"label":"unknown","training":true}]',false),
 ('22222222-2222-4222-8222-222222222222','2030-03-31',1,'Europe/Amsterdam',
 '[{"label":"private fixture B","training":true,"time":"00:10"}]',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM cron.job)=1;
 ASSERT (SELECT command FROM cron.job WHERE jobid=1)='select public.paperworld_dave_push_tick_v1()';
 ASSERT public.paperworld_dave_stage_due_v1('2030-03-30 10:30Z')=0,'not opted in';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_dave_stage_due_v1(timestamptz)','execute');
 ASSERT NOT has_function_privilege('anon','public.paperworld_dave_push_tick_v1()','execute');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_dave_reminder_settings_v1','update');
END $$;
INSERT INTO public.paperworld_dave_reminder_settings_v1 VALUES
 ('11111111-1111-4111-8111-111111111111',true,30,'2030-03-29 00:00Z'),
 ('22222222-2222-4222-8222-222222222222',false,30,'2030-03-29 00:00Z');
DO $$ BEGIN
 ASSERT public.paperworld_dave_stage_due_v1('2030-03-30 10:29Z')=0,'not early';
 ASSERT public.paperworld_dave_stage_due_v1('2030-03-30 10:30Z')=1,'first due slot';
 ASSERT public.paperworld_dave_stage_due_v1('2030-03-30 10:31Z')=0,'idempotent';
 ASSERT public.paperworld_dave_stage_due_v1('2030-03-31 09:30Z')=0,'rest day after DST';
 ASSERT public.paperworld_dave_stage_due_v1('2030-04-01 09:30Z')=0,'unknown time not invented';
 ASSERT public.paperworld_dave_stage_due_v1('2030-04-02 09:46Z')=0,'no stale catch-up';
 ASSERT public.paperworld_dave_stage_due_v1('2030-04-05 09:30Z')=1,'cycle and DST';
 ASSERT (SELECT count(*) FROM public.paperworld_agent_messages WHERE owner_id='11111111-1111-4111-8111-111111111111')=2;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_agent_messages WHERE content LIKE '%private fixture%');
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_agent_messages WHERE owner_id='22222222-2222-4222-8222-222222222222');
END $$;
UPDATE public.paperworld_dave_reminder_settings_v1 SET enabled=true WHERE owner_id='22222222-2222-4222-8222-222222222222';
DO $$ BEGIN
 ASSERT public.paperworld_dave_stage_due_v1('2030-03-30 22:40Z')=1,'lead crosses midnight';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_dave_reminder_slots_v1 WHERE owner_id='22222222-2222-4222-8222-222222222222' AND local_day='2030-03-31');
END $$;
UPDATE public.paperworld_dave_calendar_v1 SET paused=true WHERE owner_id='11111111-1111-4111-8111-111111111111';
UPDATE public.paperworld_dave_reminder_settings_v1 SET enabled_at='2030-04-08 21:00Z' WHERE owner_id='22222222-2222-4222-8222-222222222222';
DO $$ BEGIN
 ASSERT public.paperworld_dave_stage_due_v1('2030-04-08 09:30Z')=0,'paused plan';
 ASSERT public.paperworld_dave_stage_due_v1('2030-04-08 20:40Z')=0,'pre-activation slot suppressed';
 ASSERT public.paperworld_dave_push_tick_v1()->>'state'='idle','existing push remains callable';
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_dave_reminder_settings_v1)=1;
 ASSERT (SELECT count(*) FROM public.paperworld_dave_reminder_slots_v1)=2;
END $$;
RESET ROLE;
-- A failure in Dave staging must not suppress existing push.
CREATE OR REPLACE FUNCTION public.paperworld_dave_stage_due_v1(p_now timestamptz) RETURNS integer LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$;
DO $$ DECLARE result jsonb; BEGIN
 result:=public.paperworld_dave_push_tick_v1();
 ASSERT result->>'state'='idle' AND result->'dave'->>'state'='failed';
END $$;
SELECT 'Dave reminders SQL OK';
