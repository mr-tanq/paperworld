-- Luna 2.0, L6: synthetic PostgreSQL test of monitoring storage, controls, freshness, epochs,
-- concurrency, evidence status, caps, quiet hours, retention, RLS.
-- Synthetic data only (no real owner, no real chat, no real report).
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
-- The real L4 storage (the monitor reads its watermarks and reports), then L6. Both additive and repeatable.
\ir ../../sql/paperworld_luna_health_v1.sql
\ir ../../sql/paperworld_luna_monitor_v1.sql
\ir ../../sql/paperworld_luna_monitor_v1.sql

CREATE SCHEMA t;
CREATE SEQUENCE t.run START 1000;
CREATE FUNCTION t.as_owner(o uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub',o::text,false) $$;
CREATE FUNCTION t.ev(f uuid,ev text,k text,st text DEFAULT 'complete') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('dedupe_key',encode(digest(k,'sha256'),'hex'),'finding_id',f,'event',ev,'kind','app_inspection',
  'check_id','inspect.concerts.desktop.view.concerts','area','views','repo','concerts','from_status',CASE WHEN ev='new' THEN '' ELSE 'open' END,
  'to_status',CASE WHEN ev='resolved' THEN 'resolved' ELSE 'open' END,'from_state','','to_state','fail','reason','horizontal_overflow',
  'evidence',jsonb_build_object('overflowPx',42),'evidence_status',st,'inspection_id','c0000000-0000-4000-8000-000000000001','run_id',123) $$;
CREATE FUNCTION t.seen(VARIADIC f uuid[]) RETURNS jsonb LANGUAGE sql AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('finding_id',x,'status','open','state','fail')),'[]') FROM unnest(f) x $$;
-- A synthetic L4 report (inspection row) and, by default, the watermark pointing at it.
CREATE FUNCTION t.report(o uuid,k text,at timestamptz,applied boolean DEFAULT true,verified boolean DEFAULT true,wm boolean DEFAULT true,ingested timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE r bigint:=nextval('t.run'); i uuid; BEGIN
 INSERT INTO public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,run_started_at,run_updated_at,
  artifact_id,artifact_created_at,artifact_bytes,artifact_sha256,artifact_digest_verified,report_bytes,report_sha256,generated_at,sources,summary,
  checks_count,applied,skip_reason,ingested_at)
 VALUES(o,k,CASE k WHEN 'data_health' THEN 'paperworld-listening-health-v2' ELSE 'paperworld-listening-inspection-v1' END,
  CASE k WHEN 'data_health' THEN 'luna-data-health.yml' ELSE 'luna-app-inspector.yml' END,'mr-tanq/paperworld',r,1,repeat('a',40),
  at-interval '1 minute',at+interval '1 minute',r,at+interval '30 seconds',900,lpad(to_hex(r),64,'e'),verified,2000,lpad(to_hex(r),64,'d'),at,'{}','{}',0,
  applied,CASE WHEN applied THEN NULL ELSE 'older_than_current' END,coalesce(ingested,at+interval '5 minutes'))
 RETURNING id INTO i;
 IF wm THEN
  INSERT INTO public.paperworld_luna_watermarks_v1(owner_id,kind,generated_at,run_id,run_attempt,inspection_id) VALUES(o,k,at,r,1,i)
  ON CONFLICT (owner_id,kind) DO UPDATE SET generated_at=excluded.generated_at,run_id=excluded.run_id,inspection_id=excluded.inspection_id;
 END IF;
 RETURN i;
