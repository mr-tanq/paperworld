-- Luna 2.0, L9: synthetic PostgreSQL test of Trusted Verification & Finding Resolution.
-- Synthetic owners, reports, commits and pull requests only. No network, no AI, no GitHub.
-- Proves:
--   * a finding is resolved ONLY by a newer trusted report that checked the same problem successfully
--     with enough coverage; missing, stale, older, blocked, unknown, unverified, partial or tampered
--     evidence is refused on EVERY path (ingestion and direct service-role writes) and kept as history;
--   * a merged PR, green CI or a completed mission never resolve anything; CI is ONLY the pinned trusted
--     verifier's run of the exact head (missing / other workflow / other head / pending / failed / unknown never qualify);
--   * L11.1: that run is the Task Engine's workflow_dispatch run: the EXECUTION commit (main) is not the TESTED
--     commit; ambiguous / re-run / pull_request / unattested / unknown-mission evidence never qualifies; the
--     mission must be the owner's Listening Mirror mission with exactly the attested test ids; the ledger keeps
--     a compact CI record (<=512 bytes, the count of attested tests, never the list);
--   * an owner-linked PR is a CANDIDATE; only the task's own steps make a PR task-produced (resolved_verified);
--   * Data Health proves a source CHECKOUT (source_verified), never a deployment (deployed_verified is app-only);
--   * L4 retention (120 days, storage budget, direct deletes, 365-day findings) runs freely with L9 installed:
--     the ledger keeps its evidence by value, and ingestion keeps working afterwards;
--   * the ledger links finding -> L8 task -> PR (exact head, CI) -> merge -> deployed commit -> resolution,
--     re-deriving everything the database holds and refusing stale evidence;
--   * resolved_verified vs resolved_unattributed, and regressions after a merge are recognised;
--   * history is append-only; Friends Edition stays monitor-only; L8 tasks stay planned-only.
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
GRANT USAGE ON SCHEMA auth TO authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,anon,service_role;
\ir ../../sql/paperworld_luna_health_v1.sql
\ir luna-l9-stack.sql
INSERT INTO public.paperworld_agent_threads(id,owner_id,agent_id,created_at) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','11111111-1111-4111-8111-111111111111','listening-director','2027-01-03');
CREATE TABLE public.t_controller_before AS SELECT to_jsonb(c) j FROM public.paperworld_autonomous_controller_v5 c;

