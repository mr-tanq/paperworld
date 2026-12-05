-- Shared Autonomy A1.6: weekly routines write Authority Contract v2 (owner-applied, REVIEW FIRST).
-- Apply after: paperworld_routine_loop_release_v1.sql, paperworld_phase5_routines_do_work.sql (routines_start_work),
-- paperworld_capability_registry_v1.sql and paperworld_execution_authority_v2.sql (A1.3/A1.3.1). Re-runnable.
-- No schedules, no flags, no new capabilities, no AI calls, no spend.
--
-- What changes: paperworld_v1_stage_routine_draft (the only writer of routine missions, called by the existing
-- five-minute tick through paperworld_v1_review_due_routines) now stores policy->'contract' on every Listening Mirror
-- and Pokémon Echoes routine mission it creates, and attests it BEFORE any executable work exists:
--   1. the routine row is locked (FOR UPDATE) and must be enabled, zero-budget, due exactly at this slot, and the slot a
--      genuine local occurrence of its schedule (unchanged checks): a paused, disabled or deleted routine stages nothing;
--   2. the standing decision is read once, from the database: routines_start_work, engine v1 and dispatch_enabled on
--      the controller (unchanged switch). It sets writes; it is never asked again and never widened;
--   3. the contract is computed here from trusted records only: the locked routine (owner, project, thread, id), the
--      slot, the new mission id and the SQL Capability Registry (Director, repository, implemented engine
--      capabilities). Nothing comes from a request, a model or the goal text:
--        {v:2, registry, director, project, repository, mode, writes, capabilities, subject:{owner,mission},
--         provenance:{basis:'routine', ref:{routineId, scheduledAt}}, protectedPaths:[],
--         boundaries:{maxFiles: the routine spec's (6, never above the registry's), merge:'owner_switch',
--                     deploy:'never', additionalSpendUsd:0}}
--      writes:true  → mode code_change and exactly the registry's engine set (plan, read_repo, write_branch,
--                     run_tests, draft_pr: the grant the v2 guard requires);
--      writes:false → mode conversation, no capabilities: the review-only draft can never be planned;
--      the contract is checked with the guard's own structure check before it is stored; a contract that does not
--      pass is never stored and nothing starts (review-only draft, fail closed);
--   4. mission (draft) → slot row → paperworld_execution_contract_attest_v2 (database_record: the enabled routine of
--      this owner, project and thread, and ITS slot for exactly this time and mission) → plan_task → queue_task, all in
--      one transaction; any failure rolls the attestation, plan and queue back together and leaves the review-only
--      draft (the slot is never lost, nothing runs, the owner is told it waits for review);
--   5. one mission per routine and slot, as before: the slot primary key, the routine row lock, the next_review_at
--      check and the advisory lock of paperworld_v1_review_due_routines. A second mission that claims the same slot
--      can never be attested (its slot belongs to another mission), so it can never execute.
-- Studio and Wellbeing routines are unchanged (no project in the registry: no contract, review-only or reminder).
-- Rows staged before this file (no contract) are unchanged: trustedRoutine() keeps accepting them, their retries keep
-- their exact shape, and A1.5 inheritance carries a routine contract to retries and redos verbatim.
--
--   6. the standing decision is enforced again, in the database, at every later execution boundary of a routine mission
--      (paperworld_routine_standing_v1, below): automatic retries and a draft left by a failed staging become
--      executable only while the routine is enabled and routines_start_work is on, in the same transaction.
--
-- ROLLBACK (owner-run): sql/paperworld_routine_contracts_v1_rollback.sql. It restores the pre-A1.6 writer and removes
-- the A1.6 functions and trigger, and never changes the controller (do NOT re-apply paperworld_phase5_routines_do_work.sql
-- for this: it turns routines_start_work on). Routine contract missions already stored stay guarded by the v2 trigger.
begin;

