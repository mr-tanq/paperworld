-- PAPERWORLD — Skills Engine V2, PR 8: monitoring and rollback (2026-12-05). Safe to re-run.
-- ADDITIVE on top of v1-v7 (install after v7). DISABLED by default and FAIL-CLOSED
-- (paperworld_skill_proposals_enabled()). Nothing here applies, rolls back, merges,
-- deploys or calls a model: it RECORDS what a person did, and the owner's decisions.
--  1. the approval to apply is bound for good to ONE evaluation id
--     (details.apply_evaluation_id: set once by the apply RPC, never changed);
--  2. a succeeded A/B slot must carry the sha256 of EXACTLY the stored reply in its
--     checks (the validators judged the stored text, not a different one);
--  3. deployments and rollbacks are OBSERVED (service role). First, once per skill
--     with no activation yet: the BASELINE, from real production runs only (the
--     version that really ran before any approved change, from its first run
--     after the last run of another hash). Then, in two steps:
--     'loaded'  = the server's manifest has the exact hash (NOT proof of use);
--     'deployed' / 'rolled_back' = a REAL succeeded production run used exactly
--     that version and hash after the approval; that run's time starts the new
--     epoch. Idempotent;
--  4. rollback proposals: the server stores one, with evidence re-checked here
--     (the same deployment epoch, the proposal's own reason, the minimum sample
--     on both sides, the regression rule recomputed exactly), only while that
--     deployment is still the active one and the new hash is what really runs;
--     after a rejection: 28 days of cooldown AND at least 10 new rated requests.
--     Evidence and identity are immutable. The owner approves or rejects it
--     (only for the version that still really runs; a stale one becomes
--     'superseded'); the approval only records it: a person opens a Git revert
--     PR, and the observation above confirms the exact previous hash in use.
-- ROLLBACK: drop paperworld_skill_rollbacks_v1 and the v8 functions/triggers;
--   `alter table paperworld_skill_proposal_details_v1 drop column if exists apply_evaluation_id`;
--   re-run v7.
begin;
-- ---------- history events ----------
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_event_check;
alter table public.paperworld_skill_evolution_v1 add constraint paperworld_skill_evolution_v1_event_check check (event in
 ('baseline','proposed','approved','rejected','evaluated','deployed','rolled_back','no_change_needed',
  'reclassified','ab_requested','withdrawn','public_text_approved','public_text_changes_requested','public_text_revised','apply_approved',
  'ab_prepared','ab_cost_approved','ab_cancelled','loaded','rollback_proposed','rollback_approved','rollback_rejected','rollback_superseded'));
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
 -- The deployment (history seq) this evidence is about: one epoch, never a lifetime total.
 deployed_seq bigint not null,
 evidence jsonb not null check (jsonb_typeof(evidence)='object'),
 status text not null default 'proposed' check (status in ('proposed','approved','rejected','superseded','done')),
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
-- Evidence and identity never change; only forward status moves.
create or replace function public.paperworld_skill_rollback_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if (new.id,new.owner_id,new.proposal_id,new.director_id,new.skill_name,new.from_version,new.from_content_sha256,new.to_version,new.to_content_sha256,
     new.deployed_seq,new.evidence,new.created_at) is distinct from
    (old.id,old.owner_id,old.proposal_id,old.director_id,old.skill_name,old.from_version,old.from_content_sha256,old.to_version,old.to_content_sha256,
     old.deployed_seq,old.evidence,old.created_at) then raise exception 'skill_rollback_immutable'; end if;
 if old.decided_at is not null and new.decided_at is distinct from old.decided_at then raise exception 'skill_rollback_immutable'; end if;
 if new.status is distinct from old.status and not (
   (old.status='proposed' and new.status in ('approved','rejected','superseded')) or (old.status='approved' and new.status in ('done','superseded')))
 then raise exception 'skill_rollback_bad_transition'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_rollback_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_rollback_guard on public.paperworld_skill_rollbacks_v1;
create trigger paperworld_skill_rollback_guard before update on public.paperworld_skill_rollbacks_v1
 for each row execute function public.paperworld_skill_rollback_guard();
