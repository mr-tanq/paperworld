-- Luna 2.0, L4: synthetic PostgreSQL test of storage, history, idempotency, ordering, trust, owner RLS.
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
-- L9: the same test, with the trusted-resolution guard installed (psql -v with_l9=1). Legitimate
-- ingestion must behave exactly the same.
\if :{?with_l9}
\ir luna-l9-stack.sql
\endif

-- Synthetic builders.
CREATE SCHEMA t;
CREATE FUNCTION t.iso(ts timestamptz) RETURNS text LANGUAGE sql AS $$ SELECT to_char(ts AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
CREATE FUNCTION t.meta(wf text,run bigint,at timestamptz,digest text,attempt int DEFAULT 1) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('workflow',wf,'repository','mr-tanq/paperworld','run_id',run,'run_attempt',attempt,'head_sha',repeat('a',40),
  'head_branch','main','event','workflow_dispatch','run_started_at',t.iso(at-interval '1 minute'),'run_updated_at',t.iso(at+interval '1 minute'),
  'artifact_id',run+1000,'artifact_created_at',t.iso(at+interval '30 seconds'),'artifact_bytes',900,'artifact_sha256',lpad(to_hex(run),64,'e'),
  'artifact_digest_verified',true,'report_bytes',2000,'report_sha256',digest) $$;
CREATE FUNCTION t.summary(kind text,checks jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_object_agg(s,(SELECT count(*) FROM jsonb_array_elements(checks) x WHERE x->>'status'=s))
 FROM unnest(CASE kind WHEN 'data_health' THEN array['ok','warning','fail','stale','unknown'] ELSE array['pass','fail','not_tested','blocked','inspector_error'] END) s $$;
-- An inspection report. By default each app's inspected version is proven, its deployment fully verified
-- (deployed = latest main = inventory) and every viewport's network was judged, unless the checks say otherwise.
CREATE FUNCTION t.l3(at timestamptz,checks jsonb,verified boolean DEFAULT true,net boolean DEFAULT true,deployed boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE a jsonb:=checks; s text;
BEGIN
 FOR s IN SELECT DISTINCT split_part(x->>'id','.',2) FROM jsonb_array_elements(checks) x WHERE x->>'id' LIKE 'inspect.%' LOOP
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(checks) x WHERE x->>'id'='deployment.'||s) THEN
   a:=a||jsonb_build_array(jsonb_build_object('id','deployment.'||s,'area','deployment','repo',s,
    'status',CASE WHEN verified AND deployed THEN 'pass' ELSE 'not_tested' END,'state',CASE WHEN verified AND deployed THEN 'ok' ELSE 'unknown' END,
    'reason',CASE WHEN NOT verified THEN 'deployed_version_unknown' WHEN deployed THEN 'deployed_is_latest_main' ELSE 'deployed_differs_from_inventory' END,
    'evidence','{}'::jsonb));
  END IF;
 END LOOP;
 IF net THEN
  FOR s IN SELECT DISTINCT split_part(x->>'id','.',2)||'.'||split_part(x->>'id','.',3) FROM jsonb_array_elements(checks) x WHERE x->>'id' LIKE 'inspect.%' LOOP
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(checks) x WHERE x->>'id'='inspect.'||s||'.network') THEN
    a:=a||jsonb_build_array(jsonb_build_object('id','inspect.'||s||'.network','area','network','repo',split_part(s,'.',1),'status','pass','state','ok',
     'reason','policy_enforced','evidence',jsonb_build_object('viewport',split_part(s,'.',2))));
   END IF;
  END LOOP;
 END IF;
 RETURN jsonb_build_object('schema','paperworld-listening-inspection-v1','kind','app_inspection','generatedAt',t.iso(at),
  'sources',jsonb_build_object('concerts',jsonb_build_object('inspectedSha',CASE WHEN verified THEN repeat('b',40) END),
   'friends',jsonb_build_object('inspectedSha',CASE WHEN verified THEN repeat('c',40) END)),
  'summary',t.summary('app_inspection',a),'checks',a);
END $$;
CREATE FUNCTION t.l2(at timestamptz,checks jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('schema','paperworld-listening-health-v2','kind','data_health','generatedAt',t.iso(at),'scheduleSource','checkouts',
  'sources',jsonb_build_object(),'summary',t.summary('data_health',checks),'checks',checks) $$;
CREATE FUNCTION t.c3(id text,status text,reason text,ev jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id',id,'area','views','repo',split_part(id,'.',2),'status',status,
  'state',('{"pass":"ok","fail":"fail","not_tested":"unknown","blocked":"unknown","inspector_error":"unknown"}'::jsonb)->>status,
  'reason',reason,'evidence',jsonb_build_object('viewport',split_part(id,'.',3))||ev) $$;
-- a viewport's coverage check
CREATE FUNCTION t.covl3(scope text,views int,settings boolean DEFAULT true,back boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $$
 SELECT t.c3('inspect.'||scope||'.coverage',CASE WHEN views>=3 AND settings AND back THEN 'pass' ELSE 'not_tested' END,
  CASE WHEN views>=3 AND settings AND back THEN 'full_coverage' ELSE 'partial_coverage' END,
  jsonb_build_object('viewsTotal',3,'viewsTested',views,'settingsTested',settings,'backTested',back)) $$;
CREATE FUNCTION t.cov(status text,events int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id','friends.coverage','area','friends','repo','friends','status',status,'state',status,'reason','coverage_complete',
  'evidence',jsonb_build_object('events',events,'auditPublished',events,'countries',2,'countriesWithoutEvents',0)) $$;
CREATE FUNCTION t.d(n int) RETURNS text LANGUAGE sql AS $$ SELECT lpad(to_hex(n),64,'0') $$;
CREATE FUNCTION t.ingest(meta jsonb,report jsonb,owner uuid DEFAULT '11111111-1111-4111-8111-111111111111') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_luna_ingest_v1(owner,meta,report) $$;
-- ingest an inspection report at time `at` as run `run`
CREATE FUNCTION t.i3(run int,at timestamptz,checks jsonb,verified boolean DEFAULT true,net boolean DEFAULT true,deployed boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $$
 SELECT t.ingest(t.meta('luna-app-inspector.yml',run,at,t.d(run)),t.l3(at,checks,verified,net,deployed)) $$;
-- Settings and Back tested (pass) in a viewport
CREATE FUNCTION t.sb(scope text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(t.c3('inspect.'||scope||'.settings','pass','settings_opened_and_closed'),t.c3('inspect.'||scope||'.back','pass','back_returned')) $$;
CREATE FUNCTION t.i2(run int,at timestamptz,checks jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT t.ingest(t.meta('luna-data-health.yml',run,at,t.d(run)),t.l2(at,checks)) $$;
-- the CURRENT cause of a check (or, when none is current, its latest finding)
CREATE FUNCTION t.finding(cid text) RETURNS public.paperworld_luna_findings_v1 LANGUAGE sql AS $$
 SELECT * FROM public.paperworld_luna_findings_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111' AND check_id=$1
 ORDER BY is_current_cause DESC,updated_at DESC LIMIT 1 $$;
CREATE FUNCTION t.cause(cid text,why text) RETURNS public.paperworld_luna_findings_v1 LANGUAGE sql AS $$
 SELECT * FROM public.paperworld_luna_findings_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111' AND check_id=$1 AND reason=$2 $$;
CREATE FUNCTION t.use(run int,cid text) RETURNS text LANGUAGE sql AS $$
 SELECT finding_use||coalesce(':'||finding_use_reason,'') FROM public.paperworld_luna_checks_v1 c JOIN public.paperworld_luna_inspections_v1 i ON i.id=c.inspection_id
 WHERE i.run_id=$1 AND c.check_id=$2 $$;
CREATE FUNCTION t.rejects(meta jsonb,report jsonb,code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.paperworld_luna_ingest_v1('11111111-1111-4111-8111-111111111111',meta,report);
 RAISE EXCEPTION 'accepted, expected %',code;
EXCEPTION WHEN invalid_parameter_value THEN
 IF SQLERRM<>code THEN RAISE EXCEPTION 'expected %, got %',code,SQLERRM; END IF;
END $$;

-- 1. Strict validation: identity, nulls and types, workflow/kind, run attempt and artifact times, check shape, summary.
DO $$ DECLARE n timestamptz:=now()-interval '3 hours'; r jsonb; m jsonb; k text; BEGIN
 r:=t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','view_empty')));
 m:=t.meta('luna-app-inspector.yml',1,n,t.d(1));
 PERFORM t.rejects(m||'{"head_branch":"feature"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"event":"push"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"event":"pull_request"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"event":"workflow_run"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"event":"Schedule"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"repository":"someone/fork"}',r,'luna_meta_identity');
 PERFORM t.rejects(m||'{"workflow":"other.yml"}',r,'luna_meta_workflow');
 PERFORM t.rejects(m||'{"workflow":"luna-data-health.yml"}',r,'luna_kind_workflow_mismatch');
 PERFORM t.rejects(m||'{"head_sha":"abc"}',r,'luna_meta_digest');
 PERFORM t.rejects(m||'{"artifact_sha256":"xyz"}',r,'luna_meta_digest');
 PERFORM t.rejects(m||'{"run_id":"1"}',r,'luna_meta_numbers');
 PERFORM t.rejects(m||'{"run_id":"abc"}',r,'luna_meta_numbers');
 PERFORM t.rejects(m||'{"run_id":1.5}',r,'luna_meta_numbers');
 PERFORM t.rejects(m||'{"run_attempt":0}',r,'luna_meta_numbers');
 PERFORM t.rejects(m||'{"run_attempt":1e12}',r,'luna_meta_numbers');
 PERFORM t.rejects(m||'{"report_bytes":600000}',r,'luna_meta_size');
 PERFORM t.rejects(m||'{"extra":1}',r,'luna_meta_shape');
 PERFORM t.rejects(m-'artifact_created_at',r,'luna_meta_shape');
 PERFORM t.rejects(NULL,r,'luna_meta_shape');
 -- explicit nulls: every provenance field is required and typed
 FOREACH k IN ARRAY array['workflow','repository','head_sha','head_branch','event','run_started_at','run_updated_at','report_sha256',
  'artifact_sha256','artifact_created_at'] LOOP PERFORM t.rejects(m||jsonb_build_object(k,NULL),r,'luna_meta_type'); END LOOP;
 FOREACH k IN ARRAY array['run_id','run_attempt','artifact_id','artifact_bytes','report_bytes'] LOOP
  PERFORM t.rejects(m||jsonb_build_object(k,NULL),r,'luna_meta_numbers'); END LOOP;
 PERFORM t.rejects(m||'{"artifact_digest_verified":null}',r,'luna_meta_type');
 PERFORM t.rejects(m||'{"artifact_digest_verified":"yes"}',r,'luna_meta_type');
 PERFORM t.rejects(m||'{"run_started_at":"yesterday"}',r,'luna_meta_time');
 -- the artifact must come from THIS attempt; the report before the artifact
 PERFORM t.rejects(m||jsonb_build_object('artifact_created_at',t.iso(n-interval '1 hour')),r,'luna_artifact_outside_run');
 PERFORM t.rejects(m||jsonb_build_object('artifact_created_at',t.iso(n+interval '1 hour')),r,'luna_artifact_outside_run');
 PERFORM t.rejects(m||jsonb_build_object('artifact_created_at',t.iso(n-interval '3 minutes'),'run_started_at',t.iso(n-interval '4 minutes')),r,'luna_report_after_artifact');
 PERFORM t.rejects(m,t.l3(n-interval '1 hour',r->'checks'),'luna_report_outside_run');
 PERFORM t.rejects(t.meta('luna-app-inspector.yml',1,now()-interval '9 days',t.d(1)),t.l3(now()-interval '9 days',r->'checks'),'luna_report_expired');
 PERFORM t.rejects(m,r||'{"generatedAt":"yesterday"}','luna_report_time');
 PERFORM t.rejects(m,r||'{"generatedAt":null}','luna_report_shape');
 PERFORM t.rejects(m,r||'{"schema":"paperworld-listening-health-v2"}','luna_kind_workflow_mismatch');
 PERFORM t.rejects(m,NULL,'luna_report_shape');
 PERFORM t.rejects(m,r||'{"extra":1}','luna_report_shape');
 PERFORM t.rejects(m,r||'{"scheduleSource":"checkouts"}','luna_report_shape');
 PERFORM t.rejects(m,r||'{"sources":null}','luna_report_shape');
 PERFORM t.rejects(m,r-'summary','luna_report_shape');
 PERFORM t.rejects(m,r||'{"checks":{}}','luna_report_shape');
 PERFORM t.rejects(m,r||'{"sources":{"evil":{}}}','luna_report_sources');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')||'{"state":"fail"}')),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')||'{"text":"page text"}')),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')||'{"reason":null}')),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')||'{"evidence":null}')),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')||'{"repo":"friends"}')),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.evil.mobile.load','pass','document_loaded'))),'luna_report_check');
 PERFORM t.rejects(m,t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded'),t.c3('inspect.concerts.mobile.load','fail','document_http_error'))),'luna_report_check_duplicate');
 PERFORM t.rejects(m,t.l3(n,(SELECT jsonb_agg(t.c3('inspect.concerts.mobile.view.v'||chr(97+i%26)||chr(97+i/26),'pass','view_rendered')) FROM generate_series(1,401) i)),'luna_report_checks');
 PERFORM t.rejects(t.meta('luna-data-health.yml',1,n,t.d(1)),t.l2(n,jsonb_build_array(t.cov('ok',-5))),'luna_report_check');
 -- the summary must equal the checks
 PERFORM t.rejects(m,r||'{"summary":{"pass":0,"fail":0,"not_tested":0,"blocked":0,"inspector_error":0}}','luna_report_summary');
 PERFORM t.rejects(m,r||jsonb_build_object('summary',(r->'summary')||'{"ok":0}'),'luna_report_summary');
 PERFORM t.rejects(m,r||jsonb_build_object('summary',(r->'summary')-'blocked'),'luna_report_summary');
 PERFORM t.rejects(m,r||jsonb_build_object('summary',(r->'summary')||'{"fail":"1"}'),'luna_report_summary');
 BEGIN PERFORM public.paperworld_luna_ingest_v1('33333333-3333-4333-8333-333333333333',m,r); RAISE EXCEPTION 'unknown owner accepted';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_owner_unknown'; END;
 BEGIN PERFORM public.paperworld_luna_ingest_v1(NULL,m,r); RAISE EXCEPTION 'null owner accepted';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_owner_unknown'; END;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=0,'nothing stored by rejected reports';
 -- every SECURITY DEFINER function runs with an EMPTY search_path
 ASSERT (SELECT bool_and(proconfig=array['search_path=""']) FROM pg_proc WHERE proname LIKE 'paperworld_luna_%' AND prosecdef),'empty search_path';
 ASSERT (SELECT count(*) FROM pg_proc WHERE proname IN ('paperworld_luna_begin_ingest_v1','paperworld_luna_retain_v1','paperworld_luna_ingest_v1',
  'paperworld_luna_set_finding_status_v1') AND prosecdef)=4;
END $$;

-- 2. A failure opens a finding; unknown results (not_tested, blocked, inspector_error) open nothing.
DO $$ DECLARE n timestamptz:=now()-interval '3 hours'; res jsonb; BEGIN
 res:=t.i3(10,n,jsonb_build_array(
  t.c3('inspect.concerts.mobile.view.archive','fail','view_empty'),t.covl3('concerts.mobile',3),
  t.c3('inspect.concerts.mobile.images','blocked','images_not_allowed'),
  t.c3('inspect.friends.mobile.view.tonight','not_tested','behind_onboarding'))||t.sb('concerts.mobile'));
 ASSERT res->>'state'='applied',res::text;
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_findings_v1)=1,'blocked / not_tested open no finding';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_checks_v1)=10,'every artifact check is stored as history';
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).coverage='["inspect.concerts.mobile.back","inspect.concerts.mobile.network","inspect.concerts.mobile.settings","inspect.concerts.mobile.view.archive"]'::jsonb,
  'coverage = the ids of the checks actually tested';
 ASSERT t.use(10,'inspect.concerts.mobile.view.archive')='open_or_resolve';
 ASSERT t.use(10,'inspect.concerts.mobile.images')='none:unknown_state';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE to_status='open' AND from_status IS NULL)=1;
