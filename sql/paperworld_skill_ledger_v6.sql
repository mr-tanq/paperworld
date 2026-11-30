-- PAPERWORLD — Skills Engine V2, PR 6: Town Hall decisions on skill proposals (2026-12-03). Safe to re-run.
-- ADDITIVE on top of v1-v5 (install after v5). DISABLED by default: the flag
-- paperworld_skill_evolution_settings_v1.proposals_enabled is FALSE, and every
-- new RPC refuses ('disabled') until the owner approves activation after Phase 0.
-- Nothing here merges, deploys, opens a pull request or calls a model.
--  1. settings: one row, proposals_enabled=false (only the service role can change it).
--  2. proposal details (owner-only, private): the diff, the private document,
--     the PUBLIC DRAFT (with its sha256), evaluation, expectation, risks, rollback;
--     only stored server-verified (analysis_ids linked to real candidate
--     snapshots of the same owner, Director, skill, version and hash).
--  3. submit RPC (service role only, atomic): analysis snapshot + proposal +
--     details + 'proposed' history event, with ownership, integrity, weekly,
--     cooldown and open-proposal checks.
--  4. owner decisions (RPC, owner only, optimistic concurrency via revision):
--     approve (the PROPOSAL only; not its application), reject (4-week cooldown),
--     reclassify (a non-skill category withdraws it), request_ab (recorded only;
--     a paid A/B needs its own cost approval). Each decision is appended to the
--     evolution history. A decision can never be taken twice.
--  5. separate human approval of the EXACT public text (by its sha256), and a
--     separate approval to APPLY, which requires the approved proposal, the
--     approved public text and a COMPLETE evaluation. Approval to apply only
--     records the decision: a person opens the pull request; nothing merges
--     or deploys automatically.
--  6. the v4 decide RPC (no checks) is no longer callable by owners.
-- ROLLBACK: drop the v6 functions/triggers, paperworld_skill_proposal_details_v1
--   and paperworld_skill_evolution_settings_v1; `alter table
--   paperworld_skill_proposals_v1 drop column if exists revision`; restore the v4
--   event check and `grant execute on function paperworld_skill_proposal_decide`.
begin;
-- ---------- 1. settings (off) ----------
create table if not exists public.paperworld_skill_evolution_settings_v1(
 id boolean primary key default true check (id),
 proposals_enabled boolean not null default false,
 updated_at timestamptz not null default now());
insert into public.paperworld_skill_evolution_settings_v1(id) values (true) on conflict (id) do nothing;
alter table public.paperworld_skill_evolution_settings_v1 enable row level security;
revoke all on public.paperworld_skill_evolution_settings_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_evolution_settings_v1 to authenticated;
grant all on public.paperworld_skill_evolution_settings_v1 to service_role;
drop policy if exists paperworld_skill_evolution_settings_v1_read on public.paperworld_skill_evolution_settings_v1;
create policy paperworld_skill_evolution_settings_v1_read on public.paperworld_skill_evolution_settings_v1 for select to authenticated using (true);
-- ---------- history: the new decision events ----------
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_event_check;
alter table public.paperworld_skill_evolution_v1 add constraint paperworld_skill_evolution_v1_event_check check (event in
 ('baseline','proposed','approved','rejected','evaluated','deployed','rolled_back','no_change_needed',
  'reclassified','ab_requested','public_text_approved','public_text_changes_requested','apply_approved'));