END $$;
CREATE FUNCTION t.fresh(o uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM t.report(o,'data_health',now()-interval '1 hour');PERFORM t.report(o,'app_inspection',now()-interval '1 hour'); END $$;
-- One run as the Edge Function does it: read epoch + revision, then record.
CREATE FUNCTION t.rec(o uuid,ev jsonb,seen jsonb,at timestamptz DEFAULT now()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_luna_monitor_record_v1(o,s.epoch,s.snapshot_revision,ev,seen,at) FROM public.paperworld_luna_monitor_settings_v1 s WHERE s.owner_id=o $$;
CREATE FUNCTION t.pending_ev(o uuid,k text,detected timestamptz DEFAULT now()) RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO public.paperworld_luna_monitor_events_v1(owner_id,epoch,dedupe_key,finding_id,event,kind,check_id,area,repo,to_status,to_state,reason,evidence_status,detected_at)
 SELECT o,greatest(s.epoch,1),encode(digest(k,'sha256'),'hex'),gen_random_uuid(),'new','data_health','freshness.discovery','discovery','concerts','open','stale','older_than_expected','missing',detected
 FROM public.paperworld_luna_monitor_settings_v1 s WHERE s.owner_id=o RETURNING id $$;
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

-- 2. Security: every function has an empty search_path; only the right roles may call them.
DO $$ BEGIN
 ASSERT (SELECT bool_and(proconfig=array['search_path=""']) FROM pg_proc WHERE proname LIKE 'paperworld_luna_monitor_%'),'empty search_path everywhere';
 ASSERT (SELECT count(*) FROM pg_proc WHERE proname LIKE 'paperworld_luna_monitor_%' AND prosecdef)=4;
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_monitor_record_v1(uuid,int,bigint,jsonb,jsonb,timestamptz)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_monitor_deliver_v1(uuid,text,uuid[],text)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_monitor_log_v1(uuid,text,text,int,int,int,timestamptz)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_monitor_freshness_v1(uuid,timestamptz)','execute');
 ASSERT NOT has_function_privilege('anon','public.paperworld_luna_monitor_control_v1(text)','execute');
 ASSERT has_function_privilege('authenticated','public.paperworld_luna_monitor_control_v1(text)','execute');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_monitor_settings_v1','insert');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_monitor_events_v1','update');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_monitor_evaluations_v1','insert');
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE relname='paperworld_luna_monitor_evaluations_v1');
END $$;

-- 3. Nothing runs before approval: no settings row (or mode off) refuses recording and delivery.
DO $$ BEGIN
 BEGIN PERFORM public.paperworld_luna_monitor_record_v1('11111111-1111-4111-8111-111111111111',0,0,'[]','[]',now());ASSERT false,'off must refuse';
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
 ASSERT r->>'mode'='dry_run' AND (r->>'epoch')::int=1,r::text;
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

-- 5. Freshness: no judgement unless BOTH current reports are applied, digest-verified and <= 48 h old.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; f1 uuid:='f0000000-0000-4000-8000-000000000001'; rev bigint;
BEGIN
 SELECT snapshot_revision INTO rev FROM public.paperworld_luna_monitor_settings_v1 WHERE owner_id=o;
 r:=t.rec(o,'[]',t.seen(f1));
 ASSERT r->>'state'='stale_reports' AND r#>>'{kinds,data_health,state}'='missing' AND r#>>'{kinds,app_inspection,state}'='missing',r::text;
 PERFORM t.report(o,'data_health',now()-interval '1 hour');
 PERFORM t.report(o,'app_inspection',now()-interval '49 hours');
 r:=t.rec(o,'[]',t.seen(f1));
 ASSERT r->>'state'='stale_reports' AND r#>>'{kinds,data_health,state}'='fresh' AND r#>>'{kinds,app_inspection,state}'='stale','one old report blocks: '||r::text;
 PERFORM t.report(o,'app_inspection',now()-interval '1 hour',verified:=false);
 r:=t.rec(o,'[]',t.seen(f1));
 ASSERT r->>'state'='stale_reports' AND r#>>'{kinds,app_inspection,state}'='unverified',r::text;
 PERFORM t.report(o,'app_inspection',now()-interval '1 hour',applied:=false);
 r:=t.rec(o,'[]',t.seen(f1));
 ASSERT r->>'state'='stale_reports' AND r#>>'{kinds,app_inspection,state}'='unverified','not applied: '||r::text;
 PERFORM t.report(o,'app_inspection',now()+interval '1 hour');
 r:=t.rec(o,'[]',t.seen(f1));
 ASSERT r->>'state'='stale_reports' AND r#>>'{kinds,app_inspection,state}'='stale','a report from the future is not fresh: '||r::text;
 -- A stale run changes nothing at all.
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_seen_v1)=0;
 ASSERT (SELECT baseline_at IS NULL AND snapshot_revision=rev FROM public.paperworld_luna_monitor_settings_v1 WHERE owner_id=o);
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_evaluations_v1)=0;
 PERFORM t.report(o,'app_inspection',now()-interval '47 hours');
 r:=t.rec(o,'[]',t.seen(f1));
 ASSERT r->>'state'='baseline' AND (r->>'revision')::bigint=rev+1,r::text;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_evaluations_v1)=2,'both judged reports recorded';
