-- PAPERWORLD Luna 2.0, L8 — Finding to Developer Task.
-- Additive. It turns ONE verified, active Luna finding into ONE Developer task in the existing V5
-- Task Engine (paperworld_autonomous_missions_v5 + paperworld_v5_plan_task). It is not a second
-- task engine: it only creates a `draft` mission and plans it with the engine's own validator.
--
-- Rules (enforced HERE, not only in the dashboard):
--   * the owner only (auth.uid()), and only for their own findings;
--   * only a VERIFIED, ACTIVE finding: status open / acknowledged / in_progress / regressed, the
--     current cause of its check, and its provenance still on file — the inspection that last saw
--     it was applied from an approved workflow with a verified artifact digest, and that
--     inspection's check row (finding_use = open_or_resolve) shows the same state and reason;
--   * Listening Mirror (repo `concerts`) only. Friends Edition stays MONITOR-ONLY until a separate
--     approval widens its permissions; findings for every repo (`*`) are not task-shaped;
--   * the task specification, evidence, scope, reproduction steps and acceptance criteria are
--     built DETERMINISTICALLY here from the finding's codes (no AI, no free text, no evidence
--     values, no personal data);
--   * explicit confirmation: create needs the sha256 digest of the exact specification the owner
--     saw in the preview; anything that changed since (a new ingestion, a triage) is refused;
--   * one active task per finding (deduplication under the finding's row lock);
--   * the mission stops at `planned`. It is NEVER queued here: no issue, no agent, no assignment,
--     no AI call, no merge and no deploy. Starting it is a separate, later owner decision.
--   * nothing here touches the Luna monitor / dry-run tables, the pipeline, cron or the controller.
--   * SECURITY DEFINER functions run with an EMPTY search_path; every reference is fully qualified.
begin;

create table if not exists public.paperworld_luna_finding_tasks_v1(
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 finding_id uuid not null references public.paperworld_luna_findings_v1(id) on delete cascade,
 mission_id uuid not null unique,
 fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
 spec_digest text not null check(spec_digest ~ '^[0-9a-f]{64}$'),
 inspection_id uuid,
 created_at timestamptz not null default now(),
 foreign key(mission_id,owner_id) references public.paperworld_autonomous_missions_v5(id,owner_id) on delete cascade
);
create index if not exists paperworld_luna_finding_tasks_v1_finding on public.paperworld_luna_finding_tasks_v1(owner_id,finding_id);
alter table public.paperworld_luna_finding_tasks_v1 enable row level security;
revoke all on public.paperworld_luna_finding_tasks_v1 from public,anon,authenticated;
grant select on public.paperworld_luna_finding_tasks_v1 to authenticated;
grant all on public.paperworld_luna_finding_tasks_v1 to service_role;
drop policy if exists luna_owner_read on public.paperworld_luna_finding_tasks_v1;
create policy luna_owner_read on public.paperworld_luna_finding_tasks_v1 for select to authenticated using ((select auth.uid())=owner_id);

-- ---------- the deterministic specification (internal; never granted) ----------
-- Only codes from the finding row: check id, area, state, reason, counts and times. Evidence values
-- are NOT copied (they stay in Luna), so a task can never carry private data to GitHub.
create or replace function public.paperworld_luna_finding_task_spec_v1(f public.paperworld_luna_findings_v1)
returns jsonb language sql stable set search_path='' as $$
 select pg_catalog.jsonb_build_object(
  'projectId','listening','directorId','listening-director','repository','mr-tanq/concerts',
  'title',pg_catalog.left('Luna: '||f.check_id||' — '||f.reason,120),
  'summary',pg_catalog.left(
   'Verified Luna finding ('||f.status||'). '||
   'Evidence: '||f.kind||' check '||f.check_id||', area '||f.area||', state '||f.state||', reason '||f.reason||
   '; seen '||f.occurrences||'x, first '||pg_catalog.to_char(f.first_seen_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI"Z"')||
   ', last '||pg_catalog.to_char(f.last_seen_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI"Z"')||
   '; inspection '||coalesce(f.last_inspection_id::text,'-')||'; fingerprint '||pg_catalog.left(f.fingerprint,12)||'.'||E'\n'||
   'Scope: mr-tanq/concerts only, paths js/ css/ scripts/ tests/ workers/ server/, at most 6 files. '||
   'Do not change .github/, data/ or assets/. No merge, no deploy.'||E'\n'||
   'Reproduce: 1) run the Luna workflow '||case f.kind when 'data_health' then 'luna-data-health.yml' else 'luna-app-inspector.yml' end||
   ' by hand; 2) open its report and find check '||f.check_id||'; 3) it shows state '||f.state||' with reason '||f.reason||'.',800),
  'acceptance',pg_catalog.jsonb_build_array(
   pg_catalog.left('The cause of Luna check '||f.check_id||' ('||f.reason||') is found and fixed with the smallest safe change inside the allowed paths.',240),
   'An automated test in tests/ or scripts/ covers the fix, and every required test passes.',
   'The next manual Luna run reports this check as ok, so the finding resolves only through verified ingestion.',
   'If the cause is outside the allowed paths (workflows, data or settings), nothing is changed there and it is explained in the pull request.',
   'No merge, no deploy and no secret change: the owner reviews the pull request.'),
  'requiredTests',pg_catalog.jsonb_build_array('festival_revisit','festival_discovery','identity_profile','setlist_resolver'),
  'allowedPaths',pg_catalog.jsonb_build_array('js/','css/','scripts/','tests/','workers/','server/'),
  'maxFiles',6,'noAutoMerge',true,'noAutoDeploy',true)
$$;
revoke all on function public.paperworld_luna_finding_task_spec_v1(public.paperworld_luna_findings_v1) from public,anon,authenticated;

-- ---------- eligibility (internal; never granted) ----------
-- Returns null when the finding may become a task, else the refusal code.
create or replace function public.paperworld_luna_finding_task_refusal_v1(f public.paperworld_luna_findings_v1)
returns text language sql stable set search_path='' as $$
 select case
  when f.status='resolved' or f.status not in ('open','acknowledged','in_progress','regressed') then 'finding_not_active'
  when f.repo='friends' then 'friends_monitor_only'
  when f.repo<>'concerts' then 'repo_not_task_shaped'
  when not f.is_current_cause then 'finding_superseded'
  when f.last_inspection_id is null or not exists(
   select 1 from public.paperworld_luna_inspections_v1 i
   join public.paperworld_luna_checks_v1 c on c.inspection_id=i.id and c.check_id=f.check_id
   where i.id=f.last_inspection_id and i.owner_id=f.owner_id and i.kind=f.kind and i.applied
    and i.artifact_digest_verified and i.repository='mr-tanq/paperworld'
    and i.workflow in ('luna-data-health.yml','luna-app-inspector.yml')
    and c.owner_id=f.owner_id and c.repo=f.repo and c.finding_use='open_or_resolve'
    and c.state=f.state and c.reason=f.reason) then 'provenance_unverified'
  end
$$;
revoke all on function public.paperworld_luna_finding_task_refusal_v1(public.paperworld_luna_findings_v1) from public,anon,authenticated;

-- ---------- the owner's preview (read-only) ----------
create or replace function public.paperworld_luna_finding_task_preview_v1(p_finding uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare f public.paperworld_luna_findings_v1; v_owner uuid:=auth.uid(); v_spec jsonb; v_refusal text; t record;
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 select * into f from public.paperworld_luna_findings_v1 x where x.id=p_finding and x.owner_id=v_owner;
 if not found then raise exception 'luna_finding_not_found' using errcode='42501'; end if;
 select l.mission_id,m.status into t from public.paperworld_luna_finding_tasks_v1 l
  join public.paperworld_autonomous_missions_v5 m on m.id=l.mission_id and m.owner_id=l.owner_id
  where l.owner_id=v_owner and l.finding_id=f.id and m.status not in ('completed','failed','cancelled')
  order by l.id desc limit 1;
 if t.mission_id is not null then
  return pg_catalog.jsonb_build_object('eligible',false,'refusal','task_exists','findingId',f.id,
   'task',pg_catalog.jsonb_build_object('missionId',t.mission_id,'status',t.status));
 end if;
 v_refusal:=public.paperworld_luna_finding_task_refusal_v1(f);
 if v_refusal is null and not exists(select 1 from public.paperworld_agent_threads th
   where th.owner_id=v_owner and th.agent_id='listening-director') then v_refusal:='no_director_thread'; end if;
 if v_refusal is not null then
  return pg_catalog.jsonb_build_object('eligible',false,'refusal',v_refusal,'findingId',f.id);
 end if;
 v_spec:=public.paperworld_luna_finding_task_spec_v1(f);
 return pg_catalog.jsonb_build_object('eligible',true,'findingId',f.id,'spec',v_spec,
  'digest',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_spec::text,'UTF8')),'hex'));
end $$;
revoke all on function public.paperworld_luna_finding_task_preview_v1(uuid) from public,anon;
grant execute on function public.paperworld_luna_finding_task_preview_v1(uuid) to authenticated;

-- ---------- the owner's explicit confirmation: create + plan, never queue ----------
create or replace function public.paperworld_luna_create_finding_task_v1(p_finding uuid,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare f public.paperworld_luna_findings_v1; v_owner uuid:=auth.uid(); v_spec jsonb; v_digest text;
 v_refusal text; v_thread uuid; v_mission uuid:=pg_catalog.gen_random_uuid(); t record;
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'luna_task_digest_invalid' using errcode='22023'; end if;
 -- the row lock serialises every create for this finding: one active task, even under races
 select * into f from public.paperworld_luna_findings_v1 x where x.id=p_finding and x.owner_id=v_owner for update;
 if not found then raise exception 'luna_finding_not_found' using errcode='42501'; end if;
 select l.mission_id,m.status into t from public.paperworld_luna_finding_tasks_v1 l
  join public.paperworld_autonomous_missions_v5 m on m.id=l.mission_id and m.owner_id=l.owner_id
  where l.owner_id=v_owner and l.finding_id=f.id and m.status not in ('completed','failed','cancelled')
  order by l.id desc limit 1;
 if t.mission_id is not null then
  return pg_catalog.jsonb_build_object('state','task_exists','missionId',t.mission_id,'status',t.status);
 end if;
 v_refusal:=public.paperworld_luna_finding_task_refusal_v1(f);
 if v_refusal is not null then raise exception 'luna_task_refused:%',v_refusal using errcode='22023'; end if;
 select th.id into v_thread from public.paperworld_agent_threads th
  where th.owner_id=v_owner and th.agent_id='listening-director' order by th.created_at,th.id limit 1;
 if v_thread is null then raise exception 'luna_task_refused:no_director_thread' using errcode='22023'; end if;
 v_spec:=public.paperworld_luna_finding_task_spec_v1(f);
 v_digest:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_spec::text,'UTF8')),'hex');
 if v_digest<>p_digest then raise exception 'luna_task_preview_stale' using errcode='40001'; end if;
 insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 values(v_mission,v_owner,v_thread,'listening',v_spec->>'title','draft',
  pg_catalog.jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,'additionalSpendUsd',0,
   'noAutoMerge',true,'noAutoDeploy',true,'noAutoAssign',true,'source','luna_finding',
   'findingId',f.id,'fingerprint',f.fingerprint,'specDigest',v_digest,'inspectionId',f.last_inspection_id));
 -- the V5 engine's own validator; planned is the end of the road here
 if not public.paperworld_v5_plan_task(v_mission,v_spec) then raise exception 'luna_task_plan_refused' using errcode='22023'; end if;
 insert into public.paperworld_luna_finding_tasks_v1(owner_id,finding_id,mission_id,fingerprint,spec_digest,inspection_id)
 values(v_owner,f.id,v_mission,f.fingerprint,v_digest,f.last_inspection_id);
 return pg_catalog.jsonb_build_object('state','planned','missionId',v_mission,'digest',v_digest);
end $$;
revoke all on function public.paperworld_luna_create_finding_task_v1(uuid,text) from public,anon;
grant execute on function public.paperworld_luna_create_finding_task_v1(uuid,text) to authenticated;
commit;
