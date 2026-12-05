-- Shared Autonomy A1.3: the ONLY supported rollback of paperworld_execution_authority_v2.sql.
-- Owner-applied, reviewed, never automatic. Re-runnable.
--
-- A rollback must never leave contract rows or contract writers unguarded. So this file does not simply drop the
-- guard. In one transaction it:
--  1. locks the missions table against concurrent writers;
--  2. REFUSES (execution_contract_rollback_blocked) while any contract mission is executable, that is in any status
--     but draft, completed, failed or cancelled. Cancel or finish those missions first;
--  3. replaces the v2 guard with a FREEZE trigger that refuses every new contract row, every change of a contract,
--     its goal, lineage or provenance fields, engine or spec, and every move of a contract row out of
--     draft/completed/failed/cancelled. Cancelling or failing a contract draft stays possible. A v2 writer that is still
--     deployed therefore fails closed instead of writing unguarded rows.
--     (A1.3.1) It also refuses a retry or redo that simply OMITS the contract: any row, with or without a contract,
--     whose retryOf/redoOf points at a contract mission (on INSERT, or when added or changed by an UPDATE). Otherwise a
--     writer could drop policy.contract from a retry and execute its parent's work with no contract guard at all.
-- A0 (paperworld_execution_authority_v1) is untouched and keeps enforcing policy->'authority'. The registry, the
-- structure validator and the attestations stay in place, inert.
-- To restore the full guard, re-apply sql/paperworld_execution_authority_v2.sql (it drops the freeze).
-- Removing the freeze is a separate, reviewed decision once no writer emits contracts; it is not provided here.
begin;
lock table public.paperworld_autonomous_missions_v5 in share row exclusive mode;
do $$
begin
 if exists(select 1 from public.paperworld_autonomous_missions_v5
  where policy ? 'contract' and coalesce(status in ('draft','completed','failed','cancelled'),false) is not true
   -- A1.7: a planned Luna finding task is not executable (the Luna task guard stays in place); it does not block
   and (policy#>>'{contract,provenance,basis}'='luna_finding' and policy->>'source'='luna_finding'
    and status in ('draft','planned','cancelled')) is not true) then
  raise exception 'execution_contract_rollback_blocked' using errcode='55000',
   hint='Cancel or finish every executable contract mission, then apply the rollback again.';
 end if;
end $$;

create or replace function public.paperworld_execution_authority_v2_frozen()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- a retry or redo of a contract mission cannot shed the contract while frozen (fail closed on any parent reference)
 if exists(select 1 from unnest(array['retryOf','redoOf']) k
  where (tg_op='INSERT' or (old.policy->k) is distinct from (new.policy->k)) and new.policy ? k
   and (new.policy->>k !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    or exists(select 1 from public.paperworld_autonomous_missions_v5 m where m.id=(new.policy->>k)::uuid and m.policy ? 'contract'))
   is not false) then
  raise exception 'execution_contract_frozen' using errcode='23514';
 end if;
 if tg_op='INSERT' then
  if new.policy ? 'contract' then raise exception 'execution_contract_frozen' using errcode='23514'; end if;
  return new;
 end if;
 if not (old.policy ? 'contract' or new.policy ? 'contract') then return new; end if;
 if (old.policy->'contract') is distinct from (new.policy->'contract') or new.goal is distinct from old.goal
  or new.id is distinct from old.id or new.owner_id is distinct from old.owner_id
  or new.thread_id is distinct from old.thread_id or new.project_id is distinct from old.project_id
  or exists(select 1 from unnest(array['retryOf','redoOf','retryDepth','retryReason','initiative','initiativeKey',
   'initiativeWorkflow','initiativeRun','routineId','scheduledAt','source']) k where (old.policy->k) is distinct from (new.policy->k))
  or coalesce(new.status in ('draft','completed','failed','cancelled'),false) is not true
  or new.engine is distinct from old.engine or new.spec is distinct from old.spec then
  raise exception 'execution_contract_frozen' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_execution_authority_v2_frozen() from public,anon,authenticated,service_role;

drop trigger if exists paperworld_execution_authority_v2_inherit on public.paperworld_autonomous_missions_v5;
drop trigger if exists paperworld_execution_authority_v2 on public.paperworld_autonomous_missions_v5;
drop trigger if exists paperworld_execution_authority_v2_frozen on public.paperworld_autonomous_missions_v5;
create trigger paperworld_execution_authority_v2_frozen
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_execution_authority_v2_frozen();
commit;
