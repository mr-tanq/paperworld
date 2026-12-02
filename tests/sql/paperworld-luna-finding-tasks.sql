-- Luna 2.0, L8: synthetic PostgreSQL test of Finding -> Developer Task.
-- Synthetic owners, findings and inspections only. No network, no AI, no GitHub.
-- Proves: owner-only access, verified + active + Listening-Mirror-only eligibility, Friends Edition
-- monitor-only, deterministic spec and digest, explicit confirmation (stale preview refused),
-- one active task per finding, the V5 engine validator is used, and the task stops at `planned`
-- (never queued: no steps, no effects, no assignment). The controller is never touched.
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
GRANT USAGE ON SCHEMA auth TO authenticated,anon,service_role; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,anon,service_role;

-- The production thread table (same columns). Owner A has a listening-director thread, owner B has none.
CREATE TABLE public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES auth.users(id),
 agent_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(id,owner_id));
INSERT INTO public.paperworld_agent_threads(id,owner_id,agent_id,created_at) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','11111111-1111-4111-8111-111111111111','matt','2027-01-01'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','11111111-1111-4111-8111-111111111111','listening-director','2027-01-03'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','11111111-1111-4111-8111-111111111111','listening-director','2027-01-02'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','22222222-2222-4222-8222-222222222222','matt','2027-01-01');

-- The existing V5 Task Engine, exactly as the repository installs it.
\ir ../../sql/paperworld_autonomous_core_v5.sql
CREATE TABLE public.paperworld_autonomous_controller_v5(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton=true),
 last_tick_at timestamptz,tick_count bigint NOT NULL DEFAULT 0,
 recovered_steps bigint NOT NULL DEFAULT 0,ready_steps integer NOT NULL DEFAULT 0,
 waiting_missions integer NOT NULL DEFAULT 0,last_error text);
ALTER TABLE public.paperworld_autonomous_controller_v5 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paperworld_autonomous_controller_v5 FROM anon,authenticated;
INSERT INTO public.paperworld_autonomous_controller_v5(singleton) VALUES(true);
\ir ../../sql/paperworld_v5_dispatch_v1.sql
\ir ../../sql/paperworld_v5_task_engine_v1.sql
UPDATE public.paperworld_autonomous_controller_v5 SET engine='v1',dispatch_enabled=true;
-- Luna L4 findings, then L8 (applied twice: additive and idempotent).
\ir ../../sql/paperworld_luna_health_v1.sql
\ir ../../sql/paperworld_luna_finding_tasks_v1.sql
\ir ../../sql/paperworld_luna_finding_tasks_v1.sql
CREATE TABLE public.t_controller_before AS SELECT to_jsonb(c) j FROM public.paperworld_autonomous_controller_v5 c;

-- Synthetic builders: a verified inspection and a finding with its check row (as ingestion leaves them).
CREATE SCHEMA t;
CREATE FUNCTION t.insp(owner uuid,run bigint,kind text DEFAULT 'data_health',verified boolean DEFAULT true) RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,
  run_started_at,run_updated_at,artifact_id,artifact_created_at,artifact_bytes,artifact_sha256,artifact_digest_verified,
  report_bytes,report_sha256,generated_at,sources,summary,checks_count,applied)
 VALUES(owner,kind,CASE kind WHEN 'data_health' THEN 'paperworld-listening-health-v2' ELSE 'paperworld-listening-inspection-v1' END,
  CASE kind WHEN 'data_health' THEN 'luna-data-health.yml' ELSE 'luna-app-inspector.yml' END,'mr-tanq/paperworld',run,1,repeat('a',40),
  '2027-03-01T10:00Z','2027-03-01T10:05Z',run+1000,'2027-03-01T10:04Z',900,lpad(to_hex(run),64,'e'),verified,
  2000,lpad(to_hex(run),64,'d'),'2027-03-01T10:03Z','{}','{}',1,true) RETURNING id $$;
