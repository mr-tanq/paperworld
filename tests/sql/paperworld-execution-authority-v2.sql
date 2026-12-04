-- Synthetic PostgreSQL test for Shared Autonomy A1.3:
--   sql/paperworld_capability_registry_v1.sql and sql/paperworld_execution_authority_v2.sql
-- NEVER run against a real Supabase project. Synthetic ids only.
-- Afterwards tests/integration/authority-contract-postgres.cjs runs on the same database (JS ↔ SQL parity).
\set ON_ERROR_STOP on
\ir fixtures/routine-loop-fixture.sql
\ir ../../sql/paperworld_routine_loop_release_v1.sql
-- A minimal synthetic findings table (owner-scoped ids are all the guard reads).
CREATE TABLE IF NOT EXISTS public.paperworld_luna_findings_v1(id uuid PRIMARY KEY, owner_id uuid NOT NULL);
GRANT SELECT,INSERT,UPDATE ON public.paperworld_autonomous_missions_v5 TO service_role;
-- service_role gets NO grant on the registry, routines or findings: the guard must not depend on the writer's grants.

-- A0 first, then the registry and the v2 guard. Every file is re-runnable.
\ir ../../sql/paperworld_execution_authority_v1.sql
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_execution_authority_v2.sql
\ir ../../sql/paperworld_execution_authority_v2.sql
\ir ../../sql/paperworld_execution_authority_v1.sql

INSERT INTO public.paperworld_routines_v1(id,owner_id,thread_id,project_id,goal,enabled,day_of_week,local_hour,local_minute)
VALUES('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','listening','Synthetic routine',true,1,9,0);
INSERT INTO public.paperworld_luna_findings_v1 VALUES('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111');

