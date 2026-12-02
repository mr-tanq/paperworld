-- Luna 2.0, L4: synthetic PostgreSQL test of storage, history, idempotency, ordering, owner RLS.
-- Synthetic data only (no real report, no real owner).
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
GRANT USAGE ON SCHEMA auth TO authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,service_role;
-- The migration is additive and can be applied twice.
\ir ../../sql/paperworld_luna_health_v1.sql
\ir ../../sql/paperworld_luna_health_v1.sql

-- Synthetic builders.
CREATE SCHEMA t;
CREATE FUNCTION t.iso(ts timestamptz) RETURNS text LANGUAGE sql AS $$ SELECT to_char(ts AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
CREATE FUNCTION t.meta(wf text,run bigint,at timestamptz,digest text,attempt int DEFAULT 1) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('workflow',wf,'repository','mr-tanq/paperworld','run_id',run,'run_attempt',attempt,'head_sha',repeat('a',40),
  'head_branch','main','event','workflow_dispatch','run_started_at',t.iso(at-interval '1 minute'),'run_updated_at',t.iso(at+interval '1 minute'),
  'artifact_id',run+1000,'artifact_bytes',900,'report_bytes',2000,'report_sha256',digest) $$;
CREATE FUNCTION t.l3(at timestamptz,checks jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('schema','paperworld-listening-inspection-v1','kind','app_inspection','generatedAt',t.iso(at),
  'sources',jsonb_build_object(),'summary',jsonb_build_object(),'checks',checks) $$;
CREATE FUNCTION t.l2(at timestamptz,checks jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('schema','paperworld-listening-health-v2','kind','data_health','generatedAt',t.iso(at),'scheduleSource','checkouts',
  'sources',jsonb_build_object(),'summary',jsonb_build_object(),'checks',checks) $$;
CREATE FUNCTION t.c3(id text,status text,reason text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id',id,'area','views','repo','concerts','status',status,
  'state',('{"pass":"ok","fail":"fail","not_tested":"unknown","blocked":"unknown","inspector_error":"unknown"}'::jsonb)->>status,
  'reason',reason,'evidence',jsonb_build_object('viewport','mobile')) $$;
CREATE FUNCTION t.cov(status text,events int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id','friends.coverage','area','friends','repo','friends','status',status,'state',status,'reason','coverage_complete',
  'evidence',jsonb_build_object('events',events,'auditPublished',events,'countries',2,'countriesWithoutEvents',0,'coverageHistory','not_tested')) $$;
CREATE FUNCTION t.d(n int) RETURNS text LANGUAGE sql AS $$ SELECT lpad(to_hex(n),64,'0') $$;
CREATE FUNCTION t.ingest(meta jsonb,report jsonb,owner uuid DEFAULT '11111111-1111-4111-8111-111111111111') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_luna_ingest_v1(owner,meta,report) $$;
CREATE FUNCTION t.finding(id text) RETURNS public.paperworld_luna_findings_v1 LANGUAGE sql AS $$
 SELECT * FROM public.paperworld_luna_findings_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111' AND check_id=$1 $$;
CREATE FUNCTION t.rejects(meta jsonb,report jsonb,code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.paperworld_luna_ingest_v1('11111111-1111-4111-8111-111111111111',meta,report);
 RAISE EXCEPTION 'accepted, expected %',code;
EXCEPTION WHEN invalid_parameter_value THEN
 IF SQLERRM<>code THEN RAISE EXCEPTION 'expected %, got %',code,SQLERRM; END IF;
END $$;

-- 1. Strict validation: identity, workflow/kind, run window, expiry, check shape.
DO $$ DECLARE n timestamptz:=now()-interval '3 hours'; r jsonb; m jsonb; BEGIN
 r:=t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','view_empty')));
 m:=t.meta('luna-app-inspector.yml',1,n,t.d(1));
 PERFORM t.rejects(m||'{"head_branch":"feature"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"event":"push"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"repository":"someone/fork"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"workflow":"other.yml"}',r,'luna_meta_workflow');
 PERFORM t.rejects(m||'{"workflow":"luna-data-health.yml"}',r,'luna_kind_workflow_mismatch');
 PERFORM t.rejects(m||'{"head_sha":"abc"}',r,'luna_meta_digest');
 PERFORM t.rejects(m||'{"run_id":"1"}',r,'luna_meta_numbers');
 PERFORM t.rejects(m||'{"extra":1}',r,'luna_meta_shape');
 PERFORM t.rejects(m,t.l3(n-interval '1 hour',r->'checks'),'luna_report_outside_run');
 PERFORM t.rejects(t.meta('luna-app-inspector.yml',1,now()-interval '9 days',t.d(1)),t.l3(now()-interval '9 days',r->'checks'),'luna_report_expired');
 PERFORM t.rejects(m,r||'{"generatedAt":"yesterday"}','luna_report_time');
 PERFORM t.rejects(m,r||'{"schema":"paperworld-listening-health-v2"}','luna_kind_workflow_mismatch');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')||'{"state":"fail"}')),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')||'{"text":"page text"}')),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,(SELECT jsonb_agg(t.c3('inspect.concerts.mobile.view.v'||i,'pass','view_rendered')) FROM generate_series(1,401) i)),'luna_report_checks');
 BEGIN PERFORM public.paperworld_luna_ingest_v1('33333333-3333-4333-8333-333333333333',m,r); RAISE EXCEPTION 'unknown owner accepted';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_owner_unknown'; END;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=0,'nothing stored by rejected reports';