-- ---------- synthetic builders (the same report shapes as the L4 test) ----------
CREATE SCHEMA t;
SELECT set_config('t.n0',(now()-interval '6 hours')::text,false);
CREATE FUNCTION t.n(minutes int) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT current_setting('t.n0')::timestamptz+make_interval(mins=>minutes) $$;
CREATE FUNCTION t.iso(ts timestamptz) RETURNS text LANGUAGE sql AS $$ SELECT to_char(ts AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
CREATE FUNCTION t.ms(ts timestamptz) RETURNS timestamptz LANGUAGE sql AS $$ SELECT date_trunc('milliseconds',ts) $$;
CREATE FUNCTION t.meta(wf text,run bigint,at timestamptz,verified boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('workflow',wf,'repository','mr-tanq/paperworld','run_id',run,'run_attempt',1,'head_sha',repeat('a',40),
  'head_branch','main','event','workflow_dispatch','run_started_at',t.iso(at-interval '1 minute'),'run_updated_at',t.iso(at+interval '1 minute'),
  'artifact_id',run+1000,'artifact_created_at',t.iso(at+interval '30 seconds'),'artifact_bytes',900,'artifact_sha256',lpad(to_hex(run),64,'e'),
  'artifact_digest_verified',verified,'report_bytes',2000,'report_sha256',lpad(to_hex(run),64,'0')) $$;
CREATE FUNCTION t.summary(kind text,checks jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_object_agg(s,(SELECT count(*) FROM jsonb_array_elements(checks) x WHERE x->>'status'=s))
 FROM unnest(CASE kind WHEN 'data_health' THEN array['ok','warning','fail','stale','unknown'] ELSE array['pass','fail','not_tested','blocked','inspector_error'] END) s $$;
CREATE FUNCTION t.c3(id text,status text,reason text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id',id,'area','views','repo',split_part(id,'.',2),'status',status,
  'state',('{"pass":"ok","fail":"fail","not_tested":"unknown","blocked":"unknown","inspector_error":"unknown"}'::jsonb)->>status,
  'reason',reason,'evidence',jsonb_build_object('viewport',split_part(id,'.',3))) $$;
-- a full viewport: the view itself, Settings, Back, coverage; `deployed` = deployment fully verified
CREATE FUNCTION t.l3(at timestamptz,checks jsonb,deployed boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE a jsonb:=checks; s text;
BEGIN
 FOR s IN SELECT DISTINCT split_part(x->>'id','.',2) FROM jsonb_array_elements(checks) x WHERE x->>'id' LIKE 'inspect.%' LOOP
  a:=a||jsonb_build_array(jsonb_build_object('id','deployment.'||s,'area','deployment','repo',s,
   'status',CASE WHEN deployed THEN 'pass' ELSE 'not_tested' END,'state',CASE WHEN deployed THEN 'ok' ELSE 'unknown' END,
   'reason',CASE WHEN deployed THEN 'deployed_is_latest_main' ELSE 'deployed_differs_from_inventory' END,'evidence','{}'::jsonb));
 END LOOP;
 FOR s IN SELECT DISTINCT split_part(x->>'id','.',2)||'.'||split_part(x->>'id','.',3) FROM jsonb_array_elements(checks) x WHERE x->>'id' LIKE 'inspect.%' LOOP
  a:=a||jsonb_build_array(jsonb_build_object('id','inspect.'||s||'.network','area','network','repo',split_part(s,'.',1),'status','pass','state','ok',
   'reason','policy_enforced','evidence',jsonb_build_object('viewport',split_part(s,'.',2))));
 END LOOP;
 RETURN jsonb_build_object('schema','paperworld-listening-inspection-v1','kind','app_inspection','generatedAt',t.iso(at),
  'sources',jsonb_build_object('concerts',jsonb_build_object('inspectedSha',repeat('b',40)),'friends',jsonb_build_object('inspectedSha',repeat('c',40))),
  'summary',t.summary('app_inspection',a),'checks',a);
END $$;
CREATE FUNCTION t.full(scope text,view_status text,reason text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(t.c3('inspect.'||scope||'.view.archive',view_status,reason),
  t.c3('inspect.'||scope||'.settings','pass','settings_opened_and_closed'),t.c3('inspect.'||scope||'.back','pass','back_returned'),
  t.c3('inspect.'||scope||'.coverage','pass','full_coverage')) $$;
CREATE FUNCTION t.i3(run int,at timestamptz,checks jsonb,deployed boolean DEFAULT true,verified boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_luna_ingest_v1('11111111-1111-4111-8111-111111111111',t.meta('luna-app-inspector.yml',run,at,verified),t.l3(at,checks,deployed)) $$;
CREATE FUNCTION t.c2(id text,status text,reason text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id',id,'area',split_part(id,'.',1),'repo','concerts','status',status,'state',status,'reason',reason,'evidence','{}'::jsonb) $$;
CREATE FUNCTION t.i2(run int,at timestamptz,checks jsonb,proven boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_luna_ingest_v1('11111111-1111-4111-8111-111111111111',t.meta('luna-data-health.yml',run,at),
  jsonb_build_object('schema','paperworld-listening-health-v2','kind','data_health','generatedAt',t.iso(at),'scheduleSource','checkouts',
   'sources',jsonb_build_object('concerts',jsonb_build_object('repository','mr-tanq/concerts','sha',CASE WHEN proven THEN repeat('d',40) END,'proven',proven),
    'friends',jsonb_build_object('repository','mr-tanq/friends-edition','sha',null,'proven',false)),
   'summary',t.summary('data_health',checks),'checks',checks)) $$;
CREATE FUNCTION t.insp(run int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.paperworld_luna_inspections_v1 WHERE run_id=run $$;
CREATE FUNCTION t.f(cid text) RETURNS public.paperworld_luna_findings_v1 LANGUAGE sql AS $$
 SELECT * FROM public.paperworld_luna_findings_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111' AND check_id=cid ORDER BY updated_at DESC LIMIT 1 $$;
CREATE FUNCTION t.refusal(fid uuid) RETURNS text LANGUAGE sql AS $$
 SELECT reason FROM public.paperworld_luna_resolution_refusals_v1 WHERE finding_id=fid ORDER BY id DESC LIMIT 1 $$;
CREATE FUNCTION t.try(sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE sql; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $$;
-- a direct (service-role style) attempt to resolve a finding with a given report; returns rows changed
CREATE FUNCTION t.force(fid uuid,insp uuid) RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int; g timestamptz:=(SELECT generated_at FROM public.paperworld_luna_inspections_v1 WHERE id=insp);
BEGIN
 UPDATE public.paperworld_luna_findings_v1 SET status='resolved',is_current_cause=false,resolved_at=coalesce(g,now()),
  last_evaluated_at=greatest(last_evaluated_at,coalesce(g,now())),last_inspection_id=insp,updated_at=now() WHERE id=fid;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
-- the verifier's two calls: begin (rate-limited; the gate is reset so tests can run back to back) and record
CREATE FUNCTION t.begin(fid uuid,owner uuid DEFAULT '11111111-1111-4111-8111-111111111111') RETURNS jsonb LANGUAGE sql AS $$
 UPDATE public.paperworld_luna_verify_gate_v1 SET last_started_at=now()-interval '30 seconds',calls_in_window=0;
 SELECT public.paperworld_luna_begin_verification_v1(owner,fid) $$;
-- the owner's first Listening Mirror mission (the L8 task's), whose required tests the attestation proves
CREATE FUNCTION t.mission() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT coalesce((SELECT id::text FROM public.paperworld_autonomous_missions_v5 WHERE owner_id='11111111-1111-4111-8111-111111111111'
  AND project_id='listening' ORDER BY created_at,id LIMIT 1),'ffffffff-ffff-4fff-8fff-ffffffffffff') $$;
-- the trusted CI evidence (L11.1): the ONE dispatched paperworld-verify.yml run for the exact TESTED head,
-- executed from main (another commit), attempt 1, attested by its result artifact (overridable per test)
CREATE FUNCTION t.ci(o jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('workflow','paperworld-verify.yml','discovery','found','runId',777,'runAttempt',1,
  'event','workflow_dispatch','status','completed','conclusion','success',
  'executionSha',repeat('6',40),'workflowBlob','5ef7f441cd5d4efc71ab715d7616360d8f78d1b9',
  'testedSha',repeat('1',40),'missionId',t.mission(),'attestation','verified',
  'requiredTests',jsonb_build_array('festival_revisit','festival_discovery','identity_profile','setlist_resolver'),
  'jobs',jsonb_build_object('total',2,'success',2,'failed',0,'pending',0,'other',0))||o $$;
-- no run found (missing) or several (ambiguous): nothing else is known
CREATE FUNCTION t.noci(d text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('workflow','paperworld-verify.yml','discovery',d,'runId',null,'runAttempt',null,'event',null,'status',null,'conclusion',null,
  'executionSha',null,'workflowBlob',null,'testedSha',null,'missionId',null,'attestation','not_read','requiredTests','[]'::jsonb,
  'jobs',jsonb_build_object('total',0,'success',0,'failed',0,'pending',0,'other',0)) $$;
CREATE FUNCTION t.jobs(total int,success int,failed int,pending int,other int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('jobs',jsonb_build_object('total',total,'success',success,'failed',failed,'pending',pending,'other',other)) $$;
CREATE FUNCTION t.ev(state text,merged timestamptz,reports jsonb DEFAULT '[]',ci jsonb DEFAULT t.ci(),
  base text DEFAULT 'main') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('prNumber',42,'state',state,'baseRef',base,'headSha',repeat('1',40),
  'mergeCommitSha',CASE WHEN state='merged' THEN to_jsonb(repeat('2',40)) ELSE 'null'::jsonb END,
  'mergedAt',CASE WHEN state='merged' THEN to_jsonb(t.iso(merged)) ELSE 'null'::jsonb END,'ci',ci,'reports',reports) $$;
-- verify a merged PR: every report the database offers, with the given ancestry answer
CREATE FUNCTION t.verify(fid uuid,merged timestamptz,contains boolean DEFAULT true,ci jsonb DEFAULT t.ci(),
  state text DEFAULT 'merged',base text DEFAULT 'main') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s jsonb:=t.begin(fid);
BEGIN
 RETURN public.paperworld_luna_record_verification_v1('11111111-1111-4111-8111-111111111111',fid,t.ev(state,merged,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('inspectionId',r->'inspectionId','sha',r->'sha','containsMerge',contains)),'[]') FROM jsonb_array_elements(s->'reports') r),ci,base));
END $$;
CREATE FUNCTION t.stage(r jsonb) RETURNS text LANGUAGE sql AS $$ SELECT (r->>'stage')||':'||(r->>'reason') $$;
CREATE FUNCTION t.last() RETURNS public.paperworld_luna_finding_verifications_v1 LANGUAGE sql AS $$
 SELECT * FROM public.paperworld_luna_finding_verifications_v1 ORDER BY id DESC LIMIT 1 $$;
GRANT USAGE ON SCHEMA t TO authenticated,anon; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO authenticated,anon;

-- 1. Privileges: the verifier RPCs are service-role only; the chain is the owner's; the ledger has no writers.
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.paperworld_luna_begin_verification_v1(uuid,uuid)','execute')
  OR has_function_privilege('authenticated','public.paperworld_luna_record_verification_v1(uuid,uuid,jsonb)','execute')
  OR has_function_privilege('anon','public.paperworld_luna_record_verification_v1(uuid,uuid,jsonb)','execute')
  OR has_function_privilege('anon','public.paperworld_luna_finding_chain_v1(uuid)','execute')
 THEN RAISE EXCEPTION 'verifier RPC exposed'; END IF;
 IF NOT has_function_privilege('service_role','public.paperworld_luna_begin_verification_v1(uuid,uuid)','execute')
  OR NOT has_function_privilege('service_role','public.paperworld_luna_record_verification_v1(uuid,uuid,jsonb)','execute')
  OR NOT has_function_privilege('authenticated','public.paperworld_luna_finding_chain_v1(uuid)','execute')
 THEN RAISE EXCEPTION 'verifier RPC unreachable'; END IF;
 IF has_function_privilege('service_role','public.paperworld_luna_verification_scope_v1(uuid,uuid)','execute')
  OR has_function_privilege('authenticated','public.paperworld_luna_report_evidence_v1(uuid,uuid,text)','execute')
  OR has_function_privilege('service_role','public.paperworld_luna_pr_attribution_v1(uuid,uuid,int,text)','execute')
  OR has_function_privilege('service_role','public.paperworld_luna_resolution_refusal_v1(public.paperworld_luna_findings_v1,public.paperworld_luna_findings_v1)','execute')
 THEN RAISE EXCEPTION 'internal function exposed'; END IF;
 IF has_table_privilege('service_role','public.paperworld_luna_finding_verifications_v1','insert')
  OR has_table_privilege('service_role','public.paperworld_luna_finding_verifications_v1','update')
  OR has_table_privilege('service_role','public.paperworld_luna_finding_verifications_v1','delete')
  OR has_table_privilege('authenticated','public.paperworld_luna_finding_verifications_v1','insert')
  OR has_table_privilege('authenticated','public.paperworld_luna_resolution_refusals_v1','insert')
  OR has_table_privilege('service_role','public.paperworld_luna_resolution_refusals_v1','delete')
  OR has_table_privilege('anon','public.paperworld_luna_finding_verifications_v1','select')
  OR has_table_privilege('authenticated','public.paperworld_luna_verify_gate_v1','select')
 THEN RAISE EXCEPTION 'ledger writable or exposed'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE proname IN ('paperworld_luna_resolution_refusal_v1','paperworld_luna_resolution_guard_v1',
   'paperworld_luna_resolution_transition_guard_v1','paperworld_luna_report_evidence_v1','paperworld_luna_pr_attribution_v1','paperworld_luna_verification_scope_v1',
   'paperworld_luna_begin_verification_v1','paperworld_luna_record_verification_v1','paperworld_luna_finding_chain_v1')
   AND (NOT prosecdef OR proconfig IS DISTINCT FROM array['search_path=""']))
 THEN RAISE EXCEPTION 'definer functions must pin an empty search_path'; END IF;
 -- the ledger keeps evidence BY VALUE: no foreign key to reports, so L4 retention never has to touch it
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_luna_finding_verifications_v1'::regclass AND contype='f'
   AND confrelid='public.paperworld_luna_inspections_v1'::regclass) THEN RAISE EXCEPTION 'ledger references reports'; END IF;
END $$;

-- 2. Problems are found by trusted reports (L4 ingestion, unchanged), and become L8 tasks (planned only).
DO $$ BEGIN
 PERFORM t.i3(1,t.n(0),t.full('concerts.mobile','fail','view_empty')||jsonb_build_array(t.c3('inspect.friends.mobile.view.archive','fail','view_empty')));
 PERFORM t.i2(2,t.n(0),jsonb_build_array(t.c2('freshness.identity','stale','data_older_than_two_intervals')));
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open' AND (t.f('freshness.identity')).status='open';
 ASSERT (t.f('inspect.friends.mobile.view.archive')).status='open';
 -- a finding is never CREATED resolved, by anyone
 IF t.try($q$insert into public.paperworld_luna_findings_v1(owner_id,kind,check_id,check_key,fingerprint,area,repo,status,state,reason,
   is_current_cause,first_seen_at,last_seen_at,last_evaluated_at,resolved_at) values('11111111-1111-4111-8111-111111111111','data_health','data.x',
   repeat('1',64),repeat('2',64),'data','concerts','resolved','fail','missing',false,now(),now(),now(),now())$q$) NOT LIKE '%luna_resolution_requires_report%'
 THEN RAISE EXCEPTION 'a finding was created resolved'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE p jsonb; c jsonb; BEGIN
 p:=public.paperworld_luna_finding_task_preview_v1((t.f('inspect.concerts.mobile.view.archive')).id);
 c:=public.paperworld_luna_create_finding_task_v1((p->>'findingId')::uuid,p->>'digest');
 ASSERT c->>'state'='planned',c::text;
 p:=public.paperworld_luna_finding_task_preview_v1((t.f('freshness.identity')).id);
 c:=public.paperworld_luna_create_finding_task_v1((p->>'findingId')::uuid,p->>'digest');
 ASSERT c->>'state'='planned',c::text;
END $$;
RESET ROLE;

-- 3. The verifier's scope: only Listening Mirror findings with an L8 task, rate-limited, for their owner.
DO $$ DECLARE fa uuid:=(t.f('inspect.concerts.mobile.view.archive')).id; s jsonb; e text; BEGIN
 -- record without a gated begin first: refused
 e:=t.try(format('select public.paperworld_luna_record_verification_v1(%L,%L,%L)','11111111-1111-4111-8111-111111111111',fa,t.ev('open',null)));
 IF e NOT LIKE '%luna_verification_not_started%' THEN RAISE EXCEPTION 'record without begin: %',e; END IF;
 IF t.try(format('select t.begin(%L)',(t.f('inspect.friends.mobile.view.archive')).id)) NOT LIKE '%luna_friends_monitor_only%'
 THEN RAISE EXCEPTION 'Friends Edition finding verifiable'; END IF;
 IF t.try(format('select t.begin(%L,%L)',fa,'22222222-2222-4222-8222-222222222222')) NOT LIKE '%luna_finding_not_found%'
 THEN RAISE EXCEPTION 'another owner reached the finding'; END IF;
 IF t.try(format('select t.begin(%L,%L)',fa,'33333333-3333-4333-8333-333333333333')) NOT LIKE '%luna_owner_unknown%'
 THEN RAISE EXCEPTION 'unknown owner accepted'; END IF;
 s:=t.begin(fa);
 ASSERT s->>'missionId' IS NOT NULL AND s->>'missionStatus'='planned' AND s->>'repository'='mr-tanq/concerts',s::text;
 ASSERT s->'reports'=jsonb_build_array(jsonb_build_object('inspectionId',t.insp(1),'sha',repeat('b',40),'kind','deployed_commit','generatedAt',t.ms(t.n(0)))),s::text;
 -- the rate limit: a second begin right away is refused
 e:=t.try(format('select public.paperworld_luna_begin_verification_v1(%L,%L)','11111111-1111-4111-8111-111111111111',fa));
 IF e NOT LIKE '%luna_rate_limited%' THEN RAISE EXCEPTION 'no rate limit: %',e; END IF;
 -- a finding without a task: nothing to verify
 PERFORM t.i2(3,t.n(1),jsonb_build_array(t.c2('freshness.identity','stale','data_older_than_two_intervals'),t.c2('data.calendar','fail','missing_file')));
 IF t.try(format('select t.begin(%L)',(t.f('data.calendar')).id)) NOT LIKE '%luna_no_task%' THEN RAISE EXCEPTION 'verified without a task'; END IF;
END $$;

-- 4. Evidence is strict: exact keys and types, and only reports the database itself offered.
DO $$ DECLARE fa uuid:=(t.f('inspect.concerts.mobile.view.archive')).id; ok jsonb; e text; bad jsonb[]; x jsonb; BEGIN
 PERFORM t.begin(fa);
 ok:=t.ev('merged',t.n(5),jsonb_build_array(jsonb_build_object('inspectionId',t.insp(1),'sha',repeat('b',40),'containsMerge',true)));
 bad:=array[ok||'{"extra":1}',ok-'ci',ok||'{"prNumber":"42"}',ok||'{"prNumber":0}',ok||'{"prNumber":4.5}',ok||'{"state":"approved"}',
  ok||'{"headSha":"abc"}',ok||'{"mergeCommitSha":null}',ok||'{"mergedAt":"yesterday"}',ok||'{"mergedAt":null}',
  ok||'{"ci":{"total":3,"success":3,"pending":0,"failed":0}}',ok||jsonb_build_object('ci',t.ci()-'jobs'),
  ok||jsonb_build_object('ci',t.ci()||'{"extra":1}'),ok||jsonb_build_object('ci',t.ci('{"workflow":"ci.yml"}')),
  ok||jsonb_build_object('ci',t.ci('{"runId":"777"}')),ok||jsonb_build_object('ci',t.ci('{"runId":0}')),
  ok||jsonb_build_object('ci',t.ci('{"executionSha":"abc"}')),ok||jsonb_build_object('ci',t.ci('{"workflowBlob":"x"}')),
  ok||jsonb_build_object('ci',t.ci('{"executionSha":null}')),ok||jsonb_build_object('ci',t.ci('{"conclusion":1}')),
  -- L11.1 dispatch evidence shapes
  ok||jsonb_build_object('ci',t.ci('{"discovery":"maybe"}')),ok||jsonb_build_object('ci',t.ci('{"discovery":"missing"}')),
  ok||jsonb_build_object('ci',t.ci('{"attestation":"yes"}')),ok||jsonb_build_object('ci',t.ci('{"testedSha":"abc"}')),
  ok||jsonb_build_object('ci',t.ci('{"missionId":"not-a-uuid"}')),ok||jsonb_build_object('ci',t.ci('{"runAttempt":0}')),
  ok||jsonb_build_object('ci',t.ci('{"runAttempt":null}')),ok||jsonb_build_object('ci',t.ci()-'requiredTests'),
  ok||jsonb_build_object('ci',t.ci('{"requiredTests":[]}')),ok||jsonb_build_object('ci',t.ci('{"requiredTests":["a","a"]}')),
  ok||jsonb_build_object('ci',t.ci('{"requiredTests":[1]}')),ok||jsonb_build_object('ci',t.ci('{"requiredTests":["Bad Id"]}')),
  ok||jsonb_build_object('ci',t.ci(jsonb_build_object('requiredTests',(SELECT jsonb_agg('t'||g) FROM generate_series(1,11) g)))),
  ok||jsonb_build_object('ci',t.ci('{"attestation":"invalid"}')),   -- unattested evidence never carries a test list
  ok||jsonb_build_object('ci',t.ci('{"attestation":"verified","testedSha":null}')),
  ok||jsonb_build_object('ci',t.noci('missing')||'{"testedSha":"1111111111111111111111111111111111111111"}'),
  ok||jsonb_build_object('ci',t.noci('missing')||'{"attestation":"verified"}'),
  ok||jsonb_build_object('ci',t.noci('found')),
  ok||jsonb_build_object('ci',t.noci('incomplete')||'{"runId":777}'),
  ok||jsonb_build_object('ci',t.ci(t.jobs(3,2,0,0,0))),ok||jsonb_build_object('ci',t.ci(t.jobs(1,2,0,0,-1))),
  ok||jsonb_build_object('ci',t.ci('{"jobs":{"total":"2","success":2,"failed":0,"pending":0,"other":0}}')),
  ok||jsonb_build_object('ci',t.ci('{"jobs":{"total":2,"success":2,"failed":0,"pending":0}}')),
  ok||jsonb_build_object('mergedAt',t.iso(now()+interval '1 hour')),
  t.ev('open',null)||'{"mergeCommitSha":"2222222222222222222222222222222222222222"}',
  ok||'{"reports":{}}',ok||jsonb_build_object('reports',jsonb_build_array('{"inspectionId":"x","sha":"y"}'::jsonb)),
  ok||jsonb_build_object('reports',(SELECT jsonb_agg(ok->'reports'->0) FROM generate_series(1,3)))];
 FOREACH x IN ARRAY bad LOOP
  e:=t.try(format('select public.paperworld_luna_record_verification_v1(%L,%L,%L)','11111111-1111-4111-8111-111111111111',fa,x));
  IF e NOT LIKE '%luna_evidence_shape%' THEN RAISE EXCEPTION 'bad evidence % gave %',x,e; END IF;
 END LOOP;
 -- a report the database did not offer, or another commit than the one it knows: stale evidence
 FOREACH x IN ARRAY array[
  ok||jsonb_build_object('reports',jsonb_build_array(jsonb_build_object('inspectionId',t.insp(2),'sha',repeat('d',40),'containsMerge',true))),
  ok||jsonb_build_object('reports',jsonb_build_array(jsonb_build_object('inspectionId',t.insp(1),'sha',repeat('f',40),'containsMerge',true)))] LOOP
  e:=t.try(format('select public.paperworld_luna_record_verification_v1(%L,%L,%L)','11111111-1111-4111-8111-111111111111',fa,x));
  IF e NOT LIKE '%luna_evidence_stale%' THEN RAISE EXCEPTION 'stale evidence % gave %',x,e; END IF;
 END LOOP;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1)=0,'nothing recorded from bad evidence';
END $$;

-- 5. A PR, green CI, a merge: necessary, NEVER sufficient. Nothing here resolves the finding.
DO $$ DECLARE fa uuid:=(t.f('inspect.concerts.mobile.view.archive')).id; m uuid; v public.paperworld_luna_finding_verifications_v1; BEGIN
 ASSERT t.stage(public.paperworld_luna_record_verification_v1('11111111-1111-4111-8111-111111111111',fa,
  (SELECT t.ev('open',null) FROM t.begin(fa))))='pr_unverified:pr_not_merged';
 ASSERT t.stage(public.paperworld_luna_record_verification_v1('11111111-1111-4111-8111-111111111111',fa,
  (SELECT t.ev('closed',null) FROM t.begin(fa))))='pr_unverified:pr_not_merged';
 ASSERT t.stage(t.verify(fa,t.n(5),base=>'release'))='pr_unverified:pr_base_not_main';
 ASSERT t.stage(t.verify(fa,t.n(-60)))='pr_unverified:merged_before_finding';
 -- REQUIRED CI = the pinned trusted verifier's run of the EXACT head; nothing else qualifies
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.noci('missing')))='pr_unverified:ci_missing','no trusted run (unrelated green checks are never evidence)';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.noci('ambiguous')))='pr_unverified:ci_ambiguous','several runs for the tested head: never the latest';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.noci('incomplete')))='pr_unverified:ci_incomplete','one match on a paginated list never proves uniqueness';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"workflowBlob":"9999999999999999999999999999999999999999"}')))='pr_unverified:ci_untrusted_workflow','an edited workflow file';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"workflowBlob":null}')))='pr_unverified:ci_untrusted_workflow','workflow file not proven';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"testedSha":"3333333333333333333333333333333333333333"}')))='pr_unverified:ci_not_exact_head';
 -- the execution commit is main, NOT the PR head: a run whose execution commit equals the head proves nothing more
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"executionSha":"1111111111111111111111111111111111111111","testedSha":"3333333333333333333333333333333333333333"}')))
  ='pr_unverified:ci_not_exact_head','the old pull_request rule (run head = PR head) is not the tested commit';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"event":"push"}')))='pr_unverified:ci_untrusted_run';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"event":"pull_request"}')))='pr_unverified:ci_untrusted_run','concerts runs its verifier only by dispatch';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"runAttempt":2}')))='pr_unverified:ci_untrusted_run','a re-run is not the trusted attempt';
 -- the result artifact must attest the run (invalid / unavailable / not read never qualify)
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"attestation":"invalid","requiredTests":[]}')))='pr_unverified:ci_unattested';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"attestation":"unavailable","requiredTests":[]}')))='pr_unverified:ci_unattested';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"attestation":"not_read","requiredTests":[]}')))='pr_unverified:ci_unattested';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"testedSha":null,"attestation":"not_read","requiredTests":[]}')))='pr_unverified:ci_unattested';
 -- the mission must be the owner's Listening Mirror mission, with EXACTLY the attested test ids
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"missionId":"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"}')))='pr_unverified:ci_mission_unknown';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"requiredTests":["festival_revisit"]}')))='pr_unverified:ci_mission_unknown','fewer tests than the mission requires';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"requiredTests":["festival_revisit","festival_discovery","identity_profile","other_test"]}')))='pr_unverified:ci_mission_unknown';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"requiredTests":["festival_revisit","festival_discovery","identity_profile","setlist_resolver","extra"]}')))='pr_unverified:ci_mission_unknown';
 m:=t.mission()::uuid;
 ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER USER;
 UPDATE public.paperworld_autonomous_missions_v5 SET project_id='pokemon' WHERE id=m;
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci(jsonb_build_object('missionId',m))))='pr_unverified:ci_mission_unknown','another project''s mission';
 UPDATE public.paperworld_autonomous_missions_v5 SET project_id='listening' WHERE id=m;
 ALTER TABLE public.paperworld_autonomous_missions_v5 ENABLE TRIGGER USER;
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"conclusion":"failure"}'||t.jobs(2,1,1,0,0))))='pr_unverified:ci_failed';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci(t.jobs(2,1,1,0,0))))='pr_unverified:ci_failed','a failed job in a "successful" run';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"conclusion":"cancelled"}')))='pr_unverified:ci_failed';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"status":"in_progress","conclusion":null}'||t.jobs(2,1,0,1,0))))='pr_unverified:ci_pending';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"conclusion":"neutral"}')))='pr_unverified:ci_unknown';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"conclusion":"surprising"}')))='pr_unverified:ci_unknown','an unknown conclusion';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"conclusion":null}')))='pr_unverified:ci_unknown';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci(t.jobs(2,1,0,0,1))))='pr_unverified:ci_unknown','a skipped job';
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci(t.jobs(0,0,0,0,0))))='pr_unverified:ci_unknown','a run without jobs';
 ASSERT (SELECT bool_and(stage='pr_unverified') FROM public.paperworld_luna_finding_verifications_v1);
 -- merged into main with green CI on the exact head; the only trusted report is OLDER than the merge
 ASSERT t.stage(t.verify(fa,t.n(5)))='merged_verified:deploy_not_proven';
 -- the same set in another order is the same set; the ledger keeps a compact CI record, never the test list
 ASSERT t.stage(t.verify(fa,t.n(5),ci=>t.ci('{"requiredTests":["setlist_resolver","identity_profile","festival_discovery","festival_revisit"]}')))='merged_verified:deploy_not_proven';
 v:=t.last();
 ASSERT octet_length(v.ci::text)<=512 AND NOT v.ci ? 'requiredTests' AND NOT v.ci ? 'workflow' AND v.ci->'testsProven'='4'::jsonb
  AND v.ci->>'executionSha'=repeat('6',40) AND v.ci->>'testedSha'=repeat('1',40) AND v.ci->>'missionId'=t.mission(),v.ci::text;
 ASSERT (t.last()).attribution='owner_linked' AND (t.last()).evidence_kind IS NULL,'a hand-linked PR is only a candidate';
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open','a merge with green CI resolved nothing';
 -- even a COMPLETED mission resolves nothing (the L8 guard keeps it planned; force it past the guard here)
 m:=(SELECT mission_id FROM public.paperworld_luna_finding_tasks_v1 WHERE finding_id=fa);
 ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER paperworld_luna_task_guard_missions_v1;
 UPDATE public.paperworld_autonomous_missions_v5 SET status='completed' WHERE id=m;
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open','a completed mission resolved the finding';
 UPDATE public.paperworld_autonomous_missions_v5 SET status='planned' WHERE id=m;
 ALTER TABLE public.paperworld_autonomous_missions_v5 ENABLE TRIGGER paperworld_luna_task_guard_missions_v1;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE to_status='resolved')=0;
