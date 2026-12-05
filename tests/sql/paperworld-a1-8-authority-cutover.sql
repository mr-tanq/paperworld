-- Synthetic PostgreSQL test for Shared Autonomy A1.8 (the authority cut-over).
-- Builds the A1.7 stack (every guard and writer, the v2 guard with its A1.8 private-contract rule), then applies
-- sql/paperworld_authority_cutover_v1.sql twice (re-runnable) and checks: installation changes nothing, the trusted
-- insertion timestamp and era, the private contracts of Studio and Wellbeing, bypass attempts, activation and its
-- prerequisites, fail-closed settings, legacy compatibility and descendants, the monitoring view, deactivation and the
-- rollback. Afterwards tests/integration/authority-cutover-postgres.cjs runs concurrency and the real JS readers.
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\ir paperworld-a1-7-source-contracts.sql
CREATE TABLE public.a18_before AS SELECT md5(prosrc) AS writer FROM pg_proc WHERE proname='paperworld_v1_stage_routine_draft';
-- a row that exists before the installation (it must read as legacy, with the installation time)
INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
VALUES('a8000000-0000-4000-8000-0000000000a0','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
 'pokemon','Legacy draft before the installation','draft','{"maxSteps":4,"maxAiCalls":0,"maxAttempts":2,"permissions":[],"additionalSpendUsd":0,"noAutoMerge":true,"noAutoDeploy":true}');
\ir ../../sql/paperworld_authority_cutover_v1.sql
\ir ../../sql/paperworld_authority_cutover_v1.sql

CREATE SCHEMA a18;
CREATE FUNCTION a18.legacy_policy() RETURNS jsonb LANGUAGE sql AS $$
 SELECT '{"maxSteps":4,"maxAiCalls":0,"maxAttempts":2,"permissions":[],"additionalSpendUsd":0,"noAutoMerge":true,"noAutoDeploy":true}'::jsonb $$;
-- an INSERT statement for a mission (forged trusted columns are part of every attempt)
CREATE FUNCTION a18.ins(p_id uuid,p_project text,p_policy jsonb,p_status text DEFAULT 'draft') RETURNS text LANGUAGE sql AS $$
 SELECT format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy,
  authority_era,authority_inserted_at,created_at) values(%L,'11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',%L,'A synthetic A1.8 mission',%L,%L,'legacy','2000-01-01','2000-01-01')$q$,
  p_id,p_project,p_status,p_policy) $$;
CREATE FUNCTION a18.private(p_project text,p_mission uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_v1_private_contract('11111111-1111-4111-8111-111111111111',p_project,p_mission,'owner_draft',
  jsonb_build_object('missionId',p_mission::text)) $$;
CREATE FUNCTION a18.era(p_id uuid) RETURNS text LANGUAGE sql AS $$
 SELECT authority_era FROM public.paperworld_autonomous_missions_v5 WHERE id=p_id $$;

-- 0. Installation: the guard runs first, the trusted columns are NOT NULL without a default, the switch is OFF, every
--    database prerequisite holds, and existing rows read as legacy with the installation time.
DO $$ BEGIN
 ASSERT (SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger
  WHERE tgrelid='public.paperworld_autonomous_missions_v5'::regclass AND NOT tgisinternal AND tgname LIKE 'paperworld_%')
  =array['paperworld_authority_cutover_v1','paperworld_execution_authority_v1','paperworld_execution_authority_v2',
   'paperworld_execution_authority_v2_inherit','paperworld_initiative_standing_v1','paperworld_luna_block_read_only_task_v1',
   'paperworld_luna_task_guard_missions_v1','paperworld_owner_confirmation_v1','paperworld_routine_standing_v1'],'mission triggers';
 ASSERT (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='paperworld_autonomous_missions_v5'
  AND column_name IN ('authority_inserted_at','authority_era') AND is_nullable='NO' AND column_default IS NULL)=2,'trusted columns';
 ASSERT (SELECT cutover_at FROM public.paperworld_authority_cutover_v1) IS NULL,'installed inactive';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}','prerequisites hold: '||public.paperworld_authority_cutover_prerequisites_v1()::text;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_autonomous_missions_v5 WHERE authority_era<>'legacy'),'existing rows are legacy';
 ASSERT (SELECT count(DISTINCT authority_inserted_at) FROM public.paperworld_autonomous_missions_v5)=1,'one installation time';
 ASSERT (SELECT authority_inserted_at FROM public.paperworld_autonomous_missions_v5 LIMIT 1) BETWEEN
  (SELECT installed_at FROM public.paperworld_authority_cutover_v1) AND clock_timestamp(),'the installation time';
 ASSERT (SELECT public.paperworld_v5_authority_cutover_state())='{"active":false,"cutoverAt":null}'::jsonb,'state: inactive';
