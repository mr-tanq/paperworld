-- Synthetic PostgreSQL test for Shared Autonomy A1.6 (routines write Authority Contract v2).
-- Builds the A1.5 stack (V5 Task Engine, A0, registry, v2 guard, A1.4 proposals and diagnostic boundary, the production
-- routine tables and Phase 5 writer, the L8 finding guard), then applies sql/paperworld_routine_contracts_v1.sql twice
-- (re-runnable) and checks the routine writer with the production trigger set. Afterwards
-- tests/integration/routine-contracts-postgres.cjs runs concurrency, retries, redo and the JS contract checks.
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\ir paperworld-a1-5-retry-redo.sql
\ir ../../sql/paperworld_routine_contracts_v1.sql
\ir ../../sql/paperworld_routine_contracts_v1.sql

-- Production parity (read-only check 2026-12-05): the routine table keeps exactly its schedule trigger.
DO $$ BEGIN
 ASSERT (SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger
  WHERE tgrelid='public.paperworld_routines_v1'::regclass AND NOT tgisinternal)=array['paperworld_routines_schedule_v1'],
  'routine triggers as in production';
END $$;

-- Synthetic owners' Matt threads are in the A1.4 stack (OWNER: ...aa1, OTHER: bbb...1).
CREATE FUNCTION pg_temp.routine(p_id uuid,p_project text,p_goal text,p_owner uuid DEFAULT '11111111-1111-4111-8111-111111111111',
 p_thread uuid DEFAULT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') RETURNS timestamptz LANGUAGE plpgsql AS $$
DECLARE s timestamptz;
BEGIN
 INSERT INTO public.paperworld_routines_v1(id,owner_id,thread_id,project_id,goal,enabled,day_of_week,local_hour,local_minute)
 VALUES(p_id,p_owner,p_thread,p_project,p_goal,true,extract(dow from now() at time zone 'Europe/Amsterdam')::int,3,15);
 -- the last genuine local occurrence (within the past week): due now
 s:=public.paperworld_routine_slot_after(extract(dow from now() at time zone 'Europe/Amsterdam')::int,3,15,'Europe/Amsterdam',
  now()-interval '7 days');
 IF s>now() THEN s:=s-interval '7 days'; END IF;
 UPDATE public.paperworld_routines_v1 SET next_review_at=s WHERE id=p_id;
 RETURN s;
END $$;
CREATE FUNCTION pg_temp.refuses(p_sql text,p_error text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
 BEGIN EXECUTE p_sql; got:='no error';
 EXCEPTION WHEN others THEN got:=SQLERRM; END;
 IF position(p_error in got)=0 THEN RAISE EXCEPTION '% — expected %, got %',p_label,p_error,got; END IF;
END $$;
CREATE FUNCTION pg_temp.expected(p_owner uuid,p_mission uuid,p_routine uuid,p_slot timestamptz,p_project text,p_writes boolean)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('v',2,'registry',2,
  'director',CASE p_project WHEN 'listening' THEN 'listening-director' ELSE 'pokemon-director' END,'project',p_project,
  'repository',CASE p_project WHEN 'listening' THEN 'mr-tanq/concerts' ELSE 'mr-tanq/pokemon-echoes' END,
  'mode',CASE WHEN p_writes THEN 'code_change' ELSE 'conversation' END,'writes',p_writes,
  'capabilities',CASE WHEN p_writes THEN '["plan","read_repo","write_branch","run_tests","draft_pr"]'::jsonb ELSE '[]'::jsonb END,
  'subject',jsonb_build_object('owner',p_owner,'mission',p_mission),
  'provenance',jsonb_build_object('basis','routine','ref',jsonb_build_object('routineId',p_routine,'scheduledAt',to_jsonb(p_slot)#>>'{}')),
  'protectedPaths','[]'::jsonb,
  'boundaries','{"maxFiles":6,"merge":"owner_switch","deploy":"never","additionalSpendUsd":0}'::jsonb)
$$;
-- A synthetic interruption: the queue step fails for a goal that asks for it (like the Phase 5 test's QUEUE_FAILS).
CREATE FUNCTION public.a16_fail_queue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.paperworld_autonomous_missions_v5 m WHERE m.id=new.mission_id AND m.goal LIKE '%QUEUE_FAILS%')
 THEN RAISE EXCEPTION 'synthetic queue failure'; END IF;
 RETURN new;
END $$;
CREATE TRIGGER a16_fail_queue BEFORE INSERT ON public.paperworld_autonomous_steps_v5 FOR EACH ROW EXECUTE FUNCTION public.a16_fail_queue();

-- 1. Standing decision on: a Listening routine writes the exact v2 contract, is attested by the database, then planned
--    and queued, in one transaction.
DO $$
DECLARE O constant uuid:='11111111-1111-4111-8111-111111111111';
DECLARE R constant uuid:='c6000000-0000-4000-8000-000000000001';
DECLARE s timestamptz; m uuid; row record; a record;
BEGIN
 ASSERT (SELECT routines_start_work FROM public.paperworld_autonomous_controller_v5 WHERE singleton),'Phase 5 switch on';
 s:=pg_temp.routine(R,'listening','Έλεγξε ότι η καρτέλα Self ενημερώνεται');
 m:=public.paperworld_v1_stage_routine_draft(R,s);
 ASSERT m IS NOT NULL,'staged';
 SELECT * INTO row FROM public.paperworld_autonomous_missions_v5 WHERE id=m;
 ASSERT row.status='queued' AND row.engine='v1','started';
 ASSERT row.policy->'contract'=pg_temp.expected(O,m,R,s,'listening',true),'exact contract: '||(row.policy->'contract')::text;
 ASSERT row.policy->'authority' IS NULL,'a routine contract carries no v1 owner decision';
 ASSERT row.policy->>'routineId'=R::text AND row.policy->'scheduledAt'=to_jsonb(s) AND row.policy->>'source'='routine','lineage';
 ASSERT row.policy->>'executionMode'='task_v1' AND row.policy->'maxAiCalls'='1'::jsonb AND row.policy->'additionalSpendUsd'='0'::jsonb,'budgets unchanged';
 ASSERT (row.spec->>'maxFiles')::int=6 AND row.spec->'allowedPaths'=public.paperworld_v1_routine_task_spec('listening',row.goal)->'allowedPaths','spec unchanged';
 SELECT * INTO a FROM public.paperworld_contract_attestations_v2 WHERE mission_id=m;
 ASSERT a.verified_by='database_record' AND a.basis='routine' AND a.owner_id=O AND a.contract=row.policy->'contract'
  AND a.source=row.policy#>'{contract,provenance}' AND a.goal_sha256=public.paperworld_goal_sha256_v2(row.goal)
  AND a.thread_id=row.thread_id AND a.project_id='listening','attested by the database record';
 ASSERT (SELECT count(*) FROM public.paperworld_autonomous_steps_v5 WHERE mission_id=m)=5,'five steps';
 ASSERT (SELECT mission_id FROM public.paperworld_routine_slots_v1 WHERE routine_id=R AND scheduled_at=s)=m,'slot';
 ASSERT (SELECT next_review_at FROM public.paperworld_routines_v1 WHERE id=R)>now(),'advanced';
 ASSERT (SELECT content FROM public.paperworld_agent_messages WHERE id=md5(m::text||':routine_due')::uuid) LIKE '%ξεκίνησα την εβδομαδιαία%','told';
 -- 2. The same slot again (a re-delivered tick): nothing new.
 ASSERT public.paperworld_v1_stage_routine_draft(R,s) IS NULL,'slot no longer due';
 UPDATE public.paperworld_routines_v1 SET next_review_at=s WHERE id=R;
 ASSERT public.paperworld_v1_stage_routine_draft(R,s)=m,'the same mission';
 ASSERT (SELECT count(*) FROM public.paperworld_autonomous_missions_v5 WHERE policy->>'routineId'=R::text)=1,'one mission per slot';
 ASSERT (SELECT count(*) FROM public.paperworld_autonomous_steps_v5 WHERE mission_id=m)=5,'never queued twice';
 ASSERT (SELECT count(*) FROM public.paperworld_contract_attestations_v2 WHERE mission_id=m)=1,'one attestation';
 ASSERT public.paperworld_execution_contract_attest_v2(m,O)='already_attested','idempotent attestation';
END $$;

-- 3. Pokémon: its own Director, repository and engine set.
DO $$
DECLARE O constant uuid:='11111111-1111-4111-8111-111111111111';
DECLARE R constant uuid:='c6000000-0000-4000-8000-000000000002';
DECLARE s timestamptz; m uuid;
BEGIN
 s:=pg_temp.routine(R,'pokemon','Check that the battle scene starts');
 m:=public.paperworld_v1_stage_routine_draft(R,s);
 ASSERT (SELECT policy->'contract' FROM public.paperworld_autonomous_missions_v5 WHERE id=m)=pg_temp.expected(O,m,R,s,'pokemon',true),'pokemon contract';
 ASSERT (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE id=m)='queued','pokemon started';
 ASSERT (SELECT verified_by FROM public.paperworld_contract_attestations_v2 WHERE mission_id=m)='database_record','pokemon attested';
END $$;

-- 4. Studio and Wellbeing: no project in the registry, so no contract; unchanged review draft and reminder.
DO $$
DECLARE s timestamptz; m uuid;
BEGIN
 s:=pg_temp.routine('c6000000-0000-4000-8000-000000000003','studio','Write one verse');
 m:=public.paperworld_v1_stage_routine_draft('c6000000-0000-4000-8000-000000000003',s);
 ASSERT (SELECT NOT policy ? 'contract' AND status='draft' AND engine IS NULL AND policy->>'executionMode'='draft_review_only'
  FROM public.paperworld_autonomous_missions_v5 WHERE id=m),'studio unchanged';
 s:=pg_temp.routine('c6000000-0000-4000-8000-000000000004','wellbeing','Strength session');
 m:=public.paperworld_v1_stage_routine_draft('c6000000-0000-4000-8000-000000000004',s);
 ASSERT (SELECT NOT policy ? 'contract' AND status='draft' FROM public.paperworld_autonomous_missions_v5 WHERE id=m),'wellbeing unchanged';
 ASSERT (SELECT content FROM public.paperworld_agent_messages WHERE id=md5(m::text||':routine_due')::uuid) LIKE '%Ο Dave: ήρθε η ώρα για το πρόγραμμά σου%','reminder';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_contract_attestations_v2 t JOIN public.paperworld_autonomous_missions_v5 x ON x.id=t.mission_id
  WHERE x.project_id IN ('studio','wellbeing')),'nothing attested';
END $$;

-- 5. Standing decision off: a review-only draft whose contract can never be planned (writes false, no capabilities).
DO $$
DECLARE O constant uuid:='11111111-1111-4111-8111-111111111111';
DECLARE R constant uuid:='c6000000-0000-4000-8000-000000000005';
DECLARE s timestamptz; m uuid;
BEGIN
 UPDATE public.paperworld_autonomous_controller_v5 SET routines_start_work=false WHERE singleton;
 s:=pg_temp.routine(R,'listening','Check the Archive tab');
 m:=public.paperworld_v1_stage_routine_draft(R,s);
 ASSERT (SELECT policy->'contract' FROM public.paperworld_autonomous_missions_v5 WHERE id=m)=pg_temp.expected(O,m,R,s,'listening',false),'read-only contract';
 ASSERT (SELECT status='draft' AND engine IS NULL FROM public.paperworld_autonomous_missions_v5 WHERE id=m),'not started';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_contract_attestations_v2 WHERE mission_id=m),'not attested';
 ASSERT (SELECT content FROM public.paperworld_agent_messages WHERE id=md5(m::text||':routine_due')::uuid) LIKE '%δεν ξεκινά τίποτα χωρίς εσένα%','review';
 -- even attested, a non-writing contract can never get an engine
 ASSERT public.paperworld_execution_contract_attest_v2(m,O)='database_record','attestable (it authorizes nothing)';
 PERFORM pg_temp.refuses(format('select public.paperworld_v5_plan_task(%L,%L)',m,public.paperworld_v1_routine_task_spec('listening','x')),
  'execution_contract_denied','switch off: never planned');
 -- dispatch disabled or engine not v1: also no writes
 UPDATE public.paperworld_autonomous_controller_v5 SET routines_start_work=true,dispatch_enabled=false WHERE singleton;
 s:=pg_temp.routine('c6000000-0000-4000-8000-000000000006','listening','Check the map');
 m:=public.paperworld_v1_stage_routine_draft('c6000000-0000-4000-8000-000000000006',s);
 ASSERT (SELECT policy#>'{contract,writes}'='false'::jsonb AND status='draft' FROM public.paperworld_autonomous_missions_v5 WHERE id=m),'dispatch off';
 UPDATE public.paperworld_autonomous_controller_v5 SET dispatch_enabled=true WHERE singleton;
END $$;

-- 6. Interrupted execution: the queue step fails after attestation and planning; all three roll back together and the
--    slot keeps its review-only draft (its contract is never attested, so it can never execute).
DO $$
DECLARE O constant uuid:='11111111-1111-4111-8111-111111111111';
DECLARE R constant uuid:='c6000000-0000-4000-8000-000000000007';
DECLARE s timestamptz; m uuid;
BEGIN
 s:=pg_temp.routine(R,'listening','QUEUE_FAILS weekly check');
 m:=public.paperworld_v1_stage_routine_draft(R,s);
 ASSERT m IS NOT NULL,'slot kept';
 ASSERT (SELECT status='draft' AND engine IS NULL AND spec IS NULL AND policy#>'{contract,writes}'='true'::jsonb
  FROM public.paperworld_autonomous_missions_v5 WHERE id=m),'draft with its contract';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_contract_attestations_v2 WHERE mission_id=m),'attestation rolled back';
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_autonomous_steps_v5 WHERE mission_id=m),'no steps';
 ASSERT (SELECT content FROM public.paperworld_agent_messages WHERE id=md5(m::text||':routine_due')::uuid) LIKE '%δεν ξεκινά τίποτα χωρίς εσένα%','review';
 PERFORM pg_temp.refuses(format('select public.paperworld_v5_plan_task(%L,%L)',m,public.paperworld_v1_routine_task_spec('listening','x')),
  'execution_contract_unverified','unattested: never planned');
 -- 7. Paused: the routine is disabled; the pending draft can no longer be attested, and no slot is staged.
 UPDATE public.paperworld_routines_v1 SET enabled=false WHERE id=R;
 ASSERT (SELECT next_review_at FROM public.paperworld_routines_v1 WHERE id=R) IS NULL,'paused';
 PERFORM pg_temp.refuses(format('select public.paperworld_execution_contract_attest_v2(%L,%L)',m,O),'execution_contract_unverified:provenance','paused: not attested');
 ASSERT public.paperworld_v1_stage_routine_draft(R,s) IS NULL,'paused: nothing staged';
 -- 8. Revoked: the routine is deleted; its slots go, and nothing can attest its draft.
 DELETE FROM public.paperworld_routines_v1 WHERE id=R;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_routine_slots_v1 WHERE routine_id=R),'slots revoked';
 PERFORM pg_temp.refuses(format('select public.paperworld_execution_contract_attest_v2(%L,%L)',m,O),'execution_contract_unverified:provenance','revoked: not attested');
