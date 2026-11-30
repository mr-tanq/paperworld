-- PAPERWORLD — Skills Engine V2: security hardening of the v4 evolution tables (2026-11-30). Safe to re-run.
-- ADDITIVE on top of v4: no row, column, table or policy is dropped. Nothing here
-- proposes, evaluates or changes a skill. It must be installed BEFORE any blind
-- A/B evaluation is ever activated.
--  1. Fixed search_path on every v4 function (Supabase advisor
--     "function_search_path_mutable" for paperworld_skill_evolution_append_only).
--     All bodies use schema-qualified names, so the path is empty.
--  2. Ownership of linked evaluation runs, checked in the database:
--     - an evaluation belongs to the owner of its proposal, and its "old"
--       version is the proposal's baseline (and its "new" one, once known);
--     - an item belongs to the owner of its evaluation;
--     - a linked run must exist, belong to the SAME owner, be an evaluation run,
--       be the proposal's Director and (when both are known) the evaluation's model;
--     - side A and side B are different runs, and a run is linked to at most one
--       item, on one side (no reuse across items or evaluations);
--     - owner / proposal / evaluation of an evaluation or item can never be moved.
--  3. The owner's blind A/B choice is only accepted while that evaluation is a
--     blind A/B, awaiting the owner, with both sides linked.
-- Re-running v4 after v5 undoes 1-3: always re-run v5 after v4.
-- ROLLBACK: re-run sections 4 (guard function) and RPCs of
--   sql/paperworld_skill_ledger_v4.sql, then drop the functions
--   paperworld_skill_evaluation_guard / paperworld_skill_eval_identity_guard,
--   their triggers and the two unique indexes created below.
begin;
-- ---------- 1. fixed search_path on the v4 functions ----------
create or replace function public.paperworld_skill_evolution_append_only()
returns trigger language plpgsql set search_path='' as $$ begin raise exception 'skill_evolution_append_only'; end $$;
revoke all on function public.paperworld_skill_evolution_append_only() from public,anon,authenticated;
alter function public.paperworld_skill_proposal_decide(uuid,text,text) set search_path='';
-- ---------- 2. evaluation belongs to the proposal's owner and baseline ----------
create or replace function public.paperworld_skill_evaluation_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare p record;
begin
 if tg_op='UPDATE' and (new.owner_id is distinct from old.owner_id or new.proposal_id is distinct from old.proposal_id) then
  raise exception 'skill_eval_identity_immutable'; end if;
 select owner_id,from_content_sha256,to_content_sha256 into p from public.paperworld_skill_proposals_v1 where id=new.proposal_id;
 if not found or p.owner_id<>new.owner_id then raise exception 'skill_eval_owner_mismatch'; end if;
 if new.old_content_sha256<>p.from_content_sha256
  or (p.to_content_sha256 is not null and new.new_content_sha256<>p.to_content_sha256) then
  raise exception 'skill_eval_wrong_versions'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_evaluation_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_evaluation_guard on public.paperworld_skill_evaluations_v1;
create trigger paperworld_skill_evaluation_guard before insert or update on public.paperworld_skill_evaluations_v1
 for each row execute function public.paperworld_skill_evaluation_guard();
