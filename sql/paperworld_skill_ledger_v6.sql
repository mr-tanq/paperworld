-- PAPERWORLD — Skills Engine V2, PR 6: Town Hall decisions on skill proposals (2026-12-03). Safe to re-run.
-- ADDITIVE on top of v1-v5 (install after v5). DISABLED by default and FAIL-CLOSED:
-- every guard uses paperworld_skill_proposals_enabled(), which is false when the
-- settings row is false OR missing. Nothing here merges, deploys, opens a pull
-- request or calls a model. Weeks and cooldown dates are Europe/Amsterdam.
--  1. settings: one row, proposals_enabled=false (only the service role can change it).
--  2. proposal details (owner-only, private) + public text VERSIONS. Every hash is
--     computed BY THE DATABASE from the stored text (sha256), never trusted.
--  3. submit RPC (service role only, one transaction, advisory lock per
--     owner/Director/skill): ALL refusals (cooldown, open, weekly, week, integrity)
--     happen BEFORE anything is written; an analysis snapshot linked to a
--     proposal is immutable; the evidence must equal the snapshot.
--  4. owner decisions (optimistic concurrency via revision): approve (the PROPOSAL
--     only), reject (4-week cooldown, Amsterdam dates), reclassify, request_ab
--     (recorded only), withdraw (before any application approval).
--  5. separate human approval of the EXACT public text (latest version, by its
--     sha256). "Changes requested" is not a dead end: the server stores a revised
--     version (service role, privacy-checked by the server) for a new approval,
--     or the owner withdraws the proposal.
--  6. approval to APPLY is IMPOSSIBLE in this PR: it needs real evaluation records
--     with matching hashes and the owner's choices, which PR 7 connects.
--  7. the unchecked v4 decide RPC is no longer callable by owners; the v5 A/B
--     choice RPC is now fail-closed behind the same activation flag.
-- ROLLBACK: drop the v6 functions/triggers, paperworld_skill_public_text_versions_v1,
--   paperworld_skill_proposal_details_v1 and paperworld_skill_evolution_settings_v1;
--   `alter table paperworld_skill_proposals_v1 drop column if exists revision`;
--   restore the v4 event check, re-run the v5 ab_choose section and
--   `grant execute on function paperworld_skill_proposal_decide(uuid,text,text) to authenticated`.
begin;
-- ---------- 1. settings (off, fail-closed) ----------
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
-- false when the flag is false, NULL, or the row is missing.
create or replace function public.paperworld_skill_proposals_enabled()
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select s.proposals_enabled from public.paperworld_skill_evolution_settings_v1 s where s.id),false) $$;
revoke all on function public.paperworld_skill_proposals_enabled() from public,anon,authenticated;
grant execute on function public.paperworld_skill_proposals_enabled() to service_role;
-- The current week (Monday) and today, in Europe/Amsterdam.
create or replace function public.paperworld_amsterdam_today()
returns date language sql stable set search_path='' as $$ select (pg_catalog.now() at time zone 'Europe/Amsterdam')::date $$;
create or replace function public.paperworld_amsterdam_week()
returns date language sql stable set search_path='' as $$ select pg_catalog.date_trunc('week',pg_catalog.now() at time zone 'Europe/Amsterdam')::date $$;
revoke all on function public.paperworld_amsterdam_today() from public,anon;
revoke all on function public.paperworld_amsterdam_week() from public,anon;
create or replace function public.paperworld_sha256_text(t text)
returns text language sql immutable set search_path='' as $$ select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(t,'UTF8')),'hex') $$;
revoke all on function public.paperworld_sha256_text(text) from public,anon;
-- Pure helpers (no data access): callable by the server and the owner's session.
grant execute on function public.paperworld_amsterdam_today(),public.paperworld_amsterdam_week(),public.paperworld_sha256_text(text) to authenticated,service_role;
-- ---------- history: the new decision events ----------
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_event_check;
alter table public.paperworld_skill_evolution_v1 add constraint paperworld_skill_evolution_v1_event_check check (event in
 ('baseline','proposed','approved','rejected','evaluated','deployed','rolled_back','no_change_needed',
  'reclassified','ab_requested','withdrawn','public_text_approved','public_text_changes_requested','public_text_revised','apply_approved'));
