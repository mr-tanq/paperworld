-- PAPERWORLD — Luna Intelligence Stage 3 (L17): Skills Evolution for Luna on the V2 pipeline (2026-12-03). Safe to re-run.
-- ADDITIVE on top of v1-v9 (install after v9): no row, column or policy is dropped; Crow's behaviour is unchanged.
-- Nothing here calls a model, notifies anyone, publishes, proposes or changes a skill. Everything new is OFF.
--  1. a reviewed per-Director gate for proposals (paperworld_skill_evolution_directors_v1): one row per Director
--     other than Crow, proposals_enabled false by default. Crow keeps exactly its V2 switch (the global
--     proposals_enabled); every other Director also needs its own row ON; Dave and Mike never. Checked on every
--     new proposal and analysis snapshot (trigger), so no code path can bypass it.
--  2. blind A/B stays Crow's only: an A/B evaluation of any other Director's proposal is refused. A Luna A/B needs the
--     owner's separate approval of its exact eight-call budget AND a reviewed migration that lifts this guard.
--  3. analysis snapshots accept Luna's own surfaces ('task-planning', 'investigation').
--  4. deployment observation and rollback evidence recognise Luna's skills: her ledger manifest marks a skill loaded
--     from its SKILL.md as source 'luna' (Crow: 'skill'). Only for listening-director; Crow's checks are identical.
--  5. paperworld_luna_evolution_facts_v1: Luna's L15/L16 outcome records in the shape the evidence adapter needs
--     (owner token, RLS). Satisfaction is explicit owner feedback (source 'owner') on Luna's OWN result only; Matt's
--     summaries carry no owner_verdict; a result linked to more than one run is flagged (result_shared > 0);
--     tentative hints and validator verdicts are counts beside it, never a rating.
--  6. the per-Director gate is also enforced INSIDE the observation RPC (paperworld_skill_observe_active_v1) and the
--     rollback-proposal RPC (paperworld_skill_rollback_propose_v1) and the submission RPC
--     (paperworld_skill_proposal_submit_v1): 'director_disabled', read inside the call, so a
--     gate closed while a request is in flight stops it at the database, not only in the HTTP handler.
--  7. feedback on Matt's summary of a Luna report may carry a verdict only (summary satisfaction), never Luna's reasons.
-- PRIVACY: codes, hashes, counts and ids only. Owners read only their own rows (RLS).
-- ROLLBACK (keeps every row): drop view public.paperworld_luna_evolution_facts_v1; drop trigger
--   paperworld_skill_proposal_director_guard on public.paperworld_skill_proposals_v1; drop trigger
--   paperworld_skill_analysis_director_guard on public.paperworld_skill_analysis_v1; drop trigger
--   paperworld_skill_ab_director_guard on public.paperworld_skill_evaluations_v1; re-run v8's
--   paperworld_skill_last_used_sha, paperworld_skill_first_use, paperworld_skill_observe_active_v1 and
--   paperworld_skill_rollback_evidence_problem and paperworld_skill_rollback_propose_v1; re-run v6's
--   paperworld_skill_proposal_submit_v1; re-run v9's
--   paperworld_skill_feedback_reason_guard; re-add v4's analysis surface check (only after deleting Luna-surface
--   snapshots); drop table public.paperworld_skill_evolution_directors_v1 and the v10 functions.
--   The fastest switch-off needs no SQL: update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=false.
begin;
-- ---------- 1. per-Director gate ----------
create table if not exists public.paperworld_skill_evolution_directors_v1(
 director_id text primary key check (director_id in ('listening-director')),
 proposals_enabled boolean not null default false,
 updated_at timestamptz not null default now());
insert into public.paperworld_skill_evolution_directors_v1(director_id) values ('listening-director') on conflict (director_id) do nothing;
alter table public.paperworld_skill_evolution_directors_v1 enable row level security;
revoke all on public.paperworld_skill_evolution_directors_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_evolution_directors_v1 to authenticated;
grant all on public.paperworld_skill_evolution_directors_v1 to service_role;
drop policy if exists paperworld_skill_evolution_directors_v1_read on public.paperworld_skill_evolution_directors_v1;
create policy paperworld_skill_evolution_directors_v1_read on public.paperworld_skill_evolution_directors_v1 for select to authenticated using (true);
-- Crow: true (the global switch alone governs it, as in V2). Dave, Mike: never. Others: their own row, else false.
create or replace function public.paperworld_skill_director_proposals_enabled(p_director text)
returns boolean language sql stable security definer set search_path='' as $$
 select case when p_director='studio-director' then true
  when p_director is null or p_director in ('wellbeing-director','markets-director') then false
  else coalesce((select d.proposals_enabled from public.paperworld_skill_evolution_directors_v1 d where d.director_id=p_director),false) end $$;