END $$;

-- 6. Untrusted reports never resolve — through ingestion, and through direct writes.
DO $$ DECLARE fa uuid:=(t.f('inspect.concerts.mobile.view.archive')).id; r jsonb; BEGIN
 -- 6a. a full pass in a report WITHOUT a verified artifact digest: stored, but resolves nothing;
 --     the rest of that report still counts (a new failure opens its finding)
 r:=t.i3(4,t.n(20),t.full('concerts.mobile','pass','view_rendered')||jsonb_build_array(t.c3('inspect.concerts.mobile.images','fail','broken_images')),verified=>false);
 ASSERT r->>'state'='applied',r::text;
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open' AND t.refusal(fa)='report_unverified';
 ASSERT (t.f('inspect.concerts.mobile.images')).status='open','the same report still opens other problems';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE to_status='resolved')=0,'no resolved history without a resolution';
 -- ...and it is never offered to the verifier as proof of a deployment
 ASSERT (t.begin(fa))->'reports'='[]'::jsonb;
 -- 6b. the problem seen again after the merge: deployed (the trusted report inspected a commit containing it) but still failing
 PERFORM t.i3(5,t.n(40),t.full('concerts.mobile','fail','view_empty'));
 ASSERT t.stage(t.verify(fa,t.n(5)))='deployed_verified:still_failing_after_merge';
 ASSERT (t.last()).evidence_kind='deployed_commit' AND (t.last()).evidence_inspection_id=t.insp(5) AND (t.last()).evidence_sha=repeat('b',40);
 ASSERT t.stage(t.verify(fa,t.n(5),contains=>false))='merged_verified:deploy_not_proven','a deployed commit WITHOUT the merge proves nothing';
 -- 6c. a partial pass (Settings and Back not tested): L4 refuses it; forcing it is refused by L9 too
 PERFORM t.i3(8,t.n(45),jsonb_build_array(t.c3('inspect.concerts.mobile.view.archive','pass','view_rendered')));
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open';
 UPDATE public.paperworld_luna_checks_v1 SET finding_use='open_or_resolve',finding_use_reason=NULL WHERE inspection_id=t.insp(8) AND check_id='inspect.concerts.mobile.view.archive';
 ASSERT t.force(fa,t.insp(8))=0 AND t.refusal(fa)='partial_coverage','tampered partial coverage resolved';
 -- 6d. a pass while the deployment is not verified: same
 PERFORM t.i3(9,t.n(50),t.full('concerts.mobile','pass','view_rendered'),deployed=>false);
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT (t.begin(fa))->'reports'='[]'::jsonb,'an unverified deployment is never offered';
 ASSERT t.stage(t.verify(fa,t.n(5)))='merged_verified:deploy_not_proven';
 UPDATE public.paperworld_luna_checks_v1 SET finding_use='open_or_resolve',finding_use_reason=NULL WHERE inspection_id=t.insp(9) AND check_id='inspect.concerts.mobile.view.archive';
 ASSERT t.force(fa,t.insp(9))=0 AND t.refusal(fa)='deployment_unverified';
 -- 6e. a report that is no longer the current one (a newer report exists)
 ASSERT t.force(fa,t.insp(8))=0 AND t.refusal(fa)='report_not_current';
 -- 6f. a report that is not newer than the last evaluation; no report at all; a report of another kind
 ASSERT t.force(fa,t.insp(5))=0 AND t.refusal(fa)='report_not_newer';
 ASSERT t.force(fa,NULL)=0 AND t.refusal(fa)='no_report';
 ASSERT t.force(fa,t.insp(3))=0 AND t.refusal(fa)='report_mismatch';
 -- 6g. a pass only on the re-check: not trusted
 PERFORM t.i3(10,t.n(55),t.full('concerts.mobile','pass','passed_on_recheck'));
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open';
 ASSERT t.force(fa,t.insp(10))=0 AND t.refusal(fa)='check_not_trusted';
 -- 6h. a report that did not test this check at all
 PERFORM t.i3(11,t.n(57),jsonb_build_array(t.c3('inspect.concerts.desktop.load','pass','document_loaded')));
 ASSERT t.force(fa,t.insp(11))=0 AND t.refusal(fa)='check_not_tested';
 -- 6i. a resolution that changes the problem's identity
 IF t.try(format($q$update public.paperworld_luna_findings_v1 set status='resolved',is_current_cause=false,resolved_at=now(),
   fingerprint=repeat('9',64) where id=%L$q$,fa))<>'ok' THEN RAISE EXCEPTION 'identity update errored'; END IF;
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='open' AND t.refusal(fa)='identity_changed';
 -- 6j. a hand-written `resolved` history entry is dropped; an owner-caused one is refused
 INSERT INTO public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
 VALUES(fa,'11111111-1111-4111-8111-111111111111','open','resolved','ingest','view_rendered',t.insp(11),now());
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE to_status='resolved')=0,'forged resolved history kept';
 IF t.try(format($q$insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,observed_at)
   values(%L,'11111111-1111-4111-8111-111111111111','open','resolved','owner','owner_triage',now())$q$,fa)) NOT LIKE '%luna_resolution_requires_report%'
 THEN RAISE EXCEPTION 'owner-caused resolution accepted'; END IF;
 -- 6k. data health: the same check still failing in a newer report is not healthy
 PERFORM t.i2(12,t.n(58),jsonb_build_array(t.c2('freshness.identity','stale','data_older_than_two_intervals')));
 UPDATE public.paperworld_luna_findings_v1 SET last_seen_at=t.ms(t.n(1)),last_evaluated_at=t.ms(t.n(1)) WHERE id=(t.f('freshness.identity')).id;
 ASSERT t.force((t.f('freshness.identity')).id,t.insp(12))=0 AND t.refusal((t.f('freshness.identity')).id)='check_not_healthy';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_resolution_refusals_v1 WHERE finding_id=fa)=10,'every refusal is kept as history';
