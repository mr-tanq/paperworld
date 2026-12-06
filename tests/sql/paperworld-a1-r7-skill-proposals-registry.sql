-- Synthetic PostgreSQL test for Shared Autonomy A1.R7, table 3: paperworld_skill_proposals_v1.director_id moves from a
-- hard-coded CHECK (four Directors) to foreign keys (the Capability Registry, and the table's own registry-generated
-- Director list), with the hardened A1.R5/A1.R6 pattern. Builds the full A1.8 + A1.R2 stack (cut-over installed and
-- inactive, as in production), the skill ledger (v1–v10), A1.R5 and A1.R6 (installed in production), fills the
-- proposals with representative synthetic rows (every lifecycle status), applies
-- sql/paperworld_skill_proposals_director_registry_v1.sql twice and checks:
--  0. installation: rows kept; no mission, guard digest, policy, grant, trigger, Skills function, evolution gate or
--     other constraint changed; A1.R5 and A1.R6 untouched; A1.8 integrity and prerequisites hold; cut-over inactive;
--  1. membership parity, at two levels: the table's own rule (the per-Director gate set aside) accepts exactly the same
--     four Directors (refusals are now foreign-key violations), and the real insert path (gate on) gives the very same
--     answers; service role, owner and anon rights unchanged;
--  1b. the owner lifecycle through the real RPCs (submit, approve, stale and foreign decisions, reject, withdraw,
--     cooldown, history) gives identical traces before and after, for every candidate Director;
--  2. Alex-lite: registration alone adds no membership; even a listing in every migrated table opens no evolution gate,
--     submits nothing, approves nothing (an owner decision on a listed Director's row is refused exactly like a
--     member's), grants no capability, and no function reads the list (membership is not authority);
--  3. fail closed: unlisting, renaming or removing a Director with proposals, or dropping the registry, is refused;
--  4. rollback: restores the saved CHECK exactly, refuses rows the CHECK refuses and altered definitions; re-apply;
--  5. hardening: unexpected existing objects (same-name constraints of another kind or definition, NOT VALID or
--     deferrable keys, wrong targets, columns or actions, extra keys, malformed saved copies and list tables, unlisted
--     rows) are refused with exact codes and a refused run changes nothing.
-- Run from the repository root (psql reads the migration files for the hardening cases).
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\ir paperworld-a1-r2-plan-task-registry.sql
\ir ../../sql/paperworld_skill_ledger_v1.sql
\ir ../../sql/paperworld_skill_ledger_v2.sql
\ir ../../sql/paperworld_skill_ledger_v3.sql
\ir ../../sql/paperworld_skill_ledger_v4.sql
\ir ../../sql/paperworld_skill_ledger_v5.sql
\ir ../../sql/paperworld_skill_ledger_v6.sql
\ir ../../sql/paperworld_skill_ledger_v7.sql
\ir ../../sql/paperworld_skill_ledger_v8.sql
\ir ../../sql/paperworld_skill_ledger_v9.sql
\ir ../../sql/paperworld_skill_ledger_v10.sql
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
\ir ../../sql/paperworld_skill_analysis_director_registry_v1.sql
-- Luna's evolution gate open, as an owner may set it (Crow is always open; Joey and James closed; Dave and Mike never).
UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=true WHERE director_id='listening-director';

CREATE SCHEMA a1r7;
-- Does the table accept a proposal row for this Director id? 'ok', the gate's refusal code, or the SQLSTATE (never keeps it).
CREATE FUNCTION a1r7.try_row(p text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence,status)
 VALUES ('11111111-1111-4111-8111-111111111111',p,'probe-skill','2026-11-30','1.0',repeat('e',64),'skill_weakness','attributed','{}','presented');
 RAISE EXCEPTION 'a1r7_probe_ok';
EXCEPTION WHEN raise_exception THEN RETURN CASE WHEN SQLERRM='a1r7_probe_ok' THEN 'ok' ELSE SQLERRM END;
 WHEN OTHERS THEN RETURN SQLSTATE;
END $$;
GRANT USAGE ON SCHEMA a1r7 TO service_role;GRANT EXECUTE ON FUNCTION a1r7.try_row(text) TO service_role;
-- answers of the table's own rule (gate trigger set aside: owner-only test switch) and of the real path (gate on)
CREATE FUNCTION a1r7.raw(p text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE r text; BEGIN
 ALTER TABLE public.paperworld_skill_proposals_v1 DISABLE TRIGGER paperworld_skill_proposal_director_guard;
 r:=a1r7.try_row(p);
 ALTER TABLE public.paperworld_skill_proposals_v1 ENABLE TRIGGER paperworld_skill_proposal_director_guard;
 RETURN r;
END $$;
CREATE TABLE a1r7.cases(id text, ord int PRIMARY KEY, raw_before text, raw_after text, gate_before text, gate_after text);
INSERT INTO a1r7.cases(ord,id) VALUES
 (1,'listening-director'),(2,'pokemon-director'),(3,'studio-director'),(4,'wellbeing-director'),(5,'shop-director'),
 (6,'markets-director'),(7,'matt'),(8,'listening-developer'),(9,'pokemon-developer'),(10,'studio-creative'),
 (11,'ghost-director'),(12,'paperworld-director'),(13,''),(14,'LISTENING-DIRECTOR'),(15,' listening-director'),
 (16,'listening-director '),(17,'listening'),(18,NULL),(19,'listening-director'' or ''1''=''1');

-- Representative existing proposals: every member Director (also Joey's and James's, written before the v10 gate),
-- two owners, every lifecycle status (draft, presented, approved, rejected, superseded, withdrawn), revisions.
ALTER TABLE public.paperworld_skill_proposals_v1 DISABLE TRIGGER paperworld_skill_proposal_director_guard;
SET ROLE service_role;
INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,to_version,
 to_content_sha256,diff_sha256,category,attribution,evidence,status,owner_category,owner_decided_at,cooldown_until,revision)
SELECT CASE WHEN g%2=0 THEN '22222222-2222-4222-8222-222222222222'::uuid ELSE '11111111-1111-4111-8111-111111111111'::uuid END,
 d,'skill-'||g,date '2026-11-02'+7*g,'1.'||g,md5(d||g)||md5(g||d),'1.'||(g+1),md5(g||d||'to')||md5(d||'to'||g),md5('diff'||d||g)||md5(g||'diff'),
 (ARRAY['skill_weakness','owner_preference','missing_knowledge','one_off','unknown'])[1+g%5],(ARRAY['attributed','unknown'])[1+g%2],
 jsonb_build_object('reason','r'||g,'rated',g),st,CASE WHEN st='withdrawn' THEN 'one_off' END,
 CASE WHEN st IN ('approved','rejected') THEN timestamptz '2026-11-20 10:00+00'+g*interval '1 hour' END,
 CASE WHEN st='rejected' THEN date '2026-12-20' END,g%3
FROM unnest(ARRAY['listening-director','pokemon-director','studio-director','shop-director']) d,generate_series(1,6) g,
 LATERAL (SELECT (ARRAY['draft','presented','approved','rejected','superseded','withdrawn'])[g] AS st) s;
RESET ROLE;
ALTER TABLE public.paperworld_skill_proposals_v1 ENABLE TRIGGER paperworld_skill_proposal_director_guard;
UPDATE a1r7.cases SET raw_before=a1r7.raw(id),gate_before=a1r7.try_row(id);
CREATE TABLE a1r7.before AS SELECT
 (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_proposals_v1 r) AS rows,
 (SELECT count(*) FROM public.paperworld_skill_proposals_v1) AS n,
 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass
   AND conname='paperworld_skill_proposals_v1_director_id_check') AS check_def,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass AND conname<>'paperworld_skill_proposals_v1_director_id_check') AS other_constraints,
 (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_proposals_v1') AS policies,
 (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_proposals_v1'::regclass) AS acl,
 (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid))||':'||tgenabled::text ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_proposals_v1'::regclass AND NOT tgisinternal) AS triggers,
 (SELECT array_agg(p.proname||'='||md5(pg_get_functiondef(p.oid)) ORDER BY p.proname) FROM pg_proc p
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'paperworld_skill%') AS skill_functions,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass)) AS r5_constraints,
 (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_runs_directors_v1)||
  (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_analysis_directors_v1) AS r5_list,
 (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e) AS gates,
 (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1) AS digests,
 (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m) AS missions,
 (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d) AS directors;