revoke all on function public.paperworld_skill_director_proposals_enabled(text) from public,anon,authenticated;
grant execute on function public.paperworld_skill_director_proposals_enabled(text) to service_role;
create or replace function public.paperworld_skill_director_gate_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not public.paperworld_skill_director_proposals_enabled(new.director_id) then raise exception 'skill_evolution_director_disabled'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_director_gate_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_proposal_director_guard on public.paperworld_skill_proposals_v1;
create trigger paperworld_skill_proposal_director_guard before insert on public.paperworld_skill_proposals_v1
 for each row execute function public.paperworld_skill_director_gate_guard();
drop trigger if exists paperworld_skill_analysis_director_guard on public.paperworld_skill_analysis_v1;
create trigger paperworld_skill_analysis_director_guard before insert on public.paperworld_skill_analysis_v1
 for each row execute function public.paperworld_skill_director_gate_guard();
-- ---------- 2. blind A/B: Crow only ----------
create or replace function public.paperworld_skill_ab_director_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='blind_ab' and (select p.director_id from public.paperworld_skill_proposals_v1 p where p.id=new.proposal_id)
  is distinct from 'studio-director' then raise exception 'skill_ab_not_available_for_director'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_ab_director_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_ab_director_guard on public.paperworld_skill_evaluations_v1;
create trigger paperworld_skill_ab_director_guard before insert on public.paperworld_skill_evaluations_v1
 for each row execute function public.paperworld_skill_ab_director_guard();
-- ---------- 3. analysis snapshots: Luna's surfaces ----------
alter table public.paperworld_skill_analysis_v1 drop constraint if exists paperworld_skill_analysis_v1_surface_check;
alter table public.paperworld_skill_analysis_v1 add constraint paperworld_skill_analysis_v1_surface_check
 check (surface in ('chat','delegation','thursday-song','daily-idea','weekly-shop','task-planning','investigation'));
-- ---------- 4. Luna's skills in deployment observation and rollback evidence ----------
-- A skill entry counts when it was loaded from its SKILL.md: 'skill' (every Director), or 'luna' for Luna only.
create or replace function public.paperworld_skill_source_ok(p_director text,p_source text)
returns boolean language sql immutable set search_path='' as $$
 select p_source='skill' or (p_director='listening-director' and p_source='luna') $$;
revoke all on function public.paperworld_skill_source_ok(text,text) from public,anon,authenticated;
-- Same as v8, with the entry test above (containment on source 'skill' could never match a Luna entry).
create or replace function public.paperworld_skill_first_use(p_owner uuid,p_director text,p_skill text,p_version text,p_sha text,p_since timestamptz)
returns timestamptz language sql stable set search_path='' as $$
 select min(r.started_at) from public.paperworld_skill_runs_v1 r
 where r.owner_id=p_owner and r.director_id=p_director and r.run_purpose='production' and r.technical_status='succeeded' and r.engine='on'
  and p_since is not null and r.started_at>=p_since
  and exists(select 1 from jsonb_array_elements(r.skills) e where e->>'name'=p_skill and e->>'version'=p_version
   and e->>'contentSha256'=p_sha and public.paperworld_skill_source_ok(p_director,e->>'source')) $$;