-- ---------- proposals: optimistic concurrency ----------
alter table public.paperworld_skill_proposals_v1 add column if not exists revision integer not null default 0 check (revision>=0);
-- ---------- an analysis snapshot linked to a proposal never changes ----------
create or replace function public.paperworld_skill_analysis_linked_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.paperworld_skill_proposals_v1 p where old.id=any(p.analysis_ids)) then
  raise exception 'skill_analysis_snapshot_immutable'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_analysis_linked_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_analysis_linked_guard on public.paperworld_skill_analysis_v1;
create trigger paperworld_skill_analysis_linked_guard before update on public.paperworld_skill_analysis_v1
 for each row execute function public.paperworld_skill_analysis_linked_guard();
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
 apply_status text not null default 'not_approved' check (apply_status in ('not_approved','approved')),
 apply_decided_at timestamptz,
 created_at timestamptz not null default now());
alter table public.paperworld_skill_proposal_details_v1 enable row level security;
revoke all on public.paperworld_skill_proposal_details_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_proposal_details_v1 to authenticated;
grant all on public.paperworld_skill_proposal_details_v1 to service_role;
drop policy if exists paperworld_skill_proposal_details_v1_owner_select on public.paperworld_skill_proposal_details_v1;
create policy paperworld_skill_proposal_details_v1_owner_select on public.paperworld_skill_proposal_details_v1 for select to authenticated
 using ((select auth.uid())=owner_id);
-- Hashes are the database's own: the stored hash must be the sha256 of the stored text.
create or replace function public.paperworld_skill_proposal_details_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.proposal_id is distinct from old.proposal_id or new.owner_id is distinct from old.owner_id or new.diff is distinct from old.diff
  or new.private_document is distinct from old.private_document or new.public_draft is distinct from old.public_draft
  or new.public_draft_sha256 is distinct from old.public_draft_sha256 or new.evaluation is distinct from old.evaluation
  or new.expected is distinct from old.expected or new.risks is distinct from old.risks or new.rollback is distinct from old.rollback
  or new.verification is distinct from old.verification or new.engine_version is distinct from old.engine_version)
 then raise exception 'skill_proposal_content_immutable'; end if;
 if new.public_draft_sha256<>public.paperworld_sha256_text(new.public_draft) then raise exception 'skill_proposal_hash_mismatch'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_proposal_details_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_proposal_details_guard on public.paperworld_skill_proposal_details_v1;
create trigger paperworld_skill_proposal_details_guard before insert or update on public.paperworld_skill_proposal_details_v1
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
-- Public text versions: v1 is the submitted draft; a revision after "changes requested" is a new version.
create table if not exists public.paperworld_skill_public_text_versions_v1(
 proposal_id uuid not null references public.paperworld_skill_proposals_v1(id) on delete cascade,
 version integer not null check (version between 1 and 20),
 owner_id uuid not null references auth.users(id) on delete cascade,
 public_text text not null check (char_length(public_text) between 1 and 8000),
 public_text_sha256 text not null check (public_text_sha256 ~ '^[0-9a-f]{64}$'),
 status text not null default 'pending_review' check (status in ('pending_review','approved','changes_requested')),
 decided_at timestamptz,
 created_at timestamptz not null default now(),
 primary key (proposal_id,version),
 check ((status='pending_review')=(decided_at is null)));
alter table public.paperworld_skill_public_text_versions_v1 enable row level security;
revoke all on public.paperworld_skill_public_text_versions_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_public_text_versions_v1 to authenticated;
grant all on public.paperworld_skill_public_text_versions_v1 to service_role;
drop policy if exists paperworld_skill_public_text_versions_v1_owner_select on public.paperworld_skill_public_text_versions_v1;
create policy paperworld_skill_public_text_versions_v1_owner_select on public.paperworld_skill_public_text_versions_v1 for select to authenticated
 using ((select auth.uid())=owner_id);