DO $$ BEGIN
 ASSERT (SELECT n FROM a1r7.before)=24,'representative rows';
 ASSERT (SELECT check_def FROM a1r7.before)='CHECK ((director_id = ANY (ARRAY[''listening-director''::text, ''pokemon-director''::text, ''studio-director''::text, ''shop-director''::text])))',
  'the production CHECK';
 ASSERT (SELECT array_agg(id ORDER BY ord) FROM a1r7.cases WHERE raw_before='ok')=
  ARRAY['listening-director','pokemon-director','studio-director','shop-director'],'CHECK members';
 ASSERT (SELECT array_agg(id ORDER BY ord) FROM a1r7.cases WHERE gate_before='ok')=ARRAY['listening-director','studio-director'],'gate';
 ASSERT (SELECT count(*) FROM a1r7.cases WHERE gate_before='skill_evolution_director_disabled')=17,'every other id stops at the gate';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold before';
END $$;

-- The owner lifecycle through the real RPCs, as a trace of answers (never kept: everything is undone). The global
-- switch is on inside the trace; the per-Director gates are as set above (Luna on; Crow always; others off).
INSERT INTO auth.users VALUES ('77777777-7777-4777-8777-777777777777') ON CONFLICT DO NOTHING;
CREATE FUNCTION a1r7.an(d text,sk text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id',d,'skill_name',sk,'skill_version','1.1','content_sha256',repeat('a',64),'model','model-a',
  'surface','chat','runs',24,'independent_requests',22,'rated',16,'distinct_weeks',2,'distinct_briefs',6,
  'reason_counts','{"weak_lyrics":{"needsWork":6,"attributed":6,"shared":0,"unexplained":0,"distinctBriefs":6}}'::jsonb,
  'thresholds','{"minRated":10}'::jsonb,'outcome','candidate','analyzer_version','v2.2') $$;