END $$;

-- 3. Idempotency: same run attempt and same digest change nothing; same run with other bytes is refused.
DO $$ DECLARE n timestamptz:=now()-interval '3 hours'; res jsonb; r jsonb; BEGIN
 r:=t.l3(n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','view_empty'),t.covl3('concerts.mobile',3),
  t.c3('inspect.concerts.mobile.images','blocked','images_not_allowed'),
  t.c3('inspect.friends.mobile.view.tonight','not_tested','behind_onboarding'))||t.sb('concerts.mobile'));
 res:=t.ingest(t.meta('luna-app-inspector.yml',10,n,t.d(10)),r);ASSERT res->>'state'='duplicate';
 res:=t.ingest(t.meta('luna-app-inspector.yml',11,n,t.d(10)),r);ASSERT res->>'state'='duplicate','the same report bytes from another run are stored once';
 PERFORM t.rejects(t.meta('luna-app-inspector.yml',10,n,t.d(99)),r,'luna_run_conflict');
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=1;
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).occurrences=1;
END $$;

-- 4. Unknown, blocked and inspector_error never close an existing problem.
DO $$ DECLARE n timestamptz:=now()-interval '170 minutes'; BEGIN
 PERFORM t.i3(20,n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','not_tested','failure_not_confirmed')));
 PERFORM t.i3(21,n+interval '1 minute',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','blocked','dependency_blocked')));
 PERFORM t.i3(22,n+interval '2 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','inspector_error','inspector_exception')));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open','still open';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1)=1,'no transition from unknown results';