END $$;

-- 2. A failure opens a finding; unknown results (not_tested, blocked, inspector_error) open nothing.
DO $$ DECLARE n timestamptz:=now()-interval '3 hours'; res jsonb; BEGIN
 res:=t.ingest(t.meta('luna-app-inspector.yml',10,n,t.d(10)),t.l3(n,jsonb_build_array(
  t.c3('inspect.concerts.mobile.view.archive','fail','view_empty'),
  t.c3('inspect.concerts.mobile.images','blocked','images_not_allowed'),
  t.c3('inspect.concerts.mobile.network','inspector_error','policy_bypass_detected'),
  t.c3('inspect.friends.mobile.view.tonight','not_tested','behind_onboarding'))));
 ASSERT res->>'state'='applied',res::text;
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_findings_v1)=1,'blocked / inspector_error / not_tested open no finding';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_checks_v1)=4,'every check is stored as history';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE to_status='open' AND from_status IS NULL)=1;
END $$;

-- 3. Idempotency: same run attempt and same digest change nothing; same run with other bytes is refused.
DO $$ DECLARE n timestamptz:=now()-interval '3 hours'; res jsonb; r jsonb; BEGIN
 r:=t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','view_empty')));
 res:=t.ingest(t.meta('luna-app-inspector.yml',10,n,t.d(10)),r);ASSERT res->>'state'='duplicate';
 res:=t.ingest(t.meta('luna-app-inspector.yml',11,n,t.d(10)),r);ASSERT res->>'state'='duplicate','the same report bytes from another run are stored once';
 PERFORM t.rejects(t.meta('luna-app-inspector.yml',10,n,t.d(99)),r,'luna_run_conflict');
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=1;
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).occurrences=1;
END $$;

-- 4. Unknown, blocked and inspector_error never close an existing problem.
DO $$ DECLARE n timestamptz:=now()-interval '150 minutes'; BEGIN
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',20,n,t.d(20)),t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','not_tested','failure_not_confirmed'))));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open';
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',21,n+interval '5 minutes',t.d(21)),t.l3(n+interval '5 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','blocked','dependency_blocked'))));
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',22,n+interval '10 minutes',t.d(22)),t.l3(n+interval '10 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','inspector_error','inspector_exception'))));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open','still open';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1)=1,'no transition from unknown results';
END $$;

