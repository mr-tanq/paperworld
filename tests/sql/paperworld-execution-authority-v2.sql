-- Synthetic PostgreSQL test for Shared Autonomy A1.3:
--   sql/paperworld_capability_registry_v1.sql, sql/paperworld_execution_authority_v2.sql and its rollback.
-- NEVER run against a real Supabase project. Synthetic ids only.
-- Afterwards tests/integration/authority-contract-postgres.cjs runs on the same database (JS ↔ SQL parity).
\set ON_ERROR_STOP on
\ir fixtures/routine-loop-fixture.sql
-- Realistic Supabase grants: every existing and future public table and function is granted to anon, authenticated
-- and service_role (service_role also bypasses RLS). The new files must revoke what they do not want, explicitly.
-- Worst case: the API roles may even CREATE in public (some Supabase projects grant ALL ON SCHEMA public).
GRANT ALL ON SCHEMA public TO anon,authenticated,service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon,authenticated,service_role;
DO $$ BEGIN ASSERT (SELECT rolbypassrls FROM pg_roles WHERE rolname='service_role'),'service_role bypasses RLS'; END $$;
\ir ../../sql/paperworld_routine_loop_release_v1.sql
-- A minimal synthetic findings table (owner-scoped ids are all the guard reads).
CREATE TABLE IF NOT EXISTS public.paperworld_luna_findings_v1(id uuid PRIMARY KEY, owner_id uuid NOT NULL);

-- A0 first, then the registry and the v2 guard. Every file is re-runnable.
\ir ../../sql/paperworld_execution_authority_v1.sql
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_execution_authority_v2.sql
\ir ../../sql/paperworld_execution_authority_v2.sql
\ir ../../sql/paperworld_execution_authority_v1.sql

INSERT INTO public.paperworld_routines_v1(id,owner_id,thread_id,project_id,goal,enabled,day_of_week,local_hour,local_minute) VALUES
 ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','listening','Synthetic routine',true,1,9,0),
 ('66666666-6666-4666-8666-666666666666','11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','listening','Synthetic disabled routine',false,1,9,0),
 ('77777777-7777-4777-8777-777777777777','11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','pokemon','Synthetic routine of another project',true,1,9,0);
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
 p_owner uuid DEFAULT '11111111-1111-4111-8111-111111111111',p_status text DEFAULT 'draft') RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES(p_id,p_owner,CASE WHEN p_owner='22222222-2222-4222-8222-222222222222' THEN 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid
  ELSE 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid END,p_project,'Synthetic goal',p_status,p_policy) $$;
-- Run a statement and require the exact error (or success with NULL); an expected error ending in % is a prefix.
CREATE FUNCTION pg_temp.expect(p_sql text,p_error text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
 BEGIN EXECUTE p_sql; got:=NULL;
 EXCEPTION WHEN OTHERS THEN got:=SQLERRM; END;
 IF got IS DISTINCT FROM p_error AND NOT (p_error LIKE '%\%' AND got LIKE p_error) THEN RAISE EXCEPTION 'FAIL %: expected %, got %',p_label,coalesce(p_error,'success'),coalesce(got,'success'); END IF;
END $$;
-- A1.8: the private (Studio) form of a contract: same registry, subject and mission, the one non-executable shape
CREATE FUNCTION pg_temp.private(c jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT c||jsonb_build_object('director','studio-director','project','studio','repository',null,'mode','conversation','writes',false,
  'capabilities','[]'::jsonb,'protectedPaths','[]'::jsonb,
  'provenance',jsonb_build_object('basis','owner_draft','ref',jsonb_build_object('missionId',c#>>'{subject,mission}')),
  'boundaries','{"maxFiles":0,"merge":"never","deploy":"never","additionalSpendUsd":0}'::jsonb)-'finding' $$;
CREATE FUNCTION pg_temp.reason(c jsonb,p_project text DEFAULT 'listening') RETURNS text LANGUAGE sql AS $$
 SELECT public.paperworld_execution_contract_structure_v2(c,'11111111-1111-4111-8111-111111111111',p_project) $$;
CREATE FUNCTION pg_temp.attest(p_id uuid,p_owner uuid DEFAULT '11111111-1111-4111-8111-111111111111') RETURNS text LANGUAGE sql AS $$
 SELECT public.paperworld_execution_contract_attest_v2(p_id,p_owner) $$;
CREATE FUNCTION pg_temp.upd(p_id text,p_set text) RETURNS text LANGUAGE sql AS $$
 SELECT format('UPDATE public.paperworld_autonomous_missions_v5 SET %s WHERE id=%L',p_set,p_id) $$;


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
 -- A1.8: the PRIVATE contract of a Director without an engine project (Studio, Wellbeing): exactly one non-executable
 -- shape, its project from the fixed map, basis owner_draft or routine only
 ASSERT pg_temp.reason(pg_temp.private(c),'studio') IS NULL,'private studio draft';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"director":"wellbeing-director","project":"wellbeing"}','wellbeing') IS NULL,'private wellbeing draft';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"provenance":{"basis":"routine","ref":{"routineId":"a1000000-0000-4000-8000-000000000009","scheduledAt":"2026-12-01T02:15:00+00:00"}}}','studio') IS NULL,'private routine';
 ASSERT pg_temp.reason(pg_temp.private(c),'wellbeing') = 'director_without_project','studio contract on wellbeing';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"project":"listening"}','listening') = 'director_without_project','private on a coding project';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"repository":"mr-tanq/concerts"}','studio') = 'director_without_project','private with a repository';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"director":"shop-director"}','studio') = 'director_without_project','James has no private project';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"writes":true}','studio') = 'private_contract_invalid','private writes';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"mode":"code_change"}','studio') = 'private_contract_invalid','private mode';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"capabilities":["draft_lyrics"]}','studio') = 'private_contract_invalid','private capability';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"protectedPaths":["js/"]}','studio') = 'private_contract_invalid','private paths';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"boundaries":{"maxFiles":1,"merge":"never","deploy":"never","additionalSpendUsd":0}}','studio') = 'private_contract_invalid','private files';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"boundaries":{"maxFiles":0,"merge":"owner_switch","deploy":"never","additionalSpendUsd":0}}','studio') = 'private_contract_invalid','private merge';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"finding":{"diagnosis":"unverified"}}','studio') = 'private_contract_invalid','private finding';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"subject":{"owner":"22222222-2222-4222-8222-222222222222","mission":"a1000000-0000-4000-8000-000000000001"}}','studio') = 'subject_owner_mismatch','private owner';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"subject":null}','studio') = 'subject_invalid','private subject';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"provenance":{"basis":"owner_message","ref":{"requestId":"a1000000-0000-4000-8000-000000000001"}}}','studio') = 'provenance_invalid','private owner basis';
 ASSERT pg_temp.reason(pg_temp.private(c)||'{"provenance":{"basis":"owner_draft","ref":{"missionId":"latest"}}}','studio') = 'provenance_invalid','private ref';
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
 -- NULL arguments refuse (fail closed)
 ASSERT public.paperworld_execution_contract_structure_v2(c,NULL,'listening') = 'subject_owner_mismatch','NULL owner';
 ASSERT public.paperworld_execution_contract_structure_v2(c,'11111111-1111-4111-8111-111111111111',NULL) = 'project_scope_mismatch','NULL project';
 ASSERT pg_temp.reason(c||'{"subject":null}') = 'subject_invalid','JSON null subject';
 ASSERT pg_temp.reason(c||'{"boundaries":null}') = 'boundaries_invalid','JSON null boundaries';
 ASSERT pg_temp.reason(c||'{"protectedPaths":null}') = 'protected_paths_invalid','JSON null paths';
 ASSERT pg_temp.reason(c||'{"capabilities":null}') = 'capabilities_invalid','JSON null capabilities';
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