END $$;

-- 5. UNTRUSTED inspection results neither open nor close app findings (per viewport).
DO $$ DECLARE n timestamptz:=now()-interval '160 minutes'; BEGIN
 -- 5a. policy bypass in the mobile viewport: its pass resolves nothing, its failure opens nothing;
 --     the desktop viewport of the same report is unaffected
 PERFORM t.i3(23,n,jsonb_build_array(
  t.c3('inspect.concerts.mobile.network','inspector_error','policy_bypass_detected'),
  t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',3),
  t.c3('inspect.concerts.mobile.settings','fail','settings_not_opened'),
  t.c3('inspect.concerts.desktop.view.archive','fail','view_empty'),t.covl3('concerts.desktop',3)));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open','a pass beside a policy bypass is no recovery';
 ASSERT (t.finding('inspect.concerts.mobile.settings')).id IS NULL,'a failure beside a policy bypass opens nothing';
 ASSERT t.use(23,'inspect.concerts.mobile.view.archive')='none:policy_bypass_detected';
 ASSERT (t.finding('inspect.concerts.desktop.view.archive')).status='open','the other viewport is trusted';
 -- 5b. network not judged at all in that viewport
 PERFORM t.i3(24,n+interval '1 minute',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',3)),true,false);
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT t.use(24,'inspect.concerts.mobile.view.archive')='none:network_not_judged';
 -- 5c. the inspected version is uncertain (inspectedSha null): nothing in that app moves
 PERFORM t.i3(25,n+interval '2 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',3),
  t.c3('inspect.concerts.mobile.back','fail','back_did_not_return')),false);
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT (t.finding('inspect.concerts.mobile.back')).id IS NULL;
 ASSERT t.use(25,'inspect.concerts.mobile.view.archive')='none:version_unverified';
 -- 5d. an Inspector error anywhere in the viewport
 PERFORM t.i3(26,n+interval '3 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',3),
  t.c3('inspect.concerts.mobile.load','inspector_error','inspector_exception')));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT t.use(26,'inspect.concerts.mobile.view.archive')='none:inspector_error_in_viewport';
 -- 5e. a pass only on the re-check (the first attempt failed) is not a recovery
 PERFORM t.i3(27,n+interval '4 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','passed_on_recheck'),t.covl3('concerts.mobile',3)));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT t.use(27,'inspect.concerts.mobile.view.archive')='none:passed_on_recheck';
 -- 5f. a PARTIAL pass: the view passes, but Settings and Back (tested when the problem was seen) are not tested
 PERFORM t.i3(28,n+interval '5 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',1,false,false)));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open','a partial pass is not a full recovery';
 ASSERT t.use(28,'inspect.concerts.mobile.view.archive')='none:partial_coverage';
 -- 5g. the SAME NUMBER of tested checks, but other ones (identity, not counts): still not a recovery
 PERFORM t.i3(29,n+interval '6 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),
  t.c3('inspect.concerts.mobile.view.tonight','pass','view_rendered'),t.c3('inspect.concerts.mobile.view.lineup','pass','view_rendered'),t.covl3('concerts.mobile',3,false,false)));
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open','other checks do not replace the ones tested at failure';
 ASSERT t.use(29,'inspect.concerts.mobile.view.archive')='none:partial_coverage';
 -- 5h. full coverage, but the deployment is not fully verified (deployed differs from the inventory): no resolution
 PERFORM t.i3(36,n+interval '7 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',3),
  t.c3('inspect.concerts.mobile.images','fail','broken_images'))||t.sb('concerts.mobile'),true,true,false);
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='open','no resolution without a verified deployment';
 ASSERT t.use(36,'inspect.concerts.mobile.view.archive')='none:deployment_unverified';
 -- ... while a failure in that report still counts (the inspected version itself is proven)
 ASSERT t.use(36,'inspect.concerts.mobile.images')='open_or_resolve' AND (t.finding('inspect.concerts.mobile.images')).status='open';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE to_status='resolved')=0;