END $$;

-- 6. Concurrency: a run that read an older revision never overwrites the newer snapshot.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; f1 uuid:='f0000000-0000-4000-8000-000000000001'; f2 uuid:='f0000000-0000-4000-8000-000000000002';
 rev bigint; ep int;
BEGIN
 SELECT snapshot_revision,epoch INTO rev,ep FROM public.paperworld_luna_monitor_settings_v1 WHERE owner_id=o;
 -- Two runs start together and read the same revision; the first records ...
 r:=public.paperworld_luna_monitor_record_v1(o,ep,rev,jsonb_build_array(t.ev(f2,'new','race')),t.seen(f1,f2),now());
 ASSERT r->>'state'='recorded' AND (r->>'revision')::bigint=rev+1,r::text;
 -- ... the older one is refused and changes nothing.
 r:=public.paperworld_luna_monitor_record_v1(o,ep,rev,jsonb_build_array(t.ev(f1,'resolved','late')),t.seen(f1),now());
 ASSERT r->>'state'='stale_run',r::text;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_seen_v1 WHERE owner_id=o)=2,'newer snapshot kept';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_monitor_events_v1 WHERE dedupe_key=encode(digest('late','sha256'),'hex')),'no events from a stale run';
 r:=public.paperworld_luna_monitor_record_v1(o,ep+1,rev+1,'[]',t.seen(f1),now());
 ASSERT r->>'state'='stale_run','wrong epoch refused';
 DELETE FROM public.paperworld_luna_monitor_events_v1;
 PERFORM t.rec(o,'[]',t.seen(f1));
END $$;

-- 7. Recording: deduplication, supersede, expiry.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; f1 uuid:='f0000000-0000-4000-8000-000000000001'; f2 uuid:='f0000000-0000-4000-8000-000000000002';
BEGIN
 r:=t.rec(o,jsonb_build_array(t.ev(f2,'new','b'),t.ev(f2,'new','b')),t.seen(f1,f2));
 ASSERT NOT (r->>'baseline')::boolean AND (r->>'inserted')::int=1,'duplicate key in one batch stored once: '||r::text;
 ASSERT (SELECT epoch FROM public.paperworld_luna_monitor_events_v1)=1,'event carries its epoch';
 r:=t.rec(o,jsonb_build_array(t.ev(f2,'new','b')),t.seen(f2));
 ASSERT (r->>'inserted')::int=0,'same event never twice';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_seen_v1)=1,'snapshot replaced: f1 gone';
 -- A newer event of the same finding supersedes the older undelivered one.
 r:=t.rec(o,jsonb_build_array(t.ev(f2,'resolved','c')),'[]',now()+interval '1 second');
 ASSERT (r->>'superseded')::int=1,r::text;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE event='new')='superseded';
 -- Undelivered events expire after 72 hours.
 UPDATE public.paperworld_luna_monitor_events_v1 SET detected_at=now()-interval '73 hours' WHERE event='resolved';
 r:=t.rec(o,'[]','[]');
 ASSERT (r->>'expired')::int=1,r::text;
 UPDATE public.paperworld_luna_monitor_events_v1 SET delivery='pending',detected_at=now() WHERE event='resolved';
 BEGIN PERFORM t.rec(o,'{}','[]');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_invalid'; END;
END $$;

