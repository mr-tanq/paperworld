-- Synthetic PostgreSQL test for Shared Autonomy A1.R8, table 4: paperworld_skill_evolution_v1.director_id (the
-- append-only skill evolution history) moves from a hard-coded CHECK (four Directors) to foreign keys (the Capability
-- Registry, and the table's own registry-generated Director list), with the hardened A1.R5–A1.R7 pattern. Builds the
-- full A1.8 + A1.R2 stack (cut-over installed and inactive, as in production), the skill ledger (v1–v10), A1.R5, A1.R6
-- and A1.R7 (installed in production), fills the history with representative synthetic rows (every event, versions,
-- previous versions), applies sql/paperworld_skill_evolution_director_registry_v1.sql twice and checks:
--  0. installation: rows kept; no mission, guard digest, policy, grant, trigger, Skills function, evolution gate or
--     other constraint changed; the evolution GATE table (paperworld_skill_evolution_directors_v1) untouched; A1.R5–R7
--     untouched; A1.8 integrity and prerequisites hold; cut-over inactive;
--  1. membership parity: the table rule accepts exactly the same four Directors (refusals are now foreign-key
--     violations); service role, owner and anon rights unchanged; the history stays append-only;
--  1b. lifecycle parity: the owner lifecycle through the REAL history writers (submit, owner approval, stale and foreign
--     decisions, the apply approval and its evaluation requirement, baseline, loaded, deployed, rollback proposal and
--     owner decision, rolled back, withdraw, reject, cooldown, append-only) gives identical traces before and after,
--     for every candidate Director;
--  2. Alex-lite: registration alone adds no membership; even a listing in every migrated table opens no evolution gate,
--     records no history through any writer, approves no application and deploys or rolls back nothing (an owner apply
--     approval on a listed Director's proposal is refused exactly like a member's), grants no capability, and no
--     function reads the list (membership is not skill modification or execution authority);
--  3. fail closed: unlisting, renaming or removing a Director with history, or dropping the registry, is refused;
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
\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
-- Luna's evolution gate open, as an owner may set it (Crow is always open; Joey and James closed; Dave and Mike never).
UPDATE public.paperworld_skill_evolution_directors_v1 SET proposals_enabled=true WHERE director_id='listening-director';

CREATE SCHEMA a1r8;
-- Does the history accept a row for this Director id? 'ok' or the SQLSTATE (never keeps it). The history has no gate
-- trigger: the table rule is the only check at insert; the writers' gates are traced in the lifecycle below.
CREATE FUNCTION a1r8.try_row(p text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,reason_code)
 VALUES ('11111111-1111-4111-8111-111111111111',p,'probe-skill','deployed','1.1',repeat('e',64),'1.0',repeat('d',64),'probe');
 RAISE EXCEPTION 'a1r8_probe_ok';
EXCEPTION WHEN raise_exception THEN RETURN CASE WHEN SQLERRM='a1r8_probe_ok' THEN 'ok' ELSE SQLERRM END;
 WHEN OTHERS THEN RETURN SQLSTATE;
END $$;
GRANT USAGE ON SCHEMA a1r8 TO service_role;GRANT EXECUTE ON FUNCTION a1r8.try_row(text) TO service_role;
CREATE TABLE a1r8.cases(id text, ord int PRIMARY KEY, raw_before text, raw_after text);
INSERT INTO a1r8.cases(ord,id) VALUES
 (1,'listening-director'),(2,'pokemon-director'),(3,'studio-director'),(4,'wellbeing-director'),(5,'shop-director'),
 (6,'markets-director'),(7,'matt'),(8,'listening-developer'),(9,'pokemon-developer'),(10,'studio-creative'),
 (11,'ghost-director'),(12,'paperworld-director'),(13,''),(14,'LISTENING-DIRECTOR'),(15,' listening-director'),
 (16,'listening-director '),(17,'listening'),(18,NULL),(19,'listening-director'' or ''1''=''1');

-- Representative existing history: every member Director, two owners, every event of the v8 event rule, versions and
-- previous versions where the rules ask for them.
SET ROLE service_role;
INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,
 previous_content_sha256,pr_number,reason_code,at)
SELECT CASE WHEN g%2=0 THEN '22222222-2222-4222-8222-222222222222'::uuid ELSE '11111111-1111-4111-8111-111111111111'::uuid END,
 d,'skill-'||(1+g%3),ev,'1.'||(g+1),md5(d||g)||md5(g||d),'1.'||g,md5(d||'prev'||g)||md5(g||'prev'||d),CASE WHEN ev='deployed' THEN 400+g END,
 'synthetic_'||replace(ev,'-','_'),timestamptz '2026-11-01 10:00+00'+g*interval '1 hour'
FROM unnest(ARRAY['listening-director','pokemon-director','studio-director','shop-director']) d,
 unnest(ARRAY['baseline','proposed','approved','rejected','evaluated','deployed','rolled_back','no_change_needed',
  'reclassified','ab_requested','withdrawn','public_text_approved','public_text_changes_requested','public_text_revised','apply_approved',
  'ab_prepared','ab_cost_approved','ab_cancelled','loaded','rollback_proposed','rollback_approved','rollback_rejected','rollback_superseded'])
  WITH ORDINALITY AS e(ev,g);