create or replace function public.paperworld_skill_public_text_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.proposal_id is distinct from old.proposal_id or new.version is distinct from old.version or new.owner_id is distinct from old.owner_id
  or new.public_text is distinct from old.public_text or new.public_text_sha256 is distinct from old.public_text_sha256 or old.status<>'pending_review')
 then raise exception 'skill_public_text_immutable'; end if;
 if new.public_text_sha256<>public.paperworld_sha256_text(new.public_text) then raise exception 'skill_proposal_hash_mismatch'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_public_text_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_public_text_guard on public.paperworld_skill_public_text_versions_v1;
create trigger paperworld_skill_public_text_guard before insert or update on public.paperworld_skill_public_text_versions_v1
 for each row execute function public.paperworld_skill_public_text_guard();
-- ---------- 3. submit (service role only; one transaction; locked per owner/Director/skill) ----------
create or replace function public.paperworld_skill_proposal_submit_v1(p_owner uuid,p_analysis jsonb,p_proposal jsonb,p_details jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare aid uuid;pid uuid;wk date;dir text;sk text;rsn text;ex public.paperworld_skill_analysis_v1%rowtype;e jsonb;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 if p_owner is null or not exists(select 1 from auth.users where id=p_owner) then return '{"state":"bad_owner"}'::jsonb; end if;
 dir:=p_analysis->>'director_id';sk:=p_analysis->>'skill_name';
 -- Concurrent submits for the same owner/Director/skill (any model, surface or week) run one after the other.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paperworld_skill_proposal:'||p_owner::text||':'||coalesce(dir,'')||':'||coalesce(sk,''),0));
 -- ---- every refusal BEFORE anything is written ----
 if p_analysis->>'outcome' is distinct from 'candidate' then return '{"state":"not_a_candidate"}'::jsonb; end if;
 wk:=(p_proposal->>'week')::date;
 if wk is distinct from public.paperworld_amsterdam_week() then return '{"state":"bad_week"}'::jsonb; end if;
 e:=p_proposal->'evidence';rsn:=e->>'reason';
 -- Integrity: proposal = snapshot (Director, skill, version, hash), evidence = snapshot counts, hashes = content.
 if p_proposal->>'director_id' is distinct from dir or p_proposal->>'skill_name' is distinct from sk
  or p_proposal->>'from_version' is distinct from p_analysis->>'skill_version' or p_proposal->>'from_content_sha256' is distinct from p_analysis->>'content_sha256'
  or p_proposal->>'to_content_sha256' is null or p_proposal->>'to_content_sha256'=p_analysis->>'content_sha256'
  or (e->>'rated') is distinct from (p_analysis->>'rated') or (e->>'independentRequests') is distinct from (p_analysis->>'independent_requests')
  or (e->>'runs') is distinct from (p_analysis->>'runs') or (e->>'distinctWeeks') is distinct from (p_analysis->>'distinct_weeks')
  or (e->>'model') is distinct from (p_analysis->>'model') or (e->>'surface') is distinct from (p_analysis->>'surface')
  or rsn is null or (e->>'attributed') is distinct from (p_analysis->'reason_counts'->rsn->>'attributed')
  or (e->>'distinctBriefs') is distinct from (p_analysis->'reason_counts'->rsn->>'distinctBriefs')
  or (p_analysis->>'rated')::int>(p_analysis->>'independent_requests')::int or (p_analysis->>'independent_requests')::int>(p_analysis->>'runs')::int
  or (p_proposal->>'diff_sha256') is distinct from public.paperworld_sha256_text(p_details->>'diff')
  or (p_details->>'public_draft_sha256') is distinct from public.paperworld_sha256_text(p_details->>'public_draft')
 then return '{"state":"integrity"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_proposals_v1 p where p.owner_id=p_owner and p.director_id=dir and p.skill_name=sk
   and p.status='rejected' and p.cooldown_until>public.paperworld_amsterdam_today()) then return '{"state":"cooldown_after_rejection"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_proposals_v1 p left join public.paperworld_skill_proposal_details_v1 d on d.proposal_id=p.id
   where p.owner_id=p_owner and p.director_id=dir and p.skill_name=sk
   and (p.status in ('draft','presented') or (p.status='approved' and coalesce(d.apply_status,'not_approved')<>'approved')))
  then return '{"state":"open_proposal"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_proposals_v1 p where p.owner_id=p_owner and p.director_id=dir and p.skill_name=sk and p.week=wk)
  then return '{"state":"already_proposed_this_week"}'::jsonb; end if;
 -- ---- writes: snapshot (never changing one that a proposal already uses), proposal, details, text v1, history ----
 select * into ex from public.paperworld_skill_analysis_v1 where owner_id=p_owner and director_id=dir and skill_name=sk
  and content_sha256=p_analysis->>'content_sha256' and model=p_analysis->>'model' and surface=p_analysis->>'surface' and week=wk for update;
 if found and exists(select 1 from public.paperworld_skill_proposals_v1 p where ex.id=any(p.analysis_ids)) then
  return '{"state":"snapshot_in_use"}'::jsonb; end if;
 if found then delete from public.paperworld_skill_analysis_v1 where id=ex.id; end if;
 insert into public.paperworld_skill_analysis_v1(owner_id,director_id,skill_name,skill_version,content_sha256,model,surface,week,runs,
  independent_requests,rated,distinct_weeks,distinct_briefs,reason_counts,thresholds,outcome,analyzer_version)
 values (p_owner,dir,sk,p_analysis->>'skill_version',p_analysis->>'content_sha256',p_analysis->>'model',p_analysis->>'surface',wk,
  (p_analysis->>'runs')::int,(p_analysis->>'independent_requests')::int,(p_analysis->>'rated')::int,(p_analysis->>'distinct_weeks')::int,
  (p_analysis->>'distinct_briefs')::int,p_analysis->'reason_counts',p_analysis->'thresholds','candidate',p_analysis->>'analyzer_version')
 returning id into aid;
 insert into public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,target_layer,week,from_version,from_content_sha256,to_version,
  to_content_sha256,diff_sha256,category,attribution,evidence,analysis_ids,status)
 values (p_owner,dir,sk,'skill',wk,p_analysis->>'skill_version',p_analysis->>'content_sha256',p_proposal->>'to_version',p_proposal->>'to_content_sha256',
  p_proposal->>'diff_sha256','skill_weakness','attributed',e,array[aid],'presented')
 returning id into pid;
 insert into public.paperworld_skill_proposal_details_v1(proposal_id,owner_id,engine_version,verification,diff,private_document,public_draft,
  public_draft_sha256,evaluation,expected,risks,rollback)
 values (pid,p_owner,p_details->>'engine_version','server_verified',p_details->>'diff',p_details->>'private_document',p_details->>'public_draft',
  p_details->>'public_draft_sha256',p_details->'evaluation',p_details->'expected',p_details->'risks',p_details->'rollback');
 insert into public.paperworld_skill_public_text_versions_v1(proposal_id,version,owner_id,public_text,public_text_sha256)
 values (pid,1,p_owner,p_details->>'public_draft',p_details->>'public_draft_sha256');
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p_owner,dir,sk,'proposed',p_analysis->>'skill_version',p_analysis->>'content_sha256',pid,'developer_authored_server_verified');
 return jsonb_build_object('state','presented','id',pid,'analysis_id',aid);