END $$;

-- 6. A trusted, full pass resolves; an OLDER report changes nothing; a later failure is a regression.
DO $$ DECLARE n timestamptz:=now()-interval '1 hour'; f public.paperworld_luna_findings_v1; BEGIN
 PERFORM t.i3(30,n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',3))||t.sb('concerts.mobile'));
 f:=t.finding('inspect.concerts.mobile.view.archive');ASSERT f.status='resolved' AND f.resolved_at=date_trunc('milliseconds',n) AND NOT f.is_current_cause,f::text;
 PERFORM t.i3(31,n-interval '20 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','view_empty'),t.covl3('concerts.mobile',3),
  t.c3('inspect.concerts.mobile.settings','fail','settings_not_opened')));
 ASSERT (SELECT applied=false AND skip_reason='older_than_current' FROM public.paperworld_luna_inspections_v1 WHERE run_id=31);
 ASSERT t.use(31,'inspect.concerts.mobile.settings')='none:older_than_current';
 ASSERT (t.finding('inspect.concerts.mobile.view.archive')).status='resolved','an old report never replaces newer state';
 ASSERT (t.finding('inspect.concerts.mobile.settings')).id IS NULL,'an old report opens nothing';
 PERFORM t.i3(32,n+interval '30 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','view_empty'),t.covl3('concerts.mobile',3)));
 f:=t.cause('inspect.concerts.mobile.view.archive','view_empty');
 ASSERT f.status='regressed' AND f.resolved_at IS NULL AND f.occurrences=2 AND f.is_current_cause,f::text;
 ASSERT (SELECT array_agg(coalesce(from_status,'-')||'>'||to_status ORDER BY id) FROM public.paperworld_luna_finding_transitions_v1 WHERE finding_id=f.id)
  =array['->open','open>resolved','resolved>regressed'];