RESET ROLE;
UPDATE a1r8.cases SET raw_before=a1r8.try_row(id);
CREATE TABLE a1r8.before AS SELECT
 (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY seq)) FROM public.paperworld_skill_evolution_v1 r) AS rows,
 (SELECT count(*) FROM public.paperworld_skill_evolution_v1) AS n,
 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass
   AND conname='paperworld_skill_evolution_v1_director_id_check') AS check_def,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass AND conname<>'paperworld_skill_evolution_v1_director_id_check') AS other_constraints,
 (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_evolution_v1') AS policies,
 (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_evolution_v1'::regclass) AS acl,
 (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid))||':'||tgenabled::text ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_evolution_v1'::regclass AND NOT tgisinternal) AS triggers,
 (SELECT array_agg(p.proname||'='||md5(pg_get_functiondef(p.oid)) ORDER BY p.proname) FROM pg_proc p
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'paperworld_skill%') AS skill_functions,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass,
    'public.paperworld_skill_proposals_v1'::regclass)) AS r5_constraints,
 (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_runs_directors_v1)||
  (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_analysis_directors_v1)||
  (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_proposals_directors_v1) AS r5_list,
 (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e) AS gates,
 (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_evolution_directors_v1'::regclass) AS gate_constraints,
 (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1) AS digests,
 (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m) AS missions,
 (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d) AS directors;
DO $$ BEGIN
 ASSERT (SELECT n FROM a1r8.before)=92,'representative rows: 4 Directors x 23 events';
 ASSERT (SELECT check_def FROM a1r8.before)='CHECK ((director_id = ANY (ARRAY[''listening-director''::text, ''pokemon-director''::text, ''studio-director''::text, ''shop-director''::text])))',
  'the production CHECK';
 ASSERT (SELECT array_agg(id ORDER BY ord) FROM a1r8.cases WHERE raw_before='ok')=
  ARRAY['listening-director','pokemon-director','studio-director','shop-director'],'CHECK members';
 ASSERT (SELECT count(*) FROM a1r8.cases WHERE raw_before='23514')=14,'every other non-NULL id: the CHECK';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold before';
END $$;

-- The owner lifecycle through the REAL history writers, as a trace of answers and recorded events (never kept:
-- everything is undone). The global switch is on inside the trace; the per-Director gates are as set above (Luna on;
-- Crow always; others off). Only what no writer can create without real AI work is prepared directly (a finished,
-- accepted evaluation and the production runs a person's deployment would produce); every history row is written by
-- the unchanged RPCs.
INSERT INTO auth.users VALUES ('77777777-7777-4777-8777-777777777777') ON CONFLICT DO NOTHING;
CREATE FUNCTION a1r8.an(d text,sk text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id',d,'skill_name',sk,'skill_version','1.1','content_sha256',repeat('a',64),'model','model-a',
  'surface','chat','runs',24,'independent_requests',22,'rated',16,'distinct_weeks',2,'distinct_briefs',6,
  'reason_counts','{"weak_lyrics":{"needsWork":6,"attributed":6,"shared":0,"unexplained":0,"distinctBriefs":6}}'::jsonb,
  'thresholds','{"minRated":10}'::jsonb,'outcome','candidate','analyzer_version','v2.2') $$;
CREATE FUNCTION a1r8.pr(d text,sk text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('director_id',d,'skill_name',sk,'week',public.paperworld_amsterdam_week(),
  'from_version','1.1','from_content_sha256',repeat('a',64),'to_version','1.2','to_content_sha256',repeat('f',64),
  'diff_sha256',encode(sha256(convert_to(E'--- a\n+++ b\n+Synthetic line','UTF8')),'hex'),
  'evidence',jsonb_build_object('reason','weak_lyrics','attributed',6,'shared',0,'needsWork',6,'rated',16,'independentRequests',22,'runs',24,'distinctWeeks',2,
   'distinctBriefs',6,'model','model-a','surface','chat')) $$;
CREATE FUNCTION a1r8.det() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('engine_version','v2','diff',E'--- a\n+++ b\n+Synthetic line','private_document','Synthetic private card',
  'public_draft','Synthetic public draft','public_draft_sha256',encode(sha256(convert_to('Synthetic public draft','UTF8')),'hex'),
  'evaluation','{"complete":false}'::jsonb,'expected','{"kind":"hypothesis"}'::jsonb,'risks','[]'::jsonb,'rollback','{"toVersion":"1.1"}'::jsonb) $$;
-- A succeeded production run (engine on) of one skill version for this owner and Director, at a given time.
CREATE FUNCTION a1r8.prun(o uuid,d text,sk text,v text,sha text,t timestamptz) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,skills,requested_model,technical_status,started_at,finished_at,run_purpose)
 VALUES (gen_random_uuid(),o,d,'chat','on',jsonb_build_array(jsonb_build_object('name',sk,'version',v,'contentSha256',sha,'source','skill')),
  'model-a','succeeded',t,t,'production') $$;
-- Rollback evidence for one deployment epoch (aggregates only): a regression on comparable data.
CREATE FUNCTION a1r8.ev(seq bigint) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('state','regression','complete',true,'reason','weak_lyrics','deployedSeq',seq,'model','model-a','surface','chat',
  'current',jsonb_build_object('version','1.2','contentSha256',repeat('f',64),'independentRequests',24,'rated',20,'needsWork',9,'reasonAttributed',8),
  'previous',jsonb_build_object('version','1.1','contentSha256',repeat('a',64),'independentRequests',24,'rated',20,'needsWork',4,'reasonAttributed',2),
  'causality','possible_cause_not_proven') $$;
CREATE FUNCTION a1r8.lifecycle(d text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t jsonb:='[]'; r jsonb; pid uuid; rev int; eid uuid; dep bigint; O constant uuid:='77777777-7777-4777-8777-777777777777';
 st text; BEGIN
 BEGIN
  UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
  PERFORM set_config('request.jwt.claim.sub','',true);
  -- real production use of 1.1 before any change (the baseline's source; only where a writer could ever read it)
  IF public.paperworld_skill_director_proposals_enabled(d) THEN PERFORM a1r8.prun(O,d,'skill-a','1.1',repeat('a',64),now()-interval '3 hours'); END IF;
  t:=t||jsonb_build_array('observe-disabled-or-baseline:'||(public.paperworld_skill_observe_active_v1(O,d,'skill-a','1.1',repeat('a',64))::text));
  r:=public.paperworld_skill_proposal_submit_v1(O,a1r8.an(d,'skill-a'),a1r8.pr(d,'skill-a'),a1r8.det());
  t:=t||jsonb_build_array('submit:'||(r->>'state'));
  IF r->>'state'='presented' THEN
   pid:=(r->>'id')::uuid; SELECT revision INTO rev FROM public.paperworld_skill_proposals_v1 WHERE id=pid;
   PERFORM set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
   t:=t||jsonb_build_array('foreign:'||(public.paperworld_skill_proposal_decide_v2(pid,'approve',rev)->>'state'));
   PERFORM set_config('request.jwt.claim.sub',O::text,true);
   t:=t||jsonb_build_array('stale:'||(public.paperworld_skill_proposal_decide_v2(pid,'approve',rev+5)->>'state'));
   t:=t||jsonb_build_array('approve:'||(public.paperworld_skill_proposal_decide_v2(pid,'approve',rev)->>'state'));
   SELECT revision INTO rev FROM public.paperworld_skill_proposals_v1 WHERE id=pid;
   -- the owner approval alone applies nothing: the apply approval needs the public text and a finished evaluation
   t:=t||jsonb_build_array('apply-no-text:'||(public.paperworld_skill_apply_approve_v1(pid,rev,NULL)->>'state'));
   -- the owner approves the exact public text (real RPC)
   t:=t||jsonb_build_array('text-approve:'||(public.paperworld_skill_public_text_decide_v1(pid,'approve',
    (SELECT public_text_sha256 FROM public.paperworld_skill_public_text_versions_v1 WHERE proposal_id=pid ORDER BY version DESC LIMIT 1),rev)->>'state'));
   SELECT revision INTO rev FROM public.paperworld_skill_proposals_v1 WHERE id=pid;
   -- prepared directly (no real A/B run here): a finished, accepted evaluation
   SET LOCAL session_replication_role=replica;
   INSERT INTO public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256,status,accepted)
   VALUES (O,pid,'blind_ab','synthetic','model-a',repeat('3',64),repeat('a',64),repeat('f',64),'done',true) RETURNING id INTO eid;
   SET LOCAL session_replication_role=origin;
   t:=t||jsonb_build_array('apply-no-eval:'||(public.paperworld_skill_apply_approve_v1(pid,rev,NULL)->>'state'));
   t:=t||jsonb_build_array('apply-unverified-eval:'||(public.paperworld_skill_apply_approve_v1(pid,rev,eid)->>'state'));
   -- the evaluation's verification is the unchanged A/B rule; here it is set aside only to reach the history writers
   SET LOCAL session_replication_role=replica;
   UPDATE public.paperworld_skill_proposal_details_v1 SET apply_status='approved',apply_decided_at=now()-interval '2 hours',apply_evaluation_id=eid WHERE proposal_id=pid;
   INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code,at)
   SELECT owner_id,director_id,skill_name,'apply_approved',from_version,from_content_sha256,id,'apply_approved_manual_pr_no_auto_merge',now()-interval '2 hours'
    FROM public.paperworld_skill_proposals_v1 WHERE id=pid;
   SET LOCAL session_replication_role=origin;
   PERFORM set_config('request.jwt.claim.sub','',true);
   t:=t||jsonb_build_array('rollback-before-deploy:'||(public.paperworld_skill_rollback_propose_v1(O,pid,repeat('f',64),a1r8.ev(1))->>'state'));
   -- a person's merged PR is loaded (manifest) and then really used in production: loaded, then deployed
   t:=t||jsonb_build_array('observe-loaded:'||(SELECT string_agg(e->>'event',',') FROM jsonb_array_elements(public.paperworld_skill_observe_active_v1(O,d,'skill-a','1.2',repeat('f',64))->'recorded') e));
   PERFORM a1r8.prun(O,d,'skill-a','1.2',repeat('f',64),now()-interval '1 hour');
   t:=t||jsonb_build_array('observe-deployed:'||(SELECT coalesce(string_agg(e->>'event',','),'') FROM jsonb_array_elements(public.paperworld_skill_observe_active_v1(O,d,'skill-a','1.2',repeat('f',64))->'recorded') e));
   SELECT seq INTO dep FROM public.paperworld_skill_evolution_v1 WHERE proposal_id=pid AND event='deployed';
   t:=t||jsonb_build_array('rollback-bad-evidence:'||(public.paperworld_skill_rollback_propose_v1(O,pid,repeat('f',64),a1r8.ev(dep)-'reason')->>'problem'));
   r:=public.paperworld_skill_rollback_propose_v1(O,pid,repeat('f',64),a1r8.ev(dep));
   t:=t||jsonb_build_array('rollback-propose:'||(r->>'state'));
   PERFORM set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
   t:=t||jsonb_build_array('rollback-foreign:'||(public.paperworld_skill_rollback_decide_v1((r->>'id')::uuid,'approve')->>'state'));
   PERFORM set_config('request.jwt.claim.sub',O::text,true);
   t:=t||jsonb_build_array('rollback-approve:'||(public.paperworld_skill_rollback_decide_v1((r->>'id')::uuid,'approve')->>'state'));
   PERFORM set_config('request.jwt.claim.sub','',true);
   -- a person's Git revert is loaded and then really used: loaded, then rolled back
   PERFORM a1r8.prun(O,d,'skill-a','1.1',repeat('a',64),clock_timestamp()+interval '1 second');
   t:=t||jsonb_build_array('observe-rolled-back:'||(SELECT coalesce(string_agg(e->>'event',','),'') FROM jsonb_array_elements(public.paperworld_skill_observe_active_v1(O,d,'skill-a','1.1',repeat('a',64))->'recorded') e));
   t:=t||jsonb_build_array('rollback-again:'||(public.paperworld_skill_rollback_propose_v1(O,pid,repeat('f',64),a1r8.ev(dep))->>'state'));
   -- the history is append-only
   BEGIN UPDATE public.paperworld_skill_evolution_v1 SET reason_code='edited' WHERE proposal_id=pid; t:=t||'["edited"]'::jsonb;
   EXCEPTION WHEN raise_exception THEN t:=t||jsonb_build_array('edit:'||SQLERRM); END;
   -- a second proposal: rejected, then the cooldown; one withdrawn
   r:=public.paperworld_skill_proposal_submit_v1(O,a1r8.an(d,'skill-b'),a1r8.pr(d,'skill-b'),a1r8.det());
   t:=t||jsonb_build_array('submit-b:'||(r->>'state'));
   PERFORM set_config('request.jwt.claim.sub',O::text,true);
   t:=t||jsonb_build_array('reject:'||(public.paperworld_skill_proposal_decide_v2((r->>'id')::uuid,'reject',0)->>'state'));
   PERFORM set_config('request.jwt.claim.sub','',true);
   t:=t||jsonb_build_array('resubmit:'||(public.paperworld_skill_proposal_submit_v1(O,a1r8.an(d,'skill-b'),a1r8.pr(d,'skill-b'),a1r8.det())->>'state'));
   r:=public.paperworld_skill_proposal_submit_v1(O,a1r8.an(d,'skill-c'),a1r8.pr(d,'skill-c'),a1r8.det());
   PERFORM set_config('request.jwt.claim.sub',O::text,true);
   t:=t||jsonb_build_array('withdraw:'||(public.paperworld_skill_proposal_decide_v2((r->>'id')::uuid,'withdraw',0)->>'state'));
   SELECT status INTO st FROM public.paperworld_skill_proposals_v1 WHERE id=pid; t:=t||jsonb_build_array('status:'||st);
   -- the recorded history, in order (skill, event, version, previous version, reason)
   t:=t||coalesce((SELECT jsonb_agg(skill_name||':'||event||':'||coalesce(version,'-')||':'||coalesce(previous_version,'-')||':'||coalesce(reason_code,'-') ORDER BY seq)
    FROM public.paperworld_skill_evolution_v1 WHERE owner_id=O),'[]');
  END IF;
  RAISE EXCEPTION 'a1r8_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'a1r8_undo' THEN t:=t||jsonb_build_array('error:'||SQLERRM); END IF;
  WHEN OTHERS THEN t:=t||jsonb_build_array('error:'||SQLSTATE||':'||SQLERRM);
 END;
 RETURN t;
END $$;
ALTER TABLE a1r8.cases ADD COLUMN lc_before jsonb, ADD COLUMN lc_after jsonb;
UPDATE a1r8.cases SET lc_before=a1r8.lifecycle(id);
DO $$ DECLARE c text; BEGIN
 FOREACH c IN ARRAY ARRAY['listening-director','studio-director'] LOOP
  ASSERT (SELECT lc_before FROM a1r8.cases WHERE id=c) @> '["submit:presented","foreign:not_found","stale:stale","approve:approved","apply-no-text:public_text_not_approved","text-approve:public_text_approved","apply-no-eval:evaluation_required","apply-unverified-eval:evaluation_incomplete","rollback-before-deploy:not_deployed","observe-loaded:loaded","observe-deployed:deployed","rollback-bad-evidence:reason_unknown","rollback-propose:proposed","rollback-foreign:not_found","rollback-approve:rollback_approved","observe-rolled-back:loaded,rolled_back","rollback-again:already_rolled_back","edit:skill_evolution_append_only","submit-b:presented","reject:rejected","resubmit:cooldown_after_rejection","withdraw:withdrawn","status:approved"]'::jsonb,c||': '||(SELECT lc_before FROM a1r8.cases WHERE id=c)::text;
  ASSERT (SELECT lc_before FROM a1r8.cases WHERE id=c) @> '["skill-a:baseline:1.1:-:first_observed_production_runs","skill-a:deployed:1.2:1.1:first_production_run_with_new_hash","skill-a:rolled_back:1.1:1.2:first_production_run_after_git_revert"]'::jsonb,c||': versioned history';
  ASSERT (SELECT lc_before FROM a1r8.cases WHERE id=c)->>0 LIKE '%"baseline"%',c||': baseline';
 END LOOP;
 ASSERT (SELECT count(*) FROM a1r8.cases WHERE lc_before='["observe-disabled-or-baseline:{\"state\": \"director_disabled\"}", "submit:director_disabled"]'::jsonb)=17,
  'every other id stops at the gate of every writer';
END $$;

\ir ../../sql/paperworld_skill_evolution_director_registry_v1.sql
\ir ../../sql/paperworld_skill_evolution_director_registry_v1.sql

-- 0. Installation.
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass
  AND conname='paperworld_skill_evolution_v1_director_id_check'),'CHECK removed';
 ASSERT (SELECT array_agg(c.conname||'>'||c.confrelid::regclass::text||':'||c.confupdtype::text||c.confdeltype::text||c.confmatchtype::text||':'||c.convalidated||':'||c.condeferrable ORDER BY c.conname)
   FROM pg_constraint c WHERE c.conrelid='public.paperworld_skill_evolution_v1'::regclass AND c.conname LIKE 'paperworld_skill_evolution_v1_director_%_fk')=
  ARRAY['paperworld_skill_evolution_v1_director_member_fk>paperworld_skill_evolution_history_directors_v1:rrs:true:false',
        'paperworld_skill_evolution_v1_director_registry_fk>paperworld_directors_v1:rrs:true:false'],'two validated RESTRICT foreign keys';
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY seq)) FROM public.paperworld_skill_evolution_v1 r)=(SELECT rows FROM a1r8.before),'rows kept';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass AND conname NOT LIKE 'paperworld_skill_evolution_v1_director_%_fk')=
  (SELECT other_constraints FROM a1r8.before),'every other constraint unchanged (event, version, previous-version rules)';
 ASSERT (SELECT array_agg(policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||permissive ORDER BY policyname)
   FROM pg_policies WHERE tablename='paperworld_skill_evolution_v1')=(SELECT policies FROM a1r8.before),'policies unchanged';
 ASSERT (SELECT relacl::text FROM pg_class WHERE oid='public.paperworld_skill_evolution_v1'::regclass)=(SELECT acl FROM a1r8.before),'grants unchanged';
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_evolution_v1'::regclass),'RLS still on';
 ASSERT (SELECT array_agg(tgname||'='||md5(pg_get_triggerdef(oid))||':'||tgenabled::text ORDER BY tgname) FROM pg_trigger
   WHERE tgrelid='public.paperworld_skill_evolution_v1'::regclass AND NOT tgisinternal)=(SELECT triggers FROM a1r8.before),'append-only trigger unchanged';
 ASSERT (SELECT array_agg(p.proname||'='||md5(pg_get_functiondef(p.oid)) ORDER BY p.proname) FROM pg_proc p
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'paperworld_skill%')=(SELECT skill_functions FROM a1r8.before),'Skills/Evolution functions unchanged';
 ASSERT (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e)=(SELECT gates FROM a1r8.before),'evolution gates unchanged';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_evolution_directors_v1'::regclass)=(SELECT gate_constraints FROM a1r8.before),'the evolution gate table untouched';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass,
    'public.paperworld_skill_proposals_v1'::regclass))=(SELECT r5_constraints FROM a1r8.before),'A1.R5, A1.R6 and A1.R7 untouched';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_runs_directors_v1)||
  (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_analysis_directors_v1)||
  (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_proposals_directors_v1)=(SELECT r5_list FROM a1r8.before),'A1.R5–R7 lists untouched';
 ASSERT (SELECT array_agg(fn||'='||digest ORDER BY fn) FROM public.paperworld_authority_guard_digests_v1)=(SELECT digests FROM a1r8.before),'guard digests';
 ASSERT (SELECT md5(string_agg(to_jsonb(m)::text,'' ORDER BY id)) FROM public.paperworld_autonomous_missions_v5 m)=(SELECT missions FROM a1r8.before),'no mission';
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r8.before),'registry unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}','A1.8 guards intact';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','A1.8 prerequisites hold';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_evolution_history_directors_v1)=
  ARRAY['listening-director','pokemon-director','shop-director','studio-director'],'the table list: the four Directors';
 ASSERT (SELECT definition FROM public.paperworld_skill_evolution_director_check_previous_v1)=(SELECT check_def FROM a1r8.before),'saved exactly';