END $$;

-- 1. Installed but inactive: writers work exactly as before (a contract-less row is still accepted, as legacy), and
--    forged trusted values are replaced by the database.
DO $$ BEGIN
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000001','pokemon',a18.legacy_policy()),'^ok:rows=1$','legacy insert before activation');
 ASSERT a18.era('a8000000-0000-4000-8000-000000000001')='legacy';
 ASSERT (SELECT authority_inserted_at>now()-interval '1 minute' AND created_at='2000-01-01' FROM public.paperworld_autonomous_missions_v5
  WHERE id='a8000000-0000-4000-8000-000000000001'),'the forged insertion time is replaced (created_at is not trusted)';
 -- an attempt to claim the contract era without a contract is just as ignored
 PERFORM a17.refuses(replace(a18.ins('a8000000-0000-4000-8000-000000000002','pokemon',a18.legacy_policy()),$x$'legacy','2000-01-01'$x$,
  $x$'contract','2999-01-01'$x$),'^ok:rows=1$','forged era');
 ASSERT a18.era('a8000000-0000-4000-8000-000000000002')='legacy','the era is the database decision';
END $$;

-- 2. Private contracts (Studio, Wellbeing): drafts and reminders carry a non-executable contract, never an exemption.
DO $$
DECLARE s uuid:='a8000000-0000-4000-8000-000000000010'; w uuid:='a8000000-0000-4000-8000-000000000011'; c jsonb;
BEGIN
 c:=a18.private('studio',s);
 ASSERT c->>'director'='studio-director' AND c->'repository'='null'::jsonb AND c->'writes'='false'::jsonb
  AND c->'capabilities'='[]'::jsonb AND c#>>'{boundaries,maxFiles}'='0' AND c#>>'{boundaries,merge}'='never','private shape';
 PERFORM a17.refuses(a18.ins(s,'studio',a18.legacy_policy()||jsonb_build_object('contract',c)),'^ok:rows=1$','studio draft');
 PERFORM a17.refuses(a18.ins(w,'wellbeing',a18.legacy_policy()||jsonb_build_object('contract',a18.private('wellbeing',w))),'^ok:rows=1$','wellbeing draft');
 ASSERT a18.era(s)='legacy','installed, not active: era legacy even with a contract';
 -- never executable: not attested, never queued, never planned, no engine; cancelling works
 PERFORM a17.refuses(format('select public.paperworld_execution_contract_attest_v2(%L,%L)',s,'11111111-1111-4111-8111-111111111111'),
  'execution_contract_unverified:not_executable','private: never attested');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='queued' where id=%L$q$,s),'execution_contract_denied','private: never queued');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set engine='v1',spec='{"maxFiles":1,"allowedPaths":["a/"]}' where id=%L$q$,s),
  'execution_contract_denied','private: no engine');
 PERFORM a17.refuses(format('select public.paperworld_v5_plan_task(%L,a17.spec())',s),'^ok:false$|execution_contract','private: never planned');
 -- a private contract is never valid for a coding project, another Director's project, a write, a capability or a file
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000012','pokemon',a18.legacy_policy()||jsonb_build_object('contract',
  jsonb_set(a18.private('studio','a8000000-0000-4000-8000-000000000012'),'{project}','"pokemon"'))),'execution_contract_invalid','private on pokemon');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000013','wellbeing',a18.legacy_policy()||jsonb_build_object('contract',
  a18.private('studio','a8000000-0000-4000-8000-000000000013'))),'execution_contract_invalid','studio contract on wellbeing');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000014','studio',a18.legacy_policy()||jsonb_build_object('contract',
  jsonb_set(a18.private('studio','a8000000-0000-4000-8000-000000000014'),'{writes}','true'))),'execution_contract_invalid','private writes');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000015','studio',a18.legacy_policy()||jsonb_build_object('contract',
  jsonb_set(a18.private('studio','a8000000-0000-4000-8000-000000000015'),'{capabilities}','["draft_lyrics"]'))),'execution_contract_invalid','private capability');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000016','studio',a18.legacy_policy()||jsonb_build_object('contract',
  jsonb_set(a18.private('studio','a8000000-0000-4000-8000-000000000016'),'{boundaries,maxFiles}','1'))),'execution_contract_invalid','private files');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000017','studio',a18.legacy_policy()||jsonb_build_object('contract',
  a18.private('studio','a8000000-0000-4000-8000-000000000099'))),'execution_contract_mission','private: another mission');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000018','studio',a18.legacy_policy()||jsonb_build_object('contract',
  a18.private('studio','a8000000-0000-4000-8000-000000000018')),'queued'),'execution_contract_denied','private: inserted executable');
 ASSERT public.paperworld_v1_private_contract('11111111-1111-4111-8111-111111111111','pokemon',s,'owner_draft',jsonb_build_object('missionId',s::text)) IS NULL,
  'no private contract for a coding project';
 ASSERT public.paperworld_v1_private_contract('11111111-1111-4111-8111-111111111111','studio',s,'owner_message',jsonb_build_object('requestId',s::text)) IS NULL,
  'private bases: owner_draft and routine only';
