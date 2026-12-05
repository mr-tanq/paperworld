-- Synthetic PostgreSQL test for Shared Autonomy A1.7 (every automatic or owner-visible source writes its own v2 contract).
-- Builds the A1.6 stack (V5 Task Engine, A0, registry, v2 guard with its A1.7 luna_finding rule, A1.4 proposals and
-- diagnostic boundary, the routine tables and the A1.6 routine contracts, the L4 findings and the L8 finding guard), adds
-- the initiatives switch (sql/paperworld_initiatives_v1.sql adds only that column besides its cron job, which is not
-- installed here) and the Copilot pilot queue, then applies sql/paperworld_source_contracts_v1.sql twice (re-runnable).
-- Afterwards tests/integration/source-contracts-postgres.cjs runs the real watcher, dispatcher and mission API.
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\ir paperworld-a1-6-routine-contracts.sql
ALTER TABLE public.paperworld_autonomous_controller_v5 ADD COLUMN IF NOT EXISTS initiatives_paused boolean NOT NULL DEFAULT false;
\ir ../../sql/paperworld_v5_copilot_pilot.sql
-- the pre-A1.7 finding writer, to prove the rollback restores it byte for byte
CREATE TABLE public.a17_before AS SELECT md5(prosrc) AS writer,(SELECT to_jsonb(c) FROM public.paperworld_autonomous_controller_v5 c) AS ctrl
 FROM pg_proc WHERE proname='paperworld_luna_create_finding_task_v1';
\ir ../../sql/paperworld_source_contracts_v1.sql
\ir ../../sql/paperworld_source_contracts_v1.sql

CREATE SCHEMA a17;
-- Synthetic L4 builders (as tests/sql/paperworld-luna-finding-tasks.sql): a verified inspection and a finding.
CREATE FUNCTION a17.insp(owner uuid,run bigint) RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,
  run_started_at,run_updated_at,artifact_id,artifact_created_at,artifact_bytes,artifact_sha256,artifact_digest_verified,
  report_bytes,report_sha256,generated_at,sources,summary,checks_count,applied)
 VALUES(owner,'data_health','paperworld-listening-health-v2','luna-data-health.yml','mr-tanq/paperworld',run,1,repeat('a',40),
  '2027-03-01T10:00Z','2027-03-01T10:05Z',run+1000,'2027-03-01T10:04Z',900,lpad(to_hex(run),64,'e'),true,
  2000,lpad(to_hex(run),64,'d'),'2027-03-01T10:03Z','{}','{}',1,true) RETURNING id $$;