END $$;

-- 7. A DIFFERENT cause of the same check is a different problem; the cause change is kept as history.
DO $$ DECLARE n timestamptz:=now()-interval '25 minutes'; a public.paperworld_luna_findings_v1; b public.paperworld_luna_findings_v1; BEGIN
 PERFORM t.i3(33,n,jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','loading_stuck'),t.covl3('concerts.mobile',3)));
 a:=t.cause('inspect.concerts.mobile.view.archive','view_empty');b:=t.cause('inspect.concerts.mobile.view.archive','loading_stuck');
 ASSERT a.id<>b.id AND a.fingerprint<>b.fingerprint AND a.check_key=b.check_key,'distinct identities, one check';
 ASSERT b.status='open' AND b.is_current_cause AND NOT a.is_current_cause,'the new cause is current';
 ASSERT a.status='regressed','the earlier cause is NOT treated as fixed';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_cause_changes_v1 WHERE from_finding_id=a.id AND to_finding_id=b.id
  AND from_reason='view_empty' AND to_reason='loading_stuck')=1;
 -- back to the first cause: recorded again, and that finding is current once more
 PERFORM t.i3(34,n+interval '1 minute',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','fail','view_empty'),t.covl3('concerts.mobile',3)));
 ASSERT (t.cause('inspect.concerts.mobile.view.archive','view_empty')).is_current_cause AND NOT (t.cause('inspect.concerts.mobile.view.archive','loading_stuck')).is_current_cause;
 ASSERT (SELECT array_agg(from_reason||'>'||to_reason ORDER BY id) FROM public.paperworld_luna_cause_changes_v1)=array['view_empty>loading_stuck','loading_stuck>view_empty'];
 -- a trusted full pass resolves every cause of the check
 PERFORM t.i3(35,n+interval '2 minutes',jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered'),t.covl3('concerts.mobile',3)));
 ASSERT (SELECT bool_and(status='resolved' AND NOT is_current_cause) FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.mobile.view.archive');
END $$;

-- 8. Friends Edition coverage: the baseline from BEFORE a drop is held until a real recovery.
DO $$ DECLARE n timestamptz:=now()-interval '4 hours'; s public.paperworld_luna_snapshots_v1; i public.paperworld_luna_inspections_v1; BEGIN
 PERFORM t.i2(40,n,jsonb_build_array(t.cov('ok',100)));
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='not_tested' AND s.previous_id IS NULL AND s.events=100 AND s.baseline_events=100;
 PERFORM t.i2(41,n+interval '1 hour',jsonb_build_array(t.cov('ok',70)));
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='dropped' AND s.previous_id IS NOT NULL AND s.baseline_events=100,s::text;
 ASSERT (t.finding('friends.coverage_history')).status='open';
 -- an UNKNOWN coverage result makes no snapshot (only trusted ones are linked) and closes nothing
 PERFORM t.i2(42,n+interval '90 minutes',jsonb_build_array(
  jsonb_build_object('id','friends.coverage','area','friends','repo','friends','status','unknown','state','unknown','reason','source_unreadable','evidence','{}'::jsonb)));
 ASSERT (SELECT count(*) FROM public.paperworld_luna_snapshots_v1)=2;
 -- 100 -> 70 -> 70 is NOT a recovery: still a drop against the baseline of 100
 PERFORM t.i2(43,n+interval '2 hours',jsonb_build_array(t.cov('ok',70)));
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='dropped' AND s.baseline_events=100 AND (SELECT events FROM public.paperworld_luna_snapshots_v1 WHERE id=s.previous_id)=70,s::text;
 ASSERT (t.finding('friends.coverage_history')).status='open' AND (t.finding('friends.coverage_history')).occurrences=2,'still open';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 f JOIN public.paperworld_luna_findings_v1 x ON x.id=f.finding_id
  WHERE x.check_id='friends.coverage_history' AND f.to_status='resolved')=0;
 -- 79 of 100: still a drop
 PERFORM t.i2(44,n+interval '150 minutes',jsonb_build_array(t.cov('ok',79)));
 ASSERT (t.finding('friends.coverage_history')).status='open';
 -- 85 of 100: a real recovery
 PERFORM t.i2(45,n+interval '3 hours',jsonb_build_array(t.cov('ok',85)));
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='recovered' AND s.baseline_events=85;
 ASSERT (t.finding('friends.coverage_history')).status='resolved';
 -- derived checks are kept APART from the artifact's own checks and summary
 SELECT * INTO i FROM public.paperworld_luna_inspections_v1 WHERE run_id=45;
 ASSERT i.checks_count=1 AND i.summary=t.summary('data_health',jsonb_build_array(t.cov('ok',85))),'the artifact summary is stored as reported';
 ASSERT i.derived_summary='{"ok":1}'::jsonb,i.derived_summary::text;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_checks_v1 WHERE check_id='friends.coverage_history');
 ASSERT (SELECT reason||':'||(evidence->>'baselineEvents') FROM public.paperworld_luna_derived_checks_v1 WHERE inspection_id=i.id)='coverage_recovered:100';
 -- L2 stale and warning open findings like fail
 PERFORM t.i2(46,n+interval '210 minutes',jsonb_build_array(
  jsonb_build_object('id','freshness.setlists','area','setlists','repo','concerts','status','stale','state','stale','reason','data_older_than_two_intervals','evidence','{}'::jsonb)));
 ASSERT (t.finding('freshness.setlists')).state='stale';
END $$;

-- 8b. A gap of more than 14 days during an open drop keeps the pre-drop baseline (no silent recovery).
DO $$ DECLARE s public.paperworld_luna_snapshots_v1; BEGIN
 INSERT INTO auth.users VALUES ('44444444-4444-4444-8444-444444444444');
 INSERT INTO public.paperworld_luna_snapshots_v1(owner_id,subject,generated_at,events,countries,countries_without_events,audit_published,baseline_events,history)
 VALUES('44444444-4444-4444-8444-444444444444','friends_coverage',now()-interval '30 days',60,2,0,60,100,'dropped');
 PERFORM t.ingest(t.meta('luna-data-health.yml',47,now()-interval '10 minutes',t.d(47)),t.l2(now()-interval '10 minutes',jsonb_build_array(t.cov('ok',62))),
  '44444444-4444-4444-8444-444444444444');
 SELECT * INTO s FROM public.paperworld_luna_snapshots_v1 WHERE owner_id='44444444-4444-4444-8444-444444444444' ORDER BY generated_at DESC LIMIT 1;
 ASSERT s.history='dropped' AND s.baseline_events=100,s::text;
 DELETE FROM public.paperworld_luna_inspections_v1 WHERE owner_id='44444444-4444-4444-8444-444444444444';
 DELETE FROM public.paperworld_luna_findings_v1 WHERE owner_id='44444444-4444-4444-8444-444444444444';
 DELETE FROM public.paperworld_luna_snapshots_v1 WHERE owner_id='44444444-4444-4444-8444-444444444444';
 DELETE FROM public.paperworld_luna_watermarks_v1 WHERE owner_id='44444444-4444-4444-8444-444444444444';
 DELETE FROM auth.users WHERE id='44444444-4444-4444-8444-444444444444';
END $$;

-- 9. Owner-only access and triage.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE f uuid; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_findings_v1)>=3;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_cause_changes_v1)=2;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_watermarks_v1)=2;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_derived_checks_v1)>=3;
 SELECT id INTO f FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.desktop.view.archive';
 ASSERT public.paperworld_luna_set_finding_status_v1(f,'acknowledged')='acknowledged';
 ASSERT public.paperworld_luna_set_finding_status_v1(f,'in_progress')='in_progress';
 BEGIN PERFORM public.paperworld_luna_set_finding_status_v1(f,'resolved'); RAISE EXCEPTION 'owner closed a finding by hand';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.paperworld_luna_set_finding_status_v1(f,NULL); RAISE EXCEPTION 'null status';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.paperworld_luna_ingest_v1('11111111-1111-4111-8111-111111111111','{}','{}'); RAISE EXCEPTION 'owner ingested';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.paperworld_luna_begin_ingest_v1('11111111-1111-4111-8111-111111111111'); RAISE EXCEPTION 'owner used the gate';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_luna_findings_v1 SET status='resolved'; RAISE EXCEPTION 'direct update';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_luna_watermarks_v1; RAISE EXCEPTION 'direct delete';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM count(*) FROM public.paperworld_luna_ingest_gate_v1; RAISE EXCEPTION 'gate readable';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_luna_snapshots_v1(owner_id,subject,generated_at,events,countries,countries_without_events,audit_published,baseline_events,history)
  VALUES('11111111-1111-4111-8111-111111111111','friends_coverage',now(),1,1,0,1,1,'not_tested'); RAISE EXCEPTION 'direct insert';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=0;ASSERT (SELECT count(*) FROM public.paperworld_luna_checks_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_findings_v1)=0;ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_snapshots_v1)=0;ASSERT (SELECT count(*) FROM public.paperworld_luna_cause_changes_v1)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_derived_checks_v1)=0;ASSERT (SELECT count(*) FROM public.paperworld_luna_watermarks_v1)=0;