-- A non-negative JSON integer, else NULL (fail-closed).
create or replace function public.paperworld_skill_jint(j jsonb,k text)
returns bigint language sql immutable set search_path='' as $$
 select case when jsonb_typeof(j->k)='number' and (j->>k) ~ '^\d{1,9}$' then (j->>k)::bigint end $$;
revoke all on function public.paperworld_skill_jint(jsonb,text) from public,anon,authenticated;
-- The latest ACTIVATION (baseline / deployed / rolled_back) of a skill.
create or replace function public.paperworld_skill_latest_activation(p_owner uuid,p_director text,p_skill text)
returns bigint language sql stable set search_path='' as $$
 select max(seq) from public.paperworld_skill_evolution_v1 where owner_id=p_owner and director_id=p_director and skill_name=p_skill
  and event in ('baseline','deployed','rolled_back') $$;
revoke all on function public.paperworld_skill_latest_activation(uuid,text,text) from public,anon,authenticated;
-- The first succeeded PRODUCTION run (engine on) that really used exactly this version and hash, at or after p_since.
create or replace function public.paperworld_skill_first_use(p_owner uuid,p_director text,p_skill text,p_version text,p_sha text,p_since timestamptz)
returns timestamptz language sql stable set search_path='' as $$
 select min(r.started_at) from public.paperworld_skill_runs_v1 r
 where r.owner_id=p_owner and r.director_id=p_director and r.run_purpose='production' and r.technical_status='succeeded' and r.engine='on'
  and p_since is not null and r.started_at>=p_since
  and r.skills @> jsonb_build_array(jsonb_build_object('name',p_skill,'version',p_version,'contentSha256',p_sha,'source','skill')) $$;