-- ── Trigger: binding, v1/v2 consistency, authorization, immutability, inheritance, engine boundaries
DO $$
DECLARE
 B4 constant text:='b1000000-0000-4000-8000-000000000004';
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
 c:=pg_temp.contract(B4::uuid);
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L,'pokemon')$q$,B4,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c)),'execution_contract_invalid:project_scope_mismatch','row of another project');
 -- v1/v2 consistency
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,B4,jsonb_build_object('contract',c)),
  'execution_contract_v1_mismatch','v1 missing');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,B4,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"protectedPaths":[]}','contract',c)),'execution_contract_v1_mismatch','v1 paths differ');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,B4,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"noMerge":true}','contract',c)),'execution_contract_v1_mismatch','v1 noMerge differs');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,B4,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"mode":"maintenance"}','contract',c)),'execution_contract_v1_mismatch','v1 mode differs');
 -- A0 runs first and keeps all its checks: a malformed v1 decision is refused by A0 itself
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,B4,
  jsonb_build_object('authority',pg_temp.v1(c)||'{"noMerge":false}','contract',c)),'execution_authority_invalid','A0 first');
 -- AUTHORIZATION: a structurally valid contract authorizes nothing. It cannot be inserted executable ...
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L,'listening','11111111-1111-4111-8111-111111111111','queued')$q$,B4,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c)),'execution_contract_unverified','inserted executable without attestation');
 PERFORM pg_temp.ins(B4::uuid,jsonb_build_object('authority',pg_temp.v1(c),'contract',c));
 -- ... nor become executable before a trusted verifier attests it
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$status='queued'$q$),'execution_contract_unverified','queued without attestation');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$status='running'$q$),'execution_contract_unverified','running without attestation');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$engine='v1',status='planned',spec='{"allowedPaths":["js/"],"maxFiles":2}'$q$),
  'execution_contract_unverified','planned without attestation');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.attest(%L,'22222222-2222-4222-8222-222222222222')$q$,B4),
  'execution_contract_unverified:owner_mismatch','attested for another owner');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.attest(%L,NULL)$q$,B4),
  'execution_contract_unverified:owner_mismatch','attested without an owner (NULL)');
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('b1000000-0000-4000-8000-0000000000ff')$q$,
  'execution_contract_unverified:mission_missing','attest a missing mission');
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('a1000000-0000-4000-8000-000000000004')$q$,
  'execution_contract_unverified:no_contract','attest a row without contract');
 ASSERT pg_temp.attest(B4::uuid)='server_owner_session','owner message attested by the server session';
 ASSERT pg_temp.attest(B4::uuid)='already_attested','idempotent';
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_contract_attestations_v2 SET owner_id='22222222-2222-4222-8222-222222222222'$q$,
  'execution_contract_attestation_immutable','attestation immutable');

 -- immutability: never changed, removed or added later; A0's own immutability still holds
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$policy=jsonb_set(policy,'{contract,boundaries,merge}','"never"')$q$),
  'execution_contract_immutable','contract changed');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$policy=policy-'contract'$q$),'execution_contract_immutable','contract removed');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$policy=policy-'authority'$q$),'execution_authority_immutable','A0 immutability');
 PERFORM pg_temp.expect(pg_temp.upd('a1000000-0000-4000-8000-000000000004',format($q$policy=policy||jsonb_build_object('contract',%L::jsonb)$q$,c)),
  'execution_contract_immutable','contract added later');
 -- lineage and provenance fields: never added, changed or removed after INSERT
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$policy=policy||'{"retryOf":"a1000000-0000-4000-8000-000000000001"}'$q$),
  'execution_contract_lineage_immutable','retryOf added later');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$policy=policy||'{"source":"routine"}'$q$),'execution_contract_lineage_immutable','source added');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$owner_id='22222222-2222-4222-8222-222222222222'$q$),
  'execution_contract_lineage_immutable','owner moved');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$thread_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$q$),
  'execution_contract_lineage_immutable','thread moved');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$project_id='pokemon'$q$),'execution_contract_lineage_immutable','project moved');
 PERFORM pg_temp.expect(pg_temp.upd(B4,$q$id='b1000000-0000-4000-8000-0000000000ee'$q$),'execution_contract_lineage_immutable','id moved');
 UPDATE public.paperworld_autonomous_missions_v5 SET status='queued',policy=policy||'{"maxAiCalls":1}' WHERE id=B4::uuid;

 -- exact inheritance on retry and redo; an attested parent's attestation is inherited
 r:=(SELECT policy FROM public.paperworld_autonomous_missions_v5 WHERE id=B4::uuid);
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000005',r||'{"retryOf":"b1000000-0000-4000-8000-000000000004","retryDepth":1}');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000006',(r-'maxAiCalls')||'{"redoOf":"b1000000-0000-4000-8000-000000000004"}');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000007',r||'{"retryOf":"b1000000-0000-4000-8000-000000000005","retryDepth":2}');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-00000000000a',r||'{"retryOf":"b1000000-0000-4000-8000-000000000004","retryDepth":1}',
  'listening','11111111-1111-4111-8111-111111111111','planned');
 ASSERT (SELECT count(*) FROM public.paperworld_contract_attestations_v2 WHERE verified_by='inherited')=4,'inherited attestations';
 ASSERT (SELECT parent_id FROM public.paperworld_contract_attestations_v2 WHERE mission_id='b1000000-0000-4000-8000-000000000007')
  ='b1000000-0000-4000-8000-000000000005','chain';
 ASSERT pg_temp.attest('b1000000-0000-4000-8000-000000000005')='already_attested','inherited attestation is idempotent';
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
  r||'{"retryOf":null}'),'execution_contract_inheritance','null parent');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-000000000008',%L)$q$,
  r||'{"retryOf":"b1000000-0000-4000-8000-000000000004","redoOf":"a1000000-0000-4000-8000-000000000001"}'),
  'execution_contract_inheritance','two parents with different contracts');
 -- a retry of an unattested parent inherits nothing and cannot be inserted executable or attested on its own
 c:=pg_temp.contract('b1000000-0000-4000-8000-00000000000b');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-00000000000b',jsonb_build_object('authority',pg_temp.v1(c),'contract',c));
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('b1000000-0000-4000-8000-00000000000c',%L,'listening','11111111-1111-4111-8111-111111111111','queued')$q$,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c,'retryOf','b1000000-0000-4000-8000-00000000000b')),
  'execution_contract_unverified','retry of an unattested parent');
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-00000000000c',jsonb_build_object('authority',pg_temp.v1(c),'contract',c,
  'retryOf','b1000000-0000-4000-8000-00000000000b'));
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('b1000000-0000-4000-8000-00000000000c')$q$,
  'execution_contract_unverified:inherit_only','a retry is attested only by inheritance');
 -- the lineage of a retry is frozen too
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000005',$q$policy=policy-'retryOf'$q$),
  'execution_contract_lineage_immutable','retryOf removed');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000005',
  $q$policy=policy||'{"retryOf":"b1000000-0000-4000-8000-00000000000b"}'$q$),'execution_contract_lineage_immutable','retryOf re-pointed');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000005',$q$policy=policy||'{"retryDepth":0}'$q$),
  'execution_contract_lineage_immutable','retryDepth reset');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000006',$q$policy=policy-'redoOf'$q$),
  'execution_contract_lineage_immutable','redoOf removed');
 -- rows without contracts keep retrying and changing as before (A0 preserved)
 PERFORM pg_temp.ins('b1000000-0000-4000-8000-000000000009','{"source":"routine","retryOf":"a1000000-0000-4000-8000-000000000005"}');
 UPDATE public.paperworld_autonomous_missions_v5 SET policy=policy-'retryOf' WHERE id='b1000000-0000-4000-8000-000000000009';
 -- cancelling a contract draft always works
 UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled' WHERE id='b1000000-0000-4000-8000-00000000000c';
 -- a cancelled mission is never authorized afterwards
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('b1000000-0000-4000-8000-00000000000c')$q$,
  'execution_contract_unverified:not_draft','attest a cancelled mission');

 -- engine boundaries: only a writing, attested contract is planned, inside its maxFiles and protected paths
 UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',status='planned',
  spec='{"allowedPaths":["js/"],"maxFiles":3,"acceptance":["x"]}' WHERE id='b1000000-0000-4000-8000-000000000005';
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000006',$q$engine='v1',status='planned',
  spec='{"allowedPaths":[".github/workflows/"],"maxFiles":3}'$q$),'execution_authority_protected_path','A0 protected path first');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000006',$q$engine='v1',status='planned',
  spec='{"allowedPaths":["js/"],"maxFiles":11}'$q$),'execution_contract_boundary','maxFiles beyond the contract');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000006',$q$engine='v1',status='planned',
  spec='{"allowedPaths":["js/"],"maxFiles":"all"}'$q$),'execution_contract_boundary','maxFiles not a number');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000006',$q$engine='v1',status='planned',
  spec='{"allowedPaths":"js/","maxFiles":2}'$q$),'execution_contract_boundary','allowedPaths not a list');
 PERFORM pg_temp.expect(pg_temp.upd('a1000000-0000-4000-8000-000000000002',$q$engine='v1',spec='{"allowedPaths":["js/"]}'$q$),
  'execution_authority_denied','a read-only contract is never planned (A0 first)');