END $$;
-- the routine writer: a Wellbeing reminder carries a private routine contract; coding routines keep the A1.6 contract
DO $$
DECLARE r uuid:='a8000000-0000-4000-8000-000000000020'; slot timestamptz; m uuid; c jsonb;
BEGIN
 slot:=pg_temp.routine(r,'wellbeing','A synthetic weekly reminder');
 m:=public.paperworld_v1_stage_routine_draft(r,slot);
 SELECT policy->'contract' INTO c FROM public.paperworld_autonomous_missions_v5 WHERE id=m;
 ASSERT c->>'director'='wellbeing-director' AND c#>>'{provenance,basis}'='routine' AND c#>>'{provenance,ref,routineId}'=r::text
  AND c#>>'{provenance,ref,scheduledAt}'=to_jsonb(slot)#>>'{}' AND c->'writes'='false'::jsonb,'private routine contract';
 ASSERT (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE id=m)='draft','a reminder stays a draft';
END $$;

-- 3. Bypass attempts on the switch: no API role can read or change it, call the activation or the prerequisite check;
--    the owner cannot change or delete the row directly either (only the two functions can).
-- test helpers only: the API roles may call the a17 refusal helpers (never the objects under test)
GRANT USAGE ON SCHEMA a17 TO service_role,authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA a17 TO service_role,authenticated;
SET ROLE service_role;
DO $$ BEGIN
 PERFORM a17.refuses('update public.paperworld_authority_cutover_v1 set cutover_at=now()','permission denied','service_role update');
 PERFORM a17.refuses('select cutover_at::text from public.paperworld_authority_cutover_v1','permission denied','service_role read');
 PERFORM a17.refuses('select public.paperworld_authority_cutover_activate_v1()::text','permission denied','service_role activate');
 PERFORM a17.refuses('select public.paperworld_authority_cutover_deactivate_v1()::text','permission denied','service_role deactivate');
 PERFORM a17.refuses('insert into public.paperworld_authority_cutover_events_v1(action) values(''activated'')','permission denied','service_role event');
 PERFORM a17.refuses('select public.paperworld_v5_authority_cutover_state()::text','^ok:','service_role reads the state');
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 PERFORM a17.refuses('select public.paperworld_v5_authority_cutover_state()::text','permission denied','browser: no state');
 PERFORM a17.refuses('select count(*)::text from public.paperworld_authority_legacy_open_v1','permission denied','browser: no view');