END $$;

-- 1. Membership parity.
UPDATE a1r8.cases SET raw_after=a1r8.try_row(id);
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM a1r8.cases WHERE (raw_before='ok')<>(raw_after='ok')),'the table rule: same accepted set';
 ASSERT NOT EXISTS(SELECT 1 FROM a1r8.cases WHERE raw_before='23514' AND raw_after<>'23503'),'refused by the foreign key';
 ASSERT (SELECT raw_after FROM a1r8.cases WHERE id IS NULL)='23502','NULL refused';
 ASSERT (SELECT count(*) FROM a1r8.cases WHERE raw_after='ok')=4;
END $$;
-- 1b. Lifecycle parity: identical traces for every candidate through the real writers.
UPDATE a1r8.cases SET lc_after=a1r8.lifecycle(id);
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM a1r8.cases WHERE lc_before IS DISTINCT FROM lc_after),'the owner lifecycle: identical traces'; END $$;
-- the service role (the writers' caller) records history for members, never touches the list; the history stays append-only
SET ROLE service_role;
DO $$ DECLARE d text; BEGIN
 FOREACH d IN ARRAY ARRAY['listening-director','pokemon-director','studio-director','shop-director'] LOOP
  ASSERT a1r8.try_row(d)='ok','service role records '||d; END LOOP;
 ASSERT a1r8.try_row('wellbeing-director')='23503' AND a1r8.try_row('markets-director')='23503','skill ledger members are not history members';
 BEGIN UPDATE public.paperworld_skill_evolution_v1 SET reason_code='edited' WHERE seq=(SELECT min(seq) FROM public.paperworld_skill_evolution_v1);
  RAISE EXCEPTION 'history edited';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='skill_evolution_append_only',SQLERRM; END;
 BEGIN PERFORM 1 FROM public.paperworld_skill_evolution_history_directors_v1; RAISE EXCEPTION 'service role read the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.paperworld_skill_evolution_history_directors_v1 VALUES ('wellbeing-director'); RAISE EXCEPTION 'service role wrote the list';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_evolution_history_directors_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),r;
  ASSERT NOT has_table_privilege(r,'public.paperworld_skill_evolution_director_check_previous_v1','SELECT,INSERT,UPDATE,DELETE'),r;
 END LOOP;
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.paperworld_skill_evolution_history_directors_v1'::regclass);
 ASSERT NOT has_table_privilege('anon','public.paperworld_skill_evolution_v1','SELECT'),'anon still nothing';
END $$;
-- the owner reads only their own history and cannot write any
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_v1)=44,'own rows only';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_v1 WHERE owner_id='11111111-1111-4111-8111-111111111111')=0,'no other owner rows';
 BEGIN INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event)
  VALUES ('22222222-2222-4222-8222-222222222222','studio-director','x','proposed');
  RAISE EXCEPTION 'owner wrote history';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',false);