-- 8. Evidence status: only an event whose exact check + report were read can be 'complete'.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; f3 uuid:='f0000000-0000-4000-8000-000000000003'; e jsonb;
BEGIN
 e:=t.ev(f3,'new','ev-missing')-'evidence_status';
 r:=t.rec(o,jsonb_build_array(e),t.seen(f3));
 ASSERT (SELECT evidence_status FROM public.paperworld_luna_monitor_events_v1 WHERE finding_id=f3)='missing','absent status is never complete';
 e:=t.ev(f3,'worsened','ev-bad','complete')-'inspection_id';
 BEGIN PERFORM t.rec(o,jsonb_build_array(e),t.seen(f3));ASSERT false,'complete needs its report';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM t.rec(o,jsonb_build_array(t.ev(f3,'worsened','ev-x','proven')),t.seen(f3));ASSERT false;
 EXCEPTION WHEN check_violation THEN NULL; END;
 r:=t.rec(o,jsonb_build_array(t.ev(f3,'worsened','ev-u','unavailable')),t.seen(f3));
 ASSERT (SELECT evidence_status FROM public.paperworld_luna_monitor_events_v1 WHERE dedupe_key=encode(digest('ev-u','sha256'),'hex'))='unavailable';
 DELETE FROM public.paperworld_luna_monitor_events_v1 WHERE finding_id=f3;
END $$;

-- 9. Delivery: dry run writes NO chat message; pause and quiet hours hold; at most 3 per day; current epoch only.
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
 -- An event from another epoch is never delivered, even if it is still marked pending.
 UPDATE public.paperworld_luna_monitor_events_v1 SET epoch=epoch+5 WHERE id=e;
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'old epoch');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_events_not_pending'; END;
 UPDATE public.paperworld_luna_monitor_events_v1 SET epoch=epoch-5 WHERE id=e;
 r:=public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'Synthetic dry run');
 ASSERT r->>'state'='delivered' AND (r->>'today')::int=1,r::text;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='dry_run';
 ASSERT (SELECT count(*) FROM public.paperworld_agent_messages)=0,'dry run never writes to the chat';
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'again');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_events_not_pending'; END;
 FOR i IN 2..4 LOOP
  e:=t.pending_ev(o,'cap'||i);
  r:=public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'n'||i);
  ASSERT (r->>'state')=CASE WHEN i<=3 THEN 'delivered' ELSE 'daily_cap' END,i||' '||r::text;
 END LOOP;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_notifications_v1)=3,'never more than 3 a day';
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='pending','held, not dropped';
END $$;

