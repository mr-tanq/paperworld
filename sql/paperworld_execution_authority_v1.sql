-- Shared Autonomy V1, stage A0: durable execution authority for Task Engine missions.
-- Apply after the V5 Task Engine (paperworld_v5_task_engine_v1.sql) and L18 (paperworld_luna_execution_v1.sql).
-- Additive and re-runnable. No schedules, no policy rows, no permission changes.
--
-- The server interprets the owner's message once, at intake, and stores the decision in
-- policy->'authority' ({v,mode,writes,basis,protectedPaths[,noMerge][,finding]}). protectedPaths holds known areas
-- ('tests/') and exact lowercase paths the owner named ('js/archive.js'). This trigger makes it:
--  1. well formed when present (version 1, known mode/basis, safe relative protected paths, noMerge only true);
--  2. immutable: it can only be written with the row's INSERT, never added, changed or removed later;
--  3. binding on the engine: a decision without write authority can never be planned into engine v1, a planned
--     spec may never include a path a protected path covers (with or without a trailing slash), and a maintenance
--     fix of a reported fault (authority.finding) must keep the regression-test acceptance criterion.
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
  or jsonb_array_length(a->'protectedPaths')>16
  or exists(select 1 from jsonb_array_elements(a->'protectedPaths') p
   where jsonb_typeof(p)<>'string' or length(p#>>'{}')>160 or (p#>>'{}') like '%..%'
    or (p#>>'{}') !~ '^(\.github/|[a-z0-9_][a-z0-9_.-]*(/[a-z0-9_.-]+)*/?)$')
  or (a ? 'noMerge' and a->'noMerge' is distinct from 'true'::jsonb)
  or ((a->>'writes')::boolean and a->>'mode' not in ('code_change','maintenance'))
 then
  raise exception 'execution_authority_invalid' using errcode='23514';
 end if;
 if new.engine is not null then
  if not (a->>'writes')::boolean then
   raise exception 'execution_authority_denied' using errcode='23514';
  end if;
  -- A maintenance fix of a reported fault always keeps the regression-test criterion.
  if a ? 'finding' and not coalesce(new.spec->'acceptance' ?
   'An automated test reproduces the reported fault and passes after the fix',false) then
   raise exception 'execution_authority_regression_test' using errcode='23514';
  end if;
  if jsonb_typeof(new.spec->'allowedPaths')='array' then
   for protected_path in select jsonb_array_elements_text(a->'protectedPaths') loop
    -- A protected path covers itself and everything beneath it, with or without a trailing slash ("js/vendor" is
    -- treated as both file and directory; "js/vendor.js" is a sibling). A writable entry it covers is refused. A
    -- protected path inside a writable directory is enforced by the dispatcher on the pull request's changed files.
    protected_path:=rtrim(protected_path,'/');
    if exists(select 1 from jsonb_array_elements_text(new.spec->'allowedPaths') allowed
     where rtrim(lower(allowed),'/')=protected_path
      or left(rtrim(lower(allowed),'/'),length(protected_path)+1)=protected_path||'/') then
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