END $$;
RESET ROLE;
DO $$ DECLARE f uuid; BEGIN
 SELECT id INTO f FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.desktop.view.archive';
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
 ASSERT has_function_privilege('service_role','public.paperworld_luna_begin_ingest_v1(uuid)','execute');
 ASSERT NOT has_function_privilege('anon','public.paperworld_luna_begin_ingest_v1(uuid)','execute');
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_luna_findings_v1','update');
 ASSERT (SELECT status FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.desktop.view.archive')='in_progress';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE cause='owner')=2;
END $$;

-- 10. A failure seen while in_progress keeps the owner's state; a trusted pass then resolves it.
DO $$ DECLARE n timestamptz:=now()-interval '10 minutes'; BEGIN
 PERFORM t.i3(50,n,jsonb_build_array(t.c3('inspect.concerts.desktop.view.archive','fail','view_empty'),t.covl3('concerts.desktop',3)));
 ASSERT (t.finding('inspect.concerts.desktop.view.archive')).status='in_progress';
 PERFORM t.i3(51,n+interval '1 minute',jsonb_build_array(t.c3('inspect.concerts.desktop.view.archive','pass','view_rendered'),t.covl3('concerts.desktop',3)));
 ASSERT (t.finding('inspect.concerts.desktop.view.archive')).status='resolved';
END $$;

-- 11. Retention: reports older than 120 days are purged; snapshots live on; the WATERMARK survives, so an
--     older report can never bring back an older state once newer reports are gone.
DO $$ DECLARE n timestamptz:=now()-interval '5 minutes'; before int; res jsonb; BEGIN
 UPDATE public.paperworld_luna_inspections_v1 SET ingested_at=now()-interval '200 days' WHERE run_id=40;
 before:=(SELECT count(*) FROM public.paperworld_luna_inspections_v1);
 PERFORM t.i3(60,n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')));
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1 WHERE run_id=40)=0;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1)=before;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_snapshots_v1 WHERE events=100 AND inspection_id IS NULL)=1,'the snapshot outlives its report';
 -- every data-health report is deleted (as retention would), then an OLDER one arrives
 DELETE FROM public.paperworld_luna_inspections_v1 WHERE kind='data_health';
 res:=t.i2(61,now()-interval '5 hours',jsonb_build_array(t.cov('ok',100),
  jsonb_build_object('id','freshness.setlists','area','setlists','repo','concerts','status','ok','state','ok','reason','data_fresh','evidence','{}'::jsonb)));
 ASSERT res->>'state'='stored_not_applied',res::text;
 ASSERT (t.finding('freshness.setlists')).status='open','an old report after retention changes nothing';
 ASSERT (SELECT inspection_id IS NULL FROM public.paperworld_luna_watermarks_v1 WHERE kind='data_health'),'the watermark outlives its report';