CREATE FUNCTION t.area(kind text,check_id text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN kind='app_inspection' THEN 'views' WHEN check_id LIKE 'actions.%' THEN 'actions' ELSE left(split_part(check_id,'.',1),20) END $$;
CREATE FUNCTION t.finding(owner uuid,insp uuid,check_id text,repo text DEFAULT 'concerts',status text DEFAULT 'open',
  state text DEFAULT 'stale',reason text DEFAULT 'schedule_not_running',kind text DEFAULT 'data_health',current boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
 IF insp IS NOT NULL THEN
  INSERT INTO public.paperworld_luna_checks_v1(inspection_id,owner_id,check_id,area,repo,status,state,reason,evidence,finding_use)
  VALUES(insp,owner,check_id,t.area(kind,check_id),repo,state,state,reason,'{"privateValue":"never-copied"}','open_or_resolve') ON CONFLICT DO NOTHING;
 END IF;
 INSERT INTO public.paperworld_luna_findings_v1 AS x(owner_id,kind,check_id,check_key,fingerprint,area,repo,status,state,reason,is_current_cause,
  occurrences,first_seen_at,last_seen_at,last_evaluated_at,resolved_at,last_inspection_id)
 VALUES(owner,kind,check_id,encode(sha256(convert_to(kind||'|'||check_id,'UTF8')),'hex'),
  encode(sha256(convert_to(kind||'|'||check_id||'|'||reason,'UTF8')),'hex'),t.area(kind,check_id),repo,status,state,reason,current,2,
  '2027-02-20T08:00Z','2027-03-01T10:03Z','2027-03-01T10:03Z',CASE WHEN status='resolved' THEN '2027-03-01T10:03Z'::timestamptz END,insp)
 RETURNING x.id INTO v;
 RETURN v;
END $$;
-- Run a call as a signed-in owner (or anonymous when owner is null) and return its error code, or 'ok'.
CREATE FUNCTION t.try(sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE sql; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $$;
GRANT USAGE ON SCHEMA t TO authenticated,anon; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO authenticated,anon;

DO $$
DECLARE a uuid:='11111111-1111-4111-8111-111111111111'; b uuid:='22222222-2222-4222-8222-222222222222'; i uuid; j uuid;
BEGIN
 i:=t.insp(a,1); j:=t.insp(a,2,'data_health',false);
 PERFORM set_config('t.f_open',t.finding(a,i,'actions.concerts.fetch_identity.schedule')::text,false);
 PERFORM set_config('t.f_ack',t.finding(a,i,'freshness.identity','concerts','acknowledged','stale','data_older_than_two_intervals')::text,false);
 PERFORM set_config('t.f_prog',t.finding(a,i,'lastfm.identity','concerts','in_progress','warning','artist_counts_incomplete')::text,false);
 PERFORM set_config('t.f_regr',t.finding(a,i,'actions.concerts.enrich.schedule','concerts','regressed','warning','schedule_runs_less_often_than_declared')::text,false);
 PERFORM set_config('t.f_resolved',t.finding(a,i,'data.festivals','concerts','resolved','fail','missing_file',current=>false)::text,false);
 PERFORM set_config('t.f_friends',t.finding(a,i,'data.friends.catalogue','friends')::text,false);
 PERFORM set_config('t.f_star',t.finding(a,i,'actions.all.schedule','*')::text,false);
 PERFORM set_config('t.f_old',t.finding(a,i,'data.calendar','concerts','open','fail','old_cause',current=>false)::text,false);
 PERFORM set_config('t.f_unverified',t.finding(a,j,'data.setlists')::text,false);
 PERFORM set_config('t.f_noinsp',t.finding(a,null,'data.archive')::text,false);
 -- a check row that no longer matches the finding (a different state) is not provenance
 PERFORM set_config('t.f_mismatch',t.finding(a,i,'data.identity_profile','concerts','open','fail','broken')::text,false);
 UPDATE public.paperworld_luna_checks_v1 SET state='warning',status='warning' WHERE inspection_id=i AND check_id='data.identity_profile';
 -- a check row that was not allowed to open findings is not provenance either
 PERFORM set_config('t.f_nouse',t.finding(a,i,'data.discovery')::text,false);
 UPDATE public.paperworld_luna_checks_v1 SET finding_use='none',finding_use_reason='partial_coverage' WHERE inspection_id=i AND check_id='data.discovery';
 -- the longest codes the schema allows still fit the V5 engine's limits
 PERFORM set_config('t.f_long',t.finding(a,i,'a'||repeat('b',100),'concerts','open','fail','r'||repeat('x',60))::text,false);
 -- owner B: a verified, active finding but no listening-director thread
 PERFORM set_config('t.f_b',t.finding(b,t.insp(b,3),'actions.concerts.fetch_identity.schedule')::text,false);
END $$;

-- 1. Privileges: only signed-in owners may preview or create; the helpers and the engine stay internal.
DO $$ BEGIN
 IF has_function_privilege('anon','public.paperworld_luna_finding_task_preview_v1(uuid)','execute')
  OR has_function_privilege('anon','public.paperworld_luna_create_finding_task_v1(uuid,text)','execute')
 THEN RAISE EXCEPTION 'anon can reach L8'; END IF;
 IF NOT has_function_privilege('authenticated','public.paperworld_luna_finding_task_preview_v1(uuid)','execute')
  OR NOT has_function_privilege('authenticated','public.paperworld_luna_create_finding_task_v1(uuid,text)','execute')
 THEN RAISE EXCEPTION 'owner cannot reach L8'; END IF;
 IF has_function_privilege('authenticated','public.paperworld_luna_finding_task_spec_v1(public.paperworld_luna_findings_v1)','execute')
  OR has_function_privilege('authenticated','public.paperworld_luna_finding_task_refusal_v1(public.paperworld_luna_findings_v1)','execute')
  OR has_function_privilege('authenticated','public.paperworld_v5_plan_task(uuid,jsonb)','execute')
  OR has_function_privilege('authenticated','public.paperworld_v5_queue_task(uuid)','execute')
 THEN RAISE EXCEPTION 'internal function exposed'; END IF;
 IF has_table_privilege('authenticated','public.paperworld_luna_finding_tasks_v1','insert')
  OR has_table_privilege('authenticated','public.paperworld_luna_finding_tasks_v1','update')
  OR has_table_privilege('authenticated','public.paperworld_luna_finding_tasks_v1','delete')
  OR has_table_privilege('anon','public.paperworld_luna_finding_tasks_v1','select')
  OR has_table_privilege('authenticated','public.paperworld_autonomous_missions_v5','insert')
 THEN RAISE EXCEPTION 'owner can write task links or missions directly'; END IF;
 IF (SELECT prosecdef FROM pg_proc WHERE proname='paperworld_luna_create_finding_task_v1') IS NOT TRUE
  OR (SELECT proconfig FROM pg_proc WHERE proname='paperworld_luna_create_finding_task_v1')<>array['search_path=""']
  OR (SELECT proconfig FROM pg_proc WHERE proname='paperworld_luna_finding_task_preview_v1')<>array['search_path=""']
 THEN RAISE EXCEPTION 'definer functions must pin an empty search_path'; END IF;
END $$;

-- 2. Not signed in.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','',false);
DO $$ BEGIN
 IF t.try(format('select public.paperworld_luna_finding_task_preview_v1(%L)',current_setting('t.f_open'))) NOT LIKE '%luna_not_signed_in%'
 THEN RAISE EXCEPTION 'anonymous preview allowed'; END IF;
 IF t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting('t.f_open'),repeat('0',64))) NOT LIKE '%luna_not_signed_in%'
 THEN RAISE EXCEPTION 'anonymous create allowed'; END IF;
END $$;

-- 3. Another owner can neither see nor convert owner A's finding; owner B has no director thread.
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ DECLARE p jsonb; BEGIN
 IF t.try(format('select public.paperworld_luna_finding_task_preview_v1(%L)',current_setting('t.f_open'))) NOT LIKE '%luna_finding_not_found%'
 THEN RAISE EXCEPTION 'foreign preview allowed'; END IF;
 IF t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting('t.f_open'),repeat('0',64))) NOT LIKE '%luna_finding_not_found%'
 THEN RAISE EXCEPTION 'foreign create allowed'; END IF;
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_b')::uuid);
 IF p->>'eligible'<>'false' OR p->>'refusal'<>'no_director_thread' THEN RAISE EXCEPTION 'missing thread not refused: %',p; END IF;
 IF t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting('t.f_b'),repeat('0',64))) NOT LIKE '%no_director_thread%'
 THEN RAISE EXCEPTION 'create without director thread allowed'; END IF;