END $$;

-- 7. A newer trusted report that checked the SAME problem with full coverage resolves it, and the ledger attributes it.
DO $$ DECLARE fa uuid:=(t.f('inspect.concerts.mobile.view.archive')).id; s jsonb; BEGIN
 PERFORM t.i3(6,t.n(60),t.full('concerts.mobile','pass','view_rendered'));
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='resolved','a trusted full pass resolves';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE finding_id=fa AND to_status='resolved' AND inspection_id=t.insp(6))=1;
 s:=t.begin(fa);
 ASSERT jsonb_array_length(s->'reports')=1 AND s->'reports'->0->>'inspectionId'=t.insp(6)::text,'current and resolving report are one';
 -- an owner-linked PR: the resolution is real, the attribution is only a CANDIDATE
 ASSERT t.stage(t.verify(fa,t.n(5)))='resolved_candidate:resolved_by_newer_trusted_report';
 ASSERT (SELECT resolution_inspection_id=t.insp(6) AND evidence_inspection_id=t.insp(6) AND evidence_sha=repeat('b',40) AND evidence_kind='deployed_commit'
   AND resolution_generated_at=t.ms(t.n(60)) AND attribution='owner_linked'
   AND pr_head_sha=repeat('1',40) AND merge_commit_sha=repeat('2',40) FROM t.last());
 -- the resolving report does not contain the merge: resolved, but NOT attributed to this PR
 ASSERT t.stage(t.verify(fa,t.n(5),contains=>false))='resolved_unattributed:resolving_report_not_proven';
 -- merged AFTER the problem was already resolved: not this PR's doing
 ASSERT t.stage(t.verify(fa,t.n(70)))='resolved_unattributed:resolved_before_merge';
 -- recording never changes the finding or the task
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='resolved';
 ASSERT (SELECT bool_and(status='planned') FROM public.paperworld_autonomous_missions_v5 WHERE policy->>'source'='luna_finding');
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_autonomous_steps_v5),'no step was ever created';
 -- task-produced: ONLY the task's own succeeded steps (await_agent recorded this PR, trusted verify recorded this exact head).
 -- L8 forbids steps on Luna tasks; the guard is lifted here only to prove the rule, then restored.
 ALTER TABLE public.paperworld_autonomous_steps_v5 DISABLE TRIGGER paperworld_luna_task_guard_steps_v1;
 INSERT INTO public.paperworld_autonomous_steps_v5(mission_id,owner_id,seq,role_id,capability,state,idempotency_key,output)
 SELECT mission_id,owner_id,1,'listening-developer','await_agent','succeeded','t-await-'||id,'{"prNumber":42}' FROM public.paperworld_luna_finding_tasks_v1 WHERE finding_id=fa;
 INSERT INTO public.paperworld_autonomous_steps_v5(mission_id,owner_id,seq,role_id,capability,state,idempotency_key,output)
 SELECT mission_id,owner_id,2,'listening-developer','verify','succeeded','t-verify-'||id,
  jsonb_build_object('headSha',repeat('1',40),'verification','untrusted') FROM public.paperworld_luna_finding_tasks_v1 WHERE finding_id=fa;
 ASSERT t.stage(t.verify(fa,t.n(5)))='resolved_candidate:resolved_by_newer_trusted_report','an untrusted verify step proves nothing';
 UPDATE public.paperworld_autonomous_steps_v5 SET output=jsonb_build_object('headSha',repeat('4',40),'verification','trusted') WHERE capability='verify';
 ASSERT t.stage(t.verify(fa,t.n(5)))='resolved_candidate:resolved_by_newer_trusted_report','a verify of another head proves nothing';
 UPDATE public.paperworld_autonomous_steps_v5 SET output=jsonb_build_object('headSha',repeat('1',40),'verification','trusted') WHERE capability='verify';
 UPDATE public.paperworld_autonomous_steps_v5 SET output='{"prNumber":43}' WHERE capability='await_agent';
 ASSERT t.stage(t.verify(fa,t.n(5)))='resolved_candidate:resolved_by_newer_trusted_report','the task produced ANOTHER PR';
 UPDATE public.paperworld_autonomous_steps_v5 SET output='{"prNumber":42}',state='failed' WHERE capability='await_agent';
 ASSERT t.stage(t.verify(fa,t.n(5)))='resolved_candidate:resolved_by_newer_trusted_report','a failed step proves nothing';
 UPDATE public.paperworld_autonomous_steps_v5 SET state='succeeded' WHERE capability='await_agent';
 ASSERT t.stage(t.verify(fa,t.n(5)))='resolved_verified:resolved_by_newer_trusted_report';
 ASSERT (t.last()).attribution='task_produced';
 DELETE FROM public.paperworld_autonomous_steps_v5;
 ALTER TABLE public.paperworld_autonomous_steps_v5 ENABLE TRIGGER paperworld_luna_task_guard_steps_v1;
 -- the ledger itself refuses a "verified" resolution without a task-produced PR
 IF t.try(format($q$insert into public.paperworld_luna_finding_verifications_v1(owner_id,finding_id,mission_id,stage,reason,finding_status,attribution,
   repository,pr_number,pr_state,pr_head_sha,merge_commit_sha,merged_at,ci,evidence_kind,evidence_inspection_id,evidence_generated_at,evidence_sha,
   resolution_inspection_id,resolution_generated_at) values(%L,%L,%L,'resolved_verified','x','resolved','owner_linked','mr-tanq/concerts',42,'merged',
   repeat('1',40),repeat('2',40),now(),'{}','deployed_commit',%L,now(),repeat('b',40),%L,now())$q$,
   '11111111-1111-4111-8111-111111111111',fa,fa,t.insp(6),t.insp(6))) NOT LIKE '%check constraint%' THEN RAISE EXCEPTION 'owner-linked resolved_verified stored'; END IF;
 -- a resolved finding cannot be reopened by hand: only a newer failure makes it `regressed`
 IF t.try(format($q$update public.paperworld_luna_findings_v1 set status='open',resolved_at=null where id=%L$q$,fa)) NOT LIKE '%luna_resolved_only_regresses%'
 THEN RAISE EXCEPTION 'resolved finding reopened by hand'; END IF;
