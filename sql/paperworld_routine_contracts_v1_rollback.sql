-- Shared Autonomy A1.6 ROLLBACK (owner-run, REVIEW FIRST). Re-runnable.
-- Undoes sql/paperworld_routine_contracts_v1.sql only:
--   • paperworld_v1_stage_routine_draft is restored to the pre-A1.6 (Phase 5) writer, byte for byte the function in
--     sql/paperworld_phase5_routines_do_work.sql (tests/a1-routine-contracts.test.cjs checks it);
--   • the A1.6 standing trigger and the routine contract builder are removed.
-- It NEVER changes the controller: routines_start_work, engine and dispatch keep the owner's current values (re-applying
-- the whole Phase 5 file would turn routines_start_work on). No table, row, grant or schedule changes.
-- Routine contract missions already stored stay guarded by the v2 trigger (contract, attestation, inheritance) and keep
-- working; the dispatch code reads them with or without this rollback.
begin;

drop trigger if exists paperworld_routine_standing_v1 on public.paperworld_autonomous_missions_v5;
drop function if exists public.paperworld_routine_standing_v1();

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
declare spec jsonb;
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
  insert into public.paperworld_autonomous_missions_v5
   (id,owner_id,thread_id,project_id,goal,status,policy)
  values(new_id,r.owner_id,r.thread_id,r.project_id,r.goal,'draft',
   jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,
    'additionalSpendUsd',0,'noAutoMerge',true,'noAutoDeploy',true,
    'source','routine','routineId',r.id,'scheduledAt',p_slot));
  insert into public.paperworld_routine_slots_v1(routine_id,owner_id,scheduled_at,mission_id)
  values(r.id,r.owner_id,p_slot,new_id);
  existing:=new_id;
  -- Phase 5: coding projects start real work when the owner switched it on.
  spec:=public.paperworld_v1_routine_task_spec(r.project_id,r.goal);
  if spec is not null and exists(select 1 from public.paperworld_autonomous_controller_v5
     where singleton and routines_start_work and engine='v1' and dispatch_enabled) then
   begin
    started:=public.paperworld_v5_plan_task(new_id,spec) and public.paperworld_v5_queue_task(new_id);
    if not started then raise exception 'routine_task_not_queued'; end if;
   exception when others then
    -- Never lose the slot: fall back to the review-only draft.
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

drop function if exists public.paperworld_v1_routine_contract(uuid,text,uuid,timestamptz,uuid,boolean,integer);

commit;