-- Helpers (test only).
CREATE FUNCTION pg_temp.contract(p_id uuid,p_patch jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('v',2,'registry',2,'director','listening-director','project','listening',
  'repository','mr-tanq/concerts','mode','code_change','writes',true,
  'capabilities','["plan","read_repo","write_branch","run_tests","draft_pr"]'::jsonb,
  'subject',jsonb_build_object('owner','11111111-1111-4111-8111-111111111111','mission',p_id),
  'provenance',jsonb_build_object('basis','owner_message','ref',jsonb_build_object('requestId',p_id)),
  'protectedPaths','[".github/"]'::jsonb,
  'boundaries','{"maxFiles":10,"merge":"owner_switch","deploy":"never","additionalSpendUsd":0}'::jsonb)||p_patch $$;
CREATE FUNCTION pg_temp.v1(c jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('v',1,'mode',c->'mode','writes',c->'writes','basis',c#>>'{provenance,basis}',
  'protectedPaths',c->'protectedPaths')||CASE WHEN c#>>'{boundaries,merge}'='never' THEN '{"noMerge":true}'::jsonb ELSE '{}' END
  ||CASE WHEN c ? 'finding' THEN jsonb_build_object('finding',c->'finding') ELSE '{}' END $$;
CREATE FUNCTION pg_temp.ins(p_id uuid,p_policy jsonb,p_project text DEFAULT 'listening',
 p_owner uuid DEFAULT '11111111-1111-4111-8111-111111111111') RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES(p_id,p_owner,CASE WHEN p_owner='22222222-2222-4222-8222-222222222222' THEN 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid
  ELSE 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid END,p_project,'Synthetic goal','draft',p_policy) $$;
-- Run a statement and require the exact error (or success with NULL).
CREATE FUNCTION pg_temp.expect(p_sql text,p_error text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
 BEGIN EXECUTE p_sql; got:=NULL;
 EXCEPTION WHEN OTHERS THEN got:=SQLERRM; END;
 IF got IS DISTINCT FROM p_error THEN RAISE EXCEPTION 'FAIL %: expected %, got %',p_label,coalesce(p_error,'success'),coalesce(got,'success'); END IF;
END $$;
CREATE FUNCTION pg_temp.reason(c jsonb,p_project text DEFAULT 'listening') RETURNS text LANGUAGE sql AS $$
 SELECT public.paperworld_execution_contract_check_v2(c,'11111111-1111-4111-8111-111111111111',p_project) $$;

DO $$
DECLARE
 O constant uuid:='11111111-1111-4111-8111-111111111111';
 M1 constant uuid:='a1000000-0000-4000-8000-000000000001';
 c jsonb; ro jsonb; n integer;
BEGIN
 -- ── Registry: seeded from the JS registry (parity is also checked offline), readable, never writable via the API
 SELECT count(*) INTO n FROM public.paperworld_capabilities_v1; ASSERT n=29,'capabilities seeded: '||n;
 SELECT count(*) INTO n FROM public.paperworld_directors_v1; ASSERT n=6,'directors seeded';
 ASSERT (SELECT version FROM public.paperworld_capability_registry_meta_v1)=2,'registry version';
 ASSERT (SELECT array_agg(capability_id ORDER BY capability_id) FROM public.paperworld_director_capabilities_v1
  WHERE director_id='shop-director') IS NULL,'James holds nothing';
 PERFORM pg_temp.expect($q$INSERT INTO public.paperworld_director_capabilities_v1 VALUES('listening-director','merge')$q$,
  'registry_director_restricted','restricted never registered');
 PERFORM pg_temp.expect($q$INSERT INTO public.paperworld_director_capabilities_v1 VALUES('studio-director','write_branch')$q$,
  'registry_unbounded_write','no write without an engine project');
 PERFORM pg_temp.expect($q$INSERT INTO public.paperworld_capabilities_v1 VALUES('deploy2','implemented','restricted',false,null)$q$,
  'new row for relation "paperworld_capabilities_v1" violates check constraint "paperworld_capabilities_v1_check"','restricted never implemented');

 -- ── Valid contracts are accepted: write (owner message), read-only diagnostics, Joey's routed hand-off
 c:=pg_temp.contract(M1);
 ASSERT pg_temp.reason(c) IS NULL,'base contract valid';
 PERFORM pg_temp.ins(M1,jsonb_build_object('authority',pg_temp.v1(c),'contract',c));
 ro:=pg_temp.contract('a1000000-0000-4000-8000-000000000002','{"mode":"read_only","writes":false,"protectedPaths":[],
  "capabilities":["read_repo","diagnostics.data_health.read_report","diagnostics.data_health.run"]}');
 PERFORM pg_temp.ins('a1000000-0000-4000-8000-000000000002',jsonb_build_object('authority',pg_temp.v1(ro),'contract',ro,
  'executionMode','read_only'));
 c:=pg_temp.contract('a1000000-0000-4000-8000-000000000003','{"director":"pokemon-director","project":"pokemon",
  "repository":"mr-tanq/pokemon-echoes","provenance":{"basis":"director_route","ref":{"requestId":"a1000000-0000-4000-8000-000000000003"}}}');
 PERFORM pg_temp.ins('a1000000-0000-4000-8000-000000000003',jsonb_build_object('authority',pg_temp.v1(c),'contract',c),'pokemon');
 -- rows without a contract (all rows today) are untouched
 PERFORM pg_temp.ins('a1000000-0000-4000-8000-000000000004','{"authority":{"v":1,"mode":"code_change","writes":true,
  "basis":"owner_message","protectedPaths":[]}}');
 PERFORM pg_temp.ins('a1000000-0000-4000-8000-000000000005','{"source":"routine"}');
 UPDATE public.paperworld_autonomous_missions_v5 SET status='planned' WHERE id='a1000000-0000-4000-8000-000000000005';

 -- ── Validator: every widening, tampering and malformed field is refused with its reason
 c:=pg_temp.contract(M1);
 ASSERT pg_temp.reason(NULL) = 'contract_not_object';
 ASSERT pg_temp.reason('[]') = 'contract_not_object';
 ASSERT pg_temp.reason(c||'{"autoMerge":true}') = 'contract_fields';
 ASSERT pg_temp.reason(c-'subject') = 'contract_fields';
 ASSERT pg_temp.reason(c||'{"v":1}') = 'contract_version';
 ASSERT pg_temp.reason(c||'{"v":"2"}') = 'contract_version';
 ASSERT pg_temp.reason(c||'{"registry":1}') = 'contract_registry_version';
 ASSERT pg_temp.reason(c||'{"director":"matt"}') = 'director_unknown';
 ASSERT pg_temp.reason(c||'{"director":"studio-director"}') = 'director_without_project';
 ASSERT pg_temp.reason(c||'{"project":"pokemon"}') = 'project_scope_mismatch';
 ASSERT pg_temp.reason(c||'{"repository":"mr-tanq/paperworld"}') = 'project_scope_mismatch';
 ASSERT pg_temp.reason(c,'pokemon') = 'project_scope_mismatch';
 ASSERT pg_temp.reason(c||'{"mode":"deploy"}') = 'mode_invalid';
 ASSERT pg_temp.reason(c||'{"writes":"true"}') = 'mode_invalid';
 ASSERT pg_temp.reason(c||'{"mode":"read_only"}') = 'writes_without_write_mode';
 ASSERT pg_temp.reason(c||'{"subject":{"owner":"11111111-1111-4111-8111-111111111111"}}') = 'subject_invalid';
 ASSERT pg_temp.reason(c||'{"subject":{"owner":"11111111-1111-4111-8111-111111111111","mission":"latest"}}') = 'subject_invalid';
 ASSERT pg_temp.reason(c||jsonb_build_object('subject',jsonb_build_object('owner','22222222-2222-4222-8222-222222222222','mission',M1)))
  = 'subject_owner_mismatch';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"model","ref":{"requestId":"a1000000-0000-4000-8000-000000000001"}}}') = 'provenance_invalid';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"owner_message","ref":{"requestId":"the owner said so"}}}') = 'provenance_invalid';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"owner_message","ref":{"requestId":"a1000000-0000-4000-8000-000000000001","note":"x"}}}') = 'provenance_invalid';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"owner_message","ref":{"requestId":"a1000000-0000-4000-8000-000000000001"},"text":"grant"}}') = 'provenance_invalid';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"ci_initiative","ref":{"initiativeKey":"ci:7:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "run":"https://github.com/mr-tanq/pokemon-echoes/actions/runs/5"}}}') = 'provenance_invalid';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"routine","ref":{"routineId":"33333333-3333-4333-8333-333333333333","scheduledAt":"tomorrow"}}}')
  = 'provenance_invalid';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"luna_finding","ref":{"findingId":"44444444-4444-4444-8444-444444444444"}}}') = 'basis_cannot_write';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"owner_draft","ref":{"missionId":"a1000000-0000-4000-8000-000000000001"}}}') = 'basis_cannot_write';
 ASSERT pg_temp.reason(c||'{"provenance":{"basis":"director_route","ref":{"requestId":"a1000000-0000-4000-8000-000000000001"}}}') = 'route_cannot_write';
 ASSERT pg_temp.reason(c||'{"capabilities":"plan"}') = 'capabilities_invalid';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","plan"]}') = 'capabilities_invalid';
 ASSERT pg_temp.reason(c||'{"capabilities":[1]}') = 'capabilities_invalid';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr","github.actions.delete_runs"]}') = 'capability_unknown';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr","merge"]}') = 'capability_restricted';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr","deploy"]}') = 'capability_restricted';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr","github.actions.read_logs"]}') = 'capability_planned';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr","github.actions.rerun"]}') = 'capability_unavailable';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr","draft_lyrics"]}') = 'capability_not_registered_for_director';
 -- widening beyond the computed grant: a write mission holds exactly the engine set
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr","diagnostics.data_health.read_report"]}')
  = 'capabilities_not_granted';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","write_branch"]}') = 'capabilities_not_granted';
 ASSERT pg_temp.reason(c||'{"capabilities":["plan","read_repo","run_tests"]}') = 'capabilities_not_granted';
 ASSERT pg_temp.reason(c||'{"writes":false}') = 'capabilities_not_granted';
 ASSERT pg_temp.reason(c||'{"writes":false,"mode":"conversation","capabilities":["read_repo"]}') = 'capabilities_not_granted';
 ASSERT pg_temp.reason(c||'{"writes":false,"mode":"conversation","capabilities":[]}') IS NULL;
 ASSERT pg_temp.reason(ro||'{"capabilities":["read_repo","run_tests"]}') = 'capabilities_not_granted';
 ASSERT pg_temp.reason(ro||'{"capabilities":["read_repo","plan"]}') = 'capabilities_not_granted';
 ASSERT pg_temp.reason(ro||'{"capabilities":["diagnostics.data_health.read_report"]}') = 'capabilities_not_granted';
 -- retrieval and trigger are separate
 ASSERT pg_temp.reason(c||'{"writes":false,"mode":"conversation",
  "capabilities":["diagnostics.data_health.read_report","diagnostics.data_health.run"]}') = 'trigger_outside_read_only';
 ASSERT pg_temp.reason(ro||'{"capabilities":["read_repo","diagnostics.data_health.run"]}') = 'trigger_without_retrieval';
 ASSERT pg_temp.reason(ro||'{"provenance":{"basis":"luna_finding","ref":{"findingId":"44444444-4444-4444-8444-444444444444"}}}')
  = 'trigger_without_owner_basis';
 ASSERT pg_temp.reason(ro||'{"provenance":{"basis":"luna_finding","ref":{"findingId":"44444444-4444-4444-8444-444444444444"}},
  "capabilities":["read_repo","diagnostics.data_health.read_report"]}') IS NULL;
 -- protected paths and boundaries
 ASSERT pg_temp.reason(c||'{"protectedPaths":["../secrets"]}') = 'protected_paths_invalid';
 ASSERT pg_temp.reason(c||'{"protectedPaths":["/etc/passwd"]}') = 'protected_paths_invalid';
 ASSERT pg_temp.reason(c||'{"protectedPaths":[".github/",".github/"]}') = 'protected_paths_invalid';
 ASSERT pg_temp.reason(c||jsonb_build_object('protectedPaths',(SELECT jsonb_agg('js/f'||i||'.js') FROM generate_series(1,17) i)))
  = 'protected_paths_invalid';
 ASSERT pg_temp.reason(jsonb_set(c,'{boundaries,merge}','"auto"')) = 'boundaries_invalid';
 ASSERT pg_temp.reason(jsonb_set(c,'{boundaries,deploy}','"after_merge"')) = 'boundaries_invalid';
 ASSERT pg_temp.reason(jsonb_set(c,'{boundaries,additionalSpendUsd}','5')) = 'boundaries_invalid';
 ASSERT pg_temp.reason(jsonb_set(c,'{boundaries,maxFiles}','11')) = 'boundaries_invalid';
 ASSERT pg_temp.reason(jsonb_set(c,'{boundaries,maxFiles}','0')) = 'boundaries_invalid';
 ASSERT pg_temp.reason(jsonb_set(c,'{boundaries,maxFiles}','2.5')) = 'boundaries_invalid';
 ASSERT pg_temp.reason(jsonb_set(c,'{boundaries,secrets}','"read"')) = 'boundaries_invalid';
 ASSERT pg_temp.reason(c||'{"finding":{"problem":"x","diagnosis":"unverified"}}') = 'finding_invalid';
 ASSERT pg_temp.reason(c||'{"mode":"maintenance","finding":{"problem":"x","diagnosis":"verified"}}') = 'finding_invalid';
 ASSERT pg_temp.reason(c||'{"mode":"maintenance","finding":{"problem":"x","diagnosis":"unverified"}}') IS NULL;