END $$;

-- 8. Regression after the merge is recognised; the history stays.
DO $$ DECLARE fa uuid:=(t.f('inspect.concerts.mobile.view.archive')).id; BEGIN
 PERFORM t.i3(7,t.n(80),t.full('concerts.mobile','fail','view_empty'));
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='regressed';
 ASSERT t.stage(t.verify(fa,t.n(5)))='regressed:problem_seen_again_after_merge';
 ASSERT (SELECT array_agg(stage ORDER BY id) FROM public.paperworld_luna_finding_verifications_v1 WHERE finding_id=fa AND stage IN ('resolved_verified','regressed'))
  =array['resolved_verified','regressed'],'earlier verifications are kept';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1 WHERE finding_id=fa AND stage='resolved_candidate')>0;
 -- a PR merged after the regression is a new attempt: back to "deployed, still failing"
 PERFORM t.i3(13,t.n(90),t.full('concerts.mobile','fail','view_empty'));
 ASSERT t.stage(t.verify(fa,t.n(85)))='deployed_verified:still_failing_after_merge';
END $$;

-- 9. Data Health: a proven checkout proves the SOURCE, never a deployment (no deployed_verified, ever).
DO $$ DECLARE fd uuid:=(t.f('freshness.identity')).id; BEGIN
 PERFORM t.i2(14,t.n(100),jsonb_build_array(t.c2('freshness.identity','stale','data_older_than_two_intervals')),proven=>false);
 ASSERT (t.begin(fd))->'reports'='[]'::jsonb,'an unproven checkout is never offered';
 ASSERT t.stage(t.verify(fd,t.n(95)))='merged_verified:source_not_proven';
 PERFORM t.i2(15,t.n(110),jsonb_build_array(t.c2('freshness.identity','stale','data_older_than_two_intervals')));
 ASSERT (t.begin(fd))->'reports'->0->>'sha'=repeat('d',40) AND (t.begin(fd))->'reports'->0->>'kind'='source_checkout';
 ASSERT t.stage(t.verify(fd,t.n(95)))='source_verified:still_failing_after_merge';
 ASSERT (t.last()).evidence_kind='source_checkout';
 -- the ledger itself refuses a checkout labelled as a deployment
 IF t.try(format($q$insert into public.paperworld_luna_finding_verifications_v1(owner_id,finding_id,mission_id,stage,reason,finding_status,attribution,
   repository,pr_number,pr_state,pr_head_sha,merge_commit_sha,merged_at,ci,evidence_kind,evidence_inspection_id,evidence_generated_at,evidence_sha)
   values(%L,%L,%L,'deployed_verified','x','open','owner_linked','mr-tanq/concerts',42,'merged',repeat('1',40),repeat('2',40),now(),'{}',
   'source_checkout',%L,now(),repeat('d',40))$q$,'11111111-1111-4111-8111-111111111111',fd,fd,t.insp(15))) NOT LIKE '%check constraint%'
 THEN RAISE EXCEPTION 'a checkout stored as a deployment'; END IF;
 PERFORM t.i2(16,t.n(120),jsonb_build_array(t.c2('freshness.identity','ok','data_fresh')));
 ASSERT (t.f('freshness.identity')).status='resolved';
 ASSERT t.stage(t.verify(fd,t.n(95)))='resolved_candidate:resolved_by_newer_report_on_source';
 ASSERT (t.last()).evidence_kind='source_checkout';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_finding_verifications_v1 WHERE finding_id=fd AND stage='deployed_verified');