-- 5. A verified pass resolves; a later failure is a regression.
DO $$ DECLARE n timestamptz:=now()-interval '1 hour'; f public.paperworld_luna_findings_v1; BEGIN
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',30,n,t.d(30)),t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'))));
 f:=t.finding('inspect.concerts.mobile.view.archive');ASSERT f.status='resolved' AND f.resolved_at=date_trunc('milliseconds',n),f.status;
 -- 6. An OLDER report (before the resolving one) is history only: it does not reopen anything.
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',31,n-interval '20 minutes',t.d(31)),t.l3(n-interval '20 minutes',jsonb_build_array(
  t.c3('inspect.concerts.mobile.view.archive','fail','view_empty'),t.c3('inspect.concerts.mobile.settings','fail','settings_not_opened'))));
 ASSERT (SELECT applied=false AND skip_reason='older_than_current' FROM public.paperworld_luna_inspections_v1 WHERE run_id=31);
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='resolved','an old report never replaces newer state';
 ASSERT (t.finding('inspect.concerts.mobile.settings')).id IS NULL,'an old report opens nothing';
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',32,n+interval '30 minutes',t.d(32)),t.l3(n+interval '30 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','loading_stuck'))));
 f:=t.finding('inspect.concerts.mobile.view.archive');
 ASSERT f.status='regressed' AND f.resolved_at IS NULL AND f.reason='loading_stuck' AND f.occurrences=2,f::text;
 ASSERT (SELECT array_agg(coalesce(from_status,'-')||'>'||to_status ORDER BY id) FROM public.paperworld_luna_finding_transitions_v1 WHERE finding_id=f.id)
  =array['->open','open>resolved','resolved>regressed'];
END $$;

-- 7. Friends Edition coverage: trusted snapshots linked to the previous one; a drop opens a finding.
DO $$ DECLARE n timestamptz:=now()-interval '4 hours'; s public.paperworld_luna_snapshots_v1; BEGIN
 PERFORM t.ingest(t.meta('luna-data-health.yml',40,n,t.d(40)),t.l2(n,jsonb_build_array(t.cov('ok',100))));
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='not_tested' AND s.previous_id IS NULL AND s.events=100;
 PERFORM t.ingest(t.meta('luna-data-health.yml',41,n+interval '1 hour',t.d(41)),t.l2(n+interval '1 hour',jsonb_build_array(t.cov('ok',70))));
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='dropped' AND s.previous_id IS NOT NULL;
 ASSERT (t.finding('friends.coverage_history')).status='open';
 -- an UNKNOWN coverage result makes no snapshot (only trusted ones are linked) and closes nothing
 PERFORM t.ingest(t.meta('luna-data-health.yml',42,n+interval '2 hours',t.d(42)),t.l2(n+interval '2 hours',jsonb_build_array(
  jsonb_build_object('id','friends.coverage','area','friends','repo','friends','status','unknown','state','unknown','reason','source_unreadable','evidence','{}'::jsonb))));
 ASSERT (SELECT count(*) FROM public.paperworld_luna_snapshots_v1)=2;
 ASSERT (t.finding('friends.coverage_history')).status='open';
 PERFORM t.ingest(t.meta('luna-data-health.yml',43,n+interval '3 hours',t.d(43)),t.l2(n+interval '3 hours',jsonb_build_array(t.cov('ok',72))));
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='stable' AND (SELECT events FROM public.paperworld_luna_snapshots_v1 WHERE id=s.previous_id)=70,'linked to the previous TRUSTED snapshot';
 ASSERT (t.finding('friends.coverage_history')).status='resolved';
 -- L2 stale and warning open findings like fail
 PERFORM t.ingest(t.meta('luna-data-health.yml',44,n+interval '3 hours 30 minutes',t.d(44)),t.l2(n+interval '3 hours 30 minutes',jsonb_build_array(
  jsonb_build_object('id','freshness.setlists','area','setlists','repo','concerts','status','stale','state','stale','reason','data_older_than_two_intervals','evidence','{}'::jsonb))));
 ASSERT (t.finding('freshness.setlists')).state='stale';
END $$;

-- 8. Owner-only access and triage.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE f uuid; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_findings_v1)>=3;
 SELECT id INTO f FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.mobile.view.archive';
 ASSERT public.paperworld_luna_set_finding_status_v1(f,'acknowledged')='acknowledged';
 ASSERT public.paperworld_luna_set_finding_status_v1(f,'in_progress')='in_progress';
 BEGIN PERFORM public.paperworld_luna_set_finding_status_v1(f,'resolved'); RAISE EXCEPTION 'owner closed a finding by hand';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.paperworld_luna_ingest_v1('11111111-1111-4111-8111-111111111111','{}','{}'); RAISE EXCEPTION 'owner ingested';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_luna_findings_v1 SET status='resolved'; RAISE EXCEPTION 'direct update';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_luna_snapshots_v1(owner_id,subject,generated_at,events,countries,countries_without_events,audit_published,history)
  VALUES('11111111-1111-4111-8111-111111111111','friends_coverage',now(),1,1,0,1,'not_tested'); RAISE EXCEPTION 'direct insert';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=0;ASSERT (SELECT count(*) FROM public.paperworld_luna_checks_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_findings_v1)=0;ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_snapshots_v1)=0;
