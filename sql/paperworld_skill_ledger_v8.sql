-- PAPERWORLD — Skills Engine V2, PR 8: monitoring and rollback (2026-12-05). Safe to re-run.
-- ADDITIVE on top of v1-v7 (install after v7). DISABLED by default and FAIL-CLOSED
-- (paperworld_skill_proposals_enabled()). Nothing here applies, rolls back, merges,
-- deploys or calls a model: it RECORDS what a person did, and the owner's decisions.
--  1. the approval to apply is bound for good to ONE evaluation id
--     (details.apply_evaluation_id: set once by the apply RPC, never changed);
--  2. a succeeded A/B slot must carry the sha256 of EXACTLY the stored reply in its
--     checks (the validators judged the stored text, not a different one);
--  3. deployments and rollbacks are OBSERVED (service role): when the code that
--     runs has exactly the approved new hash, 'deployed' is recorded (with the
--     previous version and hash); when it has exactly the previous hash of an
--     APPROVED rollback, 'rolled_back' is recorded. Idempotent;
--  4. rollback proposals: the server stores one, with its evidence (a regression
--     found by the monitor on comparable data), only for a deployed version that
--     is still active; the owner approves or rejects it (two separate RPCs); the
--     approval only records it: a person opens a Git revert PR, and the
--     observation above confirms the exact previous hash once it runs.
-- ROLLBACK: drop paperworld_skill_rollbacks_v1 and the v8 functions/triggers;
--   `alter table paperworld_skill_proposal_details_v1 drop column if exists apply_evaluation_id`;
--   re-run v7.
begin;
-- ---------- history events ----------
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_event_check;
alter table public.paperworld_skill_evolution_v1 add constraint paperworld_skill_evolution_v1_event_check check (event in
 ('baseline','proposed','approved','rejected','evaluated','deployed','rolled_back','no_change_needed',
  'reclassified','ab_requested','withdrawn','public_text_approved','public_text_changes_requested','public_text_revised','apply_approved',
  'ab_prepared','ab_cost_approved','ab_cancelled','rollback_proposed','rollback_approved','rollback_rejected'));
-- ---------- 1. the apply approval names its evaluation, for good ----------
alter table public.paperworld_skill_proposal_details_v1
 add column if not exists apply_evaluation_id uuid references public.paperworld_skill_evaluations_v1(id) on delete restrict;
create or replace function public.paperworld_skill_apply_binding_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.apply_evaluation_id is not null and new.apply_evaluation_id is distinct from old.apply_evaluation_id then raise exception 'skill_apply_binding_immutable'; end if;
 if old.apply_status='approved' and new.apply_status is distinct from old.apply_status then raise exception 'skill_apply_binding_immutable'; end if;
 if new.apply_status='approved' and new.apply_evaluation_id is null then raise exception 'skill_apply_needs_evaluation'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_apply_binding_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_apply_binding_guard on public.paperworld_skill_proposal_details_v1;
create trigger paperworld_skill_apply_binding_guard before update on public.paperworld_skill_proposal_details_v1
 for each row execute function public.paperworld_skill_apply_binding_guard();
create or replace function public.paperworld_skill_apply_approve_v1(p_id uuid,p_expected_revision integer,p_evaluation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;t public.paperworld_skill_public_text_versions_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p_expected_revision is distinct from p.revision then return jsonb_build_object('state','stale','revision',p.revision); end if;
 if p.status<>'approved' then return '{"state":"proposal_not_approved"}'::jsonb; end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id for update;
 if d.apply_status='approved' then return '{"state":"already_decided"}'::jsonb; end if;
 select * into t from public.paperworld_skill_public_text_versions_v1 where proposal_id=p.id order by version desc limit 1;
 if not found or t.status<>'approved' then return '{"state":"public_text_not_approved"}'::jsonb; end if;
 if p_evaluation is null then return '{"state":"evaluation_required"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_evaluations_v1 v where v.id=p_evaluation and v.proposal_id=p.id and v.status='done' and v.accepted=false)
  then return '{"state":"evaluation_not_accepted"}'::jsonb; end if;
 if not public.paperworld_skill_ab_verified(p,p_evaluation) then return '{"state":"evaluation_incomplete"}'::jsonb; end if;
 -- The approval is bound for good to THIS evaluation (immutable afterwards).
 update public.paperworld_skill_proposal_details_v1 set apply_status='approved',apply_decided_at=now(),apply_evaluation_id=p_evaluation where proposal_id=p.id;
 update public.paperworld_skill_proposals_v1 set revision=revision+1 where id=p.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'apply_approved',p.from_version,p.from_content_sha256,p.id,'apply_approved_manual_pr_no_auto_merge');
 return jsonb_build_object('state','apply_approved','next','a_person_opens_a_draft_pr','evaluation',p_evaluation,'revision',p.revision+1);