CREATE FUNCTION a17.finding(owner uuid,insp uuid,check_id text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; area text:=CASE WHEN check_id LIKE 'actions.%' THEN 'actions' ELSE left(split_part(check_id,'.',1),20) END;
BEGIN
 INSERT INTO public.paperworld_luna_checks_v1(inspection_id,owner_id,check_id,area,repo,status,state,reason,evidence,finding_use)
 VALUES(insp,owner,check_id,area,'concerts','stale','stale','schedule_not_running','{}','open_or_resolve') ON CONFLICT DO NOTHING;
 INSERT INTO public.paperworld_luna_findings_v1 AS x(owner_id,kind,check_id,check_key,fingerprint,area,repo,status,state,reason,
  is_current_cause,occurrences,first_seen_at,last_seen_at,last_evaluated_at,last_inspection_id)
 VALUES(owner,'data_health',check_id,encode(sha256(convert_to('data_health|'||check_id,'UTF8')),'hex'),
  encode(sha256(convert_to('data_health|'||check_id||'|schedule_not_running','UTF8')),'hex'),area,'concerts','open','stale',
  'schedule_not_running',true,2,'2027-02-20T08:00Z','2027-03-01T10:03Z','2027-03-01T10:03Z',insp)
 RETURNING x.id INTO v;
 RETURN v;
END $$;
-- 'ok:<result>' or the error text; refuses() matches the error with a POSIX regular expression
-- (a write reports its row count, so a refusal check can never pass vacuously on zero rows)
CREATE FUNCTION a17.try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; n bigint;
BEGIN
 IF p_sql ~* '^\s*select' THEN EXECUTE p_sql INTO r; RETURN 'ok:'||coalesce(r,'null'); END IF;
 EXECUTE p_sql; GET DIAGNOSTICS n=ROW_COUNT; RETURN 'ok:rows='||n;
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $$;
CREATE FUNCTION a17.refuses(p_sql text,p_error text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text:=a17.try(p_sql);
BEGIN IF got !~ p_error THEN RAISE EXCEPTION '% — expected %, got %',p_label,p_error,got; END IF; END $$;
CREATE FUNCTION a17.ci_contract(p_owner uuid,p_mission uuid,p_key text,p_run text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('v',2,'registry',2,'director','pokemon-director','project','pokemon','repository','mr-tanq/pokemon-echoes',
  'mode','code_change','writes',true,'capabilities','["plan","read_repo","write_branch","run_tests","draft_pr"]'::jsonb,
  'subject',jsonb_build_object('owner',p_owner,'mission',p_mission),
  'provenance',jsonb_build_object('basis','ci_initiative','ref',jsonb_build_object('initiativeKey',p_key,'run',p_run)),
  'protectedPaths','[".github/"]'::jsonb,
  'boundaries','{"maxFiles":6,"merge":"owner_switch","deploy":"never","additionalSpendUsd":0}'::jsonb) $$;
-- exactly the policy paperworld-watch writes (initiativePolicy)
CREATE FUNCTION a17.ci_policy(p_contract jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('maxSteps',5,'maxAiCalls',0,'maxAttempts',2,'additionalSpendUsd',0,'noAutoMerge',true,'noAutoDeploy',true,
  'permissions','[]'::jsonb,'initiative',true,'initiativeKey',p_contract#>>'{provenance,ref,initiativeKey}',
  'initiativeWorkflow',split_part(p_contract#>>'{provenance,ref,initiativeKey}',':',2),
  'initiativeRun',p_contract#>>'{provenance,ref,run}','contract',p_contract) $$;
CREATE FUNCTION a17.ci_row(p_workflow text,p_run text DEFAULT '7') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE k text:='ci:'||p_workflow||':'||repeat('b',40); v uuid:=public.paperworld_initiative_mission_id_v2('pokemon',k);
BEGIN
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES(v,'11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','Fix the failing CI workflow '||p_workflow,
  'draft',a17.ci_policy(a17.ci_contract('11111111-1111-4111-8111-111111111111',v,k,
   'https://github.com/mr-tanq/pokemon-echoes/actions/runs/'||p_run)));
 RETURN v;
END $$;
CREATE FUNCTION a17.spec() RETURNS jsonb LANGUAGE sql AS $$
 SELECT '{"projectId":"pokemon","title":"Fix the failing CI workflow","summary":"Make the failing workflow pass again.",
  "acceptance":["The workflow passes on main"],"requiredTests":["godot_smoke"],"allowedPaths":["scripts/","scenes/"],"maxFiles":3,
  "directorId":"pokemon-director","repository":"mr-tanq/pokemon-echoes","noAutoMerge":true,"noAutoDeploy":true}'::jsonb $$;

-- 0. Production parity: the A1.7 objects and exactly one new mission trigger.
DO $$ BEGIN
 ASSERT (SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger
  WHERE tgrelid='public.paperworld_autonomous_missions_v5'::regclass AND NOT tgisinternal AND tgname LIKE 'paperworld_%')
  @> array['paperworld_execution_authority_v1','paperworld_execution_authority_v2','paperworld_execution_authority_v2_inherit',
   'paperworld_initiative_standing_v1','paperworld_luna_task_guard_missions_v1','paperworld_routine_standing_v1'],'trigger set';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_v1_finding_contract(uuid,uuid,uuid,integer)','execute'),'builder internal';
 ASSERT NOT has_function_privilege('anon','public.paperworld_v1_finding_contract(uuid,uuid,uuid,integer)','execute'),'builder internal (anon)';
 ASSERT has_function_privilege('authenticated','public.paperworld_luna_create_finding_task_v1(uuid,text)','execute'),'owner writer kept';
 ASSERT NOT has_function_privilege('anon','public.paperworld_luna_create_finding_task_v1(uuid,text)','execute'),'anon cannot create';
 ASSERT (SELECT prosecdef FROM pg_proc WHERE proname='paperworld_initiative_standing_v1'),'standing trigger is security definer';
END $$;

-- 1. The finding contract builder: ids only, non-executable, structure-checked.
DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; f uuid:='f7000000-0000-4000-8000-000000000001';
 m uuid:='f7000000-0000-4000-8000-000000000002'; c jsonb;
BEGIN
 c:=public.paperworld_v1_finding_contract(o,f,m);
 ASSERT c=jsonb_build_object('v',2,'registry',2,'director','listening-director','project','listening','repository','mr-tanq/concerts',
  'mode','conversation','writes',false,'capabilities','[]'::jsonb,'subject',jsonb_build_object('owner',o,'mission',m),
  'provenance',jsonb_build_object('basis','luna_finding','ref',jsonb_build_object('findingId',f)),'protectedPaths','[]'::jsonb,
  'boundaries','{"maxFiles":6,"merge":"never","deploy":"never","additionalSpendUsd":0}'::jsonb),'exact finding contract: '||c;
 ASSERT public.paperworld_execution_contract_structure_v2(c,o,'listening') IS NULL,'valid';
 ASSERT public.paperworld_v1_finding_contract(o,f,m,99)#>>'{boundaries,maxFiles}'=(SELECT max_files::text FROM public.paperworld_directors_v1 WHERE id='listening-director'),'capped';
 ASSERT public.paperworld_v1_finding_contract(NULL,f,m) IS NULL AND public.paperworld_v1_finding_contract(o,NULL,m) IS NULL
  AND public.paperworld_v1_finding_contract(o,f,NULL) IS NULL AND public.paperworld_v1_finding_contract(o,f,m,0) IS NULL,'fail closed';
 -- a finding contract can never grant writes
 ASSERT public.paperworld_execution_contract_structure_v2(c||'{"writes":true,"mode":"code_change"}'::jsonb||
  '{"capabilities":["plan","read_repo","write_branch","run_tests","draft_pr"]}'::jsonb,o,'listening')='basis_cannot_write','never writes';
END $$;

-- 2. The finding writer as the signed-in owner: its own immutable, non-executable contract; the task stays planned.
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; f uuid; p jsonb; r jsonb; m record; mid uuid; n int;
BEGIN
 f:=a17.finding(o,a17.insp(o,71),'actions.concerts.fetch_identity.schedule');
 PERFORM set_config('a17.finding',f::text,false);
 p:=public.paperworld_luna_finding_task_preview_v1(f);
 r:=public.paperworld_luna_create_finding_task_v1(f,p->>'digest');
 ASSERT r->>'state'='planned','created: '||r;
 mid:=(r->>'missionId')::uuid; PERFORM set_config('a17.task',mid::text,false);
 SELECT * INTO m FROM public.paperworld_autonomous_missions_v5 WHERE id=mid;
 ASSERT m.status='planned' AND m.engine='v1' AND jsonb_typeof(m.spec)='object','planned by the V5 planner';
 ASSERT m.policy->'contract'=public.paperworld_v1_finding_contract(o,f,mid),'exact contract';
 ASSERT (m.policy-'contract')=jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,'additionalSpendUsd',0,
  'noAutoMerge',true,'noAutoDeploy',true,'noAutoAssign',true,'source','luna_finding','taskMode',m.policy->'taskMode',
  'findingId',f,'fingerprint',m.policy->'fingerprint','specDigest',p->>'digest','inspectionId',m.policy->'inspectionId'),
  'the policy is the pre-A1.7 policy plus the contract: '||m.policy;
 ASSERT NOT (m.policy ? 'authority'),'no owner authority';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_contract_attestations_v2 WHERE mission_id=mid),'not attested';
 -- one active task per finding, as before
 ASSERT public.paperworld_luna_create_finding_task_v1(f,p->>'digest')->>'state'='task_exists','one active task';
 SELECT count(*) INTO n FROM public.paperworld_autonomous_steps_v5 WHERE mission_id=mid; ASSERT n=0,'no steps';
END $$;
SELECT set_config('request.jwt.claim.sub','',false);
-- never executable, never changed, even attested (the database verifies the finding)
DO $$
DECLARE mid text:=current_setting('a17.task'); n int;
BEGIN
 PERFORM a17.refuses(format('select public.paperworld_v5_queue_task(%L)',mid),'luna_task_not_executable','queue_task');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='queued' where id=%L$q$,mid),'execution_contract_denied|luna_task_not_executable|execution_contract_frozen','direct queue');
 -- a finding task drafted by hand (as a compromised path could) and attested by the database (the finding is the
 -- owner's) may be planned, and is still never queued
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES('f7000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening',
  'Attested finding task','draft',jsonb_build_object('source','luna_finding','executionMode','draft_review_only','maxAiCalls',0,
  'contract',public.paperworld_v1_finding_contract('11111111-1111-4111-8111-111111111111',current_setting('a17.finding')::uuid,
   'f7000000-0000-4000-8000-000000000005')));
 ASSERT public.paperworld_execution_contract_attest_v2('f7000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111')='database_record','finding attested';
 UPDATE public.paperworld_autonomous_missions_v5 SET status='planned',engine='v1',spec=(SELECT spec FROM public.paperworld_autonomous_missions_v5 WHERE id=mid::uuid)
  WHERE id='f7000000-0000-4000-8000-000000000005';
 PERFORM a17.refuses($q$update public.paperworld_autonomous_missions_v5 set status='queued' where id='f7000000-0000-4000-8000-000000000005'$q$,
  'execution_contract_denied|luna_task_not_executable','attested, still never queued');
 PERFORM a17.refuses($q$select public.paperworld_v5_queue_task('f7000000-0000-4000-8000-000000000005')$q$,
  'execution_contract_denied|luna_task_not_executable','attested, queue_task refused');
 UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled' WHERE id='f7000000-0000-4000-8000-000000000005';
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='running' where id=%L$q$,mid),'execution_contract_denied|luna_task_not_executable|execution_contract_frozen','never running');
 -- with the Luna task guard bypassed (as a compromised path), the v2 luna_finding rule still refuses
 ALTER TABLE public.paperworld_autonomous_missions_v5 DISABLE TRIGGER paperworld_luna_task_guard_missions_v1;
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='queued' where id=%L$q$,mid),'execution_contract_denied','v2 alone refuses the queue');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=policy-'source' where id=%L$q$,mid),'execution_contract_lineage_immutable','v2 keeps the source');
 ALTER TABLE public.paperworld_autonomous_missions_v5 ENABLE TRIGGER paperworld_luna_task_guard_missions_v1;
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{contract,writes}','true') where id=%L$q$,mid),
  'execution_contract_immutable','contract immutable');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=policy-'contract' where id=%L$q$,mid),
  'execution_contract_immutable','contract cannot be dropped');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set goal='Something else' where id=%L$q$,mid),
  'execution_contract_goal_immutable','goal immutable');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set spec=jsonb_set(spec,'{maxFiles}','9') where id=%L$q$,mid),
  'execution_contract_scope_immutable','plan immutable');
 -- a retry or redo of the task (even carrying its exact contract) is refused
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  select gen_random_uuid(),owner_id,thread_id,project_id,goal,'draft',policy||jsonb_build_object('retryOf',id::text)
  from public.paperworld_autonomous_missions_v5 where id=%L$q$,mid),'luna_task_not_executable|execution_contract_inheritance','no retry');
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  select gen_random_uuid(),owner_id,thread_id,project_id,goal,'draft',(policy-'contract')||jsonb_build_object('redoOf',id::text)
  from public.paperworld_autonomous_missions_v5 where id=%L$q$,mid),'luna_task_not_executable|execution_contract_inheritance','no redo');
 -- the Copilot pilot and the simulation queue refuse it
 PERFORM a17.refuses(format('select public.paperworld_v5_queue_copilot_pilot(%L)',mid),'ok:false','pilot');
 ASSERT a17.try(format($q$select public.paperworld_v5_queue_mission(%L,'simulation')$q$,mid)) NOT LIKE 'ok:true','simulation';
 SELECT count(*) INTO n FROM public.paperworld_autonomous_steps_v5 WHERE mission_id=mid::uuid; ASSERT n=0,'still no steps';
 ASSERT (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE id=mid::uuid)='planned','still planned';
 -- a finding contract on a row that is not a finding task (no source marker) is refused, also as a plan
 PERFORM a17.refuses($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('f7000000-0000-4000-8000-000000000009','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening','x','draft',
  jsonb_build_object('contract',public.paperworld_v1_finding_contract('11111111-1111-4111-8111-111111111111',current_setting('a17.finding')::uuid,
   'f7000000-0000-4000-8000-000000000009')))$q$,'execution_contract_denied','finding contract without the finding marker');
 -- the owner can always cancel it
 UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled' WHERE id=mid::uuid;