END $$;

-- 12. Byte budget: at most 48 MiB of report bytes; the newest are kept, the oldest go first, whatever their age.
DO $$ DECLARE n timestamptz:=now()-interval '1 minute'; newest uuid; BEGIN
 newest:=(SELECT id FROM public.paperworld_luna_inspections_v1 ORDER BY generated_at DESC,ingested_at DESC,id LIMIT 1);
 -- 100 older synthetic reports of the maximum size (524288 bytes each = 50 MiB)
 INSERT INTO public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,run_started_at,run_updated_at,
  artifact_id,artifact_created_at,artifact_bytes,artifact_sha256,artifact_digest_verified,report_bytes,report_sha256,generated_at,sources,summary,checks_count,applied,skip_reason)
 SELECT owner_id,kind,schema_name,workflow,repository,5000+g,1,head_sha,run_started_at-g*interval '1 minute'-interval '1 hour',run_updated_at-g*interval '1 minute'-interval '1 hour',
  artifact_id,artifact_created_at-g*interval '1 minute'-interval '1 hour',artifact_bytes,artifact_sha256,true,524288,lpad(to_hex(5000+g),64,'f'),
  generated_at-g*interval '1 minute'-interval '1 hour',sources,summary,checks_count,false,'older_than_current'
 FROM public.paperworld_luna_inspections_v1, generate_series(1,100) g WHERE id=newest;
 PERFORM t.i3(62,n,jsonb_build_array(t.c3('inspect.concerts.mobile.load','pass','document_loaded')));
 ASSERT (SELECT sum(report_bytes) FROM public.paperworld_luna_inspections_v1)<=50331648,'inside the budget';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE run_id=62) AND EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE id=newest),'the newest stay';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE run_id=5100),'the oldest go';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE run_id=5001);
 ASSERT NOT has_function_privilege('service_role','public.paperworld_luna_retain_v1(uuid)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_retain_v1(uuid)','execute');