CREATE FUNCTION a1r7.pr(d text,sk text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id',d,'skill_name',sk,'week',public.paperworld_amsterdam_week(),
  'from_version','1.1','from_content_sha256',repeat('a',64),'to_version','1.2','to_content_sha256',repeat('f',64),
  'diff_sha256',encode(sha256(convert_to(E'--- a\n+++ b\n+Synthetic line','UTF8')),'hex'),
  'evidence',jsonb_build_object('reason','weak_lyrics','attributed',6,'shared',0,'needsWork',6,'rated',16,'independentRequests',22,'runs',24,'distinctWeeks',2,
   'distinctBriefs',6,'model','model-a','surface','chat')) $$;
CREATE FUNCTION a1r7.det() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('engine_version','v2','diff',E'--- a\n+++ b\n+Synthetic line','private_document','Synthetic private card',
  'public_draft','Synthetic public draft','public_draft_sha256',encode(sha256(convert_to('Synthetic public draft','UTF8')),'hex'),
  'evaluation','{"complete":false}'::jsonb,'expected','{"kind":"hypothesis"}'::jsonb,'risks','[]'::jsonb,'rollback','{"toVersion":"1.1"}'::jsonb) $$;
CREATE FUNCTION a1r7.lifecycle(d text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t jsonb:='[]'; r jsonb; pid uuid; rev int; O constant uuid:='77777777-7777-4777-8777-777777777777';
 st text; BEGIN
 BEGIN
  UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
  PERFORM set_config('request.jwt.claim.sub','',true);
  r:=public.paperworld_skill_proposal_submit_v1(O,a1r7.an(d,'skill-a'),a1r7.pr(d,'skill-a'),a1r7.det());
  t:=t||jsonb_build_array('submit:'||(r->>'state'));
  IF r->>'state'='presented' THEN
   pid:=(r->>'id')::uuid; SELECT revision INTO rev FROM public.paperworld_skill_proposals_v1 WHERE id=pid;
   PERFORM set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
   t:=t||jsonb_build_array('foreign:'||(public.paperworld_skill_proposal_decide_v2(pid,'approve',rev)->>'state'));
   PERFORM set_config('request.jwt.claim.sub',O::text,true);
   t:=t||jsonb_build_array('stale:'||(public.paperworld_skill_proposal_decide_v2(pid,'approve',rev+5)->>'state'));
   t:=t||jsonb_build_array('approve:'||(public.paperworld_skill_proposal_decide_v2(pid,'approve',rev)::text));
   t:=t||jsonb_build_array('reject-after:'||(public.paperworld_skill_proposal_decide_v2(pid,'reject',rev+1)->>'state'));
   t:=t||jsonb_build_array('withdraw:'||(public.paperworld_skill_proposal_decide_v2(pid,'withdraw',rev+1)::text));
   SELECT status INTO st FROM public.paperworld_skill_proposals_v1 WHERE id=pid; t:=t||jsonb_build_array('status:'||st);
   PERFORM set_config('request.jwt.claim.sub','',true);
   r:=public.paperworld_skill_proposal_submit_v1(O,a1r7.an(d,'skill-b'),a1r7.pr(d,'skill-b'),a1r7.det());
   t:=t||jsonb_build_array('submit-b:'||(r->>'state'));
   pid:=(r->>'id')::uuid;
   PERFORM set_config('request.jwt.claim.sub',O::text,true);
   t:=t||jsonb_build_array('reject:'||(public.paperworld_skill_proposal_decide_v2(pid,'reject',0)::text));
   PERFORM set_config('request.jwt.claim.sub','',true);
   t:=t||jsonb_build_array('resubmit:'||(public.paperworld_skill_proposal_submit_v1(O,a1r7.an(d,'skill-b'),a1r7.pr(d,'skill-b'),a1r7.det())->>'state'));
   t:=t||jsonb_build_array('applied:'||(SELECT count(*) FROM public.paperworld_skill_proposal_details_v1 WHERE owner_id=O AND apply_status='approved'));
   t:=t||coalesce((SELECT jsonb_agg(event||':'||reason_code ORDER BY event,reason_code) FROM public.paperworld_skill_evolution_v1 WHERE owner_id=O),'[]');
  END IF;
  RAISE EXCEPTION 'a1r7_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'a1r7_undo' THEN t:=t||jsonb_build_array('error:'||SQLERRM); END IF;
  WHEN OTHERS THEN t:=t||jsonb_build_array('error:'||SQLSTATE||':'||SQLERRM);
 END;
 RETURN t;
END $$;
ALTER TABLE a1r7.cases ADD COLUMN lc_before jsonb, ADD COLUMN lc_after jsonb;
UPDATE a1r7.cases SET lc_before=a1r7.lifecycle(id);
DO $$ BEGIN
 ASSERT (SELECT lc_before FROM a1r7.cases WHERE id='studio-director')->>0='submit:presented','Crow: a full lifecycle';
 ASSERT (SELECT lc_before FROM a1r7.cases WHERE id='listening-director')->>0='submit:presented','Luna: a full lifecycle';
 ASSERT (SELECT lc_before FROM a1r7.cases WHERE id='studio-director') @> '["foreign:not_found","stale:stale","reject-after:already_decided","status:withdrawn","submit-b:presented","resubmit:cooldown_after_rejection","applied:0"]'::jsonb,
  (SELECT lc_before FROM a1r7.cases WHERE id='studio-director')::text;
 ASSERT (SELECT count(*) FROM a1r7.cases WHERE lc_before='["submit:director_disabled"]'::jsonb)=17,'every other id stops at the gate';
END $$;

\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql

-- 0. Installation.
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass
  AND conname='paperworld_skill_proposals_v1_director_id_check'),'CHECK removed';
 ASSERT (SELECT array_agg(c.conname||'>'||c.confrelid::regclass::text||':'||c.confupdtype::text||c.confdeltype::text||c.confmatchtype::text||':'||c.convalidated||':'||c.condeferrable ORDER BY c.conname)
   FROM pg_constraint c WHERE c.conrelid='public.paperworld_skill_proposals_v1'::regclass AND c.conname LIKE 'paperworld_skill_proposals_v1_director_%_fk')=
  ARRAY['paperworld_skill_proposals_v1_director_member_fk>paperworld_skill_proposals_directors_v1:rrs:true:false',
        'paperworld_skill_proposals_v1_director_registry_fk>paperworld_directors_v1:rrs:true:false'],'two validated RESTRICT foreign keys';
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_proposals_v1 r)=(SELECT rows FROM a1r7.before),'rows kept';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass AND conname NOT LIKE 'paperworld_skill_proposals_v1_director_%_fk')=
  (SELECT other_constraints FROM a1r7.before),'every other constraint unchanged';
 ASSERT (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_proposals_v1')=(SELECT policies FROM a1r7.before),'policies unchanged';
 ASSERT (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_proposals_v1'::regclass)=(SELECT acl FROM a1r7.before),'grants unchanged';
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_proposals_v1'::regclass),'RLS still on';
 ASSERT (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid))||':'||tgenabled::text ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_proposals_v1'::regclass AND NOT tgisinternal)=(SELECT triggers FROM a1r7.before),'Skills/Evolution triggers unchanged';
 ASSERT (SELECT array_agg(p.proname||'='||md5(pg_get_functiondef(p.oid)) ORDER BY p.proname) FROM pg_proc p
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'paperworld_skill%')=(SELECT skill_functions FROM a1r7.before),'Skills/Evolution functions unchanged';
 ASSERT (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e)=(SELECT gates FROM a1r7.before),'evolution gates unchanged';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass))=(SELECT r5_constraints FROM a1r7.before),'A1.R5 and A1.R6 untouched';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_runs_directors_v1)||
  (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_analysis_directors_v1)=(SELECT r5_list FROM a1r7.before),'A1.R5 and A1.R6 lists untouched';
 ASSERT (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1)=(SELECT digests FROM a1r7.before),'guard digests';
 ASSERT (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m)=(SELECT missions FROM a1r7.before),'no mission';
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r7.before),'registry unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_proposals_directors_v1)=
  ARRAY['listening-director','pokemon-director','shop-director','studio-director'],'the table list: the four Directors';
 ASSERT (SELECT definition FROM public.paperworld_skill_proposals_director_check_previous_v1)=(SELECT check_def FROM a1r7.before),'saved exactly';