END $$;

-- ── Standing and non-writing bases: provenance bound to the owner's own records, failing closed on NULL
DO $$
DECLARE c jsonb; base jsonb; ci_id uuid; key constant text:='ci:1234:0123456789abcdef0123456789abcdef01234567';
 run constant text:='https://github.com/mr-tanq/concerts/actions/runs/987654321';
 RT constant text:='33333333-3333-4333-8333-333333333333'; AT constant text:='2026-12-07T08:00:00Z';
BEGIN
 base:=pg_temp.contract('c1000000-0000-4000-8000-000000000001');
 -- routine: no v1 field; routine id and slot equal the row's policy; an enabled routine of the owner, project and thread
 c:=base||jsonb_build_object('provenance',jsonb_build_object('basis','routine','ref',jsonb_build_object('routineId',RT,'scheduledAt',AT)));
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000001',%L)$q$,
  jsonb_build_object('contract',c,'source','routine','routineId',RT)),'execution_contract_provenance','routine: scheduledAt missing (NULL)');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000001',%L)$q$,
  jsonb_build_object('contract',c,'source','routine','scheduledAt',AT)),'execution_contract_provenance','routine: routineId missing (NULL)');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000001',%L)$q$,
  jsonb_build_object('contract',c,'source','routine','routineId',RT,'scheduledAt',null)),'execution_contract_provenance','routine: JSON null');
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-000000000001',jsonb_build_object('contract',c,'source','routine',
  'routineId',RT,'scheduledAt',AT,'executionMode','task_v1'));
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000002',%L)$q$,
  jsonb_build_object('contract',jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000002"'),
  'routineId',RT,'scheduledAt','2026-12-08T08:00:00Z')),'execution_contract_provenance','routine slot differs');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000002',%L)$q$,
  jsonb_build_object('contract',jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000002"'),'authority',pg_temp.v1(base),
  'routineId',RT,'scheduledAt',AT)),'execution_contract_v1_mismatch','a routine contract never carries a v1 owner decision');
 c:=jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000002"')||'{"provenance":{"basis":"routine","ref":{
  "routineId":"66666666-6666-4666-8666-666666666666","scheduledAt":"2026-12-07T08:00:00Z"}}}';
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000002',%L)$q$,
  jsonb_build_object('contract',c,'routineId','66666666-6666-4666-8666-666666666666','scheduledAt',AT)),
  'execution_contract_provenance','disabled routine');
 c:=c||'{"provenance":{"basis":"routine","ref":{"routineId":"77777777-7777-4777-8777-777777777777","scheduledAt":"2026-12-07T08:00:00Z"}}}';
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000002',%L)$q$,
  jsonb_build_object('contract',c,'routineId','77777777-7777-4777-8777-777777777777','scheduledAt',AT)),
  'execution_contract_provenance','routine of another project');
 c:=jsonb_set(jsonb_set(c,'{subject,owner}','"22222222-2222-4222-8222-222222222222"'),'{subject,mission}','"c1000000-0000-4000-8000-000000000003"')
  ||jsonb_build_object('provenance',jsonb_build_object('basis','routine','ref',jsonb_build_object('routineId',RT,'scheduledAt',AT)));
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('c1000000-0000-4000-8000-000000000003',%L,'listening','22222222-2222-4222-8222-222222222222')$q$,
  jsonb_build_object('contract',c,'routineId',RT,'scheduledAt',AT)),'execution_contract_provenance','another owner''s routine');
 -- routine authorization: only with the routine's own slot for this exact mission, while the routine is enabled
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('c1000000-0000-4000-8000-000000000001')$q$,
  'execution_contract_unverified:provenance','routine without its slot');
 INSERT INTO public.paperworld_routine_slots_v1(routine_id,owner_id,scheduled_at,mission_id)
  VALUES(RT::uuid,'11111111-1111-4111-8111-111111111111',AT::timestamptz,'c1000000-0000-4000-8000-000000000001');
 c:=jsonb_set(base,'{subject,mission}','"c1000000-0000-4000-8000-00000000000a"')||jsonb_build_object('provenance',
  jsonb_build_object('basis','routine','ref',jsonb_build_object('routineId',RT,'scheduledAt','2026-12-14T08:00:00Z')));
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-00000000000a',jsonb_build_object('contract',c,'routineId',RT,'scheduledAt','2026-12-14T08:00:00Z'));
 INSERT INTO public.paperworld_routine_slots_v1(routine_id,owner_id,scheduled_at,mission_id)
  VALUES(RT::uuid,'11111111-1111-4111-8111-111111111111','2026-12-14T08:00:00Z','c1000000-0000-4000-8000-00000000000a');
 ASSERT pg_temp.attest('c1000000-0000-4000-8000-000000000001')='database_record','routine attested from its slot';
 UPDATE public.paperworld_routines_v1 SET enabled=false WHERE id=RT::uuid;
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('c1000000-0000-4000-8000-00000000000a')$q$,
  'execution_contract_unverified:provenance','routine disabled before authorization');
 UPDATE public.paperworld_routines_v1 SET enabled=true WHERE id=RT::uuid;
 -- a slot that belongs to another mission authorizes nothing
 c:=jsonb_set(base,'{subject,mission}','"c1000000-0000-4000-8000-00000000000b"')||jsonb_build_object('provenance',
  jsonb_build_object('basis','routine','ref',jsonb_build_object('routineId',RT,'scheduledAt','2026-12-21T08:00:00Z')));
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-00000000000b',jsonb_build_object('contract',c,'routineId',RT,'scheduledAt','2026-12-21T08:00:00Z'));
 INSERT INTO public.paperworld_routine_slots_v1(routine_id,owner_id,scheduled_at,mission_id)
  VALUES(RT::uuid,'11111111-1111-4111-8111-111111111111','2026-12-21T08:00:00Z','a1000000-0000-4000-8000-000000000005');
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('c1000000-0000-4000-8000-00000000000b')$q$,
  'execution_contract_unverified:provenance','slot of another mission');

 -- CI initiative: key, workflow and run equal the row's own fields, and the row id is the one the key derives
 ci_id:=public.paperworld_initiative_mission_id_v2('listening',key);
 c:=jsonb_set(base,'{subject,mission}',to_jsonb(ci_id::text))||jsonb_build_object('provenance',jsonb_build_object('basis','ci_initiative',
  'ref',jsonb_build_object('initiativeKey',key,'run',run)));
 -- the exact gap found in review of PR #388 (ac2df4a): with no initiative fields at all, the NULL comparison passed
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,ci_id,jsonb_build_object('contract',c)),
  'execution_contract_provenance','CI: no policy fields (NULL)');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,ci_id,jsonb_build_object('contract',c,'initiative',true,
  'initiativeKey',key,'initiativeWorkflow','1234')),'execution_contract_provenance','CI: initiativeRun missing');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,ci_id,jsonb_build_object('contract',c,'initiative',true,
  'initiativeKey',key,'initiativeRun',run)),'execution_contract_provenance','CI: initiativeWorkflow missing');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,ci_id,jsonb_build_object('contract',c,
  'initiativeKey',key,'initiativeWorkflow','1234','initiativeRun',run)),'execution_contract_provenance','CI: initiative flag missing');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,ci_id,jsonb_build_object('contract',c,'initiative',true,
  'initiativeKey',key,'initiativeWorkflow','1234','initiativeRun','https://github.com/mr-tanq/concerts/actions/runs/987654322')),
  'execution_contract_provenance','CI: mismatched run id');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,ci_id,jsonb_build_object('contract',c,'initiative',true,
  'initiativeKey',key,'initiativeWorkflow','4321','initiativeRun',run)),'execution_contract_provenance','CI: workflow differs from key');
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins(%L,%L)$q$,'c1000000-0000-4000-8000-000000000004',
  jsonb_build_object('contract',jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000004"'),'initiative',true,
  'initiativeKey',key,'initiativeWorkflow','1234','initiativeRun',run)),'execution_contract_provenance','CI: row id not derived from the key');
 PERFORM pg_temp.ins(ci_id,jsonb_build_object('contract',c,'initiative',true,'initiativeKey',key,'initiativeWorkflow','1234','initiativeRun',run));
 PERFORM pg_temp.expect(pg_temp.upd(ci_id::text,$q$policy=policy||'{"initiativeRun":"https://github.com/mr-tanq/concerts/actions/runs/1"}'$q$),
  'execution_contract_lineage_immutable','CI run changed after INSERT');
 PERFORM pg_temp.expect(pg_temp.upd(ci_id::text,$q$policy=policy-'initiativeKey'$q$),'execution_contract_lineage_immutable','CI key removed');
 ASSERT pg_temp.attest(ci_id)='database_record','CI initiative attested from its derived id';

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
 ASSERT pg_temp.attest('c1000000-0000-4000-8000-000000000006')='database_record','finding attested';
 -- owner draft: the draft is the row itself; it never executes
 c:=jsonb_set(c,'{subject,mission}','"c1000000-0000-4000-8000-000000000008"')||
  '{"provenance":{"basis":"owner_draft","ref":{"missionId":"c1000000-0000-4000-8000-000000000008"}}}';
 PERFORM pg_temp.ins('c1000000-0000-4000-8000-000000000008',jsonb_build_object('contract',c));
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('c1000000-0000-4000-8000-000000000008')$q$,
  'execution_contract_unverified:provenance','an owner draft is never authorized');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000008',$q$status='running'$q$),
  'execution_contract_unverified','an owner draft never runs');
 -- an attested routine contract (no v1 field) is still bound by the engine checks: protected paths and writes
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000001',$q$engine='v1',status='planned',
  spec='{"allowedPaths":[".github/"],"maxFiles":2}'$q$),'execution_contract_protected_path','routine protected path');
 -- A1.7: a finding contract is a PLAN only: the V5 planner may set engine v1 and its spec (planned), even attested it is
 -- never queued, never running, and never on another engine or a non-object spec
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000006',$q$engine='v1',status='queued',spec='{"allowedPaths":["js/"]}'$q$),
  'execution_contract_denied','a finding contract never queues');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000006',$q$engine='v1',status='planned',spec='"js/"'$q$),
  'execution_contract_boundary','a finding plan has an object spec');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000006',$q$engine='v1',status='planned',spec='{"allowedPaths":["js/"]}'$q$),
  NULL,'a finding contract plans (planned is not executable)');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000006',$q$status='queued'$q$),
  'execution_contract_denied','a planned, attested finding task never queues');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000006',$q$status='running'$q$),
  'execution_contract_denied','nor runs');
 UPDATE public.paperworld_autonomous_missions_v5 SET engine='v1',status='planned',spec='{"allowedPaths":["js/"],"maxFiles":2}'
  WHERE id='c1000000-0000-4000-8000-000000000001';
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000001',$q$policy=policy||'{"scheduledAt":"2026-12-08T08:00:00Z"}'$q$),
  'execution_contract_lineage_immutable','routine slot changed after INSERT');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000001',$q$policy=policy-'routineId'$q$),
  'execution_contract_lineage_immutable','routine id removed after INSERT');