revoke all on function public.paperworld_skill_first_use(uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
-- The hash of this skill in the LATEST succeeded production run that used it (what really runs), or NULL.
create or replace function public.paperworld_skill_last_used_sha(p_owner uuid,p_director text,p_skill text)
returns text language sql stable set search_path='' as $$
 select e->>'contentSha256' from public.paperworld_skill_runs_v1 r cross join lateral jsonb_array_elements(r.skills) e
 where r.owner_id=p_owner and r.director_id=p_director and r.run_purpose='production' and r.technical_status='succeeded' and r.engine='on'
  and e->>'name'=p_skill and e->>'source'='skill'
 order by r.started_at desc,r.run_id desc limit 1 $$;
revoke all on function public.paperworld_skill_last_used_sha(uuid,text,text) from public,anon,authenticated;
-- ---------- 3. observe (service role): loaded (manifest) vs deployed / rolled_back (real production use) ----------
create or replace function public.paperworld_skill_observe_active_v1(p_owner uuid,p_director text,p_skill text,p_version text,p_sha text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;r public.paperworld_skill_rollbacks_v1%rowtype;out jsonb:='[]'::jsonb;used timestamptz;
 cutoff timestamptz;bv text;bsha text;other timestamptz;bat timestamptz;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 if p_sha !~ '^[0-9a-f]{64}$' or p_version !~ '^\d+\.\d+(\.\d+)?$' then return '{"state":"bad_request"}'::jsonb; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paperworld_skill_observe:'||p_owner::text||':'||p_director||':'||p_skill,0));
 -- The first BASELINE (once, only while the skill has no activation at all), from REAL production use:
 -- the version of the latest succeeded production run (engine on) before any approved, not yet deployed
 -- application; it starts at the first run of that exact hash after the last run of any other hash.
 -- Never the approved new version; nothing without a real run (a manifest alone proves nothing).
 if public.paperworld_skill_latest_activation(p_owner,p_director,p_skill) is null then
  select coalesce(min(d.apply_decided_at),'infinity'::timestamptz) into cutoff
   from public.paperworld_skill_proposals_v1 pp join public.paperworld_skill_proposal_details_v1 d on d.proposal_id=pp.id
   where pp.owner_id=p_owner and pp.director_id=p_director and pp.skill_name=p_skill and d.apply_status='approved';
  select e->>'version',e->>'contentSha256' into bv,bsha from public.paperworld_skill_runs_v1 rr cross join lateral jsonb_array_elements(rr.skills) e
   where rr.owner_id=p_owner and rr.director_id=p_director and rr.run_purpose='production' and rr.technical_status='succeeded' and rr.engine='on'
    and rr.started_at<cutoff and e->>'name'=p_skill and e->>'source'='skill'
   order by rr.started_at desc,rr.run_id desc limit 1;
  if bsha ~ '^[0-9a-f]{64}$' and bv ~ '^\d+\.\d+(\.\d+)?$'
   and not exists(select 1 from public.paperworld_skill_proposals_v1 pp join public.paperworld_skill_proposal_details_v1 d on d.proposal_id=pp.id
    where pp.owner_id=p_owner and pp.director_id=p_director and pp.skill_name=p_skill and d.apply_status='approved' and pp.to_content_sha256=bsha) then
   select max(rr.started_at) into other from public.paperworld_skill_runs_v1 rr cross join lateral jsonb_array_elements(rr.skills) e
    where rr.owner_id=p_owner and rr.director_id=p_director and rr.run_purpose='production' and rr.technical_status='succeeded' and rr.engine='on'
     and rr.started_at<cutoff and e->>'name'=p_skill and e->>'source'='skill' and e->>'contentSha256' is distinct from bsha;
   bat:=public.paperworld_skill_first_use(p_owner,p_director,p_skill,bv,bsha,coalesce(other,'-infinity'::timestamptz));
   if bat is not null then
    insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,reason_code,at)
    values (p_owner,p_director,p_skill,'baseline',bv,bsha,'first_observed_production_runs',bat);
    out:=out||jsonb_build_object('event','baseline','version',bv);
   end if;
  end if;
 end if;
 for p in select pp.* from public.paperworld_skill_proposals_v1 pp join public.paperworld_skill_proposal_details_v1 d on d.proposal_id=pp.id
   where pp.owner_id=p_owner and pp.director_id=p_director and pp.skill_name=p_skill and d.apply_status='approved' and d.apply_evaluation_id is not null
    and not exists(select 1 from public.paperworld_skill_evolution_v1 e where e.proposal_id=pp.id and e.event='deployed') loop
  -- The server's manifest has the new hash: 'loaded' (once). Not proof that anything used it.
  if p.to_content_sha256=p_sha and p.to_version=p_version
   and not exists(select 1 from public.paperworld_skill_evolution_v1 e where e.proposal_id=p.id and e.event='loaded' and e.content_sha256=p_sha) then
   insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
   values (p.owner_id,p.director_id,p.skill_name,'loaded',p.to_version,p.to_content_sha256,p.id,'server_manifest_not_proof_of_use');
   out:=out||jsonb_build_object('event','loaded','proposal',p.id);
  end if;
  -- A real succeeded production run used exactly the new version after the approval: deployed, at that run's time.
  used:=public.paperworld_skill_first_use(p.owner_id,p.director_id,p.skill_name,p.to_version,p.to_content_sha256,
   (select apply_decided_at from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id));
  if used is not null then
   insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,proposal_id,reason_code,at)
   values (p.owner_id,p.director_id,p.skill_name,'deployed',p.to_version,p.to_content_sha256,p.from_version,p.from_content_sha256,p.id,'first_production_run_with_new_hash',used);
   out:=out||jsonb_build_object('event','deployed','proposal',p.id);
  end if;
 end loop;
 for r in select * from public.paperworld_skill_rollbacks_v1 where owner_id=p_owner and director_id=p_director and skill_name=p_skill and status='approved' loop
  if r.to_content_sha256=p_sha and r.to_version=p_version
   and not exists(select 1 from public.paperworld_skill_evolution_v1 e where e.proposal_id=r.proposal_id and e.event='loaded' and e.content_sha256=p_sha and e.at>=r.decided_at) then
   insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
   values (r.owner_id,r.director_id,r.skill_name,'loaded',r.to_version,r.to_content_sha256,r.proposal_id,'server_manifest_not_proof_of_use');
   out:=out||jsonb_build_object('event','loaded','rollback',r.id);
  end if;
  used:=public.paperworld_skill_first_use(r.owner_id,r.director_id,r.skill_name,r.to_version,r.to_content_sha256,r.decided_at);
  if used is not null then
   update public.paperworld_skill_rollbacks_v1 set status='done',done_at=now() where id=r.id;
   insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,proposal_id,reason_code,at)
   values (r.owner_id,r.director_id,r.skill_name,'rolled_back',r.to_version,r.to_content_sha256,r.from_version,r.from_content_sha256,r.proposal_id,'first_production_run_after_git_revert',used);
   out:=out||jsonb_build_object('event','rolled_back','rollback',r.id);
  end if;
 end loop;
 return jsonb_build_object('state','observed','recorded',out);