-- The routine contract, computed from trusted records only. Returns NULL when the routine's project has no Director
-- with a repository in the registry (Studio, Wellbeing), or when the guard's structure check refuses the result.
create or replace function public.paperworld_v1_routine_contract(p_owner uuid,p_project text,p_routine uuid,
 p_slot timestamptz,p_mission uuid,p_writes boolean,p_max_files integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare d public.paperworld_directors_v1%rowtype;
declare registry integer;
declare caps jsonb;
declare c jsonb;
begin
 if p_owner is null or p_project is null or p_routine is null or p_slot is null or p_mission is null
  or p_writes is null or p_max_files is null or p_max_files<1 then return null; end if;
 select * into d from public.paperworld_directors_v1
  where id=case p_project when 'listening' then 'listening-director' when 'pokemon' then 'pokemon-director' end
   and project_id=p_project and repository is not null;
 if not found then return null; end if;
 select version into registry from public.paperworld_capability_registry_meta_v1 where singleton;
 if registry is null then return null; end if;
 -- the engine set, in the builder's fixed order, restricted to what the registry grants this Director and implements
 select coalesce(jsonb_agg(w.id order by w.ord),'[]'::jsonb) into caps
  from unnest(array['plan','read_repo','write_branch','run_tests','draft_pr']) with ordinality w(id,ord)
  where p_writes
   and exists(select 1 from public.paperworld_director_capabilities_v1 x join public.paperworld_capabilities_v1 k
    on k.id=x.capability_id where x.director_id=d.id and x.capability_id=w.id and k.status='implemented');
 c:=jsonb_build_object('v',2,'registry',registry,'director',d.id,'project',d.project_id,'repository',d.repository,
  'mode',case when p_writes then 'code_change' else 'conversation' end,'writes',p_writes,'capabilities',caps,
  'subject',jsonb_build_object('owner',p_owner::text,'mission',p_mission::text),
  'provenance',jsonb_build_object('basis','routine','ref',jsonb_build_object('routineId',p_routine::text,
   'scheduledAt',to_jsonb(p_slot)#>>'{}')),
  'protectedPaths','[]'::jsonb,
  'boundaries',jsonb_build_object('maxFiles',least(p_max_files,d.max_files),'merge','owner_switch','deploy','never',
   'additionalSpendUsd',0));
 if public.paperworld_execution_contract_structure_v2(c,p_owner,p_project) is not null then return null; end if;
 return c;
end $$;
revoke all on function public.paperworld_v1_routine_contract(uuid,text,uuid,timestamptz,uuid,boolean,integer)
 from public,anon,authenticated;
grant execute on function public.paperworld_v1_routine_contract(uuid,text,uuid,timestamptz,uuid,boolean,integer) to service_role;

create or replace function public.paperworld_v1_stage_routine_draft(p_routine uuid, p_slot timestamp with time zone)
 returns uuid
 language plpgsql
 set search_path to 'public'
as $function$
declare r public.paperworld_routines_v1%rowtype;
declare existing uuid;
declare new_id uuid:=gen_random_uuid();
declare speaker text;
declare stored uuid;
declare started boolean:=false;
declare standing boolean:=false;
declare spec jsonb;
declare contract jsonb;
begin
 if p_routine is null or p_slot is null or p_slot>now() or
    p_slot<=now()-interval '8 days' then return null; end if;
 select * into r from public.paperworld_routines_v1
 where id=p_routine and enabled=true for update;
 if not found or r.max_ai_calls<>0 or r.additional_spend_usd<>0 or
    r.next_review_at is distinct from p_slot then return null; end if;
 -- The slot must be a genuine local occurrence of the schedule.
 if public.paperworld_routine_slot_after(r.day_of_week,r.local_hour,r.local_minute,
     r.timezone,p_slot-interval '1 second') is distinct from p_slot then return null; end if;
 select mission_id into existing from public.paperworld_routine_slots_v1
 where routine_id=r.id and scheduled_at=p_slot;
 if existing is null then
  -- Phase 5 standing decision (read once, from the database): coding projects start real work when switched on.
  spec:=public.paperworld_v1_routine_task_spec(r.project_id,r.goal);
  standing:=spec is not null and exists(select 1 from public.paperworld_autonomous_controller_v5
     where singleton and routines_start_work and engine='v1' and dispatch_enabled);
  -- A1.6: the v2 contract of this exact routine, slot, owner, project and mission; writes per the standing decision.
  if spec is not null then
   contract:=public.paperworld_v1_routine_contract(r.owner_id,r.project_id,r.id,p_slot,new_id,standing,
    (spec->>'maxFiles')::integer);
   -- a coding routine whose contract cannot be built never starts work (review-only draft, fail closed)
   if contract is null then standing:=false; end if;
  end if;
  insert into public.paperworld_autonomous_missions_v5
   (id,owner_id,thread_id,project_id,goal,status,policy)
  values(new_id,r.owner_id,r.thread_id,r.project_id,r.goal,'draft',
   jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,
    'additionalSpendUsd',0,'noAutoMerge',true,'noAutoDeploy',true,
    'source','routine','routineId',r.id,'scheduledAt',p_slot)||
   case when contract is not null then jsonb_build_object('contract',contract) else '{}'::jsonb end);
  insert into public.paperworld_routine_slots_v1(routine_id,owner_id,scheduled_at,mission_id)
  values(r.id,r.owner_id,p_slot,new_id);
  existing:=new_id;
  if standing then
   begin
    -- attestation first (the routine and its slot, verified by the database), then the executable scope
    if contract is not null and public.paperworld_execution_contract_attest_v2(new_id,r.owner_id)
      is distinct from 'database_record' then raise exception 'routine_contract_not_attested'; end if;
    started:=public.paperworld_v5_plan_task(new_id,spec) and public.paperworld_v5_queue_task(new_id);
    if not started then raise exception 'routine_task_not_queued'; end if;
   exception when others then
    -- Never lose the slot: fall back to the review-only draft (attestation, plan and queue roll back together).
    started:=false;
   end;
  end if;
  -- Friendly, idempotent message in the owner's Matt thread.
  if exists(select 1 from public.paperworld_agent_threads t
            where t.id=r.thread_id and t.owner_id=r.owner_id and t.agent_id='matt') then
   speaker:=case r.project_id when 'pokemon' then 'Ο Joey' when 'listening' then 'Η Luna'
    when 'studio' then 'Ο Crow' else 'Ο Dave' end;
   stored:=md5(new_id::text||':routine_due')::uuid;
   insert into public.paperworld_matt_notifications_v5(mission_id,owner_id,kind,message_id)
   values(new_id,r.owner_id,'routine_due',stored) on conflict do nothing;
   if found then
    insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content)
    values(stored,r.thread_id,r.owner_id,'agent','@paperworld-matt:v1:'||jsonb_build_object(
     'director',case r.project_id when 'pokemon' then 'pokemon-director'
      -- The Messenger only accepts these senders; Dave's reminder comes via Matt.
      when 'studio' then 'studio-director' when 'wellbeing' then 'matt'
      else 'listening-director' end,
     'text',case when r.project_id='wellbeing' then
       -- Phase 4: Dave's routines are gentle reminders; private content never
       -- appears in Matt's thread.
       'Ο Dave: ήρθε η ώρα για το πρόγραμμά σου. Αν θέλεις, πες μου μετά πώς πήγε.'
      when started then
       speaker||': ξεκίνησα την εβδομαδιαία εργασία «'||left(r.goal,140)||
       '». Θα την ελέγξω με τον Developer, θα διορθώσουμε ό,τι βρούμε και θα σου πω τι έγινε.'
      else speaker||': ήρθε η ώρα για την εβδομαδιαία εργασία «'||left(r.goal,140)||
       '». Την ετοίμασα για να τη δεις — δεν ξεκινά τίποτα χωρίς εσένα.' end,
     'kind','notification')::text)
    on conflict (id) do nothing;
   end if;
  end if;
 end if;
 -- Advance to the next LOCAL occurrence (DST-correct, never "+7 days").
 update public.paperworld_routines_v1 set next_review_at=
  public.paperworld_routine_slot_after(r.day_of_week,r.local_hour,r.local_minute,r.timezone,p_slot)
 where id=r.id;
 return existing;
end $function$;
revoke all on function public.paperworld_v1_stage_routine_draft(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.paperworld_v1_stage_routine_draft(uuid,timestamptz) to service_role;

-- The standing decision at the transactional execution boundary. A routine mission (with or without a contract) becomes
-- executable Developer work (engine v1: draft → planned, planned → queued, or inserted as planned/queued) only while
-- the standing decision holds NOW: its routine is enabled for the same owner, and the controller has
-- routines_start_work, engine v1 and dispatch_enabled. This covers the routine writer, every automatic retry (also a
-- retry of a redo) and a review-only draft left by a failed staging. It is checked in the same transaction as the
-- transition, so a pause or revocation committed before it is always seen:
--   • queued: the controller row is locked FOR UPDATE (queue_task already holds it: same order, no new wait), so a
--     concurrent revocation is either committed first (refused) or waits until this mission is queued (in flight);
--   • the routine row is locked FOR SHARE NOWAIT: a concurrent pause either commits first (refused), waits until this
--     mission is queued (in flight), or is in progress (refused now as busy, fail closed; the dispatch sweep retries
--     later and then sees the pause). It never waits, so it cannot deadlock with the tick (routine → controller).
-- Unchanged on purpose: the owner's explicit redo (a row whose stored lineage is redoOf without retryOf, of a mission
-- of the same owner and routine) and missions already queued or running (in-flight transitions are not checked).
-- Routine lineage (source, routineId, scheduledAt, retryOf, redoOf) is immutable, so no row can change its class.
create or replace function public.paperworld_routine_standing_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare p jsonb:=case when tg_op='UPDATE' then old.policy else new.policy end;
declare standing boolean;
declare routine_on boolean;
begin
 if tg_op='UPDATE' and (coalesce(old.policy->>'source','')='routine' or coalesce(new.policy->>'source','')='routine') and
    (new.policy->'source',new.policy->'routineId',new.policy->'scheduledAt',new.policy->'retryOf',new.policy->'redoOf')
    is distinct from
    (old.policy->'source',old.policy->'routineId',old.policy->'scheduledAt',old.policy->'retryOf',old.policy->'redoOf')
 then raise exception 'routine_lineage_immutable' using errcode='23514'; end if;
 if coalesce(p->>'source','')<>'routine' then return new; end if;
 if new.engine is distinct from 'v1' or new.status not in ('planned','queued') then return new; end if;
 if tg_op='UPDATE' then
  -- in-flight transitions (queued, running, stopped) and same-status updates are not execution boundaries
  if old.status not in ('draft','planned') or old.status=new.status then return new; end if;
  -- the owner's explicit redo: classified by its STORED lineage, and only of a mission of the same owner and routine
  if p ? 'redoOf' and not p ? 'retryOf' and exists(select 1 from public.paperworld_autonomous_missions_v5 o
     where o.id::text=p->>'redoOf' and o.owner_id=new.owner_id and o.policy->>'source'='routine'
      and o.policy->>'routineId'=p->>'routineId') then return new; end if;
 end if;
 if new.status='queued' then
  select routines_start_work and engine='v1' and dispatch_enabled into standing
   from public.paperworld_autonomous_controller_v5 where singleton for update;
 else
  select routines_start_work and engine='v1' and dispatch_enabled into standing
   from public.paperworld_autonomous_controller_v5 where singleton;
 end if;
 if coalesce(p->>'routineId','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
  raise exception 'routine_standing_revoked' using errcode='42501';
 end if;
 begin
  select enabled into routine_on from public.paperworld_routines_v1
   where id=(p->>'routineId')::uuid and owner_id=new.owner_id for share nowait;
 exception when lock_not_available then
  raise exception 'routine_standing_busy' using errcode='55P03';
 end;
 if routine_on is not true or standing is not true then
  raise exception 'routine_standing_revoked' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_routine_standing_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_routine_standing_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_routine_standing_v1
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_routine_standing_v1();

commit;