END $$;

-- ── Access with realistic Supabase grants: the registry and attestations are writable by nobody through the API
SET ROLE authenticated;
SELECT count(*)>0 AS readable FROM public.paperworld_capabilities_v1 \gset
DO $$ BEGIN
 PERFORM pg_temp.expect($q$INSERT INTO public.paperworld_capabilities_v1 VALUES('x','implemented','read',false,null)$q$,
  'permission denied for table paperworld_capabilities_v1','authenticated insert');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_capabilities_v1 SET status='implemented' WHERE id='github.actions.read_logs'$q$,
  'permission denied for table paperworld_capabilities_v1','authenticated update');
 PERFORM pg_temp.expect($q$DELETE FROM public.paperworld_director_capabilities_v1$q$,
  'permission denied for table paperworld_director_capabilities_v1','authenticated delete');
 PERFORM pg_temp.expect($q$SELECT 1 FROM public.paperworld_contract_attestations_v2$q$,
  'permission denied for table paperworld_contract_attestations_v2','authenticated reads attestations');
 PERFORM pg_temp.expect($q$SELECT public.paperworld_execution_contract_attest_v2('b1000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111')$q$,
  'permission denied for function paperworld_execution_contract_attest_v2','authenticated attests');
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM public.paperworld_capabilities_v1)=29,'service_role reads the registry';
 PERFORM pg_temp.expect($q$INSERT INTO public.paperworld_capabilities_v1 VALUES('x','implemented','read',false,null)$q$,
  'permission denied for table paperworld_capabilities_v1','service_role insert');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_capabilities_v1 SET status='implemented' WHERE id='github.actions.read_logs'$q$,
  'permission denied for table paperworld_capabilities_v1','service_role update (BYPASSRLS)');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_capability_registry_meta_v1 SET version=3$q$,
  'permission denied for table paperworld_capability_registry_meta_v1','service_role bumps the version');
 PERFORM pg_temp.expect($q$INSERT INTO public.paperworld_director_capabilities_v1 VALUES('pokemon-director','diagnostics.data_health.run')$q$,
  'permission denied for table paperworld_director_capabilities_v1','service_role widens a Director');
 PERFORM pg_temp.expect($q$DELETE FROM public.paperworld_directors_v1$q$,'permission denied for table paperworld_directors_v1','service_role delete');
 PERFORM pg_temp.expect($q$TRUNCATE public.paperworld_director_capabilities_v1$q$,
  'permission denied for table paperworld_director_capabilities_v1','service_role truncate');
 PERFORM pg_temp.expect($q$INSERT INTO public.paperworld_contract_attestations_v2(mission_id,owner_id,basis,contract,verified_by)
  VALUES('b1000000-0000-4000-8000-00000000000b','11111111-1111-4111-8111-111111111111','owner_message','{}','server_owner_session')$q$,
  'permission denied for table paperworld_contract_attestations_v2','service_role forges an attestation');
 PERFORM pg_temp.expect($q$DELETE FROM public.paperworld_contract_attestations_v2$q$,
  'permission denied for table paperworld_contract_attestations_v2','service_role deletes attestations');
 PERFORM pg_temp.expect($q$ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER paperworld_execution_authority_v2$q$,
  'must be owner of %','service_role disables the guard');
 PERFORM pg_temp.expect($q$DROP TRIGGER paperworld_execution_authority_v2 ON public.paperworld_autonomous_missions_v5$q$,
  'must be owner of %','service_role drops the guard');
 PERFORM pg_temp.expect($q$CREATE OR REPLACE FUNCTION public.paperworld_execution_contract_structure_v2(c jsonb,p_owner uuid,p_project text)
  RETURNS text LANGUAGE sql AS 'select null::text'$q$,
  'must be owner of function%','service_role replaces the validator');
 -- the authorization entry point is the service role's, and it still verifies
 ASSERT public.paperworld_execution_contract_attest_v2('b1000000-0000-4000-8000-00000000000b','11111111-1111-4111-8111-111111111111')
  ='server_owner_session','service_role attests after verifying the session';
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
 PERFORM pg_temp.expect($q$SELECT 1 FROM public.paperworld_capabilities_v1$q$,'permission denied for table paperworld_capabilities_v1','anon reads');
 PERFORM pg_temp.expect($q$SELECT public.paperworld_execution_contract_structure_v2('{}',NULL,NULL)$q$,
  'permission denied for function paperworld_execution_contract_structure_v2','anon validates');
 PERFORM pg_temp.expect($q$SELECT public.paperworld_execution_contract_attest_v2(NULL,NULL)$q$,
  'permission denied for function paperworld_execution_contract_attest_v2','anon attests');