END $$;

-- 13. Rate limit: one ingestion per owner per 60 seconds, at most 12 per hour; the gate lists what is already stored.
DO $$ DECLARE g jsonb; BEGIN
 g:=public.paperworld_luna_begin_ingest_v1('11111111-1111-4111-8111-111111111111');
 ASSERT g->>'state'='allowed';
 ASSERT g->'known' @> '[{"workflow":"luna-app-inspector.yml","run_id":62,"run_attempt":1}]'::jsonb,'stored run attempts are listed';
 ASSERT NOT (g->'known' @> '[{"run_id":5100}]'::jsonb),'a deleted report is not listed';
 ASSERT public.paperworld_luna_begin_ingest_v1('22222222-2222-4222-8222-222222222222')->>'state'='allowed';
 BEGIN PERFORM public.paperworld_luna_begin_ingest_v1('22222222-2222-4222-8222-222222222222'); RAISE EXCEPTION 'second call within 60 s';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_rate_limited'; END;
 UPDATE public.paperworld_luna_ingest_gate_v1 SET last_started_at=now()-interval '2 minutes',calls_in_window=12 WHERE owner_id='22222222-2222-4222-8222-222222222222';
 BEGIN PERFORM public.paperworld_luna_begin_ingest_v1('22222222-2222-4222-8222-222222222222'); RAISE EXCEPTION 'thirteenth call in an hour';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_rate_limited'; END;
 UPDATE public.paperworld_luna_ingest_gate_v1 SET window_started_at=now()-interval '61 minutes' WHERE owner_id='22222222-2222-4222-8222-222222222222';
 ASSERT public.paperworld_luna_begin_ingest_v1('22222222-2222-4222-8222-222222222222')->>'state'='allowed','a new hour';
 ASSERT (SELECT calls_in_window FROM public.paperworld_luna_ingest_gate_v1 WHERE owner_id='22222222-2222-4222-8222-222222222222')=1;
 BEGIN PERFORM public.paperworld_luna_begin_ingest_v1('33333333-3333-4333-8333-333333333333'); RAISE EXCEPTION 'unknown owner';
 EXCEPTION WHEN invalid_parameter_value THEN ASSERT SQLERRM='luna_owner_unknown'; END;
END $$;
-- 14. L6.1: a report of the daily SCHEDULE is accepted with every other proof unchanged, and remembered as such.
DO $$ DECLARE n timestamptz:=now()-interval '5 minutes'; res jsonb; BEGIN
 res:=t.ingest(t.meta('luna-data-health.yml',7001,n,t.d(7001))||'{"event":"schedule"}',t.l2(n,jsonb_build_array(t.cov('ok',62))),'22222222-2222-4222-8222-222222222222');
 ASSERT res->>'state'='applied',res::text;
 ASSERT (SELECT event FROM public.paperworld_luna_inspections_v1 WHERE run_id=7001)='schedule';
 ASSERT (SELECT bool_and(event='workflow_dispatch') FROM public.paperworld_luna_inspections_v1 WHERE run_id<>7001),'manual reports stay manual';
 BEGIN UPDATE public.paperworld_luna_inspections_v1 SET event='push' WHERE run_id=7001; RAISE EXCEPTION 'event must be checked';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
\if :{?with_l9}
-- With L9 installed, every legitimate resolution above was accepted: nothing refused, every transition kept.
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_resolution_refusals_v1)=0,'L9 refused a legitimate L4 resolution';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE to_status='resolved')=5,'resolved transitions kept';
END $$;
SELECT 'Luna L4 storage SQL OK (with L9 guard)';
\endif
SELECT 'Luna L4 storage SQL OK';