END $$;

-- 4. Owner A: refusals for every finding that is not verified, active and Listening Mirror.
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE c record; p jsonb; e text; BEGIN
 FOR c IN SELECT * FROM (VALUES ('t.f_resolved','finding_not_active'),('t.f_friends','friends_monitor_only'),
   ('t.f_star','repo_not_task_shaped'),('t.f_old','finding_superseded'),('t.f_unverified','provenance_unverified'),
   ('t.f_noinsp','provenance_unverified'),('t.f_mismatch','provenance_unverified'),('t.f_nouse','provenance_unverified')) v(k,code) LOOP
  p:=public.paperworld_luna_finding_task_preview_v1(current_setting(c.k)::uuid);
  IF p->>'eligible'<>'false' OR p->>'refusal'<>c.code OR p ? 'spec' OR p ? 'digest' THEN RAISE EXCEPTION '% preview: %',c.k,p; END IF;
  e:=t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting(c.k),repeat('0',64)));
  IF e NOT LIKE '%luna_task_refused:'||c.code||'%' THEN RAISE EXCEPTION '% create: %',c.k,e; END IF;
 END LOOP;
END $$;

-- 5. Preview: deterministic, engine-shaped spec with evidence, scope, reproduction and acceptance; codes only.
DO $$ DECLARE p jsonb; q jsonb; s jsonb; BEGIN
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_open')::uuid);
 q:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_open')::uuid);
 IF p->>'eligible'<>'true' OR p IS DISTINCT FROM q THEN RAISE EXCEPTION 'preview not deterministic: %',p; END IF;
 s:=p->'spec';
 IF (SELECT string_agg(k,',' ORDER BY k) FROM jsonb_object_keys(s) k)<>
   'acceptance,allowedPaths,directorId,maxFiles,noAutoDeploy,noAutoMerge,projectId,repository,requiredTests,summary,title'
 THEN RAISE EXCEPTION 'spec keys: %',s; END IF;
 -- the digest is NOT just the rendered spec: it binds the finding's identity and row version too
 IF p->>'digest'=encode(sha256(convert_to(s::text,'UTF8')),'hex') OR p->>'digest' !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'digest is spec-only'; END IF;
 IF p->>'mode'<>'investigate' THEN RAISE EXCEPTION 'a workflow schedule finding must be investigation-only: %',p->>'mode'; END IF;
 IF s->>'repository'<>'mr-tanq/concerts' OR s->>'projectId'<>'listening' OR s->>'directorId'<>'listening-director'
  OR (s->>'noAutoMerge')::boolean IS NOT TRUE OR (s->>'noAutoDeploy')::boolean IS NOT TRUE OR (s->>'maxFiles')::int<>1
  OR jsonb_array_length(s->'requiredTests')<>4 OR jsonb_array_length(s->'acceptance')<>5
 THEN RAISE EXCEPTION 'spec policy: %',s; END IF;
 IF position('Evidence: data_health check actions.concerts.fetch_identity.schedule' IN s->>'summary')=0
  OR position('Scope: INVESTIGATION ONLY. The likely cause is operational' IN s->>'summary')=0 OR position('Reproduce: 1) run the Luna workflow luna-data-health.yml' IN s->>'summary')=0
  OR position('reason schedule_not_running' IN s->>'summary')=0
 THEN RAISE EXCEPTION 'summary sections: %',s->>'summary'; END IF;
 IF s::text LIKE '%never-copied%' OR s::text LIKE '%privateValue%' THEN RAISE EXCEPTION 'evidence values leaked into the task'; END IF;
 PERFORM set_config('t.digest',p->>'digest',false);
