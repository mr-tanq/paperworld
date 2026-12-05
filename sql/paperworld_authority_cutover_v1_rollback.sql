-- Shared Autonomy A1.8 ROLLBACK (owner-run, SQL editor). Uninstalls the authority cut-over; re-runnable.
-- To only turn the cut-over OFF, do not run this file: select public.paperworld_authority_cutover_deactivate_v1();
-- Order: first redeploy the pre-A1.8 functions (paperworld-task-dispatch, the Render server), then run this file.
-- What it does:
--  1. deactivates the cut-over if it is active (recorded in paperworld_authority_cutover_events_v1);
--  2. removes the cut-over guard, the state function, the view, the prerequisite check and the activation functions;
--  3. restores the A1.6 routine writer and the A1.7 initiative standing guard byte for byte and removes the
--     private-contract builder and the guard-integrity check;
--  4. keeps the trusted columns (their values stay as the record of each row's era) and the settings and events tables;
--     the columns get defaults again ('legacy', now()), so writers that do not send them keep working.
-- It never changes a mission row or the controller. Rows written with a private contract stay guarded by the v2 guard
-- (never executable). The v2 guard's private-contract rule stays (it only refuses).
begin;
do $$
begin
 if to_regclass('public.paperworld_authority_cutover_v1') is not null
  and exists(select 1 from public.paperworld_authority_cutover_v1 where singleton and cutover_at is not null) then
  perform set_config('paperworld.authority_cutover','change',true);
  insert into public.paperworld_authority_cutover_events_v1(action,cutover_at)
   select 'deactivated',cutover_at from public.paperworld_authority_cutover_v1 where singleton;
  update public.paperworld_authority_cutover_v1 set cutover_at=null,changed_at=clock_timestamp(),changed_by=current_user where singleton;
  perform set_config('paperworld.authority_cutover','',true);
 end if;
end $$;
drop trigger if exists paperworld_authority_cutover_v1 on public.paperworld_autonomous_missions_v5;
drop function if exists public.paperworld_authority_cutover_guard_v1();
drop view if exists public.paperworld_authority_legacy_open_v1;
drop function if exists public.paperworld_v5_authority_cutover_state();
drop function if exists public.paperworld_authority_cutover_activate_v1();
drop function if exists public.paperworld_authority_cutover_deactivate_v1();
drop function if exists public.paperworld_authority_cutover_prerequisites_v1();
drop function if exists public.paperworld_authority_guards_intact_v1();
drop function if exists public.paperworld_authority_guard_functions_v1();
drop function if exists public.paperworld_authority_guard_digest_v1(regprocedure);
drop table if exists public.paperworld_authority_guard_digests_v1;
do $$
begin
 if exists(select 1 from information_schema.columns where table_schema='public'
   and table_name='paperworld_autonomous_missions_v5' and column_name='authority_inserted_at') then
  alter table public.paperworld_autonomous_missions_v5 alter column authority_inserted_at set default now();
 end if;
 if exists(select 1 from information_schema.columns where table_schema='public'
   and table_name='paperworld_autonomous_missions_v5' and column_name='authority_era') then
  alter table public.paperworld_autonomous_missions_v5 alter column authority_era set default 'legacy';
 end if;
end $$;

-- The A1.7 initiative standing guard, byte for byte.
create or replace function public.paperworld_initiative_standing_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare p jsonb:=case when tg_op='UPDATE' then old.policy else new.policy end;
declare ctrl jsonb;
begin
 if tg_op='UPDATE' and (old.policy->'initiative'='true'::jsonb or new.policy->'initiative'='true'::jsonb) and
    (new.policy->'initiative',new.policy->'initiativeKey',new.policy->'initiativeWorkflow',new.policy->'initiativeRun',
     new.policy->'retryOf',new.policy->'redoOf')
    is distinct from
    (old.policy->'initiative',old.policy->'initiativeKey',old.policy->'initiativeWorkflow',old.policy->'initiativeRun',
     old.policy->'retryOf',old.policy->'redoOf')
 then raise exception 'initiative_lineage_immutable' using errcode='23514'; end if;
 if (p->'initiative'='true'::jsonb) is not true then return new; end if;
 if new.status not in ('planned','queued') then return new; end if;
 -- in-flight transitions (queued, running, stopped) and same-status updates are not execution boundaries
 if tg_op='UPDATE' and (old.status not in ('draft','planned') or old.status=new.status) then return new; end if;
 -- read as jsonb: a controller without the initiatives column (initiatives never installed) reads as paused
 if new.status='queued' then
  select to_jsonb(x) into ctrl from public.paperworld_autonomous_controller_v5 x where singleton for update;
 else
  select to_jsonb(x) into ctrl from public.paperworld_autonomous_controller_v5 x where singleton;
 end if;
 if (ctrl ? 'initiatives_paused' and ctrl->'initiatives_paused'='false'::jsonb and ctrl->>'engine'='v1'
  and ctrl->'dispatch_enabled'='true'::jsonb and new.engine is not distinct from 'v1') is not true then
  raise exception 'initiative_standing_revoked' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_initiative_standing_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_initiative_standing_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_initiative_standing_v1
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_initiative_standing_v1();


-- The A1.6 routine writer, byte for byte.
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
drop function if exists public.paperworld_v1_private_contract(uuid,text,uuid,text,jsonb);
commit;