END $$;
RESET ROLE;
\if :readable
\else
 \echo 'FAIL authenticated cannot read the registry'
 SELECT 1/0;
\endif

-- The guard is fail-closed when the registry no longer implements a capability: an existing contract can no longer be
-- made executable (a registry change narrows, never widens), but it can always be cancelled.
BEGIN;
UPDATE public.paperworld_capabilities_v1 SET status='planned' WHERE id='write_branch';
DO $$ BEGIN
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000007',$q$engine='v1',status='planned',
  spec='{"allowedPaths":["js/"],"maxFiles":2}'$q$),'execution_contract_invalid:capability_planned','registry narrowed');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000007',$q$status='cancelled'$q$),NULL,'cancel after narrowing');
END $$;
ROLLBACK;

-- ── A1.3.1 final authority hardening: attestations bound to goal, thread, project and source; goal immutable;
--    execution scope set once; inert statuses never skip the engine checks; contractless retries of contract missions
CREATE FUNCTION pg_temp.mission(p_id uuid,p_policy jsonb,p_goal text DEFAULT 'Synthetic goal',
 p_thread uuid DEFAULT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',p_status text DEFAULT 'draft',p_engine text DEFAULT NULL,
 p_spec jsonb DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
 SELECT format('INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,engine,spec,policy)'
  ' VALUES(%L,%L,%L,%L,%L,%L,%L,%L,%L)',p_id,'11111111-1111-4111-8111-111111111111',p_thread,'listening',p_goal,p_status,
  p_engine,p_spec,p_policy) $$;
DO $$
DECLARE
 F1 constant text:='f1000000-0000-4000-8000-000000000001';
 F2 constant text:='f1000000-0000-4000-8000-000000000002';
 F3 constant text:='f1000000-0000-4000-8000-000000000003';
 ODD constant text:='0f100000-0000-0000-0000-000000000004'; -- a valid uuid that is not version 1..8
 c1 jsonb:=pg_temp.contract(F1::uuid); c2 jsonb:=pg_temp.contract(F2::uuid); c3 jsonb:=pg_temp.contract(F3::uuid);
 p1 jsonb; p2 jsonb; p3 jsonb; a record;
 good constant text:='{"allowedPaths":["js/"],"maxFiles":2}';
BEGIN
 p1:=jsonb_build_object('authority',pg_temp.v1(c1),'contract',c1);
 p2:=jsonb_build_object('authority',pg_temp.v1(c2),'contract',c2);
 p3:=jsonb_build_object('authority',pg_temp.v1(c3),'contract',c3);
 EXECUTE pg_temp.mission(F1::uuid,p1);
 EXECUTE pg_temp.mission(F2::uuid,p2);
 PERFORM pg_temp.ins('f1000000-0000-4000-8000-000000000009','{"source":"routine"}');
 -- an original contract row can never be inserted with an execution scope, in any status (it needs an attestation)
 PERFORM pg_temp.expect(pg_temp.mission(F3::uuid,p3,'Synthetic goal','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','draft','v1',good::jsonb),
  'execution_contract_unverified','draft inserted with an engine');
 PERFORM pg_temp.expect(pg_temp.mission(F3::uuid,p3,'Synthetic goal','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','completed','v1',good::jsonb),
  'execution_contract_unverified','completed inserted with an engine');
 PERFORM pg_temp.expect(pg_temp.mission(F3::uuid,p3,'Synthetic goal','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cancelled',NULL,good::jsonb),
  'execution_contract_unverified','cancelled inserted with a spec');
 -- the goal is never replaced, before or after the attestation
 PERFORM pg_temp.expect(pg_temp.upd(F2,$q$goal='Another goal'$q$),'execution_contract_goal_immutable','goal replaced before attestation');
 ASSERT pg_temp.attest(F1::uuid)='server_owner_session','F1 attested';
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$goal='Another goal'$q$),'execution_contract_goal_immutable','goal replaced after attestation');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$goal=NULL$q$),'execution_contract_goal_immutable','goal cleared after attestation');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$goal='Another goal',status='cancelled'$q$),'execution_contract_goal_immutable',
  'goal replaced while cancelling');
 -- the attestation binds the mission as it stood
 SELECT * INTO a FROM public.paperworld_contract_attestations_v2 WHERE mission_id=F1::uuid;
 ASSERT a.goal_sha256=encode(sha256(convert_to('Synthetic goal','UTF8')),'hex'),'goal bound';
 ASSERT a.thread_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND a.project_id='listening','thread and project bound';
 ASSERT a.source=c1->'provenance','source request bound';
 -- inert statuses never skip the engine checks: an unattested draft gets no engine in any status
 PERFORM pg_temp.expect(pg_temp.upd(F2,format($q$engine='v1',spec=%L$q$,good)),'execution_contract_unverified','engine on an unattested draft');
 PERFORM pg_temp.expect(pg_temp.upd(F2,format($q$engine='v1',spec=%L,status='completed'$q$,good)),'execution_contract_unverified',
  'engine while completing an unattested draft');
 PERFORM pg_temp.expect(pg_temp.upd(F2,format($q$spec=%L,status='cancelled'$q$,good)),'execution_contract_unverified',
  'spec while cancelling an unattested draft');
 -- ... and an attested one gets no scope outside its contract, whatever the status
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec='{"allowedPaths":[".github/workflows/"],"maxFiles":2}'$q$),
  'execution_authority_protected_path','protected path while draft (A0 refuses first)');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',status='completed',spec='{"allowedPaths":[".GitHub"],"maxFiles":2}'$q$),
  'execution_authority_protected_path','protected path while completing (A0 refuses first)');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',status='cancelled',spec='{"allowedPaths":["js/"],"maxFiles":500}'$q$),
  'execution_contract_boundary','maxFiles over the contract while cancelling');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',status='failed',spec='{"allowedPaths":["js/"],"maxFiles":"9"}'$q$),
  'execution_contract_boundary','maxFiles as a string while failing');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec='{"allowedPaths":["js/"]}'$q$),'execution_contract_boundary','no file limit');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec='{"maxFiles":2}'$q$),'execution_contract_boundary','no allowed paths');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec='{"allowedPaths":[],"maxFiles":2}'$q$),'execution_contract_boundary','empty paths');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec='{"allowedPaths":[""],"maxFiles":2}'$q$),'execution_contract_boundary','empty path');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec='{"allowedPaths":["js/"],"maxFiles":0}'$q$),'execution_contract_boundary','zero files');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec=NULL$q$),'execution_contract_boundary','engine without a spec');
 PERFORM pg_temp.expect(pg_temp.upd(F1,format($q$spec=%L$q$,good)),'execution_contract_boundary','spec without an engine');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v1',spec='[1]'$q$),'execution_contract_boundary','spec not an object');
 -- the execution scope is set once (planning) and never replaced, cleared or widened, in any status
 PERFORM pg_temp.expect(pg_temp.upd(F1,format($q$engine='v1',status='planned',spec=%L$q$,good)),NULL,'planned inside the contract');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$spec='{"allowedPaths":["js/","css/"],"maxFiles":2}'$q$),'execution_contract_scope_immutable',
  'spec widened after planning');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$spec='{"allowedPaths":["js/"],"maxFiles":1}',status='cancelled'$q$),
  'execution_contract_scope_immutable','spec changed while cancelling');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine=NULL,spec=NULL,status='draft'$q$),'execution_contract_scope_immutable','scope cleared');
 PERFORM pg_temp.expect(pg_temp.upd(F1,$q$engine='v2'$q$),'execution_contract_scope_immutable','engine replaced');
 -- retries and redos keep the authorized goal and thread
 PERFORM pg_temp.expect(pg_temp.mission('f1000000-0000-4000-8000-000000000011',p1||'{"retryOf":"f1000000-0000-4000-8000-000000000001"}',
  'A different goal'),'execution_contract_inheritance','retry with another goal');
 PERFORM pg_temp.expect(pg_temp.mission('f1000000-0000-4000-8000-000000000011',p1||'{"redoOf":"f1000000-0000-4000-8000-000000000001"}',
  NULL),'execution_contract_inheritance','redo without a goal');
 PERFORM pg_temp.expect(pg_temp.mission('f1000000-0000-4000-8000-000000000011',p1||'{"retryOf":"f1000000-0000-4000-8000-000000000001"}',
  'Synthetic goal','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),'execution_contract_inheritance','retry in another thread');
 -- a redo that omits the parent's contract is refused (the full guard)
 PERFORM pg_temp.expect(pg_temp.mission('f1000000-0000-4000-8000-000000000011',
  jsonb_build_object('authority',pg_temp.v1(c1),'redoOf',F1)),'execution_contract_inheritance','redo drops the contract');
 -- a proper retry inherits a bound attestation; its own id need not be version-checked
 EXECUTE pg_temp.mission(ODD::uuid,p1||'{"retryOf":"f1000000-0000-4000-8000-000000000001","retryDepth":1}');
 SELECT * INTO a FROM public.paperworld_contract_attestations_v2 WHERE mission_id=ODD::uuid;
 ASSERT a.verified_by='inherited' AND a.parent_id=F1::uuid AND a.goal_sha256=encode(sha256(convert_to('Synthetic goal','UTF8')),'hex')
  AND a.source=c1->'provenance','retry attestation bound';
 PERFORM pg_temp.expect(pg_temp.upd(ODD,format($q$engine='v1',status='planned',spec=%L$q$,good)),NULL,'retry planned');
 -- ... and a contractless retry of it, or a later re-pointing of a row without contract, is refused
 PERFORM pg_temp.expect(pg_temp.mission('f1000000-0000-4000-8000-000000000012',
  jsonb_build_object('authority',pg_temp.v1(c1),'retryOf',ODD)),'execution_contract_inheritance','contractless retry of an odd-id retry');
 PERFORM pg_temp.expect(pg_temp.upd('f1000000-0000-4000-8000-000000000009',format($q$policy=policy||'{"redoOf":%s}'$q$,to_jsonb(F1))),
  'execution_contract_inheritance','row without contract re-pointed at a contract parent');
 PERFORM pg_temp.expect(pg_temp.upd('f1000000-0000-4000-8000-000000000009',format($q$policy=policy||'{"retryOf":%s}'$q$,to_jsonb(ODD))),
  'execution_contract_inheritance','row without contract re-pointed at an odd-id contract retry');
 -- rows without a contract behave as before, including lineage to rows without a contract
 PERFORM pg_temp.expect(pg_temp.upd('f1000000-0000-4000-8000-000000000009',$q$policy=policy||'{"retryOf":"a1000000-0000-4000-8000-000000000004"}',goal='Changed'$q$),
  NULL,'row without contract unchanged behaviour');
 ASSERT (SELECT goal FROM public.paperworld_autonomous_missions_v5 WHERE id='f1000000-0000-4000-8000-000000000009')='Changed',
  'row without contract updated';
 -- cancelling a planned contract mission with its scope unchanged always works
 PERFORM pg_temp.expect(pg_temp.upd(ODD,$q$status='cancelled'$q$),NULL,'cancel a planned retry');
END $$;

-- An attestation that no longer matches the mission (here: the goal changed while the guard was off, or an
-- attestation recorded before the A1.3.1 binding columns existed) authorizes nothing and cannot be renewed.
BEGIN;
ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER paperworld_execution_authority_v2;
UPDATE public.paperworld_autonomous_missions_v5 SET goal='Replaced while unguarded' WHERE id='f1000000-0000-4000-8000-000000000001';
ALTER TABLE public.paperworld_autonomous_missions_v5 ENABLE TRIGGER paperworld_execution_authority_v2;
DO $$ BEGIN
 PERFORM pg_temp.expect(pg_temp.upd('f1000000-0000-4000-8000-000000000001',$q$status='queued'$q$),'execution_contract_unverified',
  'goal no longer matches the attestation');
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('f1000000-0000-4000-8000-000000000001')$q$,
  'execution_contract_unverified:attestation_mismatch','attestation cannot be renewed for another goal');
 PERFORM pg_temp.expect(pg_temp.mission('f1000000-0000-4000-8000-000000000013',
  jsonb_build_object('authority',pg_temp.v1(pg_temp.contract('f1000000-0000-4000-8000-000000000001')),
   'contract',pg_temp.contract('f1000000-0000-4000-8000-000000000001'),'retryOf','f1000000-0000-4000-8000-000000000001'),
  'Replaced while unguarded','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','queued'),'execution_contract_unverified','no inheritance from a stale attestation');
 -- an attestation without the binding (recorded before A1.3.1) authorizes nothing
 INSERT INTO public.paperworld_contract_attestations_v2(mission_id,owner_id,basis,contract,verified_by)
  SELECT id,owner_id,'owner_message',policy->'contract','server_owner_session' FROM public.paperworld_autonomous_missions_v5
  WHERE id='f1000000-0000-4000-8000-000000000002';
 PERFORM pg_temp.expect(pg_temp.upd('f1000000-0000-4000-8000-000000000002',$q$status='queued'$q$),'execution_contract_unverified',
  'legacy attestation without binding');
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('f1000000-0000-4000-8000-000000000002')$q$,
  'execution_contract_unverified:attestation_mismatch','legacy attestation is not silently upgraded');