-- 2. Alex-lite and per-table membership.
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
DO $$ BEGIN
 ASSERT a1r8.try_row('paperworld-director')='23503','registration alone adds no membership';
END $$;
INSERT INTO public.paperworld_skill_evolution_history_directors_v1 VALUES ('paperworld-director');
DO $$ BEGIN
 ASSERT a1r8.try_row('paperworld-director')='ok','an explicit table listing admits it to the table rule';
 BEGIN INSERT INTO public.paperworld_skill_evolution_history_directors_v1 VALUES ('ghost-director'); RAISE EXCEPTION 'unregistered listed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director'; RAISE EXCEPTION 'listed Director removed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
-- membership is not authority: listed in EVERY migrated table, Alex still records nothing through any writer, opens no
-- gate, holds no capability; an owner apply approval and a rollback on a listed Director's proposal are refused exactly
-- like a member's; nothing is modified, deployed or rolled back
INSERT INTO public.paperworld_skill_runs_directors_v1 VALUES ('paperworld-director');
INSERT INTO public.paperworld_skill_analysis_directors_v1 VALUES ('paperworld-director');
INSERT INTO public.paperworld_skill_proposals_directors_v1 VALUES ('paperworld-director');
DO $$ BEGIN
 ASSERT a1r8.lifecycle('paperworld-director')='["observe-disabled-or-baseline:{\"state\": \"director_disabled\"}", "submit:director_disabled"]'::jsonb,
  'a listing records nothing and submits nothing';
 ASSERT NOT public.paperworld_skill_director_proposals_enabled('paperworld-director'),'no evolution gate';
 BEGIN INSERT INTO public.paperworld_skill_evolution_directors_v1(director_id,proposals_enabled) VALUES ('paperworld-director',true);
  RAISE EXCEPTION 'a gate was opened for a listed Director';
 EXCEPTION WHEN check_violation THEN NULL; END;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_director_capabilities_v1 WHERE director_id='paperworld-director'),'no capability';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_proc WHERE prosrc ~ 'skill_(runs|analysis|proposals|evolution_history)_directors_v1'),
  'no function (authority, gate, decision, apply, deploy or rollback) reads a membership list';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}' AND public.paperworld_authority_cutover_prerequisites_v1()='{}';