end $$;
revoke all on function public.paperworld_skill_apply_approve_v1(uuid,integer,uuid) from public,anon;
grant execute on function public.paperworld_skill_apply_approve_v1(uuid,integer,uuid) to authenticated;
-- ---------- 2. the checks were made on exactly the stored reply ----------
create or replace function public.paperworld_skill_ab_checks_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare stored text;
begin
 if new.status='succeeded' and old.status is distinct from 'succeeded' then
  select o.reply_sha256 into stored from public.paperworld_skill_eval_outputs_v1 o join public.paperworld_skill_evaluation_items_v1 i on i.id=o.item_id
   where o.item_id=new.item_id and o.side=case when (new.version_side='new')=i.a_is_new then 'a' else 'b' end;
  if stored is null or new.checks->>'replySha256' is distinct from stored then raise exception 'skill_checks_not_on_stored_reply'; end if;
 end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_ab_checks_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_ab_checks_guard on public.paperworld_skill_ab_calls_v1;
create trigger paperworld_skill_ab_checks_guard before update on public.paperworld_skill_ab_calls_v1
 for each row execute function public.paperworld_skill_ab_checks_guard();
-- ---------- 4. rollback proposals ----------
create table if not exists public.paperworld_skill_rollbacks_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 proposal_id uuid not null references public.paperworld_skill_proposals_v1(id) on delete cascade,
 director_id text not null check (director_id in ('listening-director','pokemon-director','studio-director','shop-director')),
 skill_name text not null check (skill_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 from_version text not null check (from_version ~ '^\d+\.\d+(\.\d+)?$'),
 from_content_sha256 text not null check (from_content_sha256 ~ '^[0-9a-f]{64}$'),
 to_version text not null check (to_version ~ '^\d+\.\d+(\.\d+)?$'),
 to_content_sha256 text not null check (to_content_sha256 ~ '^[0-9a-f]{64}$'),
 evidence jsonb not null check (jsonb_typeof(evidence)='object'),
 status text not null default 'proposed' check (status in ('proposed','approved','rejected','done')),
 decided_at timestamptz,
 done_at timestamptz,
 created_at timestamptz not null default now(),
 check (from_content_sha256<>to_content_sha256),
 check ((status='proposed')=(decided_at is null)));
create unique index if not exists paperworld_skill_rollbacks_one_open on public.paperworld_skill_rollbacks_v1(proposal_id) where status in ('proposed','approved');
alter table public.paperworld_skill_rollbacks_v1 enable row level security;
revoke all on public.paperworld_skill_rollbacks_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_rollbacks_v1 to authenticated;
grant all on public.paperworld_skill_rollbacks_v1 to service_role;
drop policy if exists paperworld_skill_rollbacks_v1_owner_select on public.paperworld_skill_rollbacks_v1;
create policy paperworld_skill_rollbacks_v1_owner_select on public.paperworld_skill_rollbacks_v1 for select to authenticated using ((select auth.uid())=owner_id);
-- ---------- 3. observe what runs (service role): records 'deployed' / 'rolled_back' ----------
create or replace function public.paperworld_skill_observe_active_v1(p_owner uuid,p_director text,p_skill text,p_version text,p_sha text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;r public.paperworld_skill_rollbacks_v1%rowtype;out jsonb:='[]'::jsonb;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 if p_sha !~ '^[0-9a-f]{64}$' or p_version !~ '^\d+\.\d+(\.\d+)?$' then return '{"state":"bad_request"}'::jsonb; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paperworld_skill_observe:'||p_owner::text||':'||p_director||':'||p_skill,0));
 -- An approved application whose new version is exactly what runs now: deployed (once).
 for p in select pp.* from public.paperworld_skill_proposals_v1 pp join public.paperworld_skill_proposal_details_v1 d on d.proposal_id=pp.id
   where pp.owner_id=p_owner and pp.director_id=p_director and pp.skill_name=p_skill and d.apply_status='approved' and d.apply_evaluation_id is not null
    and pp.to_content_sha256=p_sha and pp.to_version=p_version
    and not exists(select 1 from public.paperworld_skill_evolution_v1 e where e.proposal_id=pp.id and e.event='deployed') loop
  insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,proposal_id,reason_code)
  values (p.owner_id,p.director_id,p.skill_name,'deployed',p.to_version,p.to_content_sha256,p.from_version,p.from_content_sha256,p.id,'observed_active_after_manual_merge');
  out:=out||jsonb_build_object('event','deployed','proposal',p.id);
 end loop;
 -- An APPROVED rollback whose previous version is exactly what runs now: rolled back (once).
 for r in select * from public.paperworld_skill_rollbacks_v1 where owner_id=p_owner and director_id=p_director and skill_name=p_skill
   and status='approved' and to_content_sha256=p_sha and to_version=p_version loop
  update public.paperworld_skill_rollbacks_v1 set status='done',done_at=now() where id=r.id;
  insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,proposal_id,reason_code)
  values (r.owner_id,r.director_id,r.skill_name,'rolled_back',r.to_version,r.to_content_sha256,r.from_version,r.from_content_sha256,r.proposal_id,'observed_active_after_git_revert');
  out:=out||jsonb_build_object('event','rolled_back','rollback',r.id);
 end loop;
 return jsonb_build_object('state','observed','recorded',out);