END $$;
-- a forged finding reference (another owner's finding, or none) is refused at insert
DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; b uuid:='22222222-2222-4222-8222-222222222222'; fb uuid;
 m uuid:='f7000000-0000-4000-8000-000000000003';
BEGIN
 fb:=a17.finding(b,a17.insp(b,72),'actions.concerts.fetch_identity.schedule');
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values(%L,%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening','x','draft',jsonb_build_object('source','luna_finding','contract',
  public.paperworld_v1_finding_contract(%L,%L,%L)))$q$,m,o,o,fb,m),'execution_contract_provenance','another owner''s finding');
END $$;

-- 3. Owner drafts (mission API): non-executable; never attested, planned, queued, simulated or piloted.
DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; mid uuid:='d7000000-0000-4000-8000-000000000001'; c jsonb;
BEGIN
 c:=jsonb_build_object('v',2,'registry',2,'director','pokemon-director','project','pokemon','repository','mr-tanq/pokemon-echoes',
  'mode','conversation','writes',false,'capabilities','[]'::jsonb,'subject',jsonb_build_object('owner',o,'mission',mid),
  'provenance',jsonb_build_object('basis','owner_draft','ref',jsonb_build_object('missionId',mid)),'protectedPaths','[]'::jsonb,
  'boundaries','{"maxFiles":6,"merge":"never","deploy":"never","additionalSpendUsd":0}'::jsonb);
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES(mid,o,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','Safe, bounded pilot','draft',
  '{"maxSteps":4,"maxAiCalls":0,"maxAttempts":2,"permissions":[],"additionalSpendUsd":0,"noAutoMerge":true,"noAutoDeploy":true}'::jsonb||jsonb_build_object('contract',c));
 ASSERT a17.try(format('select public.paperworld_execution_contract_attest_v2(%L,%L)',mid,o)) NOT LIKE 'ok:%database_record%'
  AND NOT EXISTS(SELECT 1 FROM public.paperworld_contract_attestations_v2 WHERE mission_id=mid),'never attested: '||a17.try(format('select public.paperworld_execution_contract_attest_v2(%L,%L)',mid,o));
 ASSERT a17.try(format('select public.paperworld_v5_plan_task(%L,%L)',mid,a17.spec())) NOT LIKE 'ok:true','never planned';
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='queued' where id=%L$q$,mid),'execution_contract_unverified','never queued');
 ASSERT a17.try(format('select public.paperworld_v5_queue_copilot_pilot(%L)',mid)) NOT LIKE 'ok:true','never piloted';
 ASSERT a17.try(format($q$select public.paperworld_v5_queue_mission(%L,'simulation')$q$,mid)) NOT LIKE 'ok:true','never simulated';
 ASSERT (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE id=mid)='draft' AND
  (SELECT engine FROM public.paperworld_autonomous_missions_v5 WHERE id=mid) IS NULL,'still an inert draft';
 -- a draft contract can never be turned into a writing one, nor be swapped
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{contract,writes}','true') where id=%L$q$,mid),
  'execution_contract_immutable','no mutation into a writing contract');
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('d7000000-0000-4000-8000-000000000002',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','x','draft',%L)$q$,o,
  jsonb_build_object('contract',jsonb_set(jsonb_set(c,'{subject,mission}','"d7000000-0000-4000-8000-000000000002"'),'{writes}','true')
   ||'{"mode":"code_change","capabilities":["plan","read_repo","write_branch","run_tests","draft_pr"]}'::jsonb)),
  'basis_cannot_write','a writing owner draft');
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('d7000000-0000-4000-8000-000000000003',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','x','draft',%L)$q$,o,
  jsonb_build_object('contract',jsonb_set(c,'{subject,mission}','"d7000000-0000-4000-8000-000000000003"'))),
  'execution_contract_provenance','a draft contract of another mission');