END $$;
RESET ROLE;
DO $$ BEGIN
 PERFORM a17.refuses('update public.paperworld_authority_cutover_v1 set cutover_at=now()-interval ''1 year''','authority_cutover_settings_protected','direct backdated activation');
 PERFORM a17.refuses('delete from public.paperworld_authority_cutover_v1','authority_cutover_settings_protected','delete the switch');
 PERFORM a17.refuses('update public.paperworld_authority_cutover_v1 set installed_at=now()','authority_cutover_settings_protected','installation time');
 ASSERT (SELECT cutover_at FROM public.paperworld_authority_cutover_v1) IS NULL,'still inactive';
 -- a disabled guard (the default was dropped) refuses every insert instead of writing an unclassified row
 BEGIN
  ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER paperworld_authority_cutover_v1;
  PERFORM a17.refuses($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
   values('a8000000-0000-4000-8000-000000000030','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
   'pokemon','No guard','draft',a18.legacy_policy())$q$,'null value in column "authority_','no guard, no row');
  ASSERT 'trigger:paperworld_authority_cutover_v1' = ANY(public.paperworld_authority_cutover_prerequisites_v1()),'prerequisite: guard enabled';
  PERFORM a17.refuses('select public.paperworld_authority_cutover_activate_v1()::text','authority_cutover_prerequisites:trigger:paperworld_authority_cutover_v1',
   'no activation without the guard');
  RAISE EXCEPTION 'a18_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'a18_undo' THEN RAISE; END IF;
 END;
 -- a missing settings row refuses every insert (fail closed)
 BEGIN
  ALTER TABLE public.paperworld_authority_cutover_v1 DISABLE TRIGGER paperworld_authority_cutover_settings_v1;
  DELETE FROM public.paperworld_authority_cutover_v1;
  PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000031','pokemon',a18.legacy_policy()),'authority_cutover_unavailable','no switch: refused');
  PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000032','studio',a18.legacy_policy()||jsonb_build_object('contract',
   a18.private('studio','a8000000-0000-4000-8000-000000000032'))),'authority_cutover_unavailable','no switch: even with a contract');
  PERFORM a17.refuses('select public.paperworld_v5_authority_cutover_state()::text','authority_cutover_unavailable','no switch: state fails');
  RAISE EXCEPTION 'a18_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'a18_undo' THEN RAISE; END IF;
 END;
 ASSERT (SELECT count(*) FROM public.paperworld_authority_cutover_v1)=1,'restored';
END $$;
-- the v2 rollback (freeze) is a missing prerequisite too
DO $$ BEGIN
 BEGIN
  CREATE TRIGGER paperworld_execution_authority_v2_frozen BEFORE UPDATE ON public.paperworld_autonomous_missions_v5
   FOR EACH ROW EXECUTE FUNCTION public.paperworld_authority_cutover_guard_v1();
  ASSERT 'v2_guard_frozen' = ANY(public.paperworld_authority_cutover_prerequisites_v1()),'frozen v2 guard';
  RAISE EXCEPTION 'a18_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'a18_undo' THEN RAISE; END IF;
 END;
END $$;

-- 4. Monitoring: the view counts exactly the open legacy rows (no contract, not finished), per project and status.
DO $$ BEGIN
 ASSERT (SELECT coalesce(sum(missions),0) FROM public.paperworld_authority_legacy_open_v1)=(SELECT count(*) FROM public.paperworld_autonomous_missions_v5
  WHERE NOT (policy ? 'contract') AND status NOT IN ('completed','failed','cancelled')),'legacy-open count';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_authority_legacy_open_v1 WHERE project_id IN ('studio','wellbeing') AND status='draft'
  AND missions>(SELECT count(*) FROM public.paperworld_autonomous_missions_v5 m WHERE m.project_id=paperworld_authority_legacy_open_v1.project_id
   AND NOT (m.policy ? 'contract') AND m.status='draft')),'private-contract rows are not legacy';
 ASSERT EXISTS(SELECT 1 FROM pg_views WHERE viewname='paperworld_authority_legacy_open_v1' AND definition ILIKE '%authority_era%'),'reads the trusted era';
END $$;