end $$;
revoke all on function public.paperworld_skill_observe_active_v1(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.paperworld_skill_observe_active_v1(uuid,text,text,text,text) to service_role;
-- The server proposes a rollback with its evidence (a regression on comparable data).
create or replace function public.paperworld_skill_rollback_propose_v1(p_owner uuid,p_proposal uuid,p_active_sha text,p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;dep public.paperworld_skill_evolution_v1%rowtype;rid uuid;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_proposal and owner_id=p_owner for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 -- Only for the deployed new version that is still the one running.
 select * into dep from public.paperworld_skill_evolution_v1 where proposal_id=p.id and event='deployed' order by seq desc limit 1;
 if not found then return '{"state":"not_deployed"}'::jsonb; end if;
 if p_active_sha is distinct from p.to_content_sha256 then return '{"state":"not_active"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_evolution_v1 e where e.proposal_id=p.id and e.event='rolled_back' and e.seq>dep.seq)
  then return '{"state":"already_rolled_back"}'::jsonb; end if;
 if jsonb_typeof(p_evidence) is distinct from 'object' or p_evidence->>'state' is distinct from 'regression'
  or p_evidence->'current'->>'contentSha256' is distinct from p.to_content_sha256 or p_evidence->'previous'->>'contentSha256' is distinct from p.from_content_sha256
 then return '{"state":"bad_evidence"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_rollbacks_v1 r where r.proposal_id=p.id and r.status in ('proposed','approved'))
  then return '{"state":"rollback_open"}'::jsonb; end if;
 insert into public.paperworld_skill_rollbacks_v1(owner_id,proposal_id,director_id,skill_name,from_version,from_content_sha256,to_version,to_content_sha256,evidence)
 values (p.owner_id,p.id,p.director_id,p.skill_name,p.to_version,p.to_content_sha256,p.from_version,p.from_content_sha256,p_evidence) returning id into rid;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'rollback_proposed',p.to_version,p.to_content_sha256,p.id,'monitor_regression_on_comparable_data');
 return jsonb_build_object('state','proposed','id',rid);
end $$;
revoke all on function public.paperworld_skill_rollback_propose_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_skill_rollback_propose_v1(uuid,uuid,text,jsonb) to service_role;
-- The owner decides (approval only records it: a person opens the Git revert PR).
create or replace function public.paperworld_skill_rollback_decide_v1(p_id uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.paperworld_skill_rollbacks_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 if p_decision is null or p_decision not in ('approve','reject') then return '{"state":"bad_decision"}'::jsonb; end if;
 select * into r from public.paperworld_skill_rollbacks_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if r.status<>'proposed' then return jsonb_build_object('state','already_decided','status',r.status); end if;
 update public.paperworld_skill_rollbacks_v1 set status=case when p_decision='approve' then 'approved' else 'rejected' end,decided_at=now() where id=r.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,proposal_id,reason_code)
 values (r.owner_id,r.director_id,r.skill_name,case when p_decision='approve' then 'rollback_approved' else 'rollback_rejected' end,
  r.to_version,r.to_content_sha256,r.from_version,r.from_content_sha256,r.proposal_id,
  case when p_decision='approve' then 'owner_approved_git_revert_no_auto_rollback' else 'owner_kept_the_new_version' end);
 return jsonb_build_object('state',case when p_decision='approve' then 'rollback_approved' else 'rollback_rejected' end,
  'target',jsonb_build_object('version',r.to_version,'contentSha256',r.to_content_sha256),'next',case when p_decision='approve' then 'a_person_opens_a_git_revert_pr' end);
end $$;
revoke all on function public.paperworld_skill_rollback_decide_v1(uuid,text) from public,anon;
grant execute on function public.paperworld_skill_rollback_decide_v1(uuid,text) to authenticated;
commit;