end $$;
revoke all on function public.paperworld_skill_observe_active_v1(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.paperworld_skill_observe_active_v1(uuid,text,text,text,text) to service_role;
-- The evidence, re-checked here (fail-closed): NULL when it holds, else the problem.
create or replace function public.paperworld_skill_rollback_evidence_problem(p public.paperworld_skill_proposals_v1,dep public.paperworld_skill_evolution_v1,ev jsonb)
returns text language plpgsql stable set search_path='' as $$
declare c jsonb;o jsonb;cr bigint;cn bigint;ca bigint;ci bigint;pr bigint;pn bigint;pa bigint;pi bigint;
begin
 if jsonb_typeof(ev) is distinct from 'object' or ev->>'state' is distinct from 'regression' or ev->'complete' is distinct from 'true'::jsonb then return 'not_a_regression'; end if;
 if ev->>'reason' is null or ev->>'reason' is distinct from p.evidence->>'reason' then return 'reason_unknown'; end if;
 if public.paperworld_skill_jint(ev,'deployedSeq') is distinct from dep.seq then return 'other_epoch'; end if;
 if coalesce(ev->>'model','')!~'^[A-Za-z0-9._:/-]{1,120}$' or coalesce(ev->>'surface','') not in ('chat','delegation','thursday-song','daily-idea','weekly-shop') then return 'not_comparable'; end if;
 c:=ev->'current';o:=ev->'previous';
 if c->>'contentSha256' is distinct from p.to_content_sha256 or c->>'version' is distinct from p.to_version
  or o->>'contentSha256' is distinct from p.from_content_sha256 or o->>'version' is distinct from p.from_version then return 'other_versions'; end if;
 cr:=public.paperworld_skill_jint(c,'rated');cn:=public.paperworld_skill_jint(c,'needsWork');ca:=public.paperworld_skill_jint(c,'reasonAttributed');ci:=public.paperworld_skill_jint(c,'independentRequests');
 pr:=public.paperworld_skill_jint(o,'rated');pn:=public.paperworld_skill_jint(o,'needsWork');pa:=public.paperworld_skill_jint(o,'reasonAttributed');pi:=public.paperworld_skill_jint(o,'independentRequests');
 if cr is null or cn is null or ca is null or ci is null or pr is null or pn is null or pa is null or pi is null then return 'counts_missing'; end if;
 if cn>cr or ca>cn or pn>pr or pa>pn or cr>ci or pr>pi then return 'counts_invalid'; end if;
 -- The minimum sample on BOTH sides (the analyzer's thresholds).
 if ci<20 or cr<10 or cr*2<ci or pi<20 or pr<10 or pr*2<pi then return 'sample_too_small'; end if;
 -- The regression rule, exact (integers, no rounding): needs-work +15 points or more, or the reason's share went up.
 if not ((cn*pr-pn*cr)*100>=15*cr*pr or ca*pr>pa*cr) then return 'not_a_regression'; end if;
 return null;
end $$;
revoke all on function public.paperworld_skill_rollback_evidence_problem(public.paperworld_skill_proposals_v1,public.paperworld_skill_evolution_v1,jsonb) from public,anon,authenticated;
-- The server proposes a rollback with its evidence (a regression on comparable data, in this deployment epoch).
create or replace function public.paperworld_skill_rollback_propose_v1(p_owner uuid,p_proposal uuid,p_active_sha text,p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;dep public.paperworld_skill_evolution_v1%rowtype;rj public.paperworld_skill_rollbacks_v1%rowtype;rid uuid;bad text;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_proposal and owner_id=p_owner for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 select * into dep from public.paperworld_skill_evolution_v1 where proposal_id=p.id and event='deployed' order by seq desc limit 1;
 if not found then return '{"state":"not_deployed"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_evolution_v1 e where e.proposal_id=p.id and e.event='rolled_back' and e.seq>dep.seq)
  then return '{"state":"already_rolled_back"}'::jsonb; end if;
 -- Only while THIS deployment is the latest activation, and the new hash is what is loaded and what really ran last.
 if public.paperworld_skill_latest_activation(p.owner_id,p.director_id,p.skill_name) is distinct from dep.seq
  or p_active_sha is distinct from p.to_content_sha256
  or public.paperworld_skill_last_used_sha(p.owner_id,p.director_id,p.skill_name) is distinct from p.to_content_sha256
 then return '{"state":"not_active"}'::jsonb; end if;
 bad:=public.paperworld_skill_rollback_evidence_problem(p,dep,p_evidence);
 if bad is not null then return jsonb_build_object('state','bad_evidence','problem',bad); end if;
 if exists(select 1 from public.paperworld_skill_rollbacks_v1 r where r.proposal_id=p.id and r.status in ('proposed','approved'))
  then return '{"state":"rollback_open"}'::jsonb; end if;
 -- After a rejection: 28 days, AND at least 10 new rated requests in the same epoch (never the same evidence again).
 select * into rj from public.paperworld_skill_rollbacks_v1 where proposal_id=p.id and status='rejected' order by decided_at desc limit 1;
 if found then
  if rj.decided_at>now()-interval '28 days' then return jsonb_build_object('state','rollback_cooldown','until',rj.decided_at+interval '28 days'); end if;
  if rj.deployed_seq=dep.seq and public.paperworld_skill_jint(p_evidence->'current','rated')<public.paperworld_skill_jint(rj.evidence->'current','rated')+10
   then return '{"state":"no_new_evidence"}'::jsonb; end if;
 end if;
 insert into public.paperworld_skill_rollbacks_v1(owner_id,proposal_id,director_id,skill_name,from_version,from_content_sha256,to_version,to_content_sha256,deployed_seq,evidence)
 values (p.owner_id,p.id,p.director_id,p.skill_name,p.to_version,p.to_content_sha256,p.from_version,p.from_content_sha256,dep.seq,p_evidence) returning id into rid;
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
 -- Stale: the deployment it is about is no longer the active one, or the new hash is no longer what really runs.
 if public.paperworld_skill_latest_activation(r.owner_id,r.director_id,r.skill_name) is distinct from r.deployed_seq
  or public.paperworld_skill_last_used_sha(r.owner_id,r.director_id,r.skill_name) is distinct from r.from_content_sha256 then
  update public.paperworld_skill_rollbacks_v1 set status='superseded',decided_at=now() where id=r.id;
  insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
  values (r.owner_id,r.director_id,r.skill_name,'rollback_superseded',r.from_version,r.from_content_sha256,r.proposal_id,'version_no_longer_active');
  return '{"state":"rollback_stale"}'::jsonb;
 end if;
 update public.paperworld_skill_rollbacks_v1 set status=case when p_decision='approve' then 'approved' else 'rejected' end,decided_at=now() where id=r.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,proposal_id,reason_code)
 values (r.owner_id,r.director_id,r.skill_name,case when p_decision='approve' then 'rollback_approved' else 'rollback_rejected' end,
  r.to_version,r.to_content_sha256,r.from_version,r.from_content_sha256,r.proposal_id,
  case when p_decision='approve' then 'owner_approved_git_revert_no_auto_rollback' else 'owner_kept_the_new_version' end);
 return jsonb_build_object('state',case when p_decision='approve' then 'rollback_approved' else 'rollback_rejected' end,
  'target',jsonb_build_object('version',r.to_version,'contentSha256',r.to_content_sha256),'next',case when p_decision='approve' then 'a_person_opens_a_git_revert_pr' end,
  'cooldownDays',case when p_decision='reject' then 28 end);
end $$;
revoke all on function public.paperworld_skill_rollback_decide_v1(uuid,text) from public,anon;
grant execute on function public.paperworld_skill_rollback_decide_v1(uuid,text) to authenticated;
commit;
