-- Luna 2.0, L6: synthetic PostgreSQL test of monitoring storage, controls, caps, quiet hours, RLS.
-- Synthetic data only (no real owner, no real chat).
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
-- Minimal synthetic stand-ins for the existing chat tables (production already has them).
CREATE TABLE public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid NOT NULL,agent_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.paperworld_agent_messages(id uuid PRIMARY KEY,thread_id uuid NOT NULL,owner_id uuid NOT NULL,role text NOT NULL,content text NOT NULL CHECK(char_length(content) BETWEEN 1 AND 2000),created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.paperworld_agent_threads VALUES ('aaaaaaaa-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','matt',now()),
 ('aaaaaaaa-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','listening-director',now());
-- Additive and repeatable.
\ir ../../sql/paperworld_luna_monitor_v1.sql
\ir ../../sql/paperworld_luna_monitor_v1.sql

CREATE SCHEMA t;
CREATE FUNCTION t.as_owner(o uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub',o::text,false) $$;
CREATE FUNCTION t.ev(f uuid,ev text,k text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('dedupe_key',encode(digest(k,'sha256'),'hex'),'finding_id',f,'event',ev,'kind','app_inspection',
  'check_id','inspect.concerts.desktop.view.concerts','area','views','repo','concerts','from_status',CASE WHEN ev='new' THEN '' ELSE 'open' END,
  'to_status',CASE WHEN ev='resolved' THEN 'resolved' ELSE 'open' END,'from_state','','to_state','fail','reason','horizontal_overflow',
  'evidence',jsonb_build_object('overflowPx',42),'run_id',123) $$;
-- Quiet hours are checked with the real clock; the test swaps the function to pin each branch.
CREATE FUNCTION t.quiet(on_ boolean) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 EXECUTE format('create or replace function public.paperworld_luna_monitor_quiet_v1(p_at timestamptz) returns boolean language sql immutable set search_path='''' as $f$ select %s $f$',CASE WHEN on_ THEN 'true' ELSE 'false' END);
END $$;

-- 1. Day / quiet hours in Europe/Amsterdam, across DST.
DO $$ BEGIN
 ASSERT public.paperworld_luna_monitor_quiet_v1('2030-01-15T20:59:00Z')=false,'21:59 CET is not quiet';
 ASSERT public.paperworld_luna_monitor_quiet_v1('2030-01-15T21:00:00Z')=true,'22:00 CET is quiet';
 ASSERT public.paperworld_luna_monitor_quiet_v1('2030-01-16T06:59:00Z')=true,'07:59 CET is quiet';
 ASSERT public.paperworld_luna_monitor_quiet_v1('2030-01-16T07:00:00Z')=false,'08:00 CET is not quiet';
 ASSERT public.paperworld_luna_monitor_quiet_v1('2030-07-15T19:59:00Z')=false,'21:59 CEST';
 ASSERT public.paperworld_luna_monitor_quiet_v1('2030-07-15T20:00:00Z')=true,'22:00 CEST';
 ASSERT public.paperworld_luna_monitor_quiet_v1('2030-07-16T06:00:00Z')=false,'08:00 CEST';
 ASSERT public.paperworld_luna_monitor_day_v1('2030-07-15T22:30:00Z')='2030-07-16','00:30 CEST belongs to the next day';
END $$;

-- 2. Security: definer functions have an empty search_path; only the right roles may call them.
DO $$ BEGIN
 ASSERT (SELECT bool_and(proconfig=array['search_path=""']) FROM pg_proc WHERE proname LIKE 'paperworld_luna_monitor_%' AND prosecdef),'empty search_path';
 ASSERT (SELECT count(*) FROM pg_proc WHERE proname LIKE 'paperworld_luna_monitor_%' AND prosecdef)=3;
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_monitor_record_v1(uuid,jsonb,jsonb,timestamptz)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_monitor_deliver_v1(uuid,text,uuid[],text)','execute');
 ASSERT NOT has_function_privilege('anon','public.paperworld_luna_monitor_control_v1(text)','execute');
 ASSERT has_function_privilege('authenticated','public.paperworld_luna_monitor_control_v1(text)','execute');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_monitor_settings_v1','insert');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_monitor_events_v1','update');
END $$;

-- 3. Nothing runs before approval: no settings row (or mode off) refuses recording and delivery.
DO $$ BEGIN
 BEGIN PERFORM public.paperworld_luna_monitor_record_v1('11111111-1111-4111-8111-111111111111','[]','[]',now());ASSERT false,'off must refuse';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_not_active'; END;
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1('11111111-1111-4111-8111-111111111111','dry_run',array[gen_random_uuid()],'x');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_mode_mismatch'; END;
END $$;

-- 4. Owner controls (as the owner, through RLS): approvals, live gate, pause, kill.
SELECT t.as_owner('11111111-1111-4111-8111-111111111111');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_live');ASSERT false,'live needs a dry run';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_needs_dry_run'; END;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('activate');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_action_not_allowed'; END;
 r:=public.paperworld_luna_monitor_control_v1('approve_dry_run');
 ASSERT r->>'mode'='dry_run',r::text;
 ASSERT (r->>'dry_run_until')::timestamptz BETWEEN now()+interval '7 days'-interval '1 minute' AND now()+interval '7 days'+interval '1 minute';
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_dry_run');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_not_off'; END;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_live');ASSERT false,'not before 7 days';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_dry_run_not_finished'; END;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_settings_v1)=1,'owner sees own settings';
END $$;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_settings_v1)=0,'RLS: other owner sees nothing'; END $$;
RESET ROLE;

-- 5. Recording: the first look is a baseline (no events); later diffs are deduplicated.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; f1 uuid:='f0000000-0000-4000-8000-000000000001'; f2 uuid:='f0000000-0000-4000-8000-000000000002';
BEGIN
 r:=public.paperworld_luna_monitor_record_v1(o,jsonb_build_array(t.ev(f1,'new','a')),jsonb_build_array(jsonb_build_object('finding_id',f1,'status','open','state','fail')),now());
 ASSERT (r->>'baseline')::boolean AND (r->>'inserted')::int=0,r::text;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_events_v1)=0,'baseline announces nothing';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_seen_v1)=1;
 r:=public.paperworld_luna_monitor_record_v1(o,jsonb_build_array(t.ev(f2,'new','b'),t.ev(f2,'new','b')),
  jsonb_build_array(jsonb_build_object('finding_id',f1,'status','open','state','fail'),jsonb_build_object('finding_id',f2,'status','open','state','fail')),now());
 ASSERT NOT (r->>'baseline')::boolean AND (r->>'inserted')::int=1,'duplicate key in one batch stored once: '||r::text;
 r:=public.paperworld_luna_monitor_record_v1(o,jsonb_build_array(t.ev(f2,'new','b')),jsonb_build_array(jsonb_build_object('finding_id',f2,'status','open','state','fail')),now());
 ASSERT (r->>'inserted')::int=0,'same event never twice';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_seen_v1)=1,'snapshot replaced: f1 gone';
 -- A newer event of the same finding supersedes the older undelivered one.
 r:=public.paperworld_luna_monitor_record_v1(o,jsonb_build_array(t.ev(f2,'resolved','c')),'[]',now()+interval '1 second');
 ASSERT (r->>'superseded')::int=1,r::text;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE event='new')='superseded';
 -- Undelivered events expire after 72 hours.
 r:=public.paperworld_luna_monitor_record_v1(o,'[]','[]',now()+interval '73 hours');
 ASSERT (r->>'expired')::int=1,r::text;
 UPDATE public.paperworld_luna_monitor_events_v1 SET delivery='pending' WHERE event='resolved';
 BEGIN PERFORM public.paperworld_luna_monitor_record_v1(o,'{}','[]',now());ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_invalid'; END;
END $$;

-- 6. Delivery: dry run writes NO chat message; pause and quiet hours hold; at most 3 per day.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; e uuid; i int;
BEGIN
 PERFORM t.quiet(false);
 SELECT id INTO e FROM public.paperworld_luna_monitor_events_v1 WHERE delivery='pending';
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1(o,'live',array[e],'x');ASSERT false,'mode must match';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_mode_mismatch'; END;
 UPDATE public.paperworld_luna_monitor_settings_v1 SET paused=true;
 r:=public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'Synthetic');ASSERT r->>'state'='paused',r::text;
 UPDATE public.paperworld_luna_monitor_settings_v1 SET paused=false;
 PERFORM t.quiet(true);
 r:=public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'Synthetic');ASSERT r->>'state'='quiet_hours',r::text;
 PERFORM t.quiet(false);
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_notifications_v1)=0;
 r:=public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'Synthetic dry run');
 ASSERT r->>'state'='delivered' AND (r->>'today')::int=1,r::text;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='dry_run';
 ASSERT (SELECT count(*) FROM public.paperworld_agent_messages)=0,'dry run never writes to the chat';
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'again');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_events_not_pending'; END;
 FOR i IN 2..4 LOOP
  INSERT INTO public.paperworld_luna_monitor_events_v1(owner_id,dedupe_key,finding_id,event,kind,check_id,area,repo,to_status,to_state,reason,detected_at)
  VALUES(o,encode(digest('cap'||i,'sha256'),'hex'),gen_random_uuid(),'new','data_health','freshness.discovery','discovery','concerts','open','stale','older_than_expected',now()) RETURNING id INTO e;
  r:=public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'n'||i);
  ASSERT (r->>'state')=CASE WHEN i<=3 THEN 'delivered' ELSE 'daily_cap' END,i||' '||r::text;
 END LOOP;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_notifications_v1)=3,'never more than 3 a day';
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='pending','held, not dropped';
END $$;

-- 7. Live: only after a 7-day dry run on 7 distinct days; then ONE Matt message per notification.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; e uuid; d int; m jsonb;
BEGIN
 UPDATE public.paperworld_luna_monitor_settings_v1 SET dry_run_approved_at=now()-interval '8 days',dry_run_until=now()-interval '1 day';
 FOR d IN 1..6 LOOP INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at) VALUES(o,'dry_run','done',now()-(d||' days')::interval); END LOOP;
 INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at) VALUES(o,'dry_run','error',now()-interval '7 days');
 PERFORM t.as_owner(o);SET ROLE authenticated;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_live');ASSERT false,'6 good days are not enough';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_dry_run_too_few_days'; END;
 RESET ROLE;
 INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at) VALUES(o,'dry_run','nothing',now()-interval '7 days');
 SET ROLE authenticated;
 r:=public.paperworld_luna_monitor_control_v1('approve_live');ASSERT r->>'mode'='live',r::text;
 RESET ROLE;
 UPDATE public.paperworld_luna_monitor_notifications_v1 SET day=day-1 WHERE owner_id=o AND mode='dry_run' AND text<>'Synthetic dry run';
 SELECT id INTO e FROM public.paperworld_luna_monitor_events_v1 WHERE delivery='pending' LIMIT 1;
 r:=public.paperworld_luna_monitor_deliver_v1(o,'live',array[e],'Luna · Listening Health — synthetic');
 ASSERT r->>'state'='delivered',r::text;
 ASSERT (SELECT count(*) FROM public.paperworld_agent_messages)=1;
 SELECT substr(content,21)::jsonb INTO m FROM public.paperworld_agent_messages;
 ASSERT (SELECT content LIKE '@paperworld-matt:v1:%' AND thread_id='aaaaaaaa-0000-4000-8000-000000000001' AND role='agent' FROM public.paperworld_agent_messages),'Matt thread';
 ASSERT m=jsonb_build_object('director','listening-director','kind','notification','text','Luna · Listening Health — synthetic'),m::text;
 ASSERT (SELECT message_id IS NOT NULL FROM public.paperworld_luna_monitor_notifications_v1 WHERE mode='live');
 -- Kill: everything stops; clearing it returns to off and approvals start over.
 PERFORM t.as_owner(o);SET ROLE authenticated;
 r:=public.paperworld_luna_monitor_control_v1('kill');ASSERT r->>'mode'='off' AND (r->>'killed')::boolean;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_dry_run');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_killed'; END;
 RESET ROLE;
 BEGIN PERFORM public.paperworld_luna_monitor_record_v1(o,'[]','[]',now());ASSERT false,'killed records nothing';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_not_active'; END;
 SET ROLE authenticated;
 r:=public.paperworld_luna_monitor_control_v1('clear_kill');ASSERT r->>'mode'='off' AND NOT (r->>'killed')::boolean AND r->>'dry_run_until' IS NULL;
 RESET ROLE;
END $$;

-- 8. Without a Matt thread a live notification is refused and nothing is stored.
DO $$ DECLARE o uuid:='22222222-2222-4222-8222-222222222222'; e uuid; BEGIN
 INSERT INTO public.paperworld_luna_monitor_settings_v1(owner_id,mode,dry_run_approved_at,dry_run_until,live_approved_at)
 VALUES(o,'live',now()-interval '8 days',now()-interval '1 day',now());
 INSERT INTO public.paperworld_luna_monitor_events_v1(owner_id,dedupe_key,finding_id,event,kind,check_id,area,repo,to_status,to_state,reason,detected_at)
 VALUES(o,encode(digest('x2','sha256'),'hex'),gen_random_uuid(),'new','data_health','freshness.discovery','discovery','concerts','open','stale','older_than_expected',now()) RETURNING id INTO e;
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1(o,'live',array[e],'x');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_no_matt_thread'; END;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_notifications_v1 WHERE owner_id=o)=0;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='pending';
END $$;
\echo 'Luna L6 monitoring SQL OK'