END $$;

-- 10. The ledger is append-only.
DO $$ BEGIN
 IF t.try('update public.paperworld_luna_finding_verifications_v1 set stage=''resolved_verified''') NOT LIKE '%luna_verification_append_only%'
 THEN RAISE EXCEPTION 'ledger updated'; END IF;
 IF t.try('truncate public.paperworld_luna_finding_verifications_v1') NOT LIKE '%luna_verification_append_only%'
 THEN RAISE EXCEPTION 'ledger truncated'; END IF;
END $$;

-- 11. The owner's chain (read only), and owner isolation.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE c jsonb; fa uuid:=(SELECT id FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.mobile.view.archive'); BEGIN
 c:=public.paperworld_luna_finding_chain_v1(fa);
 ASSERT c->'finding'->>'status'='regressed' AND jsonb_array_length(c->'tasks')=1 AND c->'tasks'->0->>'status'='planned',c::text;
 ASSERT c->'verifications'->0->>'stage'='deployed_verified' AND (c->'verifications'->0->>'prNumber')::int=42
  AND c->'verifications'->0->>'attribution'='owner_linked' AND c->'verifications'->0->>'evidenceKind'='deployed_commit'
  AND c->'verifications'->0->>'evidenceSha'=repeat('b',40),c->'verifications'->0;
 ASSERT jsonb_array_length(c->'verifications')=(SELECT least(count(*),20) FROM public.paperworld_luna_finding_verifications_v1 WHERE finding_id=fa),'the chain is complete and bounded';
 ASSERT c->'transitions'->0->>'to'='regressed' AND c->'refusals'->0->>'reason' IS NOT NULL;
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1)>0,'the owner reads their own ledger';
 IF t.try(format('insert into public.paperworld_luna_finding_verifications_v1(owner_id,finding_id,mission_id,stage,reason,finding_status,repository,pr_number,pr_state,pr_head_sha,ci) values(%L,%L,%L,''resolved_verified'',''x'',''open'',''mr-tanq/concerts'',1,''merged'',repeat(''1'',40),''{}'')',
   '11111111-1111-4111-8111-111111111111',fa,fa)) NOT LIKE '%permission denied%' THEN RAISE EXCEPTION 'owner wrote the ledger'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ DECLARE fa uuid:=(SELECT id FROM public.paperworld_luna_findings_v1 WHERE check_id='inspect.concerts.mobile.view.archive'); BEGIN
 ASSERT fa IS NULL,'another owner sees the finding';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1)=0 AND (SELECT count(*) FROM public.paperworld_luna_resolution_refusals_v1)=0;
