-- PAPERWORLD Luna 2.0, L9 — Trusted Verification & Finding Resolution.
-- Additive and idempotent. Nothing existing is dropped; the L4 ingestion (and its retention), the L8
-- task guard, the pipeline, the monitor / dry-run tables, cron and the controller are NOT changed.
--
-- The chain:  finding -> V5 mission (L8, planned only) -> pull request -> verified merge commit
--             -> a newer trusted report whose inspected commit contains the merge -> resolution.
--
-- Rules (enforced HERE, not only in the Edge Function or the dashboard):
--   * a finding is resolved ONLY by a NEWER TRUSTED REPORT that checked the SAME problem successfully,
--     with enough coverage. A guard on the findings table re-checks every move to `resolved`, whoever
--     makes it (L4 ingestion, the service role, any future code):
--       - the report that resolves it is the CURRENT applied report of the same owner and kind
--         (the kind's watermark), from an approved workflow, with a VERIFIED artifact digest, and
--         generated AFTER the finding was last evaluated;
--       - that report holds the same check with state ok and finding_use = open_or_resolve (or the
--         database's own derived check with state ok);
--       - app findings: the app's deployment is fully verified in that report (deployment.<app> = pass
--         and an inspected commit) and the viewport tested AT LEAST the checks it tested when the
--         problem was last seen (coverage recomputed here from the stored checks);
--     anything else (missing, stale, older, blocked, unknown, unverified or partial evidence) is
--     REFUSED: the finding stays as it is and the refusal is kept as history. A finding is never
--     created as resolved, and a resolved finding can only come back as `regressed`.
--   * a Developer's success, a completed mission, a merged PR or green CI NEVER resolve anything.
--     They are recorded in an append-only verification ledger, next to what the database itself
--     proves (the task link, the trusted report, the commit it inspected, the resolving transition).
--   * WHAT a report proves is named exactly (evidence kind):
--       deployed_commit   App Inspector: the LIVE app's deployed commit (deployment.concerts = pass);
--       source_checkout   Data Health: a repository CHECKOUT. It proves the source, never production.
--   * WHO produced the PR is named exactly (attribution):
--       task_produced     the V5 task itself recorded this PR and verified its exact head (its own
--                         await_agent + trusted verify steps) — impossible today: L8 tasks never run;
--       owner_linked      the owner linked a PR number by hand: a CANDIDATE, never proof that the PR
--                         addressed this finding.
--   * CI is the project's TRUSTED verifier only, under the SAME contract the V5 Task Engine uses
--     (paperworld-task-dispatch/github.mjs + artifact.mjs; L11.1): `paperworld-verify.yml` runs ONLY by
--     workflow_dispatch on main. The EXECUTION commit (the run's head_sha, on main) is not the TESTED
--     commit (the PR's exact head, an input of the run). Required: exactly one dispatched run for the
--     tested head (none = ci_missing, several = ci_ambiguous, an incomplete or paginated run list =
--     ci_incomplete: a single match on one page never proves uniqueness); the pinned workflow blob AT THE EXECUTION
--     commit; event workflow_dispatch, run attempt 1; completed, conclusion success, every job success;
--     the run's single `paperworld-result` artifact proving this project, the exact tested commit, the
--     run's mission and every required test passed and executed; and that mission is one of the owner's
--     Listening Mirror V5 missions whose required test ids are exactly the attested ones. Unrelated
--     successful checks never count; missing, ambiguous, pending, unknown or unattested evidence never
--     qualifies. Nothing is ever dispatched to obtain evidence.
--   * Stages:
--       pr_unverified          not merged into main, merged before the problem was first seen, or the
--                              trusted CI on the exact head is missing / pending / failed / unknown
--       merged_verified        merged with trusted CI; no newer trusted report proves a commit containing it
--       source_verified        Data Health: a newer report's proven CHECKOUT contains the merge (not production)
--       deployed_verified      App Inspector: a newer report inspected a DEPLOYED commit containing the merge
--       resolved_verified      resolved by a newer trusted report containing the merge, task-produced PR
--       resolved_candidate     the same, but for an owner-linked candidate PR (attribution not proven)
--       resolved_unattributed  resolved, but not by a report that proves this merge
--       regressed              the problem was seen again after the merge
--   * the ledger is evidence, kept by value: it has NO foreign keys to reports, so L4 retention (120 days
--     or the storage budget) deletes old reports freely while the ledger keeps the ids, commits and times
--     it recorded. Rows are never updated. A ledger row goes only with its finding (L4 keeps resolved
--     findings 365 days), exactly like the finding's own transitions.
--   * GitHub facts come from the owner-only verifier Edge Function (GET only). The database re-derives
--     everything it holds itself and refuses evidence that no longer matches its own records.
--   * L8 tasks stay planned-only; the execution guards are untouched. Friends Edition stays
--     monitor-only (its findings cannot be linked to a PR). No AI, no notification, no assignment.
--   * SECURITY DEFINER functions run with an EMPTY search_path; every reference is fully qualified.
begin;

-- ---------- refused resolutions (history; owner-readable) ----------
create table if not exists public.paperworld_luna_resolution_refusals_v1(
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 finding_id uuid not null references public.paperworld_luna_findings_v1(id) on delete cascade,
 inspection_id uuid references public.paperworld_luna_inspections_v1(id) on delete set null,
 reason text not null check(reason in ('no_report','report_mismatch','report_not_current','report_unverified','report_not_newer',
  'identity_changed','check_not_tested','check_not_healthy','check_not_trusted','deployment_unverified','partial_coverage')),
 created_at timestamptz not null default now()
);
create index if not exists paperworld_luna_resolution_refusals_v1_finding on public.paperworld_luna_resolution_refusals_v1(finding_id,id);

-- ---------- why a move to `resolved` is NOT trusted (internal; never granted). Null = trusted. ----------
create or replace function public.paperworld_luna_resolution_refusal_v1(o public.paperworld_luna_findings_v1,n public.paperworld_luna_findings_v1)
returns text language plpgsql stable security definer set search_path='' as $$
declare i record; v_app text; v_scope text; v_cov jsonb;
begin
 if n.owner_id<>o.owner_id or n.kind<>o.kind or n.check_id<>o.check_id or n.check_key<>o.check_key or n.fingerprint<>o.fingerprint then
  return 'identity_changed'; end if;
 if n.last_inspection_id is null then return 'no_report'; end if;
 select x.* into i from public.paperworld_luna_inspections_v1 x where x.id=n.last_inspection_id;
 if not found then return 'no_report'; end if;
 if i.owner_id<>o.owner_id or i.kind<>o.kind or i.repository<>'mr-tanq/paperworld'
  or i.workflow<>(case o.kind when 'data_health' then 'luna-data-health.yml' else 'luna-app-inspector.yml' end) then
  return 'report_mismatch'; end if;
 if i.artifact_digest_verified is not true then return 'report_unverified'; end if;
 if i.generated_at<=o.last_evaluated_at then return 'report_not_newer'; end if;
 -- the CURRENT report of this kind: applied, and the kind's watermark points at it
 if not i.applied or not exists(select 1 from public.paperworld_luna_watermarks_v1 w
   where w.owner_id=o.owner_id and w.kind=o.kind and w.inspection_id=i.id and w.generated_at=i.generated_at) then
  return 'report_not_current'; end if;
 if n.resolved_at is distinct from i.generated_at or n.last_evaluated_at is distinct from i.generated_at then return 'report_mismatch'; end if;
 -- the SAME check, healthy and trusted, in that report
 if not exists(select 1 from public.paperworld_luna_checks_v1 c where c.inspection_id=i.id and c.check_id=o.check_id
     and c.state='ok' and c.finding_use='open_or_resolve')
  and not exists(select 1 from public.paperworld_luna_derived_checks_v1 d where d.inspection_id=i.id and d.check_id=o.check_id and d.state='ok') then
  if exists(select 1 from public.paperworld_luna_checks_v1 c where c.inspection_id=i.id and c.check_id=o.check_id and c.state='ok') then
   return 'check_not_trusted'; end if;
  if exists(select 1 from public.paperworld_luna_checks_v1 c where c.inspection_id=i.id and c.check_id=o.check_id)
   or exists(select 1 from public.paperworld_luna_derived_checks_v1 d where d.inspection_id=i.id and d.check_id=o.check_id) then
   return 'check_not_healthy'; end if;
  return 'check_not_tested';
 end if;
 if o.kind='app_inspection' and pg_catalog.starts_with(o.check_id,'inspect.') then
  v_app:=pg_catalog.split_part(o.check_id,'.',2);
  v_scope:='inspect.'||v_app||'.'||pg_catalog.split_part(o.check_id,'.',3)||'.';
  if not exists(select 1 from public.paperworld_luna_checks_v1 c where c.inspection_id=i.id and c.check_id='deployment.'||v_app and c.status='pass')
   or coalesce(i.sources->v_app->>'inspectedSha','') !~ '^[0-9a-f]{40}$' then return 'deployment_unverified'; end if;
  select coalesce(pg_catalog.jsonb_agg(c.check_id order by c.check_id),'[]'::jsonb) into v_cov from public.paperworld_luna_checks_v1 c
   where c.inspection_id=i.id and pg_catalog.starts_with(c.check_id,v_scope) and c.status in ('pass','fail') and c.check_id !~ '\.coverage$';
  if o.coverage is null or not (v_cov @> o.coverage) then return 'partial_coverage'; end if;
 end if;
 return null;
end $$;
revoke all on function public.paperworld_luna_resolution_refusal_v1(public.paperworld_luna_findings_v1,public.paperworld_luna_findings_v1) from public,anon,authenticated,service_role;

-- ---------- the guard on findings (every writer, every path) ----------
-- An untrusted move to `resolved` is NOT an error for the report that carried it (the report is still
-- stored and every other finding still moves): the finding simply stays as it is, and the refusal is
-- kept. The matching transition is then dropped by the transitions guard below.
create or replace function public.paperworld_luna_resolution_guard_v1() returns trigger
language plpgsql security definer set search_path='' as $$
declare v text;
begin
 if tg_op='INSERT' then
  if new.status='resolved' then raise exception 'luna_resolution_requires_report' using errcode='22023'; end if;
  return new;
 end if;
 if old.status='resolved' and new.status not in ('resolved','regressed') then
  raise exception 'luna_resolved_only_regresses' using errcode='22023'; end if;
 if new.status='resolved' and old.status<>'resolved' then
  v:=public.paperworld_luna_resolution_refusal_v1(old,new);
  if v is not null then
   insert into public.paperworld_luna_resolution_refusals_v1(owner_id,finding_id,inspection_id,reason)
   values(old.owner_id,old.id,(select x.id from public.paperworld_luna_inspections_v1 x where x.id=new.last_inspection_id and x.owner_id=old.owner_id),v);
   return null;
  end if;
 end if;
 return new;
end $$;
revoke all on function public.paperworld_luna_resolution_guard_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_luna_resolution_guard_v1 on public.paperworld_luna_findings_v1;
create trigger paperworld_luna_resolution_guard_v1 before insert or update on public.paperworld_luna_findings_v1
 for each row execute function public.paperworld_luna_resolution_guard_v1();

-- A `resolved` transition is history only of a resolution that really happened: the finding is resolved
-- by that very report at that very time. Owners can never resolve.
create or replace function public.paperworld_luna_resolution_transition_guard_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.to_status='resolved' then
  if new.cause<>'ingest' then raise exception 'luna_resolution_requires_report' using errcode='22023'; end if;
  if not exists(select 1 from public.paperworld_luna_findings_v1 f where f.id=new.finding_id and f.owner_id=new.owner_id
    and f.status='resolved' and f.last_inspection_id is not distinct from new.inspection_id and f.resolved_at=new.observed_at) then
   return null;
  end if;
 end if;
 return new;
end $$;
revoke all on function public.paperworld_luna_resolution_transition_guard_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_luna_resolution_transition_guard_v1 on public.paperworld_luna_finding_transitions_v1;
create trigger paperworld_luna_resolution_transition_guard_v1 before insert on public.paperworld_luna_finding_transitions_v1
 for each row execute function public.paperworld_luna_resolution_transition_guard_v1();

-- ---------- the verification ledger (append-only; owner-readable; evidence kept by value) ----------
create table if not exists public.paperworld_luna_finding_verifications_v1(
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 finding_id uuid not null references public.paperworld_luna_findings_v1(id) on delete cascade,
 mission_id uuid not null,                         -- by value: history outlives any mission row
 stage text not null check(stage in ('pr_unverified','merged_verified','source_verified','deployed_verified',
  'resolved_verified','resolved_candidate','resolved_unattributed','regressed')),
 reason text not null check(reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 finding_status text not null check(finding_status in ('open','acknowledged','in_progress','resolved','regressed')),
 attribution text not null check(attribution in ('owner_linked','task_produced')),
 repository text not null check(repository='mr-tanq/concerts'),
 pr_number int not null check(pr_number between 1 and 100000000),
 pr_state text not null check(pr_state in ('open','closed','merged')),
 pr_head_sha text not null check(pr_head_sha ~ '^[0-9a-f]{40}$'),
 merge_commit_sha text check(merge_commit_sha ~ '^[0-9a-f]{40}$'),
 merged_at timestamptz,
 ci jsonb not null check(jsonb_typeof(ci)='object' and octet_length(ci::text)<=512),
 -- the report that proves where the merge is (by value; NO foreign key, so retention never touches it)
 evidence_kind text check(evidence_kind in ('deployed_commit','source_checkout')),
 evidence_inspection_id uuid,
 evidence_generated_at timestamptz,
 evidence_sha text check(evidence_sha ~ '^[0-9a-f]{40}$'),
 -- the report that resolved the finding (by value)
 resolution_inspection_id uuid,
 resolution_generated_at timestamptz,
 recorded_at timestamptz not null default now(),
 check((pr_state='merged')=(merge_commit_sha is not null and merged_at is not null)),
 check(stage='pr_unverified' or pr_state='merged'),
 check((evidence_kind is null)=(evidence_inspection_id is null) and (evidence_kind is null)=(evidence_sha is null)
  and (evidence_kind is null)=(evidence_generated_at is null)),
 check((resolution_inspection_id is null)=(resolution_generated_at is null)),
 check(stage<>'deployed_verified' or evidence_kind='deployed_commit'),
 check(stage<>'source_verified' or evidence_kind='source_checkout'),
 check(stage not in ('resolved_verified','resolved_candidate') or (evidence_kind is not null and resolution_inspection_id=evidence_inspection_id)),
 check(stage<>'resolved_verified' or attribution='task_produced'),
 check(stage<>'resolved_candidate' or attribution='owner_linked'),
 check(stage in ('source_verified','deployed_verified','resolved_verified','resolved_candidate') or evidence_kind is null)
);
create index if not exists paperworld_luna_finding_verifications_v1_finding on public.paperworld_luna_finding_verifications_v1(owner_id,finding_id,id desc);

-- Never updated, never truncated. (Deletion only follows the finding itself, by cascade.)
create or replace function public.paperworld_luna_verification_append_only_v1() returns trigger
language plpgsql set search_path='' as $$
begin raise exception 'luna_verification_append_only' using errcode='42501'; end $$;
drop trigger if exists paperworld_luna_verification_append_only_v1 on public.paperworld_luna_finding_verifications_v1;
create trigger paperworld_luna_verification_append_only_v1 before update on public.paperworld_luna_finding_verifications_v1
 for each row execute function public.paperworld_luna_verification_append_only_v1();
drop trigger if exists paperworld_luna_verification_no_truncate_v1 on public.paperworld_luna_finding_verifications_v1;
create trigger paperworld_luna_verification_no_truncate_v1 before truncate on public.paperworld_luna_finding_verifications_v1
 for each statement execute function public.paperworld_luna_verification_append_only_v1();

-- per owner: how often the verifier may ask GitHub (service role only)
create table if not exists public.paperworld_luna_verify_gate_v1(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 last_started_at timestamptz not null,
 window_started_at timestamptz not null,
 calls_in_window int not null check(calls_in_window between 0 and 1000)
);

do $$ declare t text; begin
 foreach t in array array['paperworld_luna_resolution_refusals_v1','paperworld_luna_finding_verifications_v1'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to authenticated,service_role',t);
  execute format('drop policy if exists luna_owner_read on public.%I',t);
  execute format('create policy luna_owner_read on public.%I for select to authenticated using ((select auth.uid())=owner_id)',t);
 end loop;
end $$;
alter table public.paperworld_luna_verify_gate_v1 enable row level security;
revoke all on public.paperworld_luna_verify_gate_v1 from public,anon,authenticated,service_role;

-- ---------- what the database itself knows (internal; never granted) ----------
-- What a trusted report proves for Listening Mirror, or null when it proves nothing:
--   app_inspection: the LIVE deployed commit (deployment.concerts = pass, inspectedSha)  -> deployed_commit
--   data_health:    a proven repository CHECKOUT of concerts                             -> source_checkout
create or replace function public.paperworld_luna_report_evidence_v1(p_inspection uuid,p_owner uuid,p_kind text)
returns jsonb language sql stable security definer set search_path='' as $$
 select case
  when i.kind='app_inspection' and exists(select 1 from public.paperworld_luna_checks_v1 c where c.inspection_id=i.id and c.check_id='deployment.concerts' and c.status='pass')
   and coalesce(i.sources->'concerts'->>'inspectedSha','') ~ '^[0-9a-f]{40}$'
   then pg_catalog.jsonb_build_object('inspectionId',i.id,'sha',i.sources->'concerts'->>'inspectedSha','kind','deployed_commit','generatedAt',i.generated_at)
  when i.kind='data_health' and i.sources->'concerts'->'proven'='true'::jsonb
   and coalesce(i.sources->'concerts'->>'sha','') ~ '^[0-9a-f]{40}$'
   then pg_catalog.jsonb_build_object('inspectionId',i.id,'sha',i.sources->'concerts'->>'sha','kind','source_checkout','generatedAt',i.generated_at)
 end
 from public.paperworld_luna_inspections_v1 i
 where i.id=p_inspection and i.owner_id=p_owner and i.kind=p_kind and i.applied and i.artifact_digest_verified
$$;
revoke all on function public.paperworld_luna_report_evidence_v1(uuid,uuid,text) from public,anon,authenticated,service_role;
drop function if exists public.paperworld_luna_report_commit_v1(uuid,uuid,text);

-- Did the V5 task ITSELF produce this PR and verify its exact head? Only its own succeeded steps count:
-- await_agent recorded the PR number, and the trusted verify step recorded that exact head.
-- (L8 tasks never run, so today every PR is an owner-linked candidate.)
create or replace function public.paperworld_luna_pr_attribution_v1(p_owner uuid,p_mission uuid,p_pr int,p_head text)
returns text language sql stable security definer set search_path='' as $$
 select case when exists(select 1 from public.paperworld_autonomous_steps_v5 a where a.mission_id=p_mission and a.owner_id=p_owner
    and a.capability='await_agent' and a.state='succeeded' and a.output->'prNumber'=pg_catalog.to_jsonb(p_pr))
  and exists(select 1 from public.paperworld_autonomous_steps_v5 v where v.mission_id=p_mission and v.owner_id=p_owner
    and v.capability='verify' and v.state='succeeded' and v.output->>'verification'='trusted' and v.output->>'headSha'=p_head)
 then 'task_produced' else 'owner_linked' end
$$;
revoke all on function public.paperworld_luna_pr_attribution_v1(uuid,uuid,int,text) from public,anon,authenticated,service_role;

-- The finding's task (L8) and the reports a verifier must compare against. Raises a luna_* code when
-- the finding cannot be verified at all.
create or replace function public.paperworld_luna_verification_scope_v1(p_owner uuid,p_finding uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare f record; l record; m record; v_cur uuid; v_res uuid; v_out jsonb:='[]'::jsonb; v_ev jsonb; v_id uuid;
begin
 select x.* into f from public.paperworld_luna_findings_v1 x where x.id=p_finding and x.owner_id=p_owner;
 if not found then raise exception 'luna_finding_not_found' using errcode='22023'; end if;
 if f.repo='friends' then raise exception 'luna_friends_monitor_only' using errcode='22023'; end if;
 if f.repo<>'concerts' then raise exception 'luna_finding_not_task_shaped' using errcode='22023'; end if;
 select k.* into l from public.paperworld_luna_finding_tasks_v1 k where k.owner_id=p_owner and k.finding_id=f.id order by k.created_at desc,k.id desc limit 1;
 if not found then raise exception 'luna_no_task' using errcode='22023'; end if;
 select x.id,x.status,x.policy into m from public.paperworld_autonomous_missions_v5 x where x.id=l.mission_id and x.owner_id=p_owner;
 if not found or m.policy->>'source' is distinct from 'luna_finding' or m.policy->>'findingId' is distinct from f.id::text then
  raise exception 'luna_no_task' using errcode='22023'; end if;
 if m.status='cancelled' then raise exception 'luna_task_cancelled' using errcode='22023'; end if;
 select w.inspection_id into v_cur from public.paperworld_luna_watermarks_v1 w where w.owner_id=p_owner and w.kind=f.kind;
 if f.status='resolved' then
  select t.inspection_id into v_res from public.paperworld_luna_finding_transitions_v1 t
   where t.finding_id=f.id and t.to_status='resolved' order by t.id desc limit 1;
 end if;
 foreach v_id in array pg_catalog.array_remove(array[v_cur,v_res],null) loop
  v_ev:=public.paperworld_luna_report_evidence_v1(v_id,p_owner,f.kind);
  if v_ev is not null and not exists(select 1 from pg_catalog.jsonb_array_elements(v_out) q where q->>'inspectionId'=v_id::text) then
   v_out:=v_out||pg_catalog.jsonb_build_array(v_ev);
  end if;
 end loop;
 return pg_catalog.jsonb_build_object('findingId',f.id,'kind',f.kind,'repo',f.repo,'status',f.status,'missionId',m.id,
  'missionStatus',m.status,'repository','mr-tanq/concerts','reports',v_out);
end $$;
revoke all on function public.paperworld_luna_verification_scope_v1(uuid,uuid) from public,anon,authenticated,service_role;

-- L11.1: the mission a trusted dispatched run attests. It must be one of the owner's Listening Mirror
-- V5 missions, and its OWN required test ids must be exactly the attested ones (same set, same size).
create or replace function public.paperworld_luna_dispatch_mission_v1(p_owner uuid,p_mission uuid,p_tests jsonb)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select pg_catalog.jsonb_typeof(m.spec->'requiredTests')='array'
   and pg_catalog.jsonb_array_length(m.spec->'requiredTests')=pg_catalog.jsonb_array_length(p_tests)
   and (select pg_catalog.count(distinct x) from pg_catalog.jsonb_array_elements_text(m.spec->'requiredTests') x)=pg_catalog.jsonb_array_length(p_tests)
   and not exists(select 1 from pg_catalog.jsonb_array_elements_text(p_tests) x
    where not exists(select 1 from pg_catalog.jsonb_array_elements_text(m.spec->'requiredTests') y where y=x))
  from public.paperworld_autonomous_missions_v5 m where m.id=p_mission and m.owner_id=p_owner and m.project_id='listening'),false)
$$;
revoke all on function public.paperworld_luna_dispatch_mission_v1(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- ---------- step 1 (service role): rate limit + scope, BEFORE any GitHub request ----------
-- At most one verification per owner every 20 seconds and 30 per hour.
create or replace function public.paperworld_luna_begin_verification_v1(p_owner uuid,p_finding uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g record;
begin
 if p_owner is null or not exists(select 1 from auth.users u where u.id=p_owner) then raise exception 'luna_owner_unknown' using errcode='22023'; end if;
 insert into public.paperworld_luna_verify_gate_v1(owner_id,last_started_at,window_started_at,calls_in_window)
 values(p_owner,'-infinity','-infinity',0) on conflict(owner_id) do nothing;
 select * into g from public.paperworld_luna_verify_gate_v1 where owner_id=p_owner for update;
 if g.last_started_at>pg_catalog.now()-interval '20 seconds' then raise exception 'luna_rate_limited' using errcode='22023'; end if;
 if g.window_started_at>pg_catalog.now()-interval '1 hour' then
  if g.calls_in_window>=30 then raise exception 'luna_rate_limited' using errcode='22023'; end if;
  update public.paperworld_luna_verify_gate_v1 set last_started_at=pg_catalog.now(),calls_in_window=calls_in_window+1 where owner_id=p_owner;
 else
  update public.paperworld_luna_verify_gate_v1 set last_started_at=pg_catalog.now(),window_started_at=pg_catalog.now(),calls_in_window=1 where owner_id=p_owner;
 end if;
 return public.paperworld_luna_verification_scope_v1(p_owner,p_finding);
end $$;
revoke all on function public.paperworld_luna_begin_verification_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.paperworld_luna_begin_verification_v1(uuid,uuid) to service_role;

-- ---------- step 2 (service role): record what was proven. NEVER resolves anything. ----------
-- p_evidence (exact keys, from GitHub, GET only):
--  {"prNumber":n,"state":"open|closed|merged","baseRef":"main","headSha":sha,"mergeCommitSha":sha|null,"mergedAt":iso|null,
--   "ci":{"workflow":"paperworld-verify.yml","discovery":"found|missing|ambiguous|incomplete","runId":n|null,"runAttempt":n|null,
--         "event":text|null,"status":text|null,"conclusion":text|null,
--         "executionSha":sha|null,   -- the run's head_sha: the main commit the workflow EXECUTED from
--         "workflowBlob":sha|null,   -- the workflow file's blob AT the execution commit
--         "testedSha":sha|null,"missionId":uuid|null,   -- from the run's title, confirmed by the attestation
--         "attestation":"verified|invalid|unavailable|not_read","requiredTests":[id,...] (verified only, else []),
--         "jobs":{"total":n,"success":n,"failed":n,"pending":n,"other":n}},
--   "reports":[{"inspectionId":uuid,"sha":sha,"containsMerge":bool}]}   -- only the reports the scope returned
create or replace function public.paperworld_luna_record_verification_v1(p_owner uuid,p_finding uuid,p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 bad constant text:='22023';
 -- the trusted verifier of mr-tanq/concerts, pinned exactly like the V5 Task Engine pins it (projects.mjs)
 trusted_blob constant text:='5ef7f441cd5d4efc71ab715d7616360d8f78d1b9';
 failed_conclusions constant text[]:=array['failure','cancelled','timed_out','action_required','startup_failure','stale'];
 s jsonb; f record; e jsonb; c jsonb; j jsonb; v_merged timestamptz; v_stage text; v_reason text; r jsonb; k text;
 v_trusted jsonb:='{}'::jsonb; v_cur uuid; v_cur_gen timestamptz; v_res uuid; v_res_gen timestamptz; v_ev jsonb; v_row record;
 v_attr text; v_res_insp uuid; v_res_at timestamptz; v_ci jsonb;
begin
 if p_owner is null then raise exception 'luna_owner_unknown' using errcode=bad; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paperworld-luna-verify:'||p_owner::text,0));
 -- only right after a gated begin (the verifier asked GitHub inside that window)
 if not exists(select 1 from public.paperworld_luna_verify_gate_v1 g where g.owner_id=p_owner and g.last_started_at>pg_catalog.now()-interval '2 minutes') then
  raise exception 'luna_verification_not_started' using errcode=bad; end if;
 s:=public.paperworld_luna_verification_scope_v1(p_owner,p_finding);
 -- 1. Evidence shape: exact keys, exact types.
 e:=p_evidence;
 if e is null or pg_catalog.jsonb_typeof(e) is distinct from 'object'
  or (select pg_catalog.array_agg(x order by x) from pg_catalog.jsonb_object_keys(e) x) is distinct from array['baseRef','ci','headSha','mergeCommitSha','mergedAt','prNumber','reports','state']
  or pg_catalog.jsonb_typeof(e->'prNumber') is distinct from 'number' or (e->>'prNumber') !~ '^[1-9][0-9]{0,7}$'
  or pg_catalog.jsonb_typeof(e->'state') is distinct from 'string' or e->>'state' not in ('open','closed','merged')
  or pg_catalog.jsonb_typeof(e->'baseRef') is distinct from 'string' or pg_catalog.length(e->>'baseRef')>100
  or pg_catalog.jsonb_typeof(e->'headSha') is distinct from 'string' or e->>'headSha' !~ '^[0-9a-f]{40}$'
  or pg_catalog.jsonb_typeof(e->'reports') is distinct from 'array' or pg_catalog.jsonb_array_length(e->'reports')>2 then
  raise exception 'luna_evidence_shape' using errcode=bad; end if;
 c:=e->'ci';
 if pg_catalog.jsonb_typeof(c) is distinct from 'object'
  or (select pg_catalog.array_agg(x order by x) from pg_catalog.jsonb_object_keys(c) x) is distinct from
   array['attestation','conclusion','discovery','event','executionSha','jobs','missionId','requiredTests','runAttempt','runId','status','testedSha','workflow','workflowBlob']
  or c->'workflow'<>'"paperworld-verify.yml"'::jsonb
  or pg_catalog.jsonb_typeof(c->'discovery') is distinct from 'string' or c->>'discovery' not in ('found','missing','ambiguous','incomplete')
  or pg_catalog.jsonb_typeof(c->'attestation') is distinct from 'string' or c->>'attestation' not in ('verified','invalid','unavailable','not_read')
  or exists(select 1 from unnest(array['runId','runAttempt']) x where pg_catalog.jsonb_typeof(c->x) not in ('null','number')
   or (pg_catalog.jsonb_typeof(c->x)='number' and c->>x !~ '^[1-9][0-9]{0,15}$'))
  or exists(select 1 from unnest(array['workflowBlob','executionSha','testedSha','missionId','event','status','conclusion']) x
   where pg_catalog.jsonb_typeof(c->x) not in ('null','string') or pg_catalog.length(c->>x)>60)
  or exists(select 1 from unnest(array['workflowBlob','executionSha','testedSha']) x where c->>x !~ '^[0-9a-f]{40}$')
  or c->>'missionId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  -- a run is either found (with its identity) or not found at all
  or ((c->>'discovery'='found') <> (c->>'runId' is not null))
  or ((c->>'runId' is null) <> (c->>'executionSha' is null)) or ((c->>'runId' is null) <> (c->>'runAttempt' is null))
  or (c->>'runId' is null and (c->>'testedSha' is not null or c->>'missionId' is not null or c->>'attestation'<>'not_read'))
  -- the attested tests: 1..10 distinct short ids when verified, none otherwise
  or pg_catalog.jsonb_typeof(c->'requiredTests') is distinct from 'array'
  or exists(select 1 from pg_catalog.jsonb_array_elements(c->'requiredTests') x where pg_catalog.jsonb_typeof(x)<>'string' or x#>>'{}' !~ '^[a-z0-9_.-]{1,60}$')
  or (select pg_catalog.count(distinct x) from pg_catalog.jsonb_array_elements_text(c->'requiredTests') x)<>pg_catalog.jsonb_array_length(c->'requiredTests')
  or (c->>'attestation'='verified' and (pg_catalog.jsonb_array_length(c->'requiredTests') not between 1 and 10 or c->>'testedSha' is null or c->>'missionId' is null))
  or (c->>'attestation'<>'verified' and pg_catalog.jsonb_array_length(c->'requiredTests')<>0) then
  raise exception 'luna_evidence_shape' using errcode=bad; end if;
 j:=c->'jobs';
 if pg_catalog.jsonb_typeof(j) is distinct from 'object'
  or (select pg_catalog.array_agg(x order by x) from pg_catalog.jsonb_object_keys(j) x) is distinct from array['failed','other','pending','success','total']
  or exists(select 1 from pg_catalog.jsonb_each(j) q where pg_catalog.jsonb_typeof(q.value)<>'number' or q.value::text !~ '^(0|[1-9][0-9]{0,3})$')
  or (j->>'success')::int+(j->>'failed')::int+(j->>'pending')::int+(j->>'other')::int<>(j->>'total')::int then
  raise exception 'luna_evidence_shape' using errcode=bad; end if;
 if e->>'state'='merged' then
  if pg_catalog.jsonb_typeof(e->'mergeCommitSha') is distinct from 'string' or e->>'mergeCommitSha' !~ '^[0-9a-f]{40}$'
   or pg_catalog.jsonb_typeof(e->'mergedAt') is distinct from 'string' or e->>'mergedAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$' then
   raise exception 'luna_evidence_shape' using errcode=bad; end if;
  begin v_merged:=(e->>'mergedAt')::timestamptz; exception when others then raise exception 'luna_evidence_shape' using errcode=bad; end;
  if v_merged>pg_catalog.now()+interval '5 minutes' then raise exception 'luna_evidence_shape' using errcode=bad; end if;
 elsif e->'mergeCommitSha'<>'null'::jsonb or e->'mergedAt'<>'null'::jsonb then
  raise exception 'luna_evidence_shape' using errcode=bad;
 end if;
 for r in select x from pg_catalog.jsonb_array_elements(e->'reports') x loop
  if pg_catalog.jsonb_typeof(r) is distinct from 'object'
   or (select pg_catalog.array_agg(x order by x) from pg_catalog.jsonb_object_keys(r) x) is distinct from array['containsMerge','inspectionId','sha']
   or pg_catalog.jsonb_typeof(r->'containsMerge') is distinct from 'boolean' or pg_catalog.jsonb_typeof(r->'sha') is distinct from 'string'
   or pg_catalog.jsonb_typeof(r->'inspectionId') is distinct from 'string' then raise exception 'luna_evidence_shape' using errcode=bad; end if;
  -- the report must be one the database itself offered, with the commit the database itself knows
  if not exists(select 1 from pg_catalog.jsonb_array_elements(s->'reports') q where q->>'inspectionId'=r->>'inspectionId' and q->>'sha'=r->>'sha') then
   raise exception 'luna_evidence_stale' using errcode=bad; end if;
  if (r->'containsMerge')='true'::jsonb then
   v_trusted:=v_trusted||pg_catalog.jsonb_build_object(r->>'inspectionId',(select q from pg_catalog.jsonb_array_elements(s->'reports') q where q->>'inspectionId'=r->>'inspectionId'));
  end if;
 end loop;
 select x.* into f from public.paperworld_luna_findings_v1 x where x.id=p_finding and x.owner_id=p_owner;
 -- who produced this PR: decided HERE from the task's own records, never from the caller
 v_attr:=public.paperworld_luna_pr_attribution_v1(p_owner,(s->>'missionId')::uuid,(e->>'prNumber')::int,e->>'headSha');

 -- 2. Pull request and TRUSTED CI on the EXACT head (necessary, never sufficient).
 if e->>'state'<>'merged' then v_stage:='pr_unverified'; v_reason:='pr_not_merged';
 elsif e->>'baseRef'<>'main' then v_stage:='pr_unverified'; v_reason:='pr_base_not_main';
 elsif v_merged<f.first_seen_at then v_stage:='pr_unverified'; v_reason:='merged_before_finding';
 elsif c->>'discovery'='incomplete' then v_stage:='pr_unverified'; v_reason:='ci_incomplete';
 elsif c->>'discovery'='ambiguous' then v_stage:='pr_unverified'; v_reason:='ci_ambiguous';
 elsif c->'runId'='null'::jsonb then v_stage:='pr_unverified'; v_reason:='ci_missing';
 elsif c->>'workflowBlob' is distinct from trusted_blob then v_stage:='pr_unverified'; v_reason:='ci_untrusted_workflow';
 elsif c->>'event' is distinct from 'workflow_dispatch' or c->>'runAttempt' is distinct from '1' then v_stage:='pr_unverified'; v_reason:='ci_untrusted_run';
 elsif c->>'testedSha' is not null and c->>'testedSha'<>e->>'headSha' then v_stage:='pr_unverified'; v_reason:='ci_not_exact_head';
 elsif c->>'conclusion'=any(failed_conclusions) or (j->>'failed')::int>0 then v_stage:='pr_unverified'; v_reason:='ci_failed';
 elsif c->>'status' is distinct from 'completed' or (j->>'pending')::int>0 then v_stage:='pr_unverified'; v_reason:='ci_pending';
 elsif c->>'conclusion' is distinct from 'success' or (j->>'other')::int>0 or (j->>'total')::int=0 then v_stage:='pr_unverified'; v_reason:='ci_unknown';
 elsif c->>'attestation' is distinct from 'verified' or c->>'testedSha' is distinct from e->>'headSha' then v_stage:='pr_unverified'; v_reason:='ci_unattested';
 elsif not public.paperworld_luna_dispatch_mission_v1(p_owner,(c->>'missionId')::uuid,c->'requiredTests') then v_stage:='pr_unverified'; v_reason:='ci_mission_unknown';
 end if;
 -- what the ledger keeps (<=512 bytes): the identity of the evidence, the number of attested tests, never the list
 v_ci:=(c-'requiredTests'-'workflow')||pg_catalog.jsonb_build_object('testsProven',pg_catalog.jsonb_array_length(c->'requiredTests'));

 -- 3. Where the merge is: only a trusted report NEWER than the merge whose inspected commit contains it.
 if v_stage is null then
  select w.inspection_id,w.generated_at into v_cur,v_cur_gen from public.paperworld_luna_watermarks_v1 w where w.owner_id=p_owner and w.kind=f.kind;
  if f.status='resolved' then
   select t.inspection_id into v_res from public.paperworld_luna_finding_transitions_v1 t
    where t.finding_id=f.id and t.to_status='resolved' order by t.id desc limit 1;
   v_res_gen:=(select i.generated_at from public.paperworld_luna_inspections_v1 i where i.id=v_res);
   v_res_insp:=v_res; v_res_at:=v_res_gen;
   if v_res is not null and v_trusted ? v_res::text and v_res_gen>v_merged then
    v_ev:=v_trusted->v_res::text;
    v_stage:=case v_attr when 'task_produced' then 'resolved_verified' else 'resolved_candidate' end;
    v_reason:=case v_ev->>'kind' when 'deployed_commit' then 'resolved_by_newer_trusted_report' else 'resolved_by_newer_report_on_source' end;
   else
    v_stage:='resolved_unattributed';
    v_reason:=case when f.resolved_at<=v_merged then 'resolved_before_merge' else 'resolving_report_not_proven' end;
    if v_res is null or v_res_gen is null then v_res_insp:=null; v_res_at:=null; end if;
   end if;
  elsif exists(select 1 from public.paperworld_luna_finding_transitions_v1 t where t.finding_id=f.id and t.to_status='regressed' and t.observed_at>v_merged) then
   v_stage:='regressed'; v_reason:='problem_seen_again_after_merge';
  elsif v_cur is not null and v_trusted ? v_cur::text and v_cur_gen>v_merged then
   v_ev:=v_trusted->v_cur::text;
   v_stage:=case v_ev->>'kind' when 'deployed_commit' then 'deployed_verified' else 'source_verified' end;
   v_reason:=case when f.last_seen_at>=v_cur_gen then 'still_failing_after_merge' else 'awaiting_trusted_check' end;
  else
   v_stage:='merged_verified'; v_reason:=case f.kind when 'app_inspection' then 'deploy_not_proven' else 'source_not_proven' end;
  end if;
 end if;

 insert into public.paperworld_luna_finding_verifications_v1(owner_id,finding_id,mission_id,stage,reason,finding_status,attribution,repository,
  pr_number,pr_state,pr_head_sha,merge_commit_sha,merged_at,ci,evidence_kind,evidence_inspection_id,evidence_generated_at,evidence_sha,
  resolution_inspection_id,resolution_generated_at)
 values(p_owner,f.id,(s->>'missionId')::uuid,v_stage,v_reason,f.status,v_attr,'mr-tanq/concerts',(e->>'prNumber')::int,e->>'state',e->>'headSha',
  case when e->>'state'='merged' then e->>'mergeCommitSha' end,v_merged,v_ci,v_ev->>'kind',(v_ev->>'inspectionId')::uuid,(v_ev->>'generatedAt')::timestamptz,v_ev->>'sha',
  case when v_stage in ('resolved_verified','resolved_candidate','resolved_unattributed') then v_res_insp end,
  case when v_stage in ('resolved_verified','resolved_candidate','resolved_unattributed') then v_res_at end)
 returning * into v_row;
 return pg_catalog.jsonb_build_object('state','recorded','id',v_row.id,'stage',v_row.stage,'reason',v_row.reason,
  'findingStatus',v_row.finding_status,'attribution',v_row.attribution,'evidenceKind',v_row.evidence_kind);
end $$;
revoke all on function public.paperworld_luna_record_verification_v1(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_luna_record_verification_v1(uuid,uuid,jsonb) to service_role;

-- ---------- the owner's chain view (read only) ----------
create or replace function public.paperworld_luna_finding_chain_v1(p_finding uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); f record;
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 select x.* into f from public.paperworld_luna_findings_v1 x where x.id=p_finding and x.owner_id=v_owner;
 if not found then raise exception 'luna_finding_not_found' using errcode='42501'; end if;
 return pg_catalog.jsonb_build_object(
  'finding',pg_catalog.jsonb_build_object('id',f.id,'kind',f.kind,'repo',f.repo,'checkId',f.check_id,'reason',f.reason,'status',f.status,
   'firstSeenAt',f.first_seen_at,'lastSeenAt',f.last_seen_at,'resolvedAt',f.resolved_at),
  'tasks',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('missionId',k.mission_id,'status',m.status,'createdAt',k.created_at)
    order by k.created_at desc),'[]'::jsonb)
   from public.paperworld_luna_finding_tasks_v1 k left join public.paperworld_autonomous_missions_v5 m on m.id=k.mission_id and m.owner_id=k.owner_id
   where k.owner_id=v_owner and k.finding_id=f.id),
  'verifications',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',v.id,'missionId',v.mission_id,'stage',v.stage,
    'reason',v.reason,'findingStatus',v.finding_status,'prNumber',v.pr_number,'prState',v.pr_state,'prHeadSha',v.pr_head_sha,
    'mergeCommitSha',v.merge_commit_sha,'mergedAt',v.merged_at,'attribution',v.attribution,'evidenceKind',v.evidence_kind,
    'evidenceSha',v.evidence_sha,'evidenceAt',v.evidence_generated_at,'resolutionAt',v.resolution_generated_at,'recordedAt',v.recorded_at) order by v.id desc),'[]'::jsonb)
   from (select * from public.paperworld_luna_finding_verifications_v1 x where x.owner_id=v_owner and x.finding_id=f.id order by x.id desc limit 20) v),
  'transitions',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('from',t.from_status,'to',t.to_status,'cause',t.cause,
    'observedAt',t.observed_at) order by t.id desc),'[]'::jsonb)
   from (select * from public.paperworld_luna_finding_transitions_v1 x where x.owner_id=v_owner and x.finding_id=f.id order by x.id desc limit 20) t),
  'refusals',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason',r.reason,'createdAt',r.created_at) order by r.id desc),'[]'::jsonb)
   from (select * from public.paperworld_luna_resolution_refusals_v1 x where x.owner_id=v_owner and x.finding_id=f.id order by x.id desc limit 10) r));
end $$;
revoke all on function public.paperworld_luna_finding_chain_v1(uuid) from public,anon;
grant execute on function public.paperworld_luna_finding_chain_v1(uuid) to authenticated;
commit;