END $$;

-- 4. CI initiatives: their own contract and trusted provenance; attested before planning; the initiatives switch at
--    every execution boundary.
DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; mid uuid; k text; p jsonb;
BEGIN
 mid:=a17.ci_row('501'); PERFORM set_config('a17.ci',mid::text,false);
 ASSERT NOT (SELECT policy ? 'authority' OR policy ? 'confirmation' OR policy ? 'retryOf' OR policy ? 'routineId'
  FROM public.paperworld_autonomous_missions_v5 WHERE id=mid),'nothing inherited';
 -- not executable before its attestation
 PERFORM a17.refuses(format('select public.paperworld_v5_plan_task(%L,%L)',mid,a17.spec()),'execution_contract_unverified','plan before attestation');
 ASSERT public.paperworld_execution_contract_attest_v2(mid,o)='database_record','the database verifies the CI provenance';
 ASSERT public.paperworld_v5_plan_task(mid,a17.spec()),'planned';
 ASSERT public.paperworld_v5_queue_task(mid),'queued';
 -- protected .github/ and maxFiles hold on the plan
 mid:=a17.ci_row('502');
 PERFORM public.paperworld_execution_contract_attest_v2(mid,o);
 -- (the V5 planner already refuses such a spec; a direct write meets the contract's own boundary)
 ASSERT NOT public.paperworld_v5_plan_task(mid,jsonb_set(a17.spec(),'{allowedPaths}','[".github/workflows/"]')),'planner refuses';
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='planned',engine='v1',spec=%L where id=%L$q$,
  jsonb_set(a17.spec(),'{allowedPaths}','[".github/workflows/"]'),mid),'execution_contract_protected_path','CI may not touch .github/');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='planned',engine='v1',spec=%L where id=%L$q$,
  jsonb_set(a17.spec(),'{maxFiles}','7'),mid),'execution_contract_boundary','CI keeps maxFiles');
 -- forged rows: an id not derived from the key, another run, an owner authority, a copied owner contract, no marker
 k:='ci:503:'||repeat('b',40);
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('c7000000-0000-4000-8000-000000000001',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','x','draft',%L)$q$,o,
  a17.ci_policy(a17.ci_contract(o,'c7000000-0000-4000-8000-000000000001',k,'https://github.com/mr-tanq/pokemon-echoes/actions/runs/7'))),
  'execution_contract_provenance','id not derived from the key');
 mid:=public.paperworld_initiative_mission_id_v2('pokemon',k);
 p:=a17.ci_policy(a17.ci_contract(o,mid,k,'https://github.com/mr-tanq/pokemon-echoes/actions/runs/7'));
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values(%L,%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','x','draft',%L)$q$,mid,o,
  jsonb_set(p,'{initiativeRun}','"https://github.com/mr-tanq/pokemon-echoes/actions/runs/8"')),'execution_contract_provenance','another run');
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values(%L,%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','x','draft',%L)$q$,mid,o,
  p||'{"authority":{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}}'::jsonb),
  'execution_contract_v1_mismatch','an inherited owner authority');
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values(%L,%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','x','draft',%L)$q$,mid,o,p-'initiative'),
  'execution_contract_provenance','no initiative marker');
 PERFORM a17.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values(%L,%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','x','draft',%L)$q$,mid,'22222222-2222-4222-8222-222222222222',p),
  'subject_owner_mismatch','another owner');
 -- a CI contract cannot be widened or changed after insert
 mid:=a17.ci_row('504');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{contract,protectedPaths}','[]') where id=%L$q$,mid),
  'execution_contract_immutable','protected paths immutable');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{initiativeRun}','"https://github.com/mr-tanq/pokemon-echoes/actions/runs/9"') where id=%L$q$,mid),
  'lineage_immutable','run immutable');