END $$;
ALTER TABLE public.paperworld_skill_proposals_v1 DISABLE TRIGGER paperworld_skill_proposal_director_guard;
INSERT INTO public.paperworld_skill_proposals_v1(id,owner_id,director_id,skill_name,week,from_version,from_content_sha256,to_version,to_content_sha256,category,attribution,evidence,status,owner_decided_at)
VALUES ('a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a1','11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','2026-11-30','1.0',repeat('a',64),'1.1',repeat('f',64),'skill_weakness','attributed','{"reason":"weak_lyrics"}','approved',now()),
 ('a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a2','11111111-1111-4111-8111-111111111111','studio-director','crow-skill','2026-11-30','1.0',repeat('a',64),'1.1',repeat('f',64),'skill_weakness','attributed','{"reason":"weak_lyrics"}','approved',now());
ALTER TABLE public.paperworld_skill_proposals_v1 ENABLE TRIGGER paperworld_skill_proposal_director_guard;
-- a history row naming the listed Director (accepted by the table rule) is still no deployment proof for any writer
INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,proposal_id,reason_code)
VALUES ('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','deployed','1.1',repeat('f',64),'1.0',repeat('a',64),'a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a1','synthetic');
DO $$ DECLARE a text; c text; BEGIN
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=true;
 PERFORM set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
 a:=public.paperworld_skill_apply_approve_v1('a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a1',0,NULL)->>'state';
 c:=public.paperworld_skill_apply_approve_v1('a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a2',0,NULL)->>'state';
 ASSERT a='unverified' AND c='unverified','an unverified proposal is never applied, listed Director or member: '||a||'/'||c;
 PERFORM set_config('request.jwt.claim.sub','',true);
 a:=public.paperworld_skill_rollback_propose_v1('11111111-1111-4111-8111-111111111111','a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a1',repeat('f',64),a1r8.ev(1))->>'state';
 ASSERT a='director_disabled','no rollback for a listed Director: '||a;
 a:=public.paperworld_skill_observe_active_v1('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','1.1',repeat('f',64))->>'state';
 ASSERT a='director_disabled','no history writer runs for a listed Director: '||a;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_skill_proposal_details_v1 WHERE proposal_id='a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a1'),'nothing applied';
 ASSERT (SELECT count(*) FROM public.paperworld_skill_evolution_v1 WHERE director_id='paperworld-director')=1,'nothing recorded by a writer';
 UPDATE public.paperworld_skill_evolution_settings_v1 SET proposals_enabled=false;