-- ---------- proposals: optimistic concurrency ----------
alter table public.paperworld_skill_proposals_v1 add column if not exists revision integer not null default 0 check (revision>=0);
-- ---------- 2. details (private, owner-only) ----------
create table if not exists public.paperworld_skill_proposal_details_v1(
 proposal_id uuid primary key references public.paperworld_skill_proposals_v1(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 engine_version text not null check (engine_version ~ '^v[0-9]{1,3}$'),
 verification text not null check (verification='server_verified'),
 diff text not null check (char_length(diff) between 1 and 6000),
 private_document text not null check (char_length(private_document) between 1 and 20000),
 public_draft text not null check (char_length(public_draft) between 1 and 8000),
 public_draft_sha256 text not null check (public_draft_sha256 ~ '^[0-9a-f]{64}$'),
 evaluation jsonb not null check (jsonb_typeof(evaluation)='object'),
 expected jsonb not null check (jsonb_typeof(expected)='object'),
 risks jsonb not null check (jsonb_typeof(risks)='array'),
 rollback jsonb not null check (jsonb_typeof(rollback)='object'),
 ab_requested_at timestamptz,
 public_text_status text not null default 'pending_review' check (public_text_status in ('pending_review','approved','changes_requested')),
 public_text_decided_at timestamptz,
 public_text_approved_sha256 text check (public_text_approved_sha256 ~ '^[0-9a-f]{64}$'),
 evaluation_complete boolean not null default false,
 apply_status text not null default 'not_approved' check (apply_status in ('not_approved','approved')),
 apply_decided_at timestamptz,
 created_at timestamptz not null default now(),
 check ((public_text_status='approved')=(public_text_approved_sha256 is not null)),
 check (apply_status<>'approved' or (public_text_status='approved' and evaluation_complete)));
alter table public.paperworld_skill_proposal_details_v1 enable row level security;
revoke all on public.paperworld_skill_proposal_details_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_proposal_details_v1 to authenticated;
grant all on public.paperworld_skill_proposal_details_v1 to service_role;
drop policy if exists paperworld_skill_proposal_details_v1_owner_select on public.paperworld_skill_proposal_details_v1;
create policy paperworld_skill_proposal_details_v1_owner_select on public.paperworld_skill_proposal_details_v1 for select to authenticated
 using ((select auth.uid())=owner_id);
-- What was proposed can never change after it was stored (only decision columns move).
create or replace function public.paperworld_skill_proposal_details_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.proposal_id is distinct from old.proposal_id or new.owner_id is distinct from old.owner_id or new.diff is distinct from old.diff
  or new.private_document is distinct from old.private_document or new.public_draft is distinct from old.public_draft
  or new.public_draft_sha256 is distinct from old.public_draft_sha256 or new.evaluation is distinct from old.evaluation
  or new.expected is distinct from old.expected or new.risks is distinct from old.risks or new.rollback is distinct from old.rollback
  or new.verification is distinct from old.verification or new.engine_version is distinct from old.engine_version
 then raise exception 'skill_proposal_content_immutable'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_proposal_details_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_proposal_details_guard on public.paperworld_skill_proposal_details_v1;
create trigger paperworld_skill_proposal_details_guard before update on public.paperworld_skill_proposal_details_v1
 for each row execute function public.paperworld_skill_proposal_details_guard();
create or replace function public.paperworld_skill_proposal_content_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.owner_id is distinct from old.owner_id or new.director_id is distinct from old.director_id or new.skill_name is distinct from old.skill_name
  or new.from_version is distinct from old.from_version or new.from_content_sha256 is distinct from old.from_content_sha256
  or new.to_version is distinct from old.to_version or new.to_content_sha256 is distinct from old.to_content_sha256
  or new.diff_sha256 is distinct from old.diff_sha256 or new.evidence is distinct from old.evidence or new.analysis_ids is distinct from old.analysis_ids
  or new.week is distinct from old.week
 then raise exception 'skill_proposal_content_immutable'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_proposal_content_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_proposal_content_guard on public.paperworld_skill_proposals_v1;
create trigger paperworld_skill_proposal_content_guard before update on public.paperworld_skill_proposals_v1
 for each row execute function public.paperworld_skill_proposal_content_guard();
-- ---------- 3. submit (service role only; one transaction) ----------
create or replace function public.paperworld_skill_proposal_submit_v1(p_owner uuid,p_analysis jsonb,p_proposal jsonb,p_details jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare aid uuid;pid uuid;wk date;a public.paperworld_skill_analysis_v1%rowtype;
begin
 if not (select proposals_enabled from public.paperworld_skill_evolution_settings_v1 where id) then return '{"state":"disabled"}'::jsonb; end if;
 if p_owner is null or not exists(select 1 from auth.users where id=p_owner) then return '{"state":"bad_owner"}'::jsonb; end if;
 if p_analysis->>'outcome' is distinct from 'candidate' then return '{"state":"not_a_candidate"}'::jsonb; end if;
 wk:=(p_proposal->>'week')::date;
 -- The server's own recomputed snapshot (never the client's): one row per incompatible key and week.
 insert into public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,
  independent_requests,rated,distinct_weeks,distinct_briefs,reason_counts,thresholds,outcome,analyzer_version)
 values (p_owner,p_analysis->>'director_id',p_analysis->>'skill_name',p_analysis->>'skill_version',p_analysis->>'content_sha256',
  p_analysis->>'model',p_analysis->>'surface',wk,(p_analysis->>'runs')::int,(p_analysis->>'independent_requests')::int,(p_analysis->>'rated')::int,
  (p_analysis->>'distinct_weeks')::int,(p_analysis->>'distinct_briefs')::int,p_analysis->'reason_counts',p_analysis->'thresholds','candidate',
  p_analysis->>'analyzer_version')
 on conflict (owner_id,director_id,skill_name,content_sha256,model,surface,week) do update set runs=excluded.runs,
  independent_requests=excluded.independent_requests,rated=excluded.rated,distinct_weeks=excluded.distinct_weeks,distinct_briefs=excluded.distinct_briefs,
  reason_counts=excluded.reason_counts,thresholds=excluded.thresholds,outcome=excluded.outcome,analyzer_version=excluded.analyzer_version,skill_version=excluded.skill_version
 returning * into a;
 aid:=a.id;
 -- Integrity: the proposal is about exactly this snapshot's skill, version and hash.
 if p_proposal->>'director_id' is distinct from a.director_id or p_proposal->>'skill_name' is distinct from a.skill_name
  or p_proposal->>'from_version' is distinct from a.skill_version or p_proposal->>'from_content_sha256' is distinct from a.content_sha256
  or p_proposal->>'to_content_sha256' is null or p_proposal->>'to_content_sha256'=a.content_sha256
 then raise exception 'skill_proposal_integrity'; end if;
 -- Cooldown (4 weeks after a rejection) and nothing still open for this skill.
 if exists(select 1 from public.paperworld_skill_proposals_v1 p where p.owner_id=p_owner and p.director_id=a.director_id and p.skill_name=a.skill_name
   and p.status='rejected' and p.cooldown_until>current_date) then return '{"state":"cooldown_after_rejection"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_proposals_v1 p left join public.paperworld_skill_proposal_details_v1 d on d.proposal_id=p.id
   where p.owner_id=p_owner and p.director_id=a.director_id and p.skill_name=a.skill_name
   and (p.status in ('draft','presented') or (p.status='approved' and p.from_content_sha256=a.content_sha256 and coalesce(d.apply_status,'not_approved')<>'approved')))
  then return '{"state":"open_proposal"}'::jsonb; end if;
 begin
  insert into public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,target_layer,week,from_version,from_content_sha256,to_version,
   to_content_sha256,diff_sha256,category,attribution,evidence,analysis_ids,status)
  values (p_owner,a.director_id,a.skill_name,'skill',wk,a.skill_version,a.content_sha256,p_proposal->>'to_version',p_proposal->>'to_content_sha256',
   p_proposal->>'diff_sha256','skill_weakness','attributed',p_proposal->'evidence',array[aid],'presented')
  returning id into pid;
 exception when unique_violation then return '{"state":"already_proposed_this_week"}'::jsonb;
 end;
 insert into public.paperworld_skill_proposal_details_v1(proposal_id,owner_id,engine_version,verification,diff,private_document,public_draft,
  public_draft_sha256,evaluation,expected,risks,rollback)
 values (pid,p_owner,p_details->>'engine_version','server_verified',p_details->>'diff',p_details->>'private_document',p_details->>'public_draft',
  p_details->>'public_draft_sha256',p_details->'evaluation',p_details->'expected',p_details->'risks',p_details->'rollback');
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p_owner,a.director_id,a.skill_name,'proposed',a.skill_version,a.content_sha256,pid,'developer_authored_server_verified');
 return jsonb_build_object('state','presented','id',pid,'analysis_id',aid);