-- 5. Activation (owner only). Idempotent: a second call returns the same moment; the event is recorded once.
CREATE TABLE public.a18_cut AS SELECT public.paperworld_authority_cutover_activate_v1() AS at;
DO $$ BEGIN
 ASSERT (SELECT at FROM public.a18_cut) IS NOT NULL AND (SELECT at FROM public.a18_cut)=(SELECT cutover_at FROM public.paperworld_authority_cutover_v1);
 ASSERT public.paperworld_authority_cutover_activate_v1()=(SELECT at FROM public.a18_cut),'idempotent';
 ASSERT (SELECT count(*) FROM public.paperworld_authority_cutover_events_v1 WHERE action='activated')=1,'one event';
 ASSERT (SELECT public.paperworld_v5_authority_cutover_state()->'active')='true'::jsonb,'state: active';
 PERFORM a17.refuses('update public.paperworld_authority_cutover_events_v1 set at=now()','authority_cutover_events_append_only','history is append-only');
 PERFORM a17.refuses('delete from public.paperworld_authority_cutover_events_v1','authority_cutover_events_append_only','history is append-only');
END $$;

-- 6. After the cut-over: every new row needs a contract; forged eras, timestamps and lineage do not help.
DO $$
DECLARE legacy uuid:='a8000000-0000-4000-8000-000000000001'; s uuid:='a8000000-0000-4000-8000-000000000040'; slot timestamptz; m uuid;
BEGIN
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000041','pokemon',a18.legacy_policy()),'authority_contract_required','no contract');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000042','studio',a18.legacy_policy()),'authority_contract_required','studio without contract');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000043','pokemon',a18.legacy_policy()||'{"contract":null}'),'authority_contract_required','null contract');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000044','pokemon',a18.legacy_policy()||'{"contract":"v2"}'),'authority_contract_required','string contract');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000045','pokemon',a18.legacy_policy()||'{"contract":{}}'),'execution_contract_invalid','empty contract');
 -- no new legacy descendants: a retry or redo of a legacy row (with or without the parent's shape) is refused
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000046','pokemon',a18.legacy_policy()||jsonb_build_object('retryOf',legacy,'retryDepth',1,
  'retryReason','merge_conflict')),'authority_contract_required','legacy retry');
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000047','pokemon',a18.legacy_policy()||jsonb_build_object('redoOf',legacy)),
  'authority_contract_required','legacy redo');
 -- a legacy row cannot be given a contract later (immutable), nor its era or insertion time rewritten
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=policy||jsonb_build_object('contract',a18.private('studio',id)) where id=%L$q$,legacy),
  'execution_contract_immutable','contract added later');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set authority_era='contract' where id=%L$q$,legacy),'authority_cutover_immutable','era');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set authority_inserted_at='2000-01-01' where id=%L$q$,legacy),'authority_cutover_immutable','time');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set created_at='2000-01-01' where id=%L$q$,legacy),'^ok:rows=1$','created_at may change');
 ASSERT a18.era(legacy)='legacy';
 -- existing legacy missions keep working under the A0 rules (here: cancelled by the owner)
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='cancelled' where id=%L$q$,legacy),'^ok:rows=1$','legacy row still updatable');
 -- contract rows: accepted, era contract, trusted time after the cut-over (forged values replaced)
 PERFORM a17.refuses(a18.ins(s,'studio',a18.legacy_policy()||jsonb_build_object('contract',a18.private('studio',s))),'^ok:rows=1$','private draft after');
 ASSERT a18.era(s)='contract';
 ASSERT (SELECT authority_inserted_at>(SELECT at FROM public.a18_cut) FROM public.paperworld_autonomous_missions_v5 WHERE id=s),'inserted after the cut-over';
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set authority_era='legacy' where id=%L$q$,s),'authority_cutover_immutable','era back');
 PERFORM a17.refuses(format('select a17.ci_row(%L)::text','9101'),'^ok:','a CI initiative (contract) after the cut-over');
 -- writers: a coding routine (A1.6 contract) and a Wellbeing reminder (private contract) still write after the cut-over
 slot:=pg_temp.routine('a8000000-0000-4000-8000-000000000048','wellbeing','A synthetic reminder after the cut-over');
 m:=public.paperworld_v1_stage_routine_draft('a8000000-0000-4000-8000-000000000048',slot);
 ASSERT a18.era(m)='contract','reminder after the cut-over';
 slot:=pg_temp.routine('a8000000-0000-4000-8000-000000000049','pokemon','Synthetic weekly cleanup after the cut-over');
 m:=public.paperworld_v1_stage_routine_draft('a8000000-0000-4000-8000-000000000049',slot);
 ASSERT a18.era(m)='contract' AND (SELECT policy ? 'contract' FROM public.paperworld_autonomous_missions_v5 WHERE id=m),'coding routine after the cut-over';
 -- the contract-era row can never lose its contract (second wall behind the v2 guard)
 BEGIN
  ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER paperworld_execution_authority_v2;
  PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=policy-'contract' where id=%L$q$,s),
   'authority_contract_required','contract dropped while the v2 guard is off');
  RAISE EXCEPTION 'a18_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'a18_undo' THEN RAISE; END IF;
 END;