END $$;
RESET ROLE;
DO $$ DECLARE f uuid; BEGIN
 SELECT id INTO f FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.mobile.view.archive';
 SET LOCAL ROLE authenticated;
 PERFORM set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
 BEGIN PERFORM public.paperworld_luna_set_finding_status_v1(f,'acknowledged'); RAISE EXCEPTION 'other owner changed a finding';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
DO $$ BEGIN
 ASSERT NOT has_table_privilege('anon','public.paperworld_luna_findings_v1','select');
 ASSERT NOT has_function_privilege('anon','public.paperworld_luna_ingest_v1(uuid,jsonb,jsonb)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_ingest_v1(uuid,jsonb,jsonb)','execute');
 ASSERT has_function_privilege('service_role','public.paperworld_luna_ingest_v1(uuid,jsonb,jsonb)','execute');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_findings_v1','update');
 ASSERT (SELECT status FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.mobile.view.archive')='in_progress';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE cause='owner')=2;
END $$;

-- 9. A failure seen while in_progress keeps the owner's state; a pass then resolves it.
DO $$ DECLARE n timestamptz:=now()-interval '10 minutes'; BEGIN
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',50,n,t.d(50)),t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','loading_stuck'))));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='in_progress';
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',51,n+interval '5 minutes',t.d(51)),t.l3(n+interval '5 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'))));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='resolved';
END $$;

-- 10. Retention: reports older than 120 days are purged at the next ingestion; snapshots keep living.
DO $$ DECLARE n timestamptz:=now()-interval '2 minutes'; before int; BEGIN
 UPDATE public.paperworld_luna_inspections_v1 SET ingested_at=now()-interval '200 days' WHERE run_id=40;
 before:=(SELECT count(*) FROM public.paperworld_luna_inspections_v1);
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',60,n,t.d(60)),t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded'))));
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1 WHERE run_id=40)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=before;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_snapshots_v1 WHERE events=100 AND inspection_id IS NULL)=1,'the snapshot outlives its report';
END $$;
-- 11. Byte budget: at most 48 MiB of report bytes; the newest are kept, the oldest go first, whatever their age.
DO $$ DECLARE n timestamptz:=now()-interval '1 minute'; newest uuid; BEGIN
 newest:=(SELECT id FROM public.paperworld_luna_inspections_v1 ORDER BY generated_at DESC,ingested_at DESC,id LIMIT 1);
 -- 100 older synthetic reports of the maximum size (524288 bytes each = 50 MiB)
 INSERT INTO public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,run_started_at,run_updated_at,
  artifact_id,artifact_bytes,report_bytes,report_sha256,generated_at,sources,summary,checks_count,applied,skip_reason)
 SELECT owner_id,kind,schema_name,workflow,repository,5000+g,1,head_sha,run_started_at-g*interval '1 minute',run_updated_at-g*interval '1 minute',
  artifact_id,artifact_bytes,524288,lpad(to_hex(5000+g),64,'f'),generated_at-g*interval '1 minute'-interval '1 hour',sources,summary,checks_count,false,'older_than_current'
 FROM public.paperworld_luna_inspections_v1, generate_series(1,100) g WHERE id=newest;
 PERFORM t.ingest(t.meta('luna-app-inspector.yml',61,n,t.d(61)),t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded'))));
 ASSERT (SELECT sum(report_bytes) FROM public.paperworld_luna_inspections_v1)<=50331648,'inside the budget';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE run_id=61) AND EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE id=newest),'the newest stay';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE run_id=5100),'the oldest go';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE run_id=5001);
 ASSERT NOT has_function_privilege('service_role','public.paperworld_luna_retain_v1(uuid)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_retain_v1(uuid)','execute');
END $$;
SELECT 'Luna L4 storage SQL OK';