revoke all on function public.paperworld_skill_first_use(uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
create or replace function public.paperworld_skill_last_used_sha(p_owner uuid,p_director text,p_skill text)
returns text language sql stable set search_path='' as $$
 select e->>'contentSha256' from public.paperworld_skill_runs_v1 r cross join lateral jsonb_array_elements(r.skills) e
 where r.owner_id=p_owner and r.director_id=p_director and r.run_purpose='production' and r.technical_status='succeeded' and r.engine='on'
  and e->>'name'=p_skill and public.paperworld_skill_source_ok(p_director,e->>'source')
 order by r.started_at desc,r.run_id desc limit 1 $$;
revoke all on function public.paperworld_skill_last_used_sha(uuid,text,text) from public,anon,authenticated;
create or replace function public.paperworld_skill_observe_active_v1(p_owner uuid,p_director text,p_skill text,p_version text,p_sha text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;r public.paperworld_skill_rollbacks_v1%rowtype;out jsonb:='[]'::jsonb;used timestamptz;
 cutoff timestamptz;bv text;bsha text;other timestamptz;bat timestamptz;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 -- L17: the per-Director gate at THIS boundary (Crow: always true, unchanged). Read inside the call, so a gate closed
 -- while a request is in flight stops it here, whatever the server checked before.
 if not public.paperworld_skill_director_proposals_enabled(p_director) then return '{"state":"director_disabled"}'::jsonb; end if;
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
    and rr.started_at<cutoff and e->>'name'=p_skill and public.paperworld_skill_source_ok(p_director,e->>'source')
   order by rr.started_at desc,rr.run_id desc limit 1;
  if bsha ~ '^[0-9a-f]{64}$' and bv ~ '^\d+\.\d+(\.\d+)?$'
   and not exists(select 1 from public.paperworld_skill_proposals_v1 pp join public.paperworld_skill_proposal_details_v1 d on d.proposal_id=pp.id
    where pp.owner_id=p_owner and pp.director_id=p_director and pp.skill_name=p_skill and d.apply_status='approved' and pp.to_content_sha256=bsha) then
   select max(rr.started_at) into other from public.paperworld_skill_runs_v1 rr cross join lateral jsonb_array_elements(rr.skills) e
    where rr.owner_id=p_owner and rr.director_id=p_director and rr.run_purpose='production' and rr.technical_status='succeeded' and rr.engine='on'
     and rr.started_at<cutoff and e->>'name'=p_skill and public.paperworld_skill_source_ok(p_director,e->>'source') and e->>'contentSha256' is distinct from bsha;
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
create or replace function public.paperworld_skill_rollback_evidence_problem(p public.paperworld_skill_proposals_v1,dep public.paperworld_skill_evolution_v1,ev jsonb)
returns text language plpgsql stable set search_path='' as $$
declare c jsonb;o jsonb;cr bigint;cn bigint;ca bigint;ci bigint;pr bigint;pn bigint;pa bigint;pi bigint;
begin
 if jsonb_typeof(ev) is distinct from 'object' or ev->>'state' is distinct from 'regression' or ev->'complete' is distinct from 'true'::jsonb then return 'not_a_regression'; end if;
 if ev->>'reason' is null or ev->>'reason' is distinct from p.evidence->>'reason' then return 'reason_unknown'; end if;
 if public.paperworld_skill_jint(ev,'deployedSeq') is distinct from dep.seq then return 'other_epoch'; end if;
 if coalesce(ev->>'model','')!~'^[A-Za-z0-9._:/-]{1,120}$' or coalesce(ev->>'surface','') not in ('chat','delegation','thursday-song','daily-idea','weekly-shop','task-planning','investigation') then return 'not_comparable'; end if;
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
revoke all on function public.paperworld_skill_rollback_evidence_problem(public.paperworld_skill_proposals_v1,public.paperworld_skill_evolution_v1,jsonb) from public,anon,authenticated;-- ---------- 5. Luna's outcome records for the evidence adapter ----------
create or replace view public.paperworld_luna_evolution_facts_v1 with (security_invoker=true) as
select s.run_id,s.owner_id,s.director_id,s.surface,r.turn_kind,r.result_author,s.engine,s.started_at,s.effective_status,
 s.usage_status,s.usage_reconciliation,s.skills,s.fallbacks,r.result_link_status,r.run_purpose,r.brief_fingerprint,
 r.request_key_sha256,r.requested_model,s.models,coalesce(s.verified_result,'not_checked') as verified_correctness,
 -- explicit owner feedback on Luna's OWN result only (never Matt's summary, never a hint)
 case when r.result_author='director' and lf.source='owner' then lf.verdict end as owner_verdict,
 case when r.result_author='director' and lf.source='owner' then lf.reasons end as owner_reasons,
 lf.source as feedback_source,
 -- other production runs linked to the same result: anything but 0 is ambiguous
 (select count(*) from public.paperworld_skill_runs_v1 x where x.run_id<>r.run_id and x.run_purpose='production' and x.owner_id=r.owner_id
   and ((r.result_message_id is not null and x.result_message_id=r.result_message_id)
    or (r.result_ref_id is not null and x.result_ref_id=r.result_ref_id and x.turn_kind is not distinct from r.turn_kind)))::integer as result_shared,
 (select count(*) from public.paperworld_skill_run_validations_v1 v where v.run_id=s.run_id and v.verdict='fail')::integer as validator_fail,
 (select count(*) from public.paperworld_skill_run_validations_v1 v where v.run_id=s.run_id and v.verdict='inconclusive')::integer as validator_inconclusive,
 (select count(*) from public.paperworld_skill_run_validations_v1 v where v.run_id=s.run_id and v.verdict='no_violation_found')::integer as validator_no_violation_found,
 (select coalesce(array_agg(distinct e.layer order by e.layer),'{}'::text[]) from public.paperworld_skill_run_exceptions_v1 e where e.run_id=s.run_id) as exception_layers,
 (select count(*) from public.paperworld_skill_run_hints_v1 h where h.run_id=s.run_id)::integer as tentative_hints
from public.paperworld_skill_runs_summary_v1 s
join public.paperworld_skill_runs_v1 r on r.run_id=s.run_id
left join public.paperworld_skill_run_latest_feedback_v1 lf on lf.run_id=s.run_id
where r.turn_kind is not null and r.run_purpose='production' and r.director_id='listening-director';
revoke all on public.paperworld_luna_evolution_facts_v1 from public,anon;
grant select on public.paperworld_luna_evolution_facts_v1 to authenticated,service_role;
-- ---------- 6. the per-Director gate at the rollback-proposal boundary ----------
-- v8's function, with one added check (the Director's gate, read inside the call). Crow's path is unchanged.
-- The owner's rollback DECISION (paperworld_skill_rollback_decide_v1) is deliberately not gated by Director: it only
-- records an owner choice in the safe direction (a person opens a Git revert PR) and stays under the global switch.
create or replace function public.paperworld_skill_rollback_propose_v1(p_owner uuid,p_proposal uuid,p_active_sha text,p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;dep public.paperworld_skill_evolution_v1%rowtype;rj public.paperworld_skill_rollbacks_v1%rowtype;rid uuid;bad text;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_proposal and owner_id=p_owner for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 -- L17: the proposal's Director must still be enabled when the rollback is proposed (Crow: always true).
 if not public.paperworld_skill_director_proposals_enabled(p.director_id) then return '{"state":"director_disabled"}'::jsonb; end if;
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
-- The same check inside the proposal-submission RPC (v6's function plus one line): a clean refusal, not an error.
create or replace function public.paperworld_skill_proposal_submit_v1(p_owner uuid,p_analysis jsonb,p_proposal jsonb,p_details jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare aid uuid;pid uuid;wk date;dir text;sk text;rsn text;ex public.paperworld_skill_analysis_v1%rowtype;e jsonb;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 if p_owner is null or not exists(select 1 from auth.users where id=p_owner) then return '{"state":"bad_owner"}'::jsonb; end if;
 dir:=p_analysis->>'director_id';sk:=p_analysis->>'skill_name';
 -- L17: the per-Director gate, read inside the call (Crow: always true). Also enforced by the insert triggers.
 if not public.paperworld_skill_director_proposals_enabled(dir) then return '{"state":"director_disabled"}'::jsonb; end if;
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
-- ---------- 7. feedback on Matt's summary of a Luna report: a verdict only, never Luna's reasons ----------
-- Feedback on a delegated report (result_author 'matt') is about Matt's summary. Luna's reasons there would read as
-- a judgement of her work, so the database refuses them (the verdict alone stays summary satisfaction, as in v9).
create or replace function public.paperworld_skill_feedback_reason_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare d text;a text;
begin
 select r.director_id,r.result_author into d,a from public.paperworld_skill_runs_v1 r where r.run_id=new.run_id;
 if d='listening-director' then
  if not (new.reasons <@ array['unclear_task','wrong_scope','missed_problem','unverified_claim','insufficient_evidence',
   'repeated_idea','not_useful','other']::text[]) or new.note is not null then raise exception 'skill_feedback_reasons'; end if;
  if a='matt' and cardinality(new.reasons)>0 then raise exception 'skill_feedback_summary_reasons'; end if;
 elsif not (new.reasons <@ array['ignored_brief','wrong_style','weak_lyrics','incomplete_package','too_long','other']::text[]) then
  raise exception 'skill_feedback_reasons';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_feedback_reason_guard() from public,anon,authenticated;
commit;