end $$;
revoke all on function public.paperworld_skill_proposal_submit_v1(uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_skill_proposal_submit_v1(uuid,jsonb,jsonb,jsonb) to service_role;
-- A proposal is decidable only when it is server-verified: details stored and
-- every analysis id a real candidate snapshot of the same owner/Director/skill/version/hash.
create or replace function public.paperworld_skill_proposal_verified(p public.paperworld_skill_proposals_v1)
returns boolean language sql stable security definer set search_path='' as $$
 select cardinality(p.analysis_ids)>0
  and exists(select 1 from public.paperworld_skill_proposal_details_v1 d where d.proposal_id=p.id and d.owner_id=p.owner_id and d.verification='server_verified')
  and not exists(select 1 from unnest(p.analysis_ids) x(id) left join public.paperworld_skill_analysis_v1 a on a.id=x.id
   where a.id is null or a.owner_id<>p.owner_id or a.director_id<>p.director_id or a.skill_name<>p.skill_name
    or a.skill_version<>p.from_version or a.content_sha256<>p.from_content_sha256 or a.outcome<>'candidate')
$$;
revoke all on function public.paperworld_skill_proposal_verified(public.paperworld_skill_proposals_v1) from public,anon,authenticated;
-- ---------- 4. owner decisions ----------
create or replace function public.paperworld_skill_proposal_decide_v2(p_id uuid,p_decision text,p_expected_revision integer,p_category text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;st text;ev text;rc text;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not (select proposals_enabled from public.paperworld_skill_evolution_settings_v1 where id) then return '{"state":"disabled"}'::jsonb; end if;
 if p_decision is null or p_decision not in ('approve','reject','reclassify','request_ab') then return '{"state":"bad_decision"}'::jsonb; end if;
 -- Locks the row: concurrent decisions on the same proposal run one after the other.
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p_expected_revision is distinct from p.revision then return jsonb_build_object('state','stale','revision',p.revision); end if;
 if p.status<>'presented' then return jsonb_build_object('state','already_decided','status',p.status); end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id;
 if p_decision='approve' then
  -- Approves the PROPOSAL (the idea). Applying it is a separate approval.
  update public.paperworld_skill_proposals_v1 set status='approved',owner_decided_at=now(),revision=revision+1 where id=p.id;
  st:='approved';ev:='approved';rc:='proposal_approved_not_applied';
 elsif p_decision='reject' then
  update public.paperworld_skill_proposals_v1 set status='rejected',owner_decided_at=now(),cooldown_until=(now()+interval '28 days')::date,
   revision=revision+1 where id=p.id;
  st:='rejected';ev:='rejected';rc:='owner_rejected';
 elsif p_decision='reclassify' then
  if p_category is null or p_category not in ('owner_preference','missing_knowledge','one_off','unknown') then return '{"state":"bad_category"}'::jsonb; end if;
  -- Not a skill weakness: the skill proposal is withdrawn; no other layer is changed here.
  update public.paperworld_skill_proposals_v1 set status='withdrawn',owner_category=p_category,revision=revision+1 where id=p.id;
  st:='reclassified';ev:='reclassified';rc:='owner_reclassified_'||p_category;
 else
  if d.ab_requested_at is not null then return '{"state":"already_requested"}'::jsonb; end if;
  -- Recorded only: a paid A/B needs its own, separate cost approval.
  update public.paperworld_skill_proposal_details_v1 set ab_requested_at=now() where proposal_id=p.id;
  update public.paperworld_skill_proposals_v1 set revision=revision+1 where id=p.id;
  st:='ab_requested';ev:='ab_requested';rc:='owner_requested_ab_cost_approval_pending';
 end if;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,ev,p.from_version,p.from_content_sha256,p.id,rc);
 return jsonb_build_object('state',st,'revision',p.revision+1);
end $$;
revoke all on function public.paperworld_skill_proposal_decide_v2(uuid,text,integer,text) from public,anon;
grant execute on function public.paperworld_skill_proposal_decide_v2(uuid,text,integer,text) to authenticated;
-- ---------- 5a. human approval of the EXACT public text ----------
create or replace function public.paperworld_skill_public_text_decide_v1(p_id uuid,p_decision text,p_text_sha256 text,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not (select proposals_enabled from public.paperworld_skill_evolution_settings_v1 where id) then return '{"state":"disabled"}'::jsonb; end if;
 if p_decision is null or p_decision not in ('approve','changes') then return '{"state":"bad_decision"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p_expected_revision is distinct from p.revision then return jsonb_build_object('state','stale','revision',p.revision); end if;
 if p.status<>'approved' then return '{"state":"proposal_not_approved"}'::jsonb; end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id for update;
 if d.public_text_status<>'pending_review' then return jsonb_build_object('state','already_decided','status',d.public_text_status); end if;
 -- The owner approves exactly the text they saw.
 if p_text_sha256 is distinct from d.public_draft_sha256 then return '{"state":"text_changed"}'::jsonb; end if;
 update public.paperworld_skill_proposal_details_v1 set public_text_status=case when p_decision='approve' then 'approved' else 'changes_requested' end,
  public_text_decided_at=now(),public_text_approved_sha256=case when p_decision='approve' then p_text_sha256 end where proposal_id=p.id;
 update public.paperworld_skill_proposals_v1 set revision=revision+1 where id=p.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,case when p_decision='approve' then 'public_text_approved' else 'public_text_changes_requested' end,
  p.from_version,p.from_content_sha256,p.id,'owner_reviewed_public_text');
 return jsonb_build_object('state',case when p_decision='approve' then 'public_text_approved' else 'changes_requested' end,'revision',p.revision+1);
end $$;
revoke all on function public.paperworld_skill_public_text_decide_v1(uuid,text,text,integer) from public,anon;
grant execute on function public.paperworld_skill_public_text_decide_v1(uuid,text,text,integer) to authenticated;
-- ---------- 5b. approval to APPLY (records only; a person opens the PR; nothing merges or deploys) ----------
create or replace function public.paperworld_skill_apply_approve_v1(p_id uuid,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not (select proposals_enabled from public.paperworld_skill_evolution_settings_v1 where id) then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p_expected_revision is distinct from p.revision then return jsonb_build_object('state','stale','revision',p.revision); end if;
 if p.status<>'approved' then return '{"state":"proposal_not_approved"}'::jsonb; end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id for update;
 if d.public_text_status<>'approved' then return '{"state":"public_text_not_approved"}'::jsonb; end if;
 if not d.evaluation_complete then return '{"state":"evaluation_incomplete"}'::jsonb; end if;
 if d.apply_status='approved' then return '{"state":"already_decided"}'::jsonb; end if;
 update public.paperworld_skill_proposal_details_v1 set apply_status='approved',apply_decided_at=now() where proposal_id=p.id;
 update public.paperworld_skill_proposals_v1 set revision=revision+1 where id=p.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'apply_approved',p.from_version,p.from_content_sha256,p.id,'apply_approved_manual_pr_no_auto_merge');
 return jsonb_build_object('state','apply_approved','next','a_person_opens_a_draft_pr','revision',p.revision+1);
end $$;
revoke all on function public.paperworld_skill_apply_approve_v1(uuid,integer) from public,anon;
grant execute on function public.paperworld_skill_apply_approve_v1(uuid,integer) to authenticated;
-- ---------- 6. the v4 decide RPC (no verification) is no longer for owners ----------
revoke execute on function public.paperworld_skill_proposal_decide(uuid,text,text) from authenticated;
commit;