END $$;

-- ── Trigger: binding, v1/v2 consistency, immutability, inheritance, engine boundaries
DO $$
DECLARE
 O constant uuid:='11111111-1111-4111-8111-111111111111';
 c jsonb; r jsonb;
BEGIN
 -- owner and mission binding on the original row
 c:=pg_temp.contract('b1000000-0000-4000-8000-000000000001');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000001',%L,'listening','22222222-2222-4222-8222-222222222222')$q$,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c)),'execution_contract_invalid:subject_owner_mismatch','another owner');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000002',%L)$q$,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c)),'execution_contract_mission','moved to another mission');
 c:=pg_temp.contract('b1000000-0000-4000-8000-000000000003')||
  '{"provenance":{"basis":"owner_message","ref":{"requestId":"b1000000-0000-4000-8000-000000000009"}}}';
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000003',%L)$q$,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c)),'execution_contract_provenance','request id is not the mission');
 c:=pg_temp.contract('b1000000-0000-4000-8000-000000000004');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000004',%L,'pokemon')$q$,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c)),'execution_contract_invalid:project_scope_mismatch','row of another project');
 -- v1/v2 consistency
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000004',%L)$q$,
  jsonb_build_object('contract',c)),'execution_contract_v1_mismatch','v1 missing');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000004',%L)$q$,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"protectedPaths":[]}','contract',c)),'execution_contract_v1_mismatch','v1 paths differ');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000004',%L)$q$,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"noMerge":true}','contract',c)),'execution_contract_v1_mismatch','v1 noMerge differs');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000004',%L)$q$,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"mode":"maintenance"}','contract',c)),'execution_contract_v1_mismatch','v1 mode differs');
 -- A0 runs first and keeps all its checks: a malformed v1 decision is refused by A0 itself
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000004',%L)$q$,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"noMerge":false}','contract',c)),'execution_authority_invalid','A0 first');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000004',jsonb_build_object('authority',pg_temp.v1(c),'contract',c));

 -- immutability: never changed, removed or added later; A0's own immutability still holds
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET policy=jsonb_set(policy,'{contract,boundaries,merge}','"never"')
  WHERE id='b1000000-0000-4000-8000-000000000004'$q$,'execution_contract_immutable','contract changed');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET policy=policy-'contract'
  WHERE id='b1000000-0000-4000-8000-000000000004'$q$,'execution_contract_immutable','contract removed');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET policy=policy-'authority'
  WHERE id='b1000000-0000-4000-8000-000000000004'$q$,'execution_authority_immutable','A0 immutability');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET policy=policy||jsonb_build_object('contract',
  (SELECT policy->'contract' FROM public.paperworld_autonomous_missions_v5 WHERE id='b1000000-0000-4000-8000-000000000004'))
  WHERE id='a1000000-0000-4000-8000-000000000004'$q$,'execution_contract_immutable','contract added later');
 UPDATE public.paperworld_autonomous_missions_v5 SET status='queued',policy=policy||'{"maxAiCalls":1}'
  WHERE id='b1000000-0000-4000-8000-000000000004';

 -- exact inheritance on retry and redo
 r:=(SELECT policy FROM public.paperworld_autonomous_missions_v5 WHERE id='b1000000-0000-4000-8000-000000000004');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000005',r||'{"retryOf":"b1000000-0000-4000-8000-000000000004","retryDepth":1}');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000006',(r-'maxAiCalls')||'{"redoOf":"b1000000-0000-4000-8000-000000000004"}');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000007',r||'{"retryOf":"b1000000-0000-4000-8000-000000000005","retryDepth":2}');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L)$q$,
  jsonb_set(r,'{contract,boundaries,merge}','"never"')||'{"retryOf":"b1000000-0000-4000-8000-000000000004"}'),
  'execution_contract_inheritance','retry changes the contract');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L)$q$,
  (r-'contract')||'{"retryOf":"b1000000-0000-4000-8000-000000000004"}'),'execution_contract_inheritance','retry drops the contract');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L)$q$,
  jsonb_build_object('authority',r->'authority','contract',r->'contract','redoOf','a1000000-0000-4000-8000-000000000004')),
  'execution_contract_inheritance','redo adds a contract to a parent without one');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L,'listening','22222222-2222-4222-8222-222222222222')$q$,
  r||'{"retryOf":"b1000000-0000-4000-8000-000000000004"}'),'execution_contract_inheritance','retry under another owner');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L)$q$,
  r||'{"retryOf":"b1000000-0000-4000-8000-0000000000ff"}'),'execution_contract_inheritance','missing parent');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L)$q$,
  r||'{"retryOf":"parent"}'),'execution_contract_inheritance','malformed parent');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L)$q$,
  r||'{"retryOf":"b1000000-0000-4000-8000-000000000004","redoOf":"a1000000-0000-4000-8000-000000000001"}'),
  'execution_contract_inheritance','two parents with different contracts');
 -- rows without contracts keep retrying as before
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000009','{"source":"routine","retryOf":"a1000000-0000-4000-8000-000000000005"}');

 -- engine boundaries: only a writing contract is planned, inside its maxFiles and protected paths
 UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',status='planned',
  spec='{"allowedPaths":["js/"],"maxFiles":3,"acceptance":["x"]}' WHERE id='b1000000-0000-4000-8000-000000000005';
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',
  spec='{"allowedPaths":[".github/workflows/"],"maxFiles":3}' WHERE id='b1000000-0000-4000-8000-000000000006'$q$,
  'execution_authority_protected_path','A0 protected path first');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',
  spec='{"allowedPaths":["js/"],"maxFiles":11}' WHERE id='b1000000-0000-4000-8000-000000000006'$q$,
  'execution_contract_boundary','maxFiles beyond the contract');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',spec='{"allowedPaths":["js/"]}'
  WHERE id='a1000000-0000-4000-8000-000000000002'$q$,'execution_authority_denied','a read-only contract is never planned (A0 first)');