-- 10. Live gate: 7 days + 7 good days are NOT enough; NEW verified reports must have been judged.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; d int; ep int; i uuid; det text; appr timestamptz:=now()-interval '8 days';
BEGIN
 UPDATE public.paperworld_luna_monitor_settings_v1 SET dry_run_approved_at=appr,dry_run_until=appr+interval '7 days' WHERE owner_id=o;
 SELECT epoch INTO ep FROM public.paperworld_luna_monitor_settings_v1 WHERE owner_id=o;
 DELETE FROM public.paperworld_luna_monitor_evaluations_v1;
 FOR d IN 1..6 LOOP INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at) VALUES(o,'dry_run','nothing',now()-(d||' days')::interval); END LOOP;
 INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at) VALUES(o,'dry_run','stale_reports',now()-interval '7 days');
 PERFORM t.as_owner(o);SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_live');ASSERT false,'stale runs do not count as days';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_dry_run_too_few_days'; END;
 RESET ROLE;
 INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at) VALUES(o,'dry_run','nothing',now()-interval '7 days');
 -- Seven days of re-reading the SAME old reports: refused.
 FOR d IN 1..3 LOOP
  i:=t.report(o,'data_health',appr-(d||' days')::interval,wm:=false);
  INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep,i,'data_health',appr-(d||' days')::interval,now()-(d||' hours')::interval);
  i:=t.report(o,'app_inspection',appr-(d||' days')::interval,wm:=false);
  INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep,i,'app_inspection',appr-(d||' days')::interval,now()-(d||' hours')::interval);
 END LOOP;
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_live');ASSERT false,'old reports never count';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_dry_run_no_new_reports';
  GET STACKED DIAGNOSTICS det=PG_EXCEPTION_DETAIL; ASSERT det='app_inspection,data_health',det; END;
 RESET ROLE;
 -- New data_health reports on 3 days; app inspection 3 reports but on 2 days only: refused, names the kind.
 FOR d IN 1..3 LOOP
  i:=t.report(o,'data_health',appr+(d||' days')::interval,wm:=false);
  INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep,i,'data_health',appr+(d||' days')::interval,appr+(d||' days')::interval+interval '1 hour');
  i:=t.report(o,'app_inspection',appr+(least(d,2)||' days')::interval+(d||' minutes')::interval,wm:=false);
  INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep,i,'app_inspection',appr+(least(d,2)||' days')::interval,appr+(d||' days')::interval+interval '1 hour');
 END LOOP;
 -- An unverified new report, a new report of ANOTHER epoch, and one "evaluated" before it was ingested do not count either.
 i:=t.report(o,'app_inspection',appr+interval '4 days',verified:=false,wm:=false);
 INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep,i,'app_inspection',appr+interval '4 days',appr+interval '4 days 1 hour');
 i:=t.report(o,'app_inspection',appr+interval '5 days',wm:=false);
 INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep+1,i,'app_inspection',appr+interval '5 days',appr+interval '5 days 1 hour');
 i:=t.report(o,'app_inspection',appr+interval '6 days',wm:=false,ingested:=appr+interval '6 days 2 hours');
 INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep,i,'app_inspection',appr+interval '6 days',appr+interval '6 days 1 hour');
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_live');ASSERT false,'app inspection on 2 days only';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_dry_run_no_new_reports';
  GET STACKED DIAGNOSTICS det=PG_EXCEPTION_DETAIL; ASSERT det='app_inspection',det; END;
 RESET ROLE;
 i:=t.report(o,'app_inspection',appr+interval '3 days',wm:=false);
 INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,ep,i,'app_inspection',appr+interval '3 days',appr+interval '3 days 1 hour');
 SET LOCAL ROLE authenticated;
 r:=public.paperworld_luna_monitor_control_v1('approve_live');ASSERT r->>'mode'='live',r::text;
 RESET ROLE;
END $$;

-- 11. Live: ONE Matt CHAT message per notification (kind chat_notice) — never a phone push.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; e uuid; m jsonb;
BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_events_v1 WHERE delivery='pending')=0,'approve_live retires dry-run leftovers';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_events_v1 WHERE delivery='retired')=1;
 UPDATE public.paperworld_luna_monitor_notifications_v1 SET day=day-1 WHERE owner_id=o AND mode='dry_run' AND text<>'Synthetic dry run';
 e:=t.pending_ev(o,'live-1');
 r:=public.paperworld_luna_monitor_deliver_v1(o,'live',array[e],'Luna · Listening Health — synthetic "notification" text');
 ASSERT r->>'state'='delivered',r::text;
 ASSERT (SELECT count(*) FROM public.paperworld_agent_messages)=1;
 SELECT substr(content,21)::jsonb INTO m FROM public.paperworld_agent_messages;
 ASSERT (SELECT content LIKE '@paperworld-matt:v1:%' AND thread_id='aaaaaaaa-0000-4000-8000-000000000001' AND role='agent' FROM public.paperworld_agent_messages),'Matt thread';
 ASSERT m=jsonb_build_object('director','listening-director','kind','chat_notice','text','Luna · Listening Health — synthetic "notification" text'),m::text;
 -- The exact filter of paperworld_push_wakeup() (sql/paperworld_push_notifications_v1.sql) never matches it.
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_agent_messages WHERE content LIKE '@paperworld-matt:v1:%' AND content LIKE '%"notification"%'),'no phone push';
 ASSERT (SELECT message_id IS NOT NULL FROM public.paperworld_luna_monitor_notifications_v1 WHERE mode='live');
END $$;