END $$;
DO $$ BEGIN
 IF t.try($q$select public.paperworld_luna_finding_chain_v1((select id from public.paperworld_luna_findings_v1 limit 1))$q$) NOT LIKE '%luna_finding_not_found%'
 THEN RAISE EXCEPTION 'chain not owner-only'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','',false);
DO $$ BEGIN
 IF t.try($q$select public.paperworld_luna_finding_chain_v1('11111111-1111-4111-8111-111111111111')$q$) NOT LIKE '%luna_not_signed_in%'
 THEN RAISE EXCEPTION 'anonymous chain'; END IF;
END $$;
RESET ROLE;

-- 12. L8 stays intact: Luna tasks are still not executable; the controller is untouched.
DO $$ DECLARE m uuid:=(SELECT mission_id FROM public.paperworld_luna_finding_tasks_v1 ORDER BY id LIMIT 1); BEGIN
 IF t.try(format('select public.paperworld_v5_queue_task(%L)',m)) NOT LIKE '%luna_task_not_executable%' THEN RAISE EXCEPTION 'Luna task queued'; END IF;
 IF t.try(format('update public.paperworld_autonomous_missions_v5 set status=''queued'' where id=%L',m)) NOT LIKE '%luna_task_not_executable%'
 THEN RAISE EXCEPTION 'Luna task moved to queued'; END IF;
 ASSERT (SELECT j FROM public.t_controller_before)=(SELECT to_jsonb(c) FROM public.paperworld_autonomous_controller_v5 c),'controller changed';