END $$;

-- 6. Explicit confirmation: a malformed or stale digest creates nothing.
DO $$ DECLARE e text; BEGIN
 e:=t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting('t.f_open'),'not-a-digest'));
 IF e NOT LIKE '%luna_task_digest_invalid%' THEN RAISE EXCEPTION 'bad digest: %',e; END IF;
 e:=t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting('t.f_open'),repeat('f',64)));
 IF e NOT LIKE '%luna_task_preview_stale%' THEN RAISE EXCEPTION 'stale digest: %',e; END IF;
 IF EXISTS(SELECT 1 FROM public.paperworld_autonomous_missions_v5) THEN RAISE EXCEPTION 'refusal left a mission'; END IF;
END $$;

-- 7. Confirmed: one planned mission in the V5 engine, linked to the finding. Never queued.
DO $$ DECLARE r jsonb; r2 jsonb; p jsonb; BEGIN
 r:=public.paperworld_luna_create_finding_task_v1(current_setting('t.f_open')::uuid,current_setting('t.digest'));
 IF r->>'state'<>'planned' OR r->>'digest'<>current_setting('t.digest') THEN RAISE EXCEPTION 'create: %',r; END IF;
 PERFORM set_config('t.m1',r->>'missionId',false);
 r2:=public.paperworld_luna_create_finding_task_v1(current_setting('t.f_open')::uuid,current_setting('t.digest'));
 IF r2->>'state'<>'task_exists' OR r2->>'missionId'<>r->>'missionId' OR r2->>'status'<>'planned' THEN RAISE EXCEPTION 'dedupe: %',r2; END IF;
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_open')::uuid);
 IF p->>'refusal'<>'task_exists' OR p->'task'->>'missionId'<>r->>'missionId' THEN RAISE EXCEPTION 'preview dedupe: %',p; END IF;
 -- the owner reads their own mission and link (RLS)
 IF (SELECT count(*) FROM public.paperworld_luna_finding_tasks_v1)<>1 OR (SELECT count(*) FROM public.paperworld_autonomous_missions_v5)<>1
 THEN RAISE EXCEPTION 'owner cannot read own task'; END IF;
END $$;

-- 8. RLS: owner B sees nothing of owner A's tasks.
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.paperworld_luna_finding_tasks_v1) OR EXISTS(SELECT 1 FROM public.paperworld_autonomous_missions_v5)
 THEN RAISE EXCEPTION 'cross-owner read'; END IF;
END $$;
RESET ROLE;