END $$;
DELETE FROM public.paperworld_skill_evolution_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_skill_proposals_v1 WHERE id IN ('a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a1','a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a2');
DELETE FROM public.paperworld_skill_runs_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_skill_analysis_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_skill_proposals_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_skill_evolution_history_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
DO $$ BEGIN ASSERT a1r8.try_row('paperworld-director')='23503','gone again'; END $$;

-- 3. Fail closed.
DO $$ BEGIN
 BEGIN DELETE FROM public.paperworld_skill_evolution_history_directors_v1 WHERE director_id='shop-director'; RAISE EXCEPTION 'unlisted with history';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN UPDATE public.paperworld_directors_v1 SET id='studio-director-2' WHERE id='studio-director'; RAISE EXCEPTION 'renamed with history';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_directors_v1 WHERE id='pokemon-director'; RAISE EXCEPTION 'removed with history';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN DROP TABLE public.paperworld_directors_v1; RAISE EXCEPTION 'registry dropped';
 EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END;
END $$;
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_skill_runs_director_registry_v1.sql
\ir ../../sql/paperworld_skill_proposals_director_registry_v1.sql
DO $$ BEGIN
 ASSERT (SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) FROM public.paperworld_directors_v1 d)=(SELECT directors FROM a1r8.before),'registry re-apply changes nothing';
 ASSERT (SELECT array_agg(director_id ORDER BY director_id) FROM public.paperworld_skill_evolution_history_directors_v1)=
  ARRAY['listening-director','pokemon-director','shop-director','studio-director'];
END $$;

-- 4. Rollback (A1.R5–R7 stay installed throughout).
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
INSERT INTO public.paperworld_skill_evolution_history_directors_v1 VALUES ('paperworld-director');
INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,reason_code)
VALUES ('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','proposed','synthetic');
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_evolution_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN
 ASSERT to_regclass('public.paperworld_skill_evolution_history_directors_v1') IS NOT NULL,'refused rollback changed nothing';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass AND conname='paperworld_skill_evolution_v1_director_id_check');
END $$;
DELETE FROM public.paperworld_skill_evolution_v1 WHERE skill_name='alex-skill';
DELETE FROM public.paperworld_skill_evolution_history_directors_v1 WHERE director_id='paperworld-director';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
\ir ../../sql/paperworld_skill_evolution_director_registry_v1_rollback.sql
DO $$ BEGIN
 ASSERT (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass
  AND conname='paperworld_skill_evolution_v1_director_id_check' AND convalidated)=(SELECT check_def FROM a1r8.before),'the CHECK restored exactly';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass AND conname LIKE 'paperworld_skill_evolution_v1_director_%_fk'),'keys gone';
 ASSERT to_regclass('public.paperworld_skill_evolution_history_directors_v1') IS NULL AND to_regclass('public.paperworld_skill_evolution_director_check_previous_v1') IS NULL;
 ASSERT to_regclass('public.paperworld_skill_evolution_directors_v1') IS NOT NULL,'the evolution gate table is never dropped';
 ASSERT (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e)=(SELECT gates FROM a1r8.before),'gates unchanged by the rollback';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint
   WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass AND conname<>'paperworld_skill_evolution_v1_director_id_check')=(SELECT other_constraints FROM a1r8.before);
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass,
    'public.paperworld_skill_proposals_v1'::regclass))=(SELECT r5_constraints FROM a1r8.before),'A1.R5–R7 untouched by the A1.R8 rollback';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
END $$;
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT * FROM a1r8.cases LOOP
  ASSERT a1r8.try_row(c.id) IS NOT DISTINCT FROM c.raw_before,'raw answer after rollback: '||coalesce(c.id,'NULL');
  ASSERT a1r8.lifecycle(c.id) IS NOT DISTINCT FROM c.lc_before,'lifecycle after rollback: '||coalesce(c.id,'NULL');
 END LOOP;
END $$;

-- 5. Hardening (the A1.R5 cases, for this table). a1r8.expect runs a file's body (without begin/commit), always
-- undoes it, and compares the first error.
\set r8_up `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_evolution_director_registry_v1.sql`
\set r8_down `sed '/^begin;$/d;/^commit;$/d' sql/paperworld_skill_evolution_director_registry_v1_rollback.sql`
CREATE FUNCTION a1r8.expect(label text,body text,want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; BEGIN
 BEGIN EXECUTE body; got:='would_succeed'; RAISE EXCEPTION 'a1r8_undo';
 EXCEPTION WHEN OTHERS THEN IF got IS NULL THEN got:=SQLERRM; END IF; END;
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'a1r8 %: expected %, got %',label,want,got; END IF;
END $$;
CREATE FUNCTION a1r8.state() RETURNS text LANGUAGE sql AS $$
 SELECT md5(concat_ws('|',
  (SELECT string_agg(conrelid::regclass::text||'.'||conname||'='||pg_get_constraintdef(oid)||':'||convalidated,',' ORDER BY conrelid::regclass::text,conname)
    FROM pg_constraint WHERE conrelid='public.paperworld_skill_evolution_v1'::regclass
     OR conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass,'public.paperworld_skill_proposals_v1'::regclass)
     OR conrelid=to_regclass('public.paperworld_skill_evolution_history_directors_v1')
     OR conrelid=to_regclass('public.paperworld_skill_evolution_director_check_previous_v1')),
  to_regclass('public.paperworld_skill_evolution_history_directors_v1')::text,
  to_regclass('public.paperworld_skill_evolution_director_check_previous_v1')::text,
  (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY seq)) FROM public.paperworld_skill_evolution_v1 r)))