END $$;

-- ── Standing and non-writing bases: provenance bound to the owner's own records
DO $$
DECLARE c jsonb; base jsonb;
BEGIN
 base:=pg_temp.contract('c1000000-0000-4000-8000-000000000001');
 -- routine: no v1 field; routine id and slot equal the row's policy and the routine belongs to the owner
 c:=base||'{"provenance":{"basis":"routine","ref":{"routineId":"33333333-3333-4333-8333-333333333333","scheduledAt":"2026-12-07T08:00:00Z"}}}';
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-000000000001',jsonb_build_object('contract',c,'source','routine',
  'routineId','33333333-3333-4333-8333-333333333333','scheduledAt','2026-12-07T08:00:00Z','executionMode','task_v1'));
 c:=jsonb_set(base,'{subject,mission}','"c1000000-0000-4000-8000-000000000002"')||
  '{"provenance":{"basis":"routine","ref":{"routineId":"33333333-3333-4333-8333-333333333333","scheduledAt":"2026-12-07T08:00:00Z"}}}';
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000002',%L)$q$,
  jsonb_build_object('contract',c,'routineId','33333333-3333-4333-8333-333333333333','scheduledAt','2026-12-08T08:00:00Z')),
  'execution_contract_provenance','routine slot differs');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000002',%L)$q$,
  jsonb_build_object('contract',c,'authority',pg_temp.v1(base),'routineId','33333333-3333-4333-8333-333333333333',
  'scheduledAt','2026-12-07T08:00:00Z')),'execution_contract_v1_mismatch','a routine contract never carries a v1 owner decision');
 -- another owner's routine
 c:=jsonb_set(jsonb_set(c,'{subject,owner}','"22222222-2222-4222-8222-222222222222"'),'{subject,mission}','"c1000000-0000-4000-8000-000000000003"');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000003',%L,'listening','22222222-2222-4222-8222-222222222222')$q$,
  jsonb_build_object('contract',c,'routineId','33333333-3333-4333-8333-333333333333','scheduledAt','2026-12-07T08:00:00Z')),
  'execution_contract_provenance','another owner''s routine');
 -- CI initiative: key and run equal the row's own initiative fields
 c:=jsonb_set(base,'{subject,mission}','"c1000000-0000-4000-8000-000000000004"')||'{"provenance":{"basis":"ci_initiative","ref":{
  "initiativeKey":"ci:1234:0123456789abcdef0123456789abcdef01234567","run":"https://github.com/mr-tanq/concerts/actions/runs/987654321"}}}';
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-000000000004',jsonb_build_object('contract',c,'initiative',true,
  'initiativeKey','ci:1234:0123456789abcdef0123456789abcdef01234567','initiativeRun','https://github.com/mr-tanq/concerts/actions/runs/987654321'));
 c:=jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000005"');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000005',%L)$q$,
  jsonb_build_object('contract',c,'initiativeKey','ci:1234:0123456789abcdef0123456789abcdef01234567',
  'initiativeRun','https://github.com/mr-tanq/concerts/actions/runs/1')),'execution_contract_provenance','another run');
 -- Luna finding (read-only retrieval only) of this owner; another owner's finding is refused
 c:=jsonb_set(base,'{subject,mission}','"c1000000-0000-4000-8000-000000000006"')||'{"mode":"read_only","writes":false,"protectedPaths":[],
  "capabilities":["read_repo","diagnostics.app_inspection.read_report"],
  "provenance":{"basis":"luna_finding","ref":{"findingId":"44444444-4444-4444-8444-444444444444"}}}';
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-000000000006',jsonb_build_object('contract',c,'source','luna_finding'));
 INSERT INTO public.paperworld_luna_findings_v1 VALUES('55555555-5555-4555-8555-555555555555','22222222-2222-4222-8222-222222222222');
 c:=jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000007"')||
  '{"provenance":{"basis":"luna_finding","ref":{"findingId":"55555555-5555-4555-8555-555555555555"}}}';
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000007',%L)$q$,jsonb_build_object('contract',c)),
  'execution_contract_provenance','another owner''s finding');
 -- owner draft: the draft is the row itself
 c:=jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000008"')||
  '{"provenance":{"basis":"owner_draft","ref":{"missionId":"c1000000-0000-4000-8000-000000000008"}}}';
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-000000000008',jsonb_build_object('contract',c));
 -- a routine contract (no v1 field) is still bound by the engine checks: protected paths and writes
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',
  spec='{"allowedPaths":[".github/"],"maxFiles":2}' WHERE id='c1000000-0000-4000-8000-000000000001'$q$,
  'execution_contract_protected_path','routine protected path');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',spec='{"allowedPaths":["js/"]}'
  WHERE id='c1000000-0000-4000-8000-000000000006'$q$,'execution_contract_denied','a finding contract never plans');
 UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',spec='{"allowedPaths":["js/"],"maxFiles":2}'
  WHERE id='c1000000-0000-4000-8000-000000000001';