END $$;

-- 9. A paused routine is never staged by the tick, and the tick stages a due one exactly once.
DO $$
DECLARE s timestamptz; t timestamptz; r jsonb; n integer;
BEGIN
 s:=pg_temp.routine('c6000000-0000-4000-8000-000000000008','listening','Paused weekly check');
 UPDATE public.paperworld_routines_v1 SET enabled=false WHERE id='c6000000-0000-4000-8000-000000000008';
 t:=pg_temp.routine('c6000000-0000-4000-8000-000000000009','pokemon','Tick weekly check');
 SELECT count(*) INTO n FROM public.paperworld_autonomous_missions_v5;
 r:=public.paperworld_v1_review_due_routines();
 ASSERT (r->>'staged')::int=1,'one staged: '||r::text;
 ASSERT NOT EXISTS(SELECT 1 FROM public.paperworld_autonomous_missions_v5 WHERE policy->>'routineId'='c6000000-0000-4000-8000-000000000008'),'paused never staged';
 ASSERT (SELECT count(*) FROM public.paperworld_autonomous_missions_v5)=n+1,'exactly one';
 r:=public.paperworld_v1_review_due_routines();
 ASSERT (r->>'staged')::int=0,'nothing due twice';
 ASSERT (SELECT status FROM public.paperworld_autonomous_missions_v5 WHERE policy->>'routineId'='c6000000-0000-4000-8000-000000000009')='queued','tick started it';