END $$;

-- 1. Membership parity.
UPDATE a1r7.cases SET raw_after=a1r7.raw(id),gate_after=a1r7.try_row(id);
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM a1r7.cases WHERE (raw_before='ok')<>(raw_after='ok')),'the table rule: same accepted set';
 ASSERT NOT EXISTS(SELECT 1 FROM a1r7.cases WHERE raw_before='23514' AND raw_after<>'23503'),'refused by the foreign key';
 ASSERT (SELECT raw_after FROM a1r7.cases WHERE id IS NULL)='23502','NULL refused';
 ASSERT (SELECT count(*) FROM a1r7.cases WHERE raw_after='ok')=4;
 ASSERT NOT EXISTS(SELECT 1 FROM a1r7.cases WHERE gate_before IS DISTINCT FROM gate_after),'the real path: identical answers';
END $$;
-- 1b. The owner lifecycle: identical traces for every candidate (submit, decisions, cooldown, history; nothing applied).
UPDATE a1r7.cases SET lc_after=a1r7.lifecycle(id);
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM a1r7.cases WHERE lc_before IS DISTINCT FROM lc_after),'the owner lifecycle: identical traces'; END $$;
-- the service role (the submission RPC's caller) writes proposals where the gate allows, never touches the list
SET ROLE service_role;
DO $$ DECLARE d text; BEGIN
 FOREACH d IN ARRAY ARRAY['listening-director','studio-director'] LOOP ASSERT a1r7.try_row(d)='ok','service role records '||d; END LOOP;
 ASSERT a1r7.try_row('pokemon-director')='skill_evolution_director_disabled','the gate still decides first';
 ASSERT a1r7.try_row('wellbeing-director')='skill_evolution_director_disabled';
 BEGIN PERFORM 1 FROM public.paperworld_skill_proposals_directors_v1; RAISE EXCEPTION 'service role read the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_proposals_directors_v1 VALUES ('wellbeing-director'); RAISE EXCEPTION 'service role wrote the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_proposals_directors_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),r;
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_proposals_director_check_previous_v1','SELECT,INSERT,UPDATE,DELETE'),r;
 END LOOP;
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_proposals_directors_v1'::regclass);
 ASSERT NOT has_table_privilege('anon','public.paperworld_skill_proposals_v1','SELECT'),'anon still nothing';