end $$;
revoke all on function public.paperworld_skill_proposal_submit_v1(uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_skill_proposal_submit_v1(uuid,jsonb,jsonb,jsonb) to service_role;
-- Decidable only when server-verified: details stored and every analysis id a real candidate
-- snapshot of the same owner/Director/skill/version/hash, whose counts equal the evidence.
create or replace function public.paperworld_skill_proposal_verified(p public.paperworld_skill_proposals_v1)
returns boolean language sql stable security definer set search_path='' as $$
 select cardinality(p.analysis_ids)>0
  and exists(select 1 from public.paperworld_skill_proposal_details_v1 d where d.proposal_id=p.id and d.owner_id=p.owner_id and d.verification='server_verified'
   and p.diff_sha256=public.paperworld_sha256_text(d.diff))
  and not exists(select 1 from unnest(p.analysis_ids) x(id) left join public.paperworld_skill_analysis_v1 a on a.id=x.id
   where a.id is null or a.owner_id<>p.owner_id or a.director_id<>p.director_id or a.skill_name<>p.skill_name
    or a.skill_version<>p.from_version or a.content_sha256<>p.from_content_sha256 or a.outcome<>'candidate'
    or (p.evidence->>'rated') is distinct from a.rated::text or (p.evidence->>'independentRequests') is distinct from a.independent_requests::text)
$$;
revoke all on function public.paperworld_skill_proposal_verified(public.paperworld_skill_proposals_v1) from public,anon,authenticated;
-- ---------- 4. owner decisions ----------
create or replace function public.paperworld_skill_proposal_decide_v2(p_id uuid,p_decision text,p_expected_revision integer,p_category text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;st text;ev text;rc text;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 if p_decision is null or p_decision not in ('approve','reject','reclassify','request_ab','withdraw') then return '{"state":"bad_decision"}'::jsonb; end if;
 -- Locks the row: concurrent decisions on the same proposal run one after the other.
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p_expected_revision is distinct from p.revision then return jsonb_build_object('state','stale','revision',p.revision); end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id for update;
 if p_decision='withdraw' then
  -- Possible before any application approval (also after "changes requested"): never a dead end.
  if p.status not in ('presented','approved') or d.apply_status='approved' then return jsonb_build_object('state','already_decided','status',p.status); end if;
  -- (owner_decided_at belongs to approved/rejected only; the history keeps every timestamp.)
  update public.paperworld_skill_proposals_v1 set status='withdrawn',owner_decided_at=null,revision=revision+1 where id=p.id;
  st:='withdrawn';ev:='withdrawn';rc:='owner_withdrew';
 elsif p.status<>'presented' then return jsonb_build_object('state','already_decided','status',p.status);
 elsif p_decision='approve' then
  -- Approves the PROPOSAL (the idea). Applying it is a separate approval.
  update public.paperworld_skill_proposals_v1 set status='approved',owner_decided_at=now(),revision=revision+1 where id=p.id;
  st:='approved';ev:='approved';rc:='proposal_approved_not_applied';
 elsif p_decision='reject' then
  update public.paperworld_skill_proposals_v1 set status='rejected',owner_decided_at=now(),cooldown_until=public.paperworld_amsterdam_today()+28,
   revision=revision+1 where id=p.id;
  st:='rejected';ev:='rejected';rc:='owner_rejected';
 elsif p_decision='reclassify' then
  if p_category is null or p_category not in ('owner_preference','missing_knowledge','one_off','unknown') then return '{"state":"bad_category"}'::jsonb; end if;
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
-- ---------- 5a. human approval of the EXACT public text (latest version) ----------
create or replace function public.paperworld_skill_public_text_decide_v1(p_id uuid,p_decision text,p_text_sha256 text,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;v public.paperworld_skill_public_text_versions_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 if p_decision is null or p_decision not in ('approve','changes') then return '{"state":"bad_decision"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p_expected_revision is distinct from p.revision then return jsonb_build_object('state','stale','revision',p.revision); end if;
 if p.status<>'approved' then return '{"state":"proposal_not_approved"}'::jsonb; end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into v from public.paperworld_skill_public_text_versions_v1 where proposal_id=p.id order by version desc limit 1 for update;
 if not found or v.status<>'pending_review' then return jsonb_build_object('state','already_decided','status',v.status); end if;
 -- The owner approves exactly the text they saw.
 if p_text_sha256 is distinct from v.public_text_sha256 then return '{"state":"text_changed"}'::jsonb; end if;
 update public.paperworld_skill_public_text_versions_v1 set status=case when p_decision='approve' then 'approved' else 'changes_requested' end,decided_at=now()
  where proposal_id=p.id and version=v.version;
 update public.paperworld_skill_proposals_v1 set revision=revision+1 where id=p.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,case when p_decision='approve' then 'public_text_approved' else 'public_text_changes_requested' end,
  p.from_version,p.from_content_sha256,p.id,'owner_reviewed_public_text');
 return jsonb_build_object('state',case when p_decision='approve' then 'public_text_approved' else 'changes_requested' end,'revision',p.revision+1,'textVersion',v.version);
end $$;
revoke all on function public.paperworld_skill_public_text_decide_v1(uuid,text,text,integer) from public,anon;
grant execute on function public.paperworld_skill_public_text_decide_v1(uuid,text,text,integer) to authenticated;
-- ---------- 5b. a revised public text after "changes requested" (service role; the server checks privacy) ----------
create or replace function public.paperworld_skill_public_text_revise_v1(p_owner uuid,p_id uuid,p_text text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;v public.paperworld_skill_public_text_versions_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=p_owner for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p.status<>'approved' then return '{"state":"proposal_not_approved"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id;
 if d.apply_status='approved' then return '{"state":"already_decided"}'::jsonb; end if;
 select * into v from public.paperworld_skill_public_text_versions_v1 where proposal_id=p.id order by version desc limit 1 for update;
 if not found or v.status<>'changes_requested' then return '{"state":"no_changes_requested"}'::jsonb; end if;
 if p_text is null or char_length(p_text) not between 1 and 8000 then return '{"state":"bad_text"}'::jsonb; end if;
 if public.paperworld_sha256_text(p_text)=v.public_text_sha256 then return '{"state":"text_unchanged"}'::jsonb; end if;
 insert into public.paperworld_skill_public_text_versions_v1(proposal_id,version,owner_id,public_text,public_text_sha256)
 values (p.id,v.version+1,p.owner_id,p_text,public.paperworld_sha256_text(p_text));
 update public.paperworld_skill_proposals_v1 set revision=revision+1 where id=p.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'public_text_revised',p.from_version,p.from_content_sha256,p.id,'public_text_revised_needs_new_approval');
 return jsonb_build_object('state','revised','textVersion',v.version+1);
end $$;
revoke all on function public.paperworld_skill_public_text_revise_v1(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.paperworld_skill_public_text_revise_v1(uuid,uuid,text) to service_role;
-- ---------- 6. approval to APPLY: impossible in this PR ----------
-- PR 7 replaces this with a check of REAL evaluation records (blind A/B done,
-- matching old/new content hashes, every owner choice recorded). A boolean flag
-- is never enough. Until then nobody can approve an application.
create or replace function public.paperworld_skill_apply_approve_v1(p_id uuid,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 return '{"state":"evaluation_not_connected"}'::jsonb;
end $$;
revoke all on function public.paperworld_skill_apply_approve_v1(uuid,integer) from public,anon;
grant execute on function public.paperworld_skill_apply_approve_v1(uuid,integer) to authenticated;
-- ---------- 7. older RPCs ----------
revoke execute on function public.paperworld_skill_proposal_decide(uuid,text,text) from authenticated;
-- The v5 blind A/B choice: same rules, now behind the same fail-closed activation flag.
create or replace function public.paperworld_skill_ab_choose(p_item uuid,p_choice text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_choice not in ('a','b','tie','both_insufficient') then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 update public.paperworld_skill_evaluation_items_v1 i set owner_choice=p_choice,chosen_at=now()
  from public.paperworld_skill_evaluations_v1 v
  where i.id=p_item and i.owner_id=auth.uid() and i.owner_choice is null and i.run_a is not null and i.run_b is not null
   and v.id=i.evaluation_id and v.owner_id=auth.uid() and v.kind='blind_ab' and v.status='awaiting_owner';
 if not found then return '{"state":"not_open"}'::jsonb; end if;
 return jsonb_build_object('state','recorded','choice',p_choice);
end $$;
revoke all on function public.paperworld_skill_ab_choose(uuid,text) from public,anon;
grant execute on function public.paperworld_skill_ab_choose(uuid,text) to authenticated;
commit;