-- 12. Restart safety: off / kill retire pending events; a new dry-run approval is a NEW epoch with a NEW baseline.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; e uuid; f9 uuid:='f0000000-0000-4000-8000-000000000009'; rev bigint;
BEGIN
 e:=t.pending_ev(o,'before-kill');
 SELECT snapshot_revision INTO rev FROM public.paperworld_luna_monitor_settings_v1 WHERE owner_id=o;
 PERFORM t.as_owner(o);SET LOCAL ROLE authenticated;
 r:=public.paperworld_luna_monitor_control_v1('kill');ASSERT r->>'mode'='off' AND (r->>'killed')::boolean;
 BEGIN PERFORM public.paperworld_luna_monitor_control_v1('approve_dry_run');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_killed'; END;
 RESET ROLE;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='retired','kill retires pending';
 ASSERT (SELECT snapshot_revision>rev FROM public.paperworld_luna_monitor_settings_v1 WHERE owner_id=o),'in-flight runs invalidated';
 BEGIN PERFORM public.paperworld_luna_monitor_record_v1(o,1,rev,'[]','[]',now());ASSERT false,'killed records nothing';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_not_active'; END;
 SET LOCAL ROLE authenticated;
 r:=public.paperworld_luna_monitor_control_v1('clear_kill');ASSERT r->>'mode'='off' AND NOT (r->>'killed')::boolean AND r->>'dry_run_until' IS NULL;
 r:=public.paperworld_luna_monitor_control_v1('approve_dry_run');ASSERT r->>'mode'='dry_run' AND (r->>'epoch')::int=2,r::text;
 RESET ROLE;
 ASSERT (SELECT baseline_at IS NULL FROM public.paperworld_luna_monitor_settings_v1 WHERE owner_id=o),'new baseline required';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_seen_v1 WHERE owner_id=o)=0,'old snapshot cleared';
 -- Even an old event forced back to pending cannot be delivered in the new epoch.
 UPDATE public.paperworld_luna_monitor_events_v1 SET delivery='pending' WHERE id=e;
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1(o,'dry_run',array[e],'carried over');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_events_not_pending'; END;
 UPDATE public.paperworld_luna_monitor_events_v1 SET delivery='retired' WHERE id=e;
 -- First run of the new epoch: a baseline, announces nothing — even with events offered.
 PERFORM t.fresh(o);
 r:=t.rec(o,jsonb_build_array(t.ev(f9,'new','b')),t.seen(f9));
 ASSERT r->>'state'='baseline' AND (r->>'inserted')::int=0,r::text;
 -- The same dedupe key as in epoch 1 is a different event in epoch 2.
 r:=t.rec(o,jsonb_build_array(t.ev(f9,'new','b')),t.seen(f9));
 ASSERT (r->>'inserted')::int=1,r::text;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_events_v1 WHERE dedupe_key=encode(digest('b','sha256'),'hex'))=2;
 -- off also retires pending.
 PERFORM t.as_owner(o);SET LOCAL ROLE authenticated;
 PERFORM public.paperworld_luna_monitor_control_v1('off');
 RESET ROLE;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_events_v1 WHERE delivery='pending')=0,'off retires pending';
END $$;