END $$;

-- 10. Unauthorized attempts.
DO $$
DECLARE O constant uuid:='11111111-1111-4111-8111-111111111111';
DECLARE OTHER constant uuid:='22222222-2222-4222-8222-222222222222';
DECLARE R constant uuid:='c6000000-0000-4000-8000-000000000001';
DECLARE s timestamptz; m uuid; f uuid:='c6100000-0000-4000-8000-000000000001'; c jsonb; pol jsonb;
BEGIN
 SELECT scheduled_at,mission_id INTO s,m FROM public.paperworld_routine_slots_v1 WHERE routine_id=R;
 -- a second mission claiming the same routine slot: storable as an inert draft, never attested, never planned
 c:=pg_temp.expected(O,f,R,s,'listening',true);
 pol:=jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,'additionalSpendUsd',0,'noAutoMerge',true,
  'noAutoDeploy',true,'source','routine','routineId',R,'scheduledAt',s,'contract',c);
 INSERT INTO public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  VALUES(f,O,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening','Forged weekly run','draft',pol);
 PERFORM pg_temp.refuses(format('select public.paperworld_execution_contract_attest_v2(%L,%L)',f,O),'execution_contract_unverified:provenance','second mission for a slot');
 PERFORM pg_temp.refuses(format('select public.paperworld_v5_plan_task(%L,%L)',f,public.paperworld_v1_routine_task_spec('listening','x')),
  'execution_contract_unverified','forged slot mission never planned');
 PERFORM pg_temp.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('c6100000-0000-4000-8000-000000000002',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening','Forged','queued',%L)$q$,O,
  jsonb_set(pol,'{contract,subject,mission}','"c6100000-0000-4000-8000-000000000002"')),'execution_contract_unverified','inserted executable');
 -- widened capabilities, files or merge; another owner, project or slot: refused at insert
 PERFORM pg_temp.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('c6100000-0000-4000-8000-000000000003',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening','F','draft',%L)$q$,O,
  jsonb_set(jsonb_set(pol,'{contract,subject,mission}','"c6100000-0000-4000-8000-000000000003"'),'{contract,capabilities}',
   '["plan","read_repo","write_branch","run_tests","draft_pr","github.actions.rerun"]')),'execution_contract_invalid','extra capability');
 PERFORM pg_temp.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('c6100000-0000-4000-8000-000000000004',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening','F','draft',%L)$q$,O,
  jsonb_set(jsonb_set(pol,'{contract,subject,mission}','"c6100000-0000-4000-8000-000000000004"'),'{contract,boundaries,maxFiles}','11')),
  'execution_contract_invalid:boundaries_invalid','more files than the registry');
 PERFORM pg_temp.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('c6100000-0000-4000-8000-000000000005',%L,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','listening','F','draft',%L)$q$,OTHER,
  jsonb_set(jsonb_set(pol,'{contract,subject,mission}','"c6100000-0000-4000-8000-000000000005"'),'{contract,subject,owner}',to_jsonb(OTHER::text))),
  'execution_contract_provenance','another owner using this routine');
 PERFORM pg_temp.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('c6100000-0000-4000-8000-000000000006',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','listening','F','draft',%L)$q$,O,
  jsonb_set(jsonb_set(pol,'{contract,subject,mission}','"c6100000-0000-4000-8000-000000000006"'),'{scheduledAt}','"2026-01-05T02:15:00+00:00"')),
  'execution_contract_provenance','another slot than the contract');
 PERFORM pg_temp.refuses(format($q$insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
  values('c6100000-0000-4000-8000-000000000007',%L,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','pokemon','F','draft',%L)$q$,O,
  jsonb_set(pol,'{contract,subject,mission}','"c6100000-0000-4000-8000-000000000007"')),'execution_contract_invalid:project_scope_mismatch','another project');
 -- the staged mission: its contract, lineage and goal never change; its scope stays inside the contract
 PERFORM pg_temp.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{contract,boundaries,maxFiles}','10') where id=%L$q$,m),
  'execution_contract_immutable','contract changed');
 PERFORM pg_temp.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=policy-'contract' where id=%L$q$,m),'execution_contract_immutable','contract dropped');
 PERFORM pg_temp.refuses(format($q$update public.paperworld_autonomous_missions_v5 set policy=jsonb_set(policy,'{scheduledAt}','"2026-01-05T02:15:00+00:00"') where id=%L$q$,m),
  'execution_contract_lineage_immutable','slot changed');
 PERFORM pg_temp.refuses(format($q$update public.paperworld_autonomous_missions_v5 set goal='Something else' where id=%L$q$,m),'execution_contract_goal_immutable','goal changed');
 PERFORM pg_temp.refuses(format($q$update public.paperworld_autonomous_missions_v5 set spec=jsonb_set(spec,'{allowedPaths}','["js/",".github/"]') where id=%L$q$,m),
  'execution_contract_scope_immutable','scope changed');
 -- API roles cannot stage, build or attest a routine contract
 SET LOCAL ROLE authenticated;
 PERFORM pg_temp.refuses(format('select public.paperworld_v1_stage_routine_draft(%L,%L)',R,s),'permission denied','authenticated stage');
 PERFORM pg_temp.refuses(format('select public.paperworld_v1_routine_contract(%L,%L,%L,%L,%L,true,6)',O,'listening',R,s,f),'permission denied','authenticated build');
 PERFORM pg_temp.refuses(format('select public.paperworld_execution_contract_attest_v2(%L,%L)',f,O),'permission denied','authenticated attest');
 RESET ROLE;
 SET LOCAL ROLE anon;
 PERFORM pg_temp.refuses(format('select public.paperworld_v1_stage_routine_draft(%L,%L)',R,s),'permission denied','anon stage');
 RESET ROLE;
 -- slots that are not due, not genuine or in the future stage nothing
 ASSERT public.paperworld_v1_stage_routine_draft(R,now()+interval '1 day') IS NULL,'future slot';
 ASSERT public.paperworld_v1_stage_routine_draft(R,s+interval '1 minute') IS NULL,'not a genuine slot';
 ASSERT public.paperworld_v1_stage_routine_draft(gen_random_uuid(),s) IS NULL,'unknown routine';