-- 9. What exists after the confirmation (as the database owner).
DO $$ DECLARE m record; l record; spec jsonb; BEGIN
 SELECT * INTO m FROM public.paperworld_autonomous_missions_v5 WHERE id=current_setting('t.m1')::uuid;
 SELECT * INTO l FROM public.paperworld_luna_finding_tasks_v1 WHERE mission_id=m.id;
 spec:=public.paperworld_luna_finding_task_spec_v1((SELECT f FROM public.paperworld_luna_findings_v1 f WHERE id=current_setting('t.f_open')::uuid));
 IF m.status<>'planned' OR m.engine<>'v1' OR m.spec IS DISTINCT FROM spec OR m.project_id<>'listening'
  OR m.thread_id<>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2' OR m.goal<>spec->>'title' OR m.ai_calls_used<>0
 THEN RAISE EXCEPTION 'mission: %',to_jsonb(m); END IF;
 IF m.policy->>'source'<>'luna_finding' OR m.policy->>'findingId'<>current_setting('t.f_open') OR (m.policy->>'maxAiCalls')::int<>0
  OR (m.policy->>'noAutoAssign')::boolean IS NOT TRUE OR m.policy->>'taskMode'<>'investigate' OR m.policy->>'specDigest'<>current_setting('t.digest')
 THEN RAISE EXCEPTION 'policy: %',m.policy; END IF;
 IF l.finding_id<>current_setting('t.f_open')::uuid OR l.spec_digest<>current_setting('t.digest') OR l.inspection_id IS NULL
 THEN RAISE EXCEPTION 'link: %',to_jsonb(l); END IF;
 -- never queued: no steps, no effects, only the engine's own task_planned event
 IF EXISTS(SELECT 1 FROM public.paperworld_autonomous_steps_v5) OR EXISTS(SELECT 1 FROM public.paperworld_autonomous_effects_v5)
 THEN RAISE EXCEPTION 'the task was queued or dispatched'; END IF;
 IF (SELECT string_agg(event_type||'/'||actor,',') FROM public.paperworld_autonomous_events_v5 WHERE mission_id=m.id)<>'task_planned/render'
 THEN RAISE EXCEPTION 'events: %',(SELECT string_agg(event_type,',') FROM public.paperworld_autonomous_events_v5); END IF;
 -- the finding itself is not changed by creating a task (only verified ingestion resolves it)
 IF (SELECT status FROM public.paperworld_luna_findings_v1 WHERE id=current_setting('t.f_open')::uuid)<>'open'
 THEN RAISE EXCEPTION 'finding status changed'; END IF;
 IF (SELECT to_jsonb(c) FROM public.paperworld_autonomous_controller_v5 c) IS DISTINCT FROM (SELECT j FROM public.t_controller_before)
 THEN RAISE EXCEPTION 'controller touched'; END IF;
END $$;

-- 10. A finished task frees the finding; a new ingestion or triage makes the old preview stale.
UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled' WHERE id=current_setting('t.m1')::uuid;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE p jsonb; r jsonb; e text; old text; BEGIN
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_open')::uuid);
 IF p->>'eligible'<>'true' THEN RAISE EXCEPTION 'cancelled task still blocks: %',p; END IF;
 r:=public.paperworld_luna_create_finding_task_v1(current_setting('t.f_open')::uuid,p->>'digest');
 IF r->>'state'<>'planned' OR r->>'missionId'=current_setting('t.m1') THEN RAISE EXCEPTION 'second task: %',r; END IF;
 -- acknowledged, in_progress and regressed findings are active too
 FOREACH old IN ARRAY array['t.f_ack','t.f_prog','t.f_regr','t.f_long'] LOOP
  p:=public.paperworld_luna_finding_task_preview_v1(current_setting(old)::uuid);
  IF p->>'eligible'<>'true' THEN RAISE EXCEPTION '% not eligible: %',old,p; END IF;
 END LOOP;
 -- triage after the preview: the owner must look again
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_ack')::uuid);
 PERFORM public.paperworld_luna_set_finding_status_v1(current_setting('t.f_ack')::uuid,'in_progress');
 e:=t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting('t.f_ack'),p->>'digest'));
 IF e NOT LIKE '%luna_task_preview_stale%' THEN RAISE EXCEPTION 'stale after triage: %',e; END IF;
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_ack')::uuid);
 r:=public.paperworld_luna_create_finding_task_v1(current_setting('t.f_ack')::uuid,p->>'digest');
 IF r->>'state'<>'planned' THEN RAISE EXCEPTION 'fresh preview refused: %',r; END IF;
 -- the longest allowed codes still pass the V5 engine's validator
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_long')::uuid);
 IF length(p->'spec'->>'title')>120 OR length(p->'spec'->>'summary')>800 OR octet_length((p->'spec')::text)>7000
 THEN RAISE EXCEPTION 'long spec exceeds engine limits'; END IF;
 r:=public.paperworld_luna_create_finding_task_v1(current_setting('t.f_long')::uuid,p->>'digest');
 IF r->>'state'<>'planned' THEN RAISE EXCEPTION 'long spec refused: %',r; END IF;
END $$;
RESET ROLE;