END $$;
-- 13. L4 retention runs freely with L9 installed, and ingestion keeps working afterwards.
--     (Retention runs INSIDE every ingestion; a ledger that blocked it would stop Luna ingesting.)
CREATE TABLE public.t_ledger_before AS SELECT id,to_jsonb(v) j FROM public.paperworld_luna_finding_verifications_v1 v;
DO $$ DECLARE fa uuid:=(t.f('inspect.concerts.mobile.view.archive')).id; fd uuid:=(t.f('freshness.identity')).id; n int; r jsonb;
 i6 uuid:=t.insp(6); i20 uuid; BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1 WHERE evidence_inspection_id IS NOT NULL OR resolution_inspection_id IS NOT NULL)>0;
 -- 13a. reports older than 120 days: deleted by the real L4 retention
 UPDATE public.paperworld_luna_inspections_v1 SET ingested_at=now()-interval '121 days';
 PERFORM public.paperworld_luna_retain_v1('11111111-1111-4111-8111-111111111111');
 ASSERT (SELECT count(*) FROM public.paperworld_luna_inspections_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111')=0,'reports were not retained';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1)=(SELECT count(*) FROM public.t_ledger_before)
  AND NOT EXISTS(SELECT 1 FROM public.t_ledger_before b JOIN public.paperworld_luna_finding_verifications_v1 v USING(id) WHERE to_jsonb(v)<>b.j),
  'the ledger kept every row and every evidence value';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_resolution_refusals_v1 WHERE finding_id=fa)>=10,'refusal history kept';
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_transitions_v1 WHERE finding_id=fa AND to_status='resolved')=1,'transition history kept';
 -- 13b. a NEW trusted report is ingested normally afterwards, and verification still works
 r:=t.i3(20,t.n(130),t.full('concerts.mobile','fail','view_empty'));
 ASSERT r->>'state'='applied',r::text;
 ASSERT (t.f('inspect.concerts.mobile.view.archive')).status='regressed';
 ASSERT t.stage(t.verify(fa,t.n(125)))='deployed_verified:still_failing_after_merge';
 ASSERT (t.last()).evidence_inspection_id=t.insp(20);
 -- an old verification still names the deleted report it relied on
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_luna_finding_verifications_v1 v WHERE v.evidence_inspection_id=i6 AND v.resolution_inspection_id=i6
  AND NOT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 i WHERE i.id=i6));
 -- 13c. the storage budget path and a direct delete: reports go, the ledger stays
 i20:=t.insp(20);
 -- 96 newer stored reports of the maximum size fill the 48 MiB budget exactly: the older report must go
 INSERT INTO public.paperworld_luna_inspections_v1
 SELECT (jsonb_populate_record(NULL::public.paperworld_luna_inspections_v1,to_jsonb(x)||jsonb_build_object('id',gen_random_uuid(),'run_id',900000+k,
   'report_bytes',524288,'report_sha256',lpad(to_hex(900000+k),64,'c'),'applied',false,'skip_reason','older_than_current',
   'generated_at',x.generated_at+k*interval '1 second','run_started_at',x.run_started_at+k*interval '1 second',
   'run_updated_at',x.run_updated_at+k*interval '1 second','artifact_created_at',x.artifact_created_at+k*interval '1 second'))).*
 FROM public.paperworld_luna_inspections_v1 x CROSS JOIN generate_series(1,96) k WHERE x.id=i20;
 PERFORM public.paperworld_luna_retain_v1('11111111-1111-4111-8111-111111111111');
 DELETE FROM public.paperworld_luna_inspections_v1 WHERE run_id>900000;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_inspections_v1 WHERE id=i20),'over the storage budget';
 r:=t.i3(21,t.n(140),t.full('concerts.mobile','fail','view_empty'));
 ASSERT r->>'state'='applied',r::text;
 DELETE FROM public.paperworld_luna_inspections_v1 WHERE id=t.insp(21);
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1)=(SELECT count(*) FROM public.t_ledger_before)+1;
 -- 13d. a resolved finding past 365 days: L4 deletes it, and its ledger rows go with it (like its transitions)
 PERFORM set_config('session_replication_role','replica',true);
 UPDATE public.paperworld_luna_findings_v1 SET resolved_at=now()-interval '366 days' WHERE id=fd;
 PERFORM set_config('session_replication_role','origin',true);
 n:=(SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1 WHERE finding_id<>fd);
 PERFORM public.paperworld_luna_retain_v1('11111111-1111-4111-8111-111111111111');
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_findings_v1 WHERE id=fd),'old resolved finding retained';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_luna_finding_verifications_v1 WHERE finding_id=fd);
 ASSERT (SELECT count(*) FROM public.paperworld_luna_finding_verifications_v1)=n,'other findings keep their ledger';
 -- 13e. and ingestion still works after all of it
 r:=t.i2(22,t.n(150),jsonb_build_array(t.c2('freshness.identity','ok','data_fresh')));
 ASSERT r->>'state'='applied',r::text;
END $$;
SELECT 'Luna L9 trusted resolution SQL OK';