END $$;
-- the owner reads only their own proposals and cannot write any (decisions go through the owner RPCs only)
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_proposals_v1)=12,'own rows only';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_proposals_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111')=0,'no other owner rows';
 BEGIN INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence,status)
  VALUES ('22222222-2222-4222-8222-222222222222','studio-director','x','2026-11-30','1.0',repeat('f',64),'skill_weakness','attributed','{}','presented');
  RAISE EXCEPTION 'owner wrote a proposal';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',false);

-- 2. Alex-lite and per-table membership.
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
DO $$ BEGIN
 ASSERT a1r7.raw('paperworld-director')='23503','registration alone adds no membership';
 ASSERT a1r7.raw('wellbeing-director')='23503' AND a1r7.raw('markets-director')='23503','skill ledger members are not proposal members';
END $$;
INSERT INTO public.paperworld_skill_proposals_directors_v1 VALUES ('paperworld-director');
DO $$ BEGIN
 ASSERT a1r7.raw('paperworld-director')='ok','an explicit table listing admits it to the table rule';
 ASSERT a1r7.try_row('paperworld-director')='skill_evolution_director_disabled','but never opens the evolution gate';
 BEGIN INSERT INTO public.paperworld_skill_proposals_directors_v1 VALUES ('ghost-director'); RAISE EXCEPTION 'unregistered listed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director'; RAISE EXCEPTION 'listed Director removed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
-- membership is not authority: listed in EVERY migrated table, Alex still submits nothing, opens no gate, holds no
-- capability, and an owner decision on a listed Director's row is refused exactly like a member's
INSERT INTO public.paperworld_skill_runs_directors_v1 VALUES ('paperworld-director');
INSERT INTO public.paperworld_skill_analysis_directors_v1 VALUES ('paperworld-director');
DO $$ BEGIN
 ASSERT a1r7.lifecycle('paperworld-director')='["submit:director_disabled"]'::jsonb,'a listing submits nothing';
 ASSERT NOT public.paperworld_skill_director_proposals_enabled('paperworld-director'),'no evolution gate';
 BEGIN INSERT INTO public.paperworld_skill_evolution_directors_v1(director_id,proposals_enabled) VALUES ('paperworld-director',true);
  RAISE EXCEPTION 'a gate was opened for a listed Director';
 EXCEPTION WHEN check_violation THEN NULL; END;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_director_capabilities_v1 WHERE director_id='paperworld-director'),'no capability';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_proc WHERE prosrc LIKE '%_directors_v1%' AND prosrc ~ 'skill_(runs|analysis|proposals)_directors_v1'),
  'no function (authority, gate, decision or RPC) reads a membership list';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}' AND public.paperworld_authority_cutover_prerequisites_v1()='{}';
END $$;
ALTER TABLE public.paperworld_skill_proposals_v1 DISABLE TRIGGER paperworld_skill_proposal_director_guard;
INSERT INTO public.paperworld_skill_proposals_v1(id,owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence,status)
VALUES ('a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a1','11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','2026-11-30','1.0',repeat('a',64),'skill_weakness','attributed','{}','presented'),
 ('a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a2','11111111-1111-4111-8111-111111111111','studio-director','crow-skill','2026-11-30','1.0',repeat('a',64),'skill_weakness','attributed','{}','presented');
ALTER TABLE public.paperworld_skill_proposals_v1 ENABLE TRIGGER paperworld_skill_proposal_director_guard;
DO $$ DECLARE r text; c text; BEGIN
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
 PERFORM set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
 r:=public.paperworld_skill_proposal_decide_v2('a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a1','approve',0)->>'state';
 c:=public.paperworld_skill_proposal_decide_v2('a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a2','approve',0)->>'state';
 ASSERT r='unverified' AND c='unverified','an unverified row is never approved, listed Director or member: '||r||'/'||c;
 ASSERT (SELECT status FROM public.paperworld_skill_proposals_v1 WHERE id='a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a1')='presented';
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=false;
 PERFORM set_config('request.jwt.claim.sub','',true);
END $$;
DELETE FROM public.paperworld_skill_proposals_v1 WHERE id IN ('a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a1','a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a2');
DELETE FROM public.paperworld_skill_runs_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_skill_analysis_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_skill_proposals_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
DO $$ BEGIN ASSERT a1r7.raw('paperworld-director')='23503','gone again'; END $$;

-- 3. Fail closed.
DO $$ BEGIN
 BEGIN DELETE FROM public.paperworld_skill_proposals_directors_v1 WHERE director_id='shop-director'; RAISE EXCEPTION 'unlisted with proposals';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN UPDATE public.paperworld_directors_v1 SET id='studio-director-2' WHERE id='studio-director'; RAISE EXCEPTION 'renamed with proposals';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='pokemon-director'; RAISE EXCEPTION 'removed with proposals';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DROP TABLE public.paperworld_directors_v1; RAISE EXCEPTION 'registry dropped';
 EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END;