-- 11. A finding resolved after its task was planned: no new task, the old one stays visible.
UPDATE public.paperworld_luna_findings_v1 SET status='resolved',resolved_at=now(),is_current_cause=false WHERE id=current_setting('t.f_long')::uuid;
SET ROLE authenticated;
DO $$ DECLARE p jsonb; BEGIN
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_long')::uuid);
 IF p->>'refusal'<>'task_exists' THEN RAISE EXCEPTION 'resolved finding with task: %',p; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.paperworld_autonomous_missions_v5 WHERE status NOT IN ('planned','cancelled'))
  OR EXISTS(SELECT 1 FROM public.paperworld_autonomous_steps_v5)
 THEN RAISE EXCEPTION 'something beyond planned exists'; END IF;
 IF (SELECT count(*) FROM public.paperworld_luna_finding_tasks_v1)<>4 THEN RAISE EXCEPTION 'link count'; END IF;
END $$;
-- 12. The V5 execution boundary: a Luna finding task is NOT executable on any path; other missions are unchanged.
DO $$ DECLARE m uuid; n uuid:='c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c1'; e text; v_spec jsonb; BEGIN
 SELECT l.mission_id INTO m FROM public.paperworld_luna_finding_tasks_v1 l JOIN public.paperworld_autonomous_missions_v5 x ON x.id=l.mission_id
  WHERE l.finding_id=current_setting('t.f_open')::uuid AND x.status='planned';
 -- the engine's own queue (which accepts planned missions and would set maxAiCalls 1)
 e:=t.try(format('select public.paperworld_v5_queue_task(%L)',m));
 IF e NOT LIKE '%luna_task_not_executable%' THEN RAISE EXCEPTION 'queue_task accepted a Luna task: %',e; END IF;
 -- the simulation queue, direct status writes, laundering the source
 PERFORM t.try(format('select public.paperworld_v5_queue_mission(%L,''simulation'')',m));
 FOREACH e IN ARRAY array['queued','running','working','verifying','needs_you','completed','failed'] LOOP
  IF t.try(format('update public.paperworld_autonomous_missions_v5 set status=%L where id=%L',e,m)) NOT LIKE '%luna_task_not_executable%'
  THEN RAISE EXCEPTION 'status % allowed for a Luna task',e; END IF;
 END LOOP;
 IF t.try(format('update public.paperworld_autonomous_missions_v5 set policy=policy-''source'' where id=%L',m)) NOT LIKE '%luna_task_not_executable%'
  OR t.try(format('update public.paperworld_autonomous_missions_v5 set policy=policy||''{"source":"routine"}'' where id=%L',m)) NOT LIKE '%luna_task_not_executable%'
 THEN RAISE EXCEPTION 'the Luna source could be removed'; END IF;
 -- steps (what dispatch and assignment run on) cannot be added by hand either
 IF t.try(format($q$insert into public.paperworld_autonomous_steps_v5(mission_id,owner_id,seq,role_id,capability,state,idempotency_key)
   values(%L,'11111111-1111-4111-8111-111111111111',1,'listening-director','create_issue','ready','luna-manual-step')$q$,m)) NOT LIKE '%luna_task_not_executable%'
 THEN RAISE EXCEPTION 'a step was added to a Luna task'; END IF;
 -- the automatic retry and the owner's redo copy the policy into a NEW mission: refused at insert
 FOREACH e IN ARRAY array['retryOf','redoOf'] LOOP
  IF t.try(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
    values(gen_random_uuid(),'11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','listening','copy','draft',jsonb_build_object(%L,%L))$q$,e,m))
    NOT LIKE '%luna_task_not_executable%' THEN RAISE EXCEPTION '% of a Luna task allowed',e; END IF;
 END LOOP;
 -- and a retry that keeps the copied source is planned at most, never queued
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 SELECT 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c2',owner_id,thread_id,project_id,goal,'draft',policy-'findingId' FROM public.paperworld_autonomous_missions_v5 WHERE id=m;
 IF NOT public.paperworld_v5_plan_task('c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c2',(SELECT x.spec FROM public.paperworld_autonomous_missions_v5 x WHERE x.id=m))
 THEN RAISE EXCEPTION 'plan of a copied task failed'; END IF;
 IF t.try($q$select public.paperworld_v5_queue_task('c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c2')$q$) NOT LIKE '%luna_task_not_executable%'
 THEN RAISE EXCEPTION 'a copied Luna task was queued'; END IF;
 IF (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE id=m)<>'planned'
  OR (SELECT (policy->>'maxAiCalls')::int FROM public.paperworld_autonomous_missions_v5 WHERE id=m)<>0
  OR EXISTS(SELECT 1 FROM public.paperworld_autonomous_steps_v5 s JOIN public.paperworld_autonomous_missions_v5 x ON x.id=s.mission_id WHERE x.policy->>'source'='luna_finding')
  OR EXISTS(SELECT 1 FROM public.paperworld_v5_claim_task_step('dddddddd-dddd-4ddd-8ddd-dddddddddddd',600))
 THEN RAISE EXCEPTION 'a Luna task moved, gained AI calls, steps or a claimable step'; END IF;
 -- non-Luna behaviour is preserved: a normal planned listening mission still queues with its 5 steps
 v_spec:=(SELECT x.spec FROM public.paperworld_autonomous_missions_v5 x WHERE x.id=m);
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES(n,'11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','listening','Synthetic non-Luna task','draft','{"source":"matt","maxAiCalls":0}');
 IF NOT public.paperworld_v5_plan_task(n,v_spec) OR NOT public.paperworld_v5_queue_task(n) THEN RAISE EXCEPTION 'non-Luna task no longer queues'; END IF;
 IF (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE id=n)<>'queued' OR (SELECT count(*) FROM public.paperworld_autonomous_steps_v5 WHERE mission_id=n)<>5
  OR (SELECT (policy->>'maxAiCalls')::int FROM public.paperworld_autonomous_missions_v5 WHERE id=n)<>1
 THEN RAISE EXCEPTION 'non-Luna queue changed'; END IF;
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES('c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c3','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','listening','retry','draft',jsonb_build_object('retryOf',n));
 -- an EXISTING step (of a normal mission) cannot be moved onto a Luna task; ordinary step updates still work
 IF t.try(format('update public.paperworld_autonomous_steps_v5 set mission_id=%L where mission_id=%L and seq=1',m,n)) NOT LIKE '%luna_task_not_executable%'
 THEN RAISE EXCEPTION 'a step was moved onto a Luna task'; END IF;
 UPDATE public.paperworld_autonomous_steps_v5 SET attempts=attempts WHERE mission_id=n AND seq=1;
 IF (SELECT count(*) FROM public.paperworld_autonomous_steps_v5 WHERE mission_id=n)<>5 THEN RAISE EXCEPTION 'normal steps changed'; END IF;
 -- an existing mission (which may already have steps) cannot be relabelled as a Luna task either
 IF t.try(format('update public.paperworld_autonomous_missions_v5 set policy=policy||''{"source":"luna_finding"}'' where id=%L',n)) NOT LIKE '%luna_task_not_executable%'
 THEN RAISE EXCEPTION 'an existing mission became a Luna task'; END IF;
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES('c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c4','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','listening','draft','draft','{}');
 IF t.try($q$update public.paperworld_autonomous_missions_v5 set policy=policy||'{"source":"luna_finding"}' where id='c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c4'$q$) NOT LIKE '%luna_task_not_executable%'
 THEN RAISE EXCEPTION 'a draft mission became a Luna task after insert'; END IF;
 -- a Luna task can still be cancelled by the owner's tools
 UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled' WHERE id='c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c2';