END $$;

-- 7. Deactivation: legacy rows can be written again (as legacy); rows written while active keep their era.
DO $$ BEGIN
 ASSERT public.paperworld_authority_cutover_deactivate_v1() IS NULL;
 ASSERT public.paperworld_authority_cutover_deactivate_v1() IS NULL,'idempotent';
 ASSERT (SELECT array_agg(action ORDER BY id) FROM public.paperworld_authority_cutover_events_v1)=array['activated','deactivated'],'history';
 PERFORM a17.refuses(a18.ins('a8000000-0000-4000-8000-000000000050','pokemon',a18.legacy_policy()),'^ok:rows=1$','legacy after deactivation');
 ASSERT a18.era('a8000000-0000-4000-8000-000000000050')='legacy';
 ASSERT a18.era('a8000000-0000-4000-8000-000000000040')='contract','kept';
 -- a later activation is a new moment (never the old one)
 ASSERT public.paperworld_authority_cutover_activate_v1()>(SELECT at FROM public.a18_cut),'a new activation time';
 ASSERT public.paperworld_authority_cutover_deactivate_v1() IS NULL;
END $$;

-- 8. Rollback (uninstall), twice: the guard and functions are gone, the A1.6 routine writer is back byte for byte, the
--    trusted columns stay (with defaults again), and legacy writers keep working; then re-install for the JS test.
\ir ../../sql/paperworld_authority_cutover_v1_rollback.sql
\ir ../../sql/paperworld_authority_cutover_v1_rollback.sql
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_authority_cutover_v1'),'guard removed';
 ASSERT (SELECT md5(prosrc) FROM pg_proc WHERE proname='paperworld_v1_stage_routine_draft')=(SELECT writer FROM public.a18_before),'A1.6 writer, byte for byte';
 ASSERT to_regprocedure('public.paperworld_v1_private_contract(uuid,text,uuid,text,jsonb)') IS NULL,'builder removed';
 ASSERT to_regclass('public.paperworld_authority_legacy_open_v1') IS NULL AND to_regprocedure('public.paperworld_v5_authority_cutover_state()') IS NULL;
 ASSERT (SELECT count(*) FROM information_schema.columns WHERE table_name='paperworld_autonomous_missions_v5'
  AND column_name IN ('authority_inserted_at','authority_era') AND column_default IS NOT NULL)=2,'defaults restored';
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES('a8000000-0000-4000-8000-000000000060','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','After uninstall','draft',a18.legacy_policy());
 ASSERT a18.era('a8000000-0000-4000-8000-000000000060')='legacy';
 -- private-contract rows written under A1.8 stay guarded by the v2 guard (never executable)
 PERFORM a17.refuses($q$update public.paperworld_autonomous_missions_v5 set status='queued' where id='a8000000-0000-4000-8000-000000000040'$q$,
  'execution_contract_denied','still never executable');
 ASSERT (SELECT count(*) FROM public.paperworld_authority_cutover_events_v1)>=4,'history kept';
END $$;
\ir ../../sql/paperworld_authority_cutover_v1.sql
DO $$ BEGIN
 ASSERT (SELECT cutover_at FROM public.paperworld_authority_cutover_v1) IS NULL,'re-installed inactive';
 ASSERT public.paperworld_authority_cutover_prerequisites_v1()='{}';
 ASSERT a18.era('a8000000-0000-4000-8000-000000000040')='contract' AND a18.era('a8000000-0000-4000-8000-000000000060')='legacy','eras kept';
END $$;
DROP TABLE public.a18_before; DROP TABLE public.a18_cut;
\echo 'A1.8 authority cut-over: all SQL assertions passed'