END $$;
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
DO $$ BEGIN
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r7.before),'registry re-apply changes nothing';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_proposals_directors_v1)=
  ARRAY['listening-director','pokemon-director','shop-director','studio-director'];
END $$;

-- 4. Rollback (A1.R5 and A1.R6 stay installed throughout).
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
INSERT INTO public.paperworld_skill_proposals_directors_v1 VALUES ('paperworld-director');
ALTER TABLE public.paperworld_skill_proposals_v1 DISABLE TRIGGER paperworld_skill_proposal_director_guard;
INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence,status)
VALUES ('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','2026-11-30','1.0',repeat('a',64),'skill_weakness','attributed','{}','presented');
ALTER TABLE public.paperworld_skill_proposals_v1 ENABLE TRIGGER paperworld_skill_proposal_director_guard;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_proposals_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN
 ASSERT to_regclass('public.paperworld_skill_proposals_directors_v1') IS NOT NULL,'refused rollback changed nothing';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass AND conname='paperworld_skill_proposals_v1_director_id_check');
END $$;
DELETE FROM public.paperworld_skill_proposals_v1 WHERE skill_name='alex-skill';
DELETE FROM public.paperworld_skill_proposals_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
\ir ../../sql/paperworld_skill_proposals_director_registry_v1_rollback.sql
DO $$ BEGIN
 ASSERT (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass
  AND conname='paperworld_skill_proposals_v1_director_id_check' AND convalidated)=(SELECT check_def FROM a1r7.before),'the CHECK restored exactly';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass AND conname LIKE 'paperworld_skill_proposals_v1_director_%_fk'),'keys gone';
 ASSERT to_regclass('public.paperworld_skill_proposals_directors_v1') IS NULL AND to_regclass('public.paperworld_skill_proposals_director_check_previous_v1') IS NULL;
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass AND conname<>'paperworld_skill_proposals_v1_director_id_check')=(SELECT other_constraints FROM a1r7.before);
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass))=(SELECT r5_constraints FROM a1r7.before),'A1.R5 and A1.R6 untouched by the A1.R7 rollback';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
END $$;
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT * FROM a1r7.cases LOOP
  ASSERT a1r7.raw(c.id) IS NOT DISTINCT FROM c.raw_before,'raw answer after rollback: '||coalesce(c.id,'NULL');
  ASSERT a1r7.try_row(c.id) IS NOT DISTINCT FROM c.gate_before,'gate answer after rollback: '||coalesce(c.id,'NULL');
  ASSERT a1r7.lifecycle(c.id) IS NOT DISTINCT FROM c.lc_before,'lifecycle after rollback: '||coalesce(c.id,'NULL');
 END LOOP;
END $$;

-- 5. Hardening (the A1.R5 cases, for this table). a1r7.expect runs a file's body (without begin/commit), always
-- undoes it, and compares the first error.
\set r7_up `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_proposals_director_registry_v1.sql`
\set r7_down `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_proposals_director_registry_v1_rollback.sql`
CREATE FUNCTION a1r7.expect(label text,body text,want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; BEGIN
 BEGIN EXECUTE body; got:='would_succeed'; RAISE EXCEPTION 'a1r7_undo';
 EXCEPTION WHEN OTHERS THEN IF got IS NULL THEN got:=SQLERRM; END IF; END;
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'a1r7 %: expected %, got %',label,want,got; END IF;
END $$;
CREATE FUNCTION a1r7.state() RETURNS text LANGUAGE sql AS $$
 SELECT md5(concat_ws('|',
  (SELECT string_agg(conrelid::regclass::text||'.'||conname||'='||pg_get_constraintdef(oid)||':'||convalidated,',' ORDER BY conrelid::regclass::text,conname)
    FROM pg_constraint WHERE conrelid='public.paperworld_skill_proposals_v1'::regclass
     OR conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass)
     OR conrelid=to_regclass('public.paperworld_skill_proposals_directors_v1')
     OR conrelid=to_regclass('public.paperworld_skill_proposals_director_check_previous_v1')),
  to_regclass('public.paperworld_skill_proposals_directors_v1')::text,
  to_regclass('public.paperworld_skill_proposals_director_check_previous_v1')::text,
  (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_proposals_v1 r)))
$$;
CREATE TABLE a1r7.snap(label text PRIMARY KEY,state text);