END $$;
-- the initiatives switch: paused refuses planning and queueing in the transition's own transaction; in-flight unchanged
DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; mid uuid; running uuid:=current_setting('a17.ci')::uuid;
BEGIN
 mid:=a17.ci_row('505'); PERFORM public.paperworld_execution_contract_attest_v2(mid,o);
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=true;
 PERFORM a17.refuses(format('select public.paperworld_v5_plan_task(%L,%L)',mid,a17.spec()),'initiative_standing_revoked','paused: no plan');
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=false;
 ASSERT public.paperworld_v5_plan_task(mid,a17.spec()),'planned once resumed';
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=true;
 PERFORM a17.refuses(format('select public.paperworld_v5_queue_task(%L)',mid),'initiative_standing_revoked','paused: no queue');
 ASSERT (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE id=mid)='planned','stays planned';
 -- an in-flight initiative is not an execution boundary: it may still stop, finish or be cancelled
 UPDATE public.paperworld_autonomous_missions_v5 SET status='needs_you',last_error='agent_no_changes' WHERE id=running;
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=false;
 -- dispatch off also refuses
 UPDATE public.paperworld_autonomous_controller_v5 SET dispatch_enabled=false;
 ASSERT a17.try(format('select public.paperworld_v5_queue_task(%L)',mid))<>'ok:true','dispatch off: queue_task refuses';
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='queued' where id=%L$q$,mid),
  'initiative_standing_revoked','dispatch off: a direct queue is refused too');
 UPDATE public.paperworld_autonomous_controller_v5 SET dispatch_enabled=true;
 ASSERT public.paperworld_v5_queue_task(mid),'queued when on';
 -- in-flight (A1.6 parity): a queued initiative waiting for budget resumes while initiatives are paused, and an
 -- update that keeps the status is not a boundary
 UPDATE public.paperworld_autonomous_missions_v5 SET status='paused_budget' WHERE id=mid;
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=true;
 UPDATE public.paperworld_autonomous_missions_v5 SET status='queued' WHERE id=mid;
 UPDATE public.paperworld_autonomous_missions_v5 SET last_error='synthetic' WHERE id=mid;
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=false;
END $$;
-- a legacy initiative row (no contract, as the 7 production rows) keeps its lineage and the switch too
DO $$
DECLARE o uuid:='11111111-1111-4111-8111-111111111111'; mid uuid:='c7000000-0000-4000-8000-000000000002';
BEGIN
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES(mid,o,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','pokemon','Fix the legacy CI run','draft',
  '{"maxSteps":5,"maxAiCalls":0,"maxAttempts":2,"permissions":[],"additionalSpendUsd":0,"noAutoMerge":true,"noAutoDeploy":true,
    "initiative":true,"initiativeKey":"ci:9:cccccccccccccccccccccccccccccccccccccccc","initiativeWorkflow":"9",
    "initiativeRun":"https://github.com/mr-tanq/pokemon-echoes/actions/runs/9"}'::jsonb);
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=policy-'initiative' where id=%L$q$,mid),
  'initiative_lineage_immutable','legacy marker immutable');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{initiativeKey}','"ci:9:dd"') where id=%L$q$,mid),
  'initiative_lineage_immutable','legacy key immutable');
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=policy||'{"retryOf":"c7000000-0000-4000-8000-000000000003"}' where id=%L$q$,mid),
  'initiative_lineage_immutable','no lineage added');
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=true;
 PERFORM a17.refuses(format('select public.paperworld_v5_plan_task(%L,%L)',mid,a17.spec()),'initiative_standing_revoked','legacy: paused');
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=false;
 -- non-initiative missions are untouched by the switch
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=true;
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 VALUES('c7000000-0000-4000-8000-000000000004',o,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','studio','Private research','draft','{"maxAiCalls":0}');
 UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled' WHERE id='c7000000-0000-4000-8000-000000000004';
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=false;
END $$;

-- a planned finding task (it must stay guarded after the A1.7 rollback and must not block the v2 rollback)
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
DO $$
DECLARE f uuid:=a17.finding('11111111-1111-4111-8111-111111111111',a17.insp('11111111-1111-4111-8111-111111111111',73),'actions.concerts.enrich.schedule');
BEGIN
 ASSERT public.paperworld_luna_create_finding_task_v1(f,public.paperworld_luna_finding_task_preview_v1(f)->>'digest')->>'state'='planned','planned again';
END $$;
SELECT set_config('request.jwt.claim.sub','',false);
-- 5. Rollbacks. The A1.7 rollback restores the pre-A1.7 writer byte for byte and never touches the controller; the
--    v2 rollback is not blocked by planned (never executable) finding tasks.
UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=true;
CREATE TABLE public.a17_ctrl AS SELECT to_jsonb(c) AS ctrl FROM public.paperworld_autonomous_controller_v5 c;
\ir ../../sql/paperworld_source_contracts_v1_rollback.sql
\ir ../../sql/paperworld_source_contracts_v1_rollback.sql
DO $$ BEGIN
 ASSERT (SELECT md5(prosrc) FROM pg_proc WHERE proname='paperworld_luna_create_finding_task_v1')=(SELECT writer FROM public.a17_before),
  'the pre-A1.7 writer, byte for byte';
 ASSERT (SELECT to_jsonb(c) FROM public.paperworld_autonomous_controller_v5 c)=(SELECT ctrl FROM public.a17_ctrl),'controller untouched';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_initiative_standing_v1'),'standing trigger removed';
 ASSERT to_regprocedure('public.paperworld_v1_finding_contract(uuid,uuid,uuid,integer)') IS NULL,'builder removed';
 -- rows written under A1.7 stay guarded: a finding task is still never queued
 PERFORM a17.refuses(format($q$update public.paperworld_autonomous_missions_v5 set status='queued' where policy#>>'{contract,provenance,basis}'='luna_finding' and status='planned'$q$),
  'execution_contract_denied|luna_task_not_executable|execution_contract_frozen','still guarded after the rollback');
END $$;
UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=false;
\ir ../../sql/paperworld_source_contracts_v1.sql

-- any executable contract mission blocks the v2 rollback
\set ON_ERROR_STOP off
\ir ../../sql/paperworld_execution_authority_v2_rollback.sql
\set ON_ERROR_STOP on
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2_frozen'),'blocked by the queued CI initiative';
 -- cancel every executable contract mission EXCEPT the planned finding tasks
 UPDATE public.paperworld_autonomous_missions_v5 SET status='cancelled'
  WHERE policy ? 'contract' AND NOT public.paperworld_contract_inert_status_v2(status) AND policy->>'source' IS DISTINCT FROM 'luna_finding';
 ASSERT EXISTS(SELECT 1 FROM public.paperworld_autonomous_missions_v5 WHERE policy->>'source'='luna_finding' AND status='planned'),'a planned finding task';
END $$;
\ir ../../sql/paperworld_execution_authority_v2_rollback.sql
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2_frozen'),'v2 rollback applied with planned finding tasks';
 -- frozen: the A1.7 writers fail closed (a finding task is refused, the planned one still never queues)
 PERFORM a17.refuses($q$update public.paperworld_autonomous_missions_v5 set status='queued' where policy->>'source'='luna_finding' and status='planned'$q$,
  'execution_contract_denied|luna_task_not_executable|execution_contract_frozen','frozen: never queued');
END $$;
-- restore the full guard for the JS integration test
\ir ../../sql/paperworld_execution_authority_v2.sql
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='paperworld_execution_authority_v2_frozen'),'guard restored';
 UPDATE public.paperworld_autonomous_controller_v5 SET initiatives_paused=false,engine='v1',dispatch_enabled=true;
END $$;
DROP TABLE public.a17_before; DROP TABLE public.a17_ctrl;
\echo 'A1.7 source contracts: all SQL assertions passed'
