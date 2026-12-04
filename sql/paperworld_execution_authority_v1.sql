-- Shared Autonomy V1, stage A0: durable execution authority for Task Engine missions.
-- Apply after the V5 Task Engine (paperworld_v5_task_engine_v1.sql) and L18 (paperworld_luna_execution_v1.sql).
-- Additive and re-runnable. No schedules, no policy rows, no permission changes.
--
-- The server interprets the owner's message once, at intake, and stores the decision in
-- policy->'authority' ({v,mode,writes,basis,protectedPaths[,finding]}). This trigger makes it:
--  1. well formed when present (version 1, known mode/basis, protected paths from the fixed list);
--  2. immutable: it can only be written with the row's INSERT, never added, changed or removed later;
--  3. binding on the engine: a decision without write authority can never be planned into engine v1, and a planned
--     spec may never include a protected path.
-- Rows without a decision (routines, CI initiatives, rows created before A0) are unchanged: the dispatcher applies
-- its own provenance checks to them.
--
-- ROLLBACK (after disabling A0 intake): drop trigger if exists paperworld_execution_authority_v1
--   on public.paperworld_autonomous_missions_v5; drop function if exists public.paperworld_execution_authority_v1();
-- Stored decisions stay in policy and are inert without the trigger.
begin;

create or replace function public.paperworld_execution_authority_v1()
returns trigger language plpgsql set search_path='' as $$
declare a jsonb:=new.policy->'authority';
declare protected_path text;
begin
 if tg_op='UPDATE' and (old.policy->'authority') is distinct from a then
  raise exception 'execution_authority_immutable' using errcode='23514';
 end if;
 if a is null then return new; end if;
 if jsonb_typeof(a)<>'object' or a->'v' is distinct from '1'::jsonb or jsonb_typeof(a->'writes')<>'boolean'
  or coalesce(a->>'mode','') not in ('code_change','maintenance','read_only','conversation')
  or coalesce(a->>'basis','') not in ('owner_message','director_route')
  or jsonb_typeof(a->'protectedPaths')<>'array'
  or exists(select 1 from jsonb_array_elements(a->'protectedPaths') p
   where jsonb_typeof(p)<>'string' or p#>>'{}' not in ('.github/','tests/','css/','server/','workers/','scripts/','scenes/','js/'))
  or ((a->>'writes')::boolean and a->>'mode' not in ('code_change','maintenance'))
 then
  raise exception 'execution_authority_invalid' using errcode='23514';
 end if;
 if new.engine is not null then
  if not (a->>'writes')::boolean then
   raise exception 'execution_authority_denied' using errcode='23514';
  end if;
  if jsonb_typeof(new.spec->'allowedPaths')='array' then
   for protected_path in select jsonb_array_elements_text(a->'protectedPaths') loop
    if exists(select 1 from jsonb_array_elements_text(new.spec->'allowedPaths') allowed
     where allowed like protected_path||'%' or protected_path like allowed||'%') then
     raise exception 'execution_authority_protected_path' using errcode='23514';
    end if;
   end loop;
  end if;
 end if;
 return new;
end $$;
revoke all on function public.paperworld_execution_authority_v1() from public,anon,authenticated;
drop trigger if exists paperworld_execution_authority_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_execution_authority_v1
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_execution_authority_v1();
commit;