-- ---------- 2. item + linked runs: same owner, evaluation runs, no reuse ----------
create or replace function public.paperworld_skill_eval_runs_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare e record; r record; side uuid;
begin
 if tg_op='UPDATE' and (new.owner_id is distinct from old.owner_id or new.evaluation_id is distinct from old.evaluation_id) then
  raise exception 'skill_eval_identity_immutable'; end if;
 select v.owner_id,v.model,p.director_id into e from public.paperworld_skill_evaluations_v1 v
  join public.paperworld_skill_proposals_v1 p on p.id=v.proposal_id where v.id=new.evaluation_id;
 if not found or e.owner_id<>new.owner_id then raise exception 'skill_eval_item_owner_mismatch'; end if;
 if new.run_a is not null and new.run_a=new.run_b then raise exception 'skill_eval_run_reused'; end if;
 foreach side in array array[new.run_a,new.run_b] loop
  continue when side is null;
  select owner_id,director_id,run_purpose,requested_model into r from public.paperworld_skill_runs_v1 where run_id=side;
  if not found or r.owner_id<>new.owner_id then raise exception 'skill_eval_run_not_owned'; end if;
  if r.run_purpose<>'evaluation' then raise exception 'skill_eval_run_not_evaluation'; end if;
  if r.director_id<>e.director_id then raise exception 'skill_eval_run_wrong_director'; end if;
  if e.model is not null and r.requested_model is not null and r.requested_model<>e.model then raise exception 'skill_eval_run_wrong_model'; end if;
  -- Serialise concurrent links of the same run, then refuse any other use of it.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paperworld_skill_eval_run:'||side::text,0));
  if exists(select 1 from public.paperworld_skill_evaluation_items_v1 i where i.id<>new.id and (i.run_a=side or i.run_b=side)) then
   raise exception 'skill_eval_run_reused'; end if;
 end loop;
 return new;
end $$;
revoke all on function public.paperworld_skill_eval_runs_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_eval_runs_guard on public.paperworld_skill_evaluation_items_v1;
create trigger paperworld_skill_eval_runs_guard before insert or update on public.paperworld_skill_evaluation_items_v1
 for each row execute function public.paperworld_skill_eval_runs_guard();
create unique index if not exists paperworld_skill_eval_items_run_a on public.paperworld_skill_evaluation_items_v1(run_a) where run_a is not null;
create unique index if not exists paperworld_skill_eval_items_run_b on public.paperworld_skill_evaluation_items_v1(run_b) where run_b is not null;
-- ---------- 3. the owner's blind choice: only for an open blind A/B with both sides ----------
create or replace function public.paperworld_skill_ab_choose(p_item uuid,p_choice text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_choice not in ('a','b','tie','both_insufficient') then return '{"state":"denied"}'::jsonb; end if;
 update public.paperworld_skill_evaluation_items_v1 i set owner_choice=p_choice,chosen_at=now()
  from public.paperworld_skill_evaluations_v1 v
  where i.id=p_item and i.owner_id=auth.uid() and i.owner_choice is null and i.run_a is not null and i.run_b is not null
   and v.id=i.evaluation_id and v.owner_id=auth.uid() and v.kind='blind_ab' and v.status='awaiting_owner';
 if not found then return '{"state":"not_open"}'::jsonb; end if;
 return jsonb_build_object('state','recorded','choice',p_choice);
end $$;
revoke all on function public.paperworld_skill_ab_choose(uuid,text) from public,anon;
grant execute on function public.paperworld_skill_ab_choose(uuid,text) to authenticated;
-- ---------- existing rows must already satisfy the new rules (nothing writes them yet) ----------
do $$ begin
 if exists(select 1 from public.paperworld_skill_evaluations_v1 v left join public.paperworld_skill_proposals_v1 p on p.id=v.proposal_id
   where p.id is null or p.owner_id<>v.owner_id or v.old_content_sha256<>p.from_content_sha256)
  or exists(select 1 from public.paperworld_skill_evaluation_items_v1 i
   join public.paperworld_skill_evaluations_v1 v on v.id=i.evaluation_id
   join public.paperworld_skill_proposals_v1 p on p.id=v.proposal_id
   left join public.paperworld_skill_runs_v1 r on r.run_id in (i.run_a,i.run_b)
   where v.owner_id<>i.owner_id or (r.run_id is not null and (r.owner_id<>i.owner_id or r.run_purpose<>'evaluation' or r.director_id<>p.director_id))
    or i.run_a=i.run_b)
 then raise exception 'skill_eval_existing_rows_violate_v5'; end if;
end $$;
commit;