END $$;

-- 11. The builder: never a contract for a project without a registry repository, never one that fails the guard.
DO $$
DECLARE O constant uuid:='11111111-1111-4111-8111-111111111111';
BEGIN
 ASSERT public.paperworld_v1_routine_contract(O,'studio',gen_random_uuid(),now(),gen_random_uuid(),true,6) IS NULL,'studio';
 ASSERT public.paperworld_v1_routine_contract(O,'wellbeing',gen_random_uuid(),now(),gen_random_uuid(),false,6) IS NULL,'wellbeing';
 ASSERT public.paperworld_v1_routine_contract(O,'listening','c6000000-0000-4000-8000-000000000001',now(),gen_random_uuid(),null,6) IS NULL,'no decision';
 ASSERT public.paperworld_v1_routine_contract(O,'listening','c6000000-0000-0000-0000-000000000001',now(),gen_random_uuid(),true,6) IS NULL,
  'a routine id the guard refuses: no contract (fail closed)';
 ASSERT (public.paperworld_v1_routine_contract(O,'listening','c6000000-0000-4000-8000-000000000001',now(),gen_random_uuid(),true,99)
  #>>'{boundaries,maxFiles}')='10','never above the registry';
END $$;

-- 12. A routine with an id the guard cannot reference: no contract, so nothing starts (review-only draft).
DO $$
DECLARE s timestamptz; m uuid;
BEGIN
 s:=pg_temp.routine('c6000000-0000-0000-0000-00000000000a','listening','Odd id weekly check');
 m:=public.paperworld_v1_stage_routine_draft('c6000000-0000-0000-0000-00000000000a',s);
 ASSERT (SELECT NOT policy ? 'contract' AND status='draft' AND engine IS NULL FROM public.paperworld_autonomous_missions_v5 WHERE id=m),
  'fail closed: review-only draft';
END $$;

\echo 'A1.6 routine contracts: all SQL assertions passed'