-- 5a. Pre-R7 state (after the rollback above).
SELECT a1r7.expect('fresh control',:'r7_up','would_succeed');
SELECT a1r7.expect('rollback before install',:'r7_down','a1_r7_rollback_definition_missing');
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_id_check;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check '||(SELECT check_def FROM a1r7.before)||' NOT VALID'; END $$;
INSERT INTO a1r7.snap SELECT 'not valid',a1r7.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r7.state()=(SELECT state FROM a1r7.snap WHERE label='not valid'),'refused migration changed nothing'; END $$;
SELECT a1r7.expect('fresh: NOT VALID CHECK',:'r7_up','a1_r7_unexpected_check');
ALTER TABLE public.paperworld_skill_proposals_v1 VALIDATE CONSTRAINT paperworld_skill_proposals_v1_director_id_check;
SELECT a1r7.expect('fresh: validated again',:'r7_up','would_succeed');
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_id_check;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check CHECK (director_id <> '');
SELECT a1r7.expect('fresh: widened CHECK',:'r7_up','a1_r7_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_id_check;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check UNIQUE (id);
SELECT a1r7.expect('fresh: same name, not a CHECK',:'r7_up','a1_r7_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_id_check;
SELECT a1r7.expect('fresh: no CHECK',:'r7_up','a1_r7_previous_check_unknown');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r7.expect('fresh: member key to the registry',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT a1r7_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r7.expect('fresh: extra key',:'r7_up','a1_r7_unexpected_constraint:a1r7_extra_fk');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_proposals_directors_v1(director_id text primary key,note text);
SELECT a1r7.expect('fresh: list table extra column',:'r7_up','a1_r7_unexpected_object:list_table');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_proposals_directors_v1(director_id text primary key);
SELECT a1r7.expect('fresh: list table without key',:'r7_up','a1_r7_unexpected_object:list_table');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_proposals_director_check_previous_v1(singleton boolean primary key default true check(singleton),
 conname text not null,definition text not null,definition_md5 text not null,saved_at timestamptz not null default now());
INSERT INTO public.paperworld_skill_proposals_director_check_previous_v1(conname,definition,definition_md5)
VALUES ('paperworld_skill_proposals_v1_director_id_check','CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))',
 md5('CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))'));
SELECT a1r7.expect('fresh: saved copy differs from CHECK',:'r7_up','a1_r7_unexpected_check');
UPDATE public.paperworld_skill_proposals_director_check_previous_v1 SET definition_md5=md5('x');
SELECT a1r7.expect('fresh: saved copy digest',:'r7_up','a1_r7_saved_definition_inconsistent');
ROLLBACK;

\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT * FROM a1r7.cases LOOP
  ASSERT a1r7.raw(c.id) IS NOT DISTINCT FROM c.raw_after,'re-apply: '||coalesce(c.id,'NULL');
  ASSERT a1r7.lifecycle(c.id) IS NOT DISTINCT FROM c.lc_before,'re-apply lifecycle: '||coalesce(c.id,'NULL');
  ASSERT a1r7.try_row(c.id) IS NOT DISTINCT FROM c.gate_after,'re-apply gate: '||coalesce(c.id,'NULL');
 END LOOP;
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) FROM public.paperworld_skill_proposals_v1 r)=(SELECT rows FROM a1r7.before),'rows kept throughout';
END $$;

-- 5b. Installed state.
SELECT a1r7.expect('installed: re-apply control',:'r7_up','would_succeed');
SELECT a1r7.expect('installed: rollback control',:'r7_down','would_succeed');
-- unlisted rows (keys removed by hand, then a proposal for a registered but unlisted Director): real run refused
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 DISABLE TRIGGER paperworld_skill_proposal_director_guard;
INSERT INTO public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence,status)
VALUES ('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','2026-11-30','1.0',repeat('a',64),'skill_weakness','attributed','{}','presented');
ALTER TABLE public.paperworld_skill_proposals_v1 ENABLE TRIGGER paperworld_skill_proposal_director_guard;
INSERT INTO a1r7.snap SELECT 'unlisted',a1r7.state();
SELECT a1r7.expect('installed: unlisted rows',:'r7_up','a1_r7_unlisted_rows');
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r7.state()=(SELECT state FROM a1r7.snap WHERE label='unlisted'),'aborted migration changed nothing'; END $$;
DELETE FROM public.paperworld_skill_proposals_v1 WHERE skill_name='alex-skill';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
INSERT INTO a1r7.snap SELECT 'installed',a1r7.state();

BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_proposals_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r7.expect('registry key to the list',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
SELECT a1r7.expect('rollback: registry key to the list',:'r7_down','a1_r7_rollback_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r7.expect('registry key to the A1.R5 list',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_member_fk
 FOREIGN KEY (skill_name) REFERENCES public.paperworld_skill_proposals_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r7.expect('member key on another column',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id);
SELECT a1r7.expect('registry key NO ACTION',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
SELECT a1r7.expect('rollback: registry key NO ACTION',:'r7_down','a1_r7_rollback_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_proposals_directors_v1(director_id) ON UPDATE CASCADE ON DELETE CASCADE;
SELECT a1r7.expect('member key CASCADE',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_member_fk');
SELECT a1r7.expect('rollback: member key CASCADE',:'r7_down','a1_r7_rollback_unexpected_constraint:paperworld_skill_proposals_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_proposals_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r7.expect('member key NOT VALID',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_member_fk');
SELECT a1r7.expect('rollback: member key NOT VALID',:'r7_down','a1_r7_rollback_unexpected_constraint:paperworld_skill_proposals_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
SELECT a1r7.expect('registry key DEFERRABLE',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
SELECT a1r7.expect('rollback: registry key DEFERRABLE',:'r7_down','a1_r7_rollback_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_registry_fk CHECK (true);
SELECT a1r7.expect('registry key name on a CHECK',:'r7_up','a1_r7_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
SELECT a1r7.expect('rollback: registry key name on a CHECK',:'r7_down','a1_r7_rollback_unexpected_constraint:paperworld_skill_proposals_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT a1r7_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_proposals_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r7.expect('extra key to the list',:'r7_up','a1_r7_unexpected_constraint:a1r7_extra_fk');
SELECT a1r7.expect('rollback: extra key to the list',:'r7_down','a1_r7_rollback_unexpected_constraint:a1r7_extra_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check
 CHECK (director_id IN ('shop-director','studio-director','pokemon-director','listening-director'));
SELECT a1r7.expect('re-apply: different CHECK',:'r7_up','a1_r7_unexpected_check');
SELECT a1r7.expect('rollback: different CHECK',:'r7_down','a1_r7_rollback_unexpected_check');
ROLLBACK;
BEGIN;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check '||(SELECT check_def FROM a1r7.before)||' NOT VALID'; END $$;
SELECT a1r7.expect('re-apply: NOT VALID CHECK',:'r7_up','a1_r7_unexpected_check');
SELECT a1r7.expect('rollback: NOT VALID CHECK',:'r7_down','a1_r7_rollback_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check UNIQUE (id);
SELECT a1r7.expect('rollback: same name, not a CHECK',:'r7_down','a1_r7_rollback_unexpected_check');
ROLLBACK;
BEGIN;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check '||(SELECT check_def FROM a1r7.before); END $$;
SELECT a1r7.expect('re-apply: exact CHECK',:'r7_up','would_succeed');
SELECT a1r7.expect('rollback: exact CHECK',:'r7_down','would_succeed');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_director_check_previous_v1 ADD COLUMN note text;
SELECT a1r7.expect('saved table extra column',:'r7_up','a1_r7_unexpected_object:saved_definition_table');
SELECT a1r7.expect('rollback: saved table extra column',:'r7_down','a1_r7_rollback_unexpected_object:saved_definition_table');
ROLLBACK;
BEGIN;
DELETE FROM public.paperworld_skill_proposals_director_check_previous_v1;
SELECT a1r7.expect('saved table empty',:'r7_up','a1_r7_saved_definition_inconsistent');
SELECT a1r7.expect('rollback: saved table empty',:'r7_down','a1_r7_rollback_definition_missing');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_proposals_director_check_previous_v1 SET conname='paperworld_skill_runs_v1_director_id_check';
SELECT a1r7.expect('saved name of another table',:'r7_up','a1_r7_saved_definition_inconsistent');
SELECT a1r7.expect('rollback: saved name of another table',:'r7_down','a1_r7_rollback_digest_mismatch');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_proposals_director_check_previous_v1 SET definition='CHECK (true)',definition_md5=md5('CHECK (true)');
SELECT a1r7.expect('saved definition widened',:'r7_up','a1_r7_saved_definition_inconsistent');
SELECT a1r7.expect('rollback: saved definition widened',:'r7_down','a1_r7_rollback_digest_mismatch');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_proposals_directors_v1 ADD COLUMN note text;
SELECT a1r7.expect('list table extra column',:'r7_up','a1_r7_unexpected_object:list_table');
SELECT a1r7.expect('rollback: list table extra column',:'r7_down','a1_r7_rollback_unexpected_object:list_table');
ROLLBACK;
BEGIN;
DO $$ DECLARE n text; BEGIN
 SELECT conname INTO n FROM pg_constraint WHERE conrelid='public.paperworld_skill_proposals_directors_v1'::regclass AND contype='f';
 EXECUTE format('ALTER TABLE public.paperworld_skill_proposals_directors_v1 DROP CONSTRAINT %I',n);
 ALTER TABLE public.paperworld_skill_proposals_directors_v1 ADD FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON DELETE CASCADE;
END $$;
SELECT a1r7.expect('list key CASCADE',:'r7_up','a1_r7_unexpected_object:list_table');
SELECT a1r7.expect('rollback: list key CASCADE',:'r7_down','a1_r7_rollback_unexpected_object:list_table');
ROLLBACK;

-- real runs over a conflicting object: refused, and nothing changes (A1.R5 included)
ALTER TABLE public.paperworld_skill_proposals_v1 ADD CONSTRAINT paperworld_skill_proposals_v1_director_id_check
 CHECK (director_id IN ('shop-director','studio-director','pokemon-director','listening-director'));
INSERT INTO a1r7.snap SELECT 'conflict',a1r7.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_proposals_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r7.state()=(SELECT state FROM a1r7.snap WHERE label='conflict'),'refused rollback and migration changed nothing'; END $$;
ALTER TABLE public.paperworld_skill_proposals_v1 DROP CONSTRAINT paperworld_skill_proposals_v1_director_id_check;
DO $$ BEGIN
 ASSERT a1r7.state()=(SELECT state FROM a1r7.snap WHERE label='installed'),'back to the installed state';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass))=(SELECT r5_constraints FROM a1r7.before),'A1.R5 and A1.R6 untouched';
 ASSERT (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e)=(SELECT gates FROM a1r7.before),'gates unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
END $$;
SELECT 'A1.R7 skill proposals registry: OK' AS result;