-- 13. Retention (free plan): bounded, at most 500 rows per table per call.
DO $$ DECLARE r jsonb; o uuid:='11111111-1111-4111-8111-111111111111'; n uuid; e uuid;
BEGIN
 DELETE FROM public.paperworld_luna_monitor_runs_v1;
 INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at)
 SELECT o,'dry_run','nothing',now()-interval '61 days' FROM generate_series(1,700);
 r:=public.paperworld_luna_monitor_log_v1(o,'dry_run','nothing',0,0,0,now());
 ASSERT (r#>>'{pruned,runs}')::int=500,'at most 500 per call: '||r::text;
 r:=public.paperworld_luna_monitor_log_v1(o,'dry_run','stale_reports',0,0,0,now());
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_runs_v1)=2,'old runs gone, new kept';
 INSERT INTO public.paperworld_luna_monitor_runs_v1(owner_id,mode,outcome,started_at)
 SELECT o,'dry_run','nothing',now()-interval '1 day' FROM generate_series(1,1100);
 PERFORM public.paperworld_luna_monitor_log_v1(o,'dry_run','nothing',0,0,0,now());
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_runs_v1)=1000,'max 1000 runs';
 BEGIN PERFORM public.paperworld_luna_monitor_log_v1(o,'dry_run','anything',0,0,0,now());ASSERT false;
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- Events: old terminal ones go; pending never; a notification goes only once nothing points at it.
 UPDATE public.paperworld_luna_monitor_events_v1 SET detected_at=now()-interval '121 days';
 e:=t.pending_ev(o,'old-pending',now()-interval '121 days');
 UPDATE public.paperworld_luna_monitor_notifications_v1 SET created_at=now()-interval '121 days';
 SELECT id INTO n FROM public.paperworld_luna_monitor_notifications_v1 ORDER BY id LIMIT 1;
 INSERT INTO public.paperworld_luna_monitor_events_v1(owner_id,epoch,dedupe_key,finding_id,event,kind,check_id,area,repo,to_status,to_state,reason,evidence_status,detected_at,delivery,notification_id)
 VALUES(o,2,encode(digest('recent-sent','sha256'),'hex'),gen_random_uuid(),'new','data_health','freshness.discovery','discovery','concerts','open','stale','older_than_expected','missing',now(),'dry_run',n);
 r:=public.paperworld_luna_monitor_log_v1(o,'dry_run','nothing',0,0,0,now());
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_events_v1 WHERE delivery<>'pending' AND detected_at<now()-interval '120 days')=0,r::text;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='pending','pending kept';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_notifications_v1)=1 AND EXISTS(SELECT 1 FROM public.paperworld_luna_monitor_notifications_v1 WHERE id=n),
  'referenced notification kept, others pruned: '||r::text;
 -- Max 5000 terminal events.
 INSERT INTO public.paperworld_luna_monitor_events_v1(owner_id,epoch,dedupe_key,finding_id,event,kind,check_id,area,repo,to_status,to_state,reason,evidence_status,detected_at,delivery)
 SELECT o,2,encode(digest('bulk'||g,'sha256'),'hex'),gen_random_uuid(),'new','data_health','freshness.discovery','discovery','concerts','open','stale','older_than_expected','missing',now()-(g||' seconds')::interval,'expired'
 FROM generate_series(1,5100) g;
 PERFORM public.paperworld_luna_monitor_log_v1(o,'dry_run','nothing',0,0,0,now());
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_events_v1 WHERE delivery<>'pending')=5000,'max 5000 terminal events';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_monitor_events_v1 WHERE notification_id=n),'newest kept';
 -- Evaluations older than 120 days go.
 INSERT INTO public.paperworld_luna_monitor_evaluations_v1 VALUES(o,9,gen_random_uuid(),'data_health',now()-interval '130 days',now()-interval '121 days');
 r:=public.paperworld_luna_monitor_log_v1(o,'dry_run','nothing',0,0,0,now());
 ASSERT (r#>>'{pruned,evaluations}')::int=1,r::text;
END $$;

-- 14. Without a Matt thread a live notification is refused and nothing is stored.
DO $$ DECLARE o uuid:='22222222-2222-4222-8222-222222222222'; e uuid; BEGIN
 INSERT INTO public.paperworld_luna_monitor_settings_v1(owner_id,mode,epoch,dry_run_approved_at,dry_run_until,live_approved_at)
 VALUES(o,'live',1,now()-interval '8 days',now()-interval '1 day',now());
 e:=t.pending_ev(o,'x2');
 BEGIN PERFORM public.paperworld_luna_monitor_deliver_v1(o,'live',array[e],'x');ASSERT false;
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_monitor_no_matt_thread'; END;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_monitor_notifications_v1 WHERE owner_id=o)=0;
 ASSERT (SELECT delivery FROM public.paperworld_luna_monitor_events_v1 WHERE id=e)='pending';
END $$;
\echo 'Luna L6 monitoring SQL OK'