END $$;

-- 13. The digest is bound to the finding's identity and row version, not only to the rendered spec.
DO $$ DECLARE f public.paperworld_luna_findings_v1; s jsonb; d text; g public.paperworld_luna_findings_v1; BEGIN
 PERFORM set_config('t.f_round',t.finding('11111111-1111-4111-8111-111111111111',t.insp('11111111-1111-4111-8111-111111111111',4),
  'freshness.setlists','concerts','acknowledged','stale','data_older_than_two_intervals')::text,false);
 SELECT * INTO f FROM public.paperworld_luna_findings_v1 WHERE id=current_setting('t.f_round')::uuid;
 s:=public.paperworld_luna_finding_task_spec_v1(f);d:=public.paperworld_luna_finding_task_digest_v1(f,s);
 g:=f;g.id:='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';IF public.paperworld_luna_finding_task_digest_v1(g,s)=d THEN RAISE EXCEPTION 'digest ignores the finding id'; END IF;
 g:=f;g.fingerprint:=repeat('f',64);IF public.paperworld_luna_finding_task_digest_v1(g,s)=d THEN RAISE EXCEPTION 'digest ignores the fingerprint'; END IF;
 g:=f;g.last_inspection_id:='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';IF public.paperworld_luna_finding_task_digest_v1(g,s)=d THEN RAISE EXCEPTION 'digest ignores the inspection'; END IF;
 g:=f;g.updated_at:=f.updated_at+interval '1 microsecond';IF public.paperworld_luna_finding_task_digest_v1(g,s)=d THEN RAISE EXCEPTION 'digest ignores updated_at'; END IF;
 IF public.paperworld_luna_finding_task_spec_v1(g) IS DISTINCT FROM s THEN RAISE EXCEPTION 'test premise: same spec'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