$$;
CREATE TABLE a1r8.snap(label text PRIMARY KEY,state text);

-- 5a. Pre-R7 state (after the rollback above).
SELECT a1r8.expect('fresh control',:'r8_up','would_succeed');
SELECT a1r8.expect('rollback before install',:'r8_down','a1_r8_rollback_definition_missing');
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_id_check;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check '||(SELECT check_def FROM a1r8.before)||' NOT VALID'; END $$;
INSERT INTO a1r8.snap SELECT 'not valid',a1r8.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_evolution_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r8.state()=(SELECT state FROM a1r8.snap WHERE label='not valid'),'refused migration changed nothing'; END $$;
SELECT a1r8.expect('fresh: NOT VALID CHECK',:'r8_up','a1_r8_unexpected_check');
ALTER TABLE public.paperworld_skill_evolution_v1 VALIDATE CONSTRAINT paperworld_skill_evolution_v1_director_id_check;
SELECT a1r8.expect('fresh: validated again',:'r8_up','would_succeed');
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_id_check;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check CHECK (director_id <> '');
SELECT a1r8.expect('fresh: widened CHECK',:'r8_up','a1_r8_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_id_check;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check UNIQUE (seq);
SELECT a1r8.expect('fresh: same name, not a CHECK',:'r8_up','a1_r8_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_id_check;
SELECT a1r8.expect('fresh: no CHECK',:'r8_up','a1_r8_previous_check_unknown');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r8.expect('fresh: member key to the registry',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT a1r8_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r8.expect('fresh: extra key',:'r8_up','a1_r8_unexpected_constraint:a1r8_extra_fk');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_evolution_history_directors_v1(director_id text primary key,note text);
SELECT a1r8.expect('fresh: list table extra column',:'r8_up','a1_r8_unexpected_object:list_table');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_evolution_history_directors_v1(director_id text primary key);
SELECT a1r8.expect('fresh: list table without key',:'r8_up','a1_r8_unexpected_object:list_table');
ROLLBACK;
BEGIN;
CREATE TABLE public.paperworld_skill_evolution_director_check_previous_v1(singleton boolean primary key default true check(singleton),
 conname text not null,definition text not null,definition_md5 text not null,saved_at timestamptz not null default now());
INSERT INTO public.paperworld_skill_evolution_director_check_previous_v1(conname,definition,definition_md5)
VALUES ('paperworld_skill_evolution_v1_director_id_check','CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))',
 md5('CHECK ((director_id = ANY (ARRAY[''listening-director''::text])))'));
SELECT a1r8.expect('fresh: saved copy differs from CHECK',:'r8_up','a1_r8_unexpected_check');
UPDATE public.paperworld_skill_evolution_director_check_previous_v1 SET definition_md5=md5('x');
SELECT a1r8.expect('fresh: saved copy digest',:'r8_up','a1_r8_saved_definition_inconsistent');
ROLLBACK;

\ir ../../sql/paperworld_skill_evolution_director_registry_v1.sql
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT * FROM a1r8.cases LOOP
  ASSERT a1r8.try_row(c.id) IS NOT DISTINCT FROM c.raw_after,'re-apply: '||coalesce(c.id,'NULL');
  ASSERT a1r8.lifecycle(c.id) IS NOT DISTINCT FROM c.lc_before,'re-apply lifecycle: '||coalesce(c.id,'NULL');
 END LOOP;
 ASSERT (SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY seq)) FROM public.paperworld_skill_evolution_v1 r)=(SELECT rows FROM a1r8.before),'rows kept throughout';
END $$;

-- 5b. Installed state.
SELECT a1r8.expect('installed: re-apply control',:'r8_up','would_succeed');
SELECT a1r8.expect('installed: rollback control',:'r8_down','would_succeed');
-- unlisted rows (keys removed by hand, then a history row for a registered but unlisted Director): real run refused
INSERT INTO public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private)
VALUES ('paperworld-director','Alex',NULL,NULL,NULL,false,false);
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk;
INSERT INTO public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,reason_code)
VALUES ('11111111-1111-4111-8111-111111111111','paperworld-director','alex-skill','proposed','synthetic');
INSERT INTO a1r8.snap SELECT 'unlisted',a1r8.state();
SELECT a1r8.expect('installed: unlisted rows',:'r8_up','a1_r8_unlisted_rows');
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_evolution_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r8.state()=(SELECT state FROM a1r8.snap WHERE label='unlisted'),'aborted migration changed nothing'; END $$;
DELETE FROM public.paperworld_skill_evolution_v1 WHERE skill_name='alex-skill';
DELETE FROM public.paperworld_directors_v1 WHERE id='paperworld-director';
\ir ../../sql/paperworld_skill_evolution_director_registry_v1.sql
INSERT INTO a1r8.snap SELECT 'installed',a1r8.state();

BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_evolution_history_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r8.expect('registry key to the list',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
SELECT a1r8.expect('rollback: registry key to the list',:'r8_down','a1_r8_rollback_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_runs_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r8.expect('registry key to the A1.R5 list',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_member_fk
 FOREIGN KEY (skill_name) REFERENCES public.paperworld_skill_evolution_history_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r8.expect('member key on another column',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id);
SELECT a1r8.expect('registry key NO ACTION',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
SELECT a1r8.expect('rollback: registry key NO ACTION',:'r8_down','a1_r8_rollback_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_evolution_history_directors_v1(director_id) ON UPDATE CASCADE ON DELETE CASCADE;
SELECT a1r8.expect('member key CASCADE',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_member_fk');
SELECT a1r8.expect('rollback: member key CASCADE',:'r8_down','a1_r8_rollback_unexpected_constraint:paperworld_skill_evolution_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_member_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_member_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_evolution_history_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT NOT VALID;
SELECT a1r8.expect('member key NOT VALID',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_member_fk');
SELECT a1r8.expect('rollback: member key NOT VALID',:'r8_down','a1_r8_rollback_unexpected_constraint:paperworld_skill_evolution_v1_director_member_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
SELECT a1r8.expect('registry key DEFERRABLE',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
SELECT a1r8.expect('rollback: registry key DEFERRABLE',:'r8_down','a1_r8_rollback_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_registry_fk CHECK (true);
SELECT a1r8.expect('registry key name on a CHECK',:'r8_up','a1_r8_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
SELECT a1r8.expect('rollback: registry key name on a CHECK',:'r8_down','a1_r8_rollback_unexpected_constraint:paperworld_skill_evolution_v1_director_registry_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT a1r8_extra_fk
 FOREIGN KEY (director_id) REFERENCES public.paperworld_skill_evolution_history_directors_v1(director_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
SELECT a1r8.expect('extra key to the list',:'r8_up','a1_r8_unexpected_constraint:a1r8_extra_fk');
SELECT a1r8.expect('rollback: extra key to the list',:'r8_down','a1_r8_rollback_unexpected_constraint:a1r8_extra_fk');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check
 CHECK (director_id IN ('shop-director','studio-director','pokemon-director','listening-director'));
SELECT a1r8.expect('re-apply: different CHECK',:'r8_up','a1_r8_unexpected_check');
SELECT a1r8.expect('rollback: different CHECK',:'r8_down','a1_r8_rollback_unexpected_check');
ROLLBACK;
BEGIN;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check '||(SELECT check_def FROM a1r8.before)||' NOT VALID'; END $$;
SELECT a1r8.expect('re-apply: NOT VALID CHECK',:'r8_up','a1_r8_unexpected_check');
SELECT a1r8.expect('rollback: NOT VALID CHECK',:'r8_down','a1_r8_rollback_unexpected_check');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check UNIQUE (seq);
SELECT a1r8.expect('rollback: same name, not a CHECK',:'r8_down','a1_r8_rollback_unexpected_check');
ROLLBACK;
BEGIN;
DO $$ BEGIN EXECUTE 'ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check '||(SELECT check_def FROM a1r8.before); END $$;
SELECT a1r8.expect('re-apply: exact CHECK',:'r8_up','would_succeed');
SELECT a1r8.expect('rollback: exact CHECK',:'r8_down','would_succeed');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_director_check_previous_v1 ADD COLUMN note text;
SELECT a1r8.expect('saved table extra column',:'r8_up','a1_r8_unexpected_object:saved_definition_table');
SELECT a1r8.expect('rollback: saved table extra column',:'r8_down','a1_r8_rollback_unexpected_object:saved_definition_table');
ROLLBACK;
BEGIN;
DELETE FROM public.paperworld_skill_evolution_director_check_previous_v1;
SELECT a1r8.expect('saved table empty',:'r8_up','a1_r8_saved_definition_inconsistent');
SELECT a1r8.expect('rollback: saved table empty',:'r8_down','a1_r8_rollback_definition_missing');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_evolution_director_check_previous_v1 SET conname='paperworld_skill_runs_v1_director_id_check';
SELECT a1r8.expect('saved name of another table',:'r8_up','a1_r8_saved_definition_inconsistent');
SELECT a1r8.expect('rollback: saved name of another table',:'r8_down','a1_r8_rollback_digest_mismatch');
ROLLBACK;
BEGIN;
UPDATE public.paperworld_skill_evolution_director_check_previous_v1 SET definition='CHECK (true)',definition_md5=md5('CHECK (true)');
SELECT a1r8.expect('saved definition widened',:'r8_up','a1_r8_saved_definition_inconsistent');
SELECT a1r8.expect('rollback: saved definition widened',:'r8_down','a1_r8_rollback_digest_mismatch');
ROLLBACK;
BEGIN;
ALTER TABLE public.paperworld_skill_evolution_history_directors_v1 ADD COLUMN note text;
SELECT a1r8.expect('list table extra column',:'r8_up','a1_r8_unexpected_object:list_table');
SELECT a1r8.expect('rollback: list table extra column',:'r8_down','a1_r8_rollback_unexpected_object:list_table');
ROLLBACK;
BEGIN;
DO $$ DECLARE n text; BEGIN
 SELECT conname INTO n FROM pg_constraint WHERE conrelid='public.paperworld_skill_evolution_history_directors_v1'::regclass AND contype='f';
 EXECUTE format('ALTER TABLE public.paperworld_skill_evolution_history_directors_v1 DROP CONSTRAINT %I',n);
 ALTER TABLE public.paperworld_skill_evolution_history_directors_v1 ADD FOREIGN KEY (director_id) REFERENCES public.paperworld_directors_v1(id) ON DELETE CASCADE;
END $$;
SELECT a1r8.expect('list key CASCADE',:'r8_up','a1_r8_unexpected_object:list_table');
SELECT a1r8.expect('rollback: list key CASCADE',:'r8_down','a1_r8_rollback_unexpected_object:list_table');
ROLLBACK;

-- real runs over a conflicting object: refused, and nothing changes (A1.R5–R7 included)
ALTER TABLE public.paperworld_skill_evolution_v1 ADD CONSTRAINT paperworld_skill_evolution_v1_director_id_check
 CHECK (director_id IN ('shop-director','studio-director','pokemon-director','listening-director'));
INSERT INTO a1r8.snap SELECT 'conflict',a1r8.state();
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_evolution_director_registry_v1_rollback.sql
\set ON_ERROR_STOP on
ROLLBACK;
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_skill_evolution_director_registry_v1.sql
\set ON_ERROR_STOP on
ROLLBACK;
DO $$ BEGIN ASSERT a1r8.state()=(SELECT state FROM a1r8.snap WHERE label='conflict'),'refused rollback and migration changed nothing'; END $$;
ALTER TABLE public.paperworld_skill_evolution_v1 DROP CONSTRAINT paperworld_skill_evolution_v1_director_id_check;
DO $$ BEGIN
 ASSERT a1r8.state()=(SELECT state FROM a1r8.snap WHERE label='installed'),'back to the installed state';
 ASSERT (SELECT array_agg(conname||'='||pg_get_constraintdef(oid)||':'||convalidated ORDER BY conname) FROM pg_constraint
   WHERE conrelid IN ('public.paperworld_skill_runs_v1'::regclass,'public.paperworld_skill_analysis_v1'::regclass,'public.paperworld_skill_proposals_v1'::regclass))=(SELECT r5_constraints FROM a1r8.before),'A1.R5–R7 untouched';
 ASSERT (SELECT md5(string_agg(to_jsonb(e)::text,'' ORDER BY director_id)) FROM public.paperworld_skill_evolution_directors_v1 e)=(SELECT gates FROM a1r8.before),'gates unchanged';
 ASSERT public.paperworld_authority_guards_intact_v1()='{}';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
 ASSERT (public.paperworld_v5_authority_cutover_state()->>'active')::boolean=false,'cut-over inactive';
END $$;
SELECT 'A1.R8 skill evolution registry: OK' AS result;