END $$;
ROLLBACK;
-- the attest function refuses an empty goal (structure and provenance are otherwise valid)
BEGIN;
ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER paperworld_execution_authority_v2;
UPDATE public.paperworld_autonomous_missions_v5 SET goal='  ' WHERE id='f1000000-0000-4000-8000-000000000002';
ALTER TABLE public.paperworld_autonomous_missions_v5 ENABLE TRIGGER paperworld_execution_authority_v2;
DO $$ BEGIN
 PERFORM pg_temp.expect($q$SELECT pg_temp.attest('f1000000-0000-4000-8000-000000000002')$q$,'execution_contract_unverified:goal','empty goal');
END $$;
ROLLBACK;

-- ── Rollback: refused while a contract mission is executable; afterwards a freeze, never an unguarded table
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_execution_authority_v2_rollback.sql
\set ON_ERROR_STOP on
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2' AND NOT tgisinternal),
  'blocked rollback left the guard in place';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2_frozen'),'no freeze yet';
 UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled'
  WHERE policy ? 'contract' AND NOT public.paperworld_contract_inert_status_v2(status);
END $$;
\ir ../../sql/paperworld_execution_authority_v2_rollback.sql
\ir ../../sql/paperworld_execution_authority_v2_rollback.sql
DO $$
DECLARE c jsonb:=pg_temp.contract('e1000000-0000-4000-8000-000000000001');
BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname IN ('paperworld_execution_authority_v2','paperworld_execution_authority_v2_inherit')),
  'v2 guard replaced';
 ASSERT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2_frozen'),'freeze installed';
 -- a v2 writer that is still deployed fails closed
 PERFORM pg_temp.expect(format($q$SELECT pg_temp.ins('e1000000-0000-4000-8000-000000000001',%L)$q$,
  jsonb_build_object('authority',pg_temp.v1(c),'contract',c)),'execution_contract_frozen','new contract after rollback');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-00000000000a',$q$status='queued'$q$),'execution_contract_frozen',
  'contract draft made executable after rollback');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000004',$q$status='queued'$q$),'execution_contract_frozen',
  'cancelled contract reopened after rollback');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000004',$q$policy=policy-'contract'$q$),'execution_contract_frozen',
  'contract removed after rollback');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000005',$q$policy=policy-'retryOf'$q$),'execution_contract_frozen',
  'lineage changed after rollback');
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-000000000008',$q$status='cancelled'$q$),NULL,'cancel still works');
 -- A1.3.1: a retry or redo cannot shed its parent's contract to escape the freeze
 PERFORM pg_temp.expect($q$SELECT pg_temp.ins('e1000000-0000-4000-8000-000000000004','{"retryOf":"b1000000-0000-4000-8000-000000000004","retryDepth":1}')$q$,
  'execution_contract_frozen','contractless retry of a contract mission after rollback');
 PERFORM pg_temp.expect($q$SELECT pg_temp.ins('e1000000-0000-4000-8000-000000000004','{"redoOf":"0f100000-0000-0000-0000-000000000004"}')$q$,
  'execution_contract_frozen','contractless redo of an odd-id contract retry after rollback');
 PERFORM pg_temp.expect($q$SELECT pg_temp.ins('e1000000-0000-4000-8000-000000000004','{"redoOf":"not-a-uuid"}')$q$,
  'execution_contract_frozen','malformed parent while frozen');
 PERFORM pg_temp.expect($q$SELECT pg_temp.ins('e1000000-0000-4000-8000-000000000004','{"redoOf":null}')$q$,
  'execution_contract_frozen','null parent while frozen');
 PERFORM pg_temp.expect(pg_temp.upd('f1000000-0000-4000-8000-000000000009',$q$policy=policy||'{"redoOf":"b1000000-0000-4000-8000-000000000004"}'$q$),
  'execution_contract_frozen','row without contract re-pointed at a contract parent after rollback');
 PERFORM pg_temp.expect(pg_temp.upd('b1000000-0000-4000-8000-000000000004',$q$goal='Another goal'$q$),'execution_contract_frozen',
  'goal replaced after rollback');
 PERFORM pg_temp.expect(pg_temp.upd('f1000000-0000-4000-8000-000000000002',$q$engine='v1',spec='{"allowedPaths":["js/"],"maxFiles":2}'$q$),
  'execution_contract_frozen','engine set on a contract draft after rollback');
 -- retries of rows without a contract still work while frozen
 PERFORM pg_temp.ins('e1000000-0000-4000-8000-000000000005','{"retryOf":"f1000000-0000-4000-8000-000000000009","retryDepth":1}');
 -- A0 is untouched and rows without contracts behave as before
 PERFORM pg_temp.expect($q$SELECT pg_temp.ins('e1000000-0000-4000-8000-000000000002','{"authority":{"v":1,"mode":"code_change","writes":"yes","basis":"owner_message","protectedPaths":[]}}')$q$,
  'execution_authority_invalid','A0 still enforced');
 PERFORM pg_temp.ins('e1000000-0000-4000-8000-000000000003','{"source":"routine"}');
 UPDATE public.paperworld_autonomous_missions_v5 SET status='planned' WHERE id='e1000000-0000-4000-8000-000000000003';
END $$;
-- Re-applying v2 lifts the freeze and restores the full guard (the JS integration test runs against it next).
\ir ../../sql/paperworld_execution_authority_v2.sql
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2_frozen'),'freeze lifted';
 ASSERT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2'),'guard restored';
 PERFORM pg_temp.expect(pg_temp.upd('c1000000-0000-4000-8000-00000000000a',$q$status='queued'$q$),'execution_contract_unverified',
  'restored guard requires authorization');
END $$;

\echo 'execution authority v2: all assertions passed'