SELECT set_config('t.p1',public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_round')::uuid)::text,false);
-- acknowledged -> in_progress -> acknowledged, each in its own transaction (the spec ends up identical)
SELECT public.paperworld_luna_set_finding_status_v1(current_setting('t.f_round')::uuid,'in_progress');
SELECT public.paperworld_luna_set_finding_status_v1(current_setting('t.f_round')::uuid,'acknowledged');
DO $$ DECLARE p1 jsonb:=current_setting('t.p1')::jsonb; p2 jsonb; e text; r jsonb; BEGIN
 p2:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_round')::uuid);
 IF p1->'spec' IS DISTINCT FROM p2->'spec' THEN RAISE EXCEPTION 'test premise: the round trip renders the same spec'; END IF;
 IF p1->>'digest'=p2->>'digest' THEN RAISE EXCEPTION 'round-trip triage kept the digest'; END IF;
 e:=t.try(format('select public.paperworld_luna_create_finding_task_v1(%L,%L)',current_setting('t.f_round'),p1->>'digest'));
 IF e NOT LIKE '%luna_task_preview_stale%' THEN RAISE EXCEPTION 'stale confirmation after a round trip: %',e; END IF;
 r:=public.paperworld_luna_create_finding_task_v1(current_setting('t.f_round')::uuid,p2->>'digest');
 IF r->>'state'<>'planned' THEN RAISE EXCEPTION 'fresh confirmation refused: %',r; END IF;
END $$;
RESET ROLE;

-- 14. Fix vs investigation: only a confirmed app defect asks for a fix; operational / data findings are
--     investigation-only, and never ask for a fix while forbidding the files it would need.
DO $$ DECLARE f public.paperworld_luna_findings_v1; s jsonb; i uuid; BEGIN
 i:=t.insp('11111111-1111-4111-8111-111111111111',5,'app_inspection');
 PERFORM set_config('t.f_app',t.finding('11111111-1111-4111-8111-111111111111',i,'inspect.concerts.desktop.view.live','concerts','open','fail','horizontal_overflow','app_inspection')::text,false);
 FOR f IN SELECT * FROM public.paperworld_luna_findings_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111' AND repo='concerts' LOOP
  s:=public.paperworld_luna_finding_task_spec_v1(f);
  IF f.kind='app_inspection' THEN
   IF public.paperworld_luna_finding_task_mode_v1(f)<>'fix' OR s->>'title' NOT LIKE 'Luna fix: %' OR (s->>'maxFiles')::int<>6
    OR jsonb_array_length(s->'allowedPaths')<>6 OR s->'acceptance'->>0 NOT LIKE '%is found and fixed%'
    OR position('luna-app-inspector.yml' IN s->>'summary')=0
   THEN RAISE EXCEPTION 'app defect spec: %',s; END IF;
  ELSE
   IF public.paperworld_luna_finding_task_mode_v1(f)<>'investigate' OR s->>'title' NOT LIKE 'Luna investigate: %'
    OR (s->>'maxFiles')::int<>1 OR s->'allowedPaths'<>'["tests/","scripts/"]'::jsonb
    OR position('INVESTIGATION ONLY' IN s->>'summary')=0 OR position('Do not change .github/, data/' IN s->>'summary')=0
    OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(s->'acceptance') a WHERE a ~* '(is found and fixed|covers the fix|reports this check as ok)')
    OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(s->'acceptance') a WHERE a LIKE '%no fix is attempted%')
   THEN RAISE EXCEPTION 'investigation spec for %: %',f.check_id,s; END IF;
   -- operational (schedules, freshness) vs not-yet-known causes are named honestly
   IF (f.check_id LIKE 'actions.%' OR f.check_id LIKE 'freshness.%')<>(position('likely cause is operational' IN s->>'summary')>0)
   THEN RAISE EXCEPTION 'operational wording for %',f.check_id; END IF;
  END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM public.paperworld_luna_findings_v1 WHERE check_id='lastfm.identity' AND NOT public.paperworld_luna_finding_is_operational_v1(paperworld_luna_findings_v1))
 THEN RAISE EXCEPTION 'test premise: a non-operational data finding exists'; END IF;
END $$;
SET ROLE authenticated;
DO $$ DECLARE p jsonb; r jsonb; BEGIN
 p:=public.paperworld_luna_finding_task_preview_v1(current_setting('t.f_app')::uuid);
 IF p->>'mode'<>'fix' THEN RAISE EXCEPTION 'app preview mode: %',p; END IF;
 r:=public.paperworld_luna_create_finding_task_v1(current_setting('t.f_app')::uuid,p->>'digest');
 IF r->>'state'<>'planned' THEN RAISE EXCEPTION 'the engine refused a fix task: %',r; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT policy->>'taskMode' FROM public.paperworld_autonomous_missions_v5 m JOIN public.paperworld_luna_finding_tasks_v1 l ON l.mission_id=m.id
   WHERE l.finding_id=current_setting('t.f_app')::uuid)<>'fix' THEN RAISE EXCEPTION 'task mode not recorded'; END IF;
 IF EXISTS(SELECT 1 FROM public.paperworld_autonomous_steps_v5 s JOIN public.paperworld_autonomous_missions_v5 x ON x.id=s.mission_id WHERE x.policy->>'source'='luna_finding')
 THEN RAISE EXCEPTION 'a Luna task has steps'; END IF;
END $$;
SELECT 'luna finding tasks ok' AS result;