END $$;

-- ── Access: the registry is readable by authenticated users and writable by nobody through the API
SET ROLE authenticated;
SELECT count(*)>0 AS readable FROM public.paperworld_capabilities_v1 \gset
DO $$ BEGIN
 BEGIN INSERT INTO public.paperworld_capabilities_v1 VALUES('x','implemented','read',false,null);
  RAISE EXCEPTION 'FAIL authenticated wrote the registry';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.paperworld_capabilities_v1 SET status='implemented' WHERE id='github.actions.read_logs';
  RAISE EXCEPTION 'FAIL authenticated updated the registry';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM public.paperworld_director_capabilities_v1;
  RAISE EXCEPTION 'FAIL authenticated deleted from the registry';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM 1 FROM public.paperworld_capabilities_v1; RAISE EXCEPTION 'FAIL anon read the registry';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.paperworld_execution_contract_check_v2('{}',NULL,NULL); RAISE EXCEPTION 'FAIL anon ran the check';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
\if :readable
\else
 \echo 'FAIL authenticated cannot read the registry'
 SELECT 1/0;
\endif

-- The guard is fail-closed when the registry no longer implements a capability: an existing contract can no longer be
-- planned (a registry change narrows, never widens).
BEGIN;
UPDATE public.paperworld_capabilities_v1 SET status='planned' WHERE id='write_branch';
DO $$ BEGIN
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',spec='{"allowedPaths":["js/"],"maxFiles":2}'
  WHERE id='b1000000-0000-4000-8000-000000000007'$q$,'execution_contract_invalid:capability_planned','registry narrowed');
END $$;
ROLLBACK;

\echo 'execution authority v2: all assertions passed'
