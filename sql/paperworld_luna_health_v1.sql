-- Luna 2.0, L4 — Storage & History for Luna's verified reports (data health, app inspection).
-- ADDITIVE ONLY: new tables and functions; nothing existing is altered or dropped.
-- No cron, no notification, no Developer assignment, no AI.
--
-- What is stored (counts and codes only, exactly as the reports carry them):
--   inspections      one row per ingested report (a verified artifact of an approved workflow run attempt)
--   checks           the ARTIFACT's own checks, exactly as reported, plus whether each may move a finding
--   derived_checks   checks the DATABASE derives (Friends coverage history), kept apart from the artifact's
--   findings         one row per problem identity: kind + check id + reason (a different cause of the same
--                    check is a different problem), with a status:
--                    open -> acknowledged -> in_progress -> resolved -> regressed
--   transitions      every status change of a finding (cause: ingest or owner)
--   cause_changes    when a check starts failing for another reason: from which finding to which
--   snapshots        trusted Friends Edition coverage snapshots, each linked to the previous one, with the
--                    baseline held from before a drop until a real recovery
--   watermarks       per owner and kind: the newest APPLIED report; never removed by retention
--   ingest_gate      per owner: rate limit of ingestion requests
--
-- Rules (enforced HERE, not only in the Edge Function):
--   * only the service role can ingest; the owner only reads, and may move a finding to
--     acknowledged / in_progress (paperworld_luna_set_finding_status_v1);
--   * strict validation: exact keys, no nulls, types, identity, run attempt and artifact times, the
--     summary equals the checks; ingestion is idempotent (same run + attempt, or same report digest);
--   * a problem (state fail / warning / stale) opens its finding, or reopens a resolved one as
--     `regressed`; ONLY a trusted healthy result (state ok) resolves; unknown states (L2 unknown,
--     L3 not_tested / blocked / inspector_error) never open or close anything;
--   * app inspection: a viewport whose inspected version is unproven, whose network policy was
--     bypassed or not judged, or that had an Inspector error, neither opens nor closes app findings;
--     a pass after a failed first attempt (`passed_on_recheck`) resolves nothing; a pass resolves only
--     when the app's deployment is fully verified (deployed = latest main = inventory, check
--     `deployment.<app>` = pass) and the viewport actually tested AT LEAST the same checks (by id)
--     as when the problem was last seen;
--   * a report older than the kind's watermark is kept as history but never changes current state
--     (the watermark survives the deletion of old reports);
--   * retention fits the free plan (500 MB database): reports and checks 120 days, at most 1000
--     reports AND at most 48 MiB of report bytes per owner (newest kept); resolved findings 365
--     days after resolution; transitions, cause changes and snapshots 400 days. Runs at every
--     ingestion, no cron.
--   * SECURITY DEFINER functions run with an EMPTY search_path; every reference is fully qualified.
begin;

create table if not exists public.paperworld_luna_inspections_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('data_health','app_inspection')),
 schema_name text not null check(schema_name in ('paperworld-listening-health-v2','paperworld-listening-inspection-v1')),
 workflow text not null check(workflow in ('luna-data-health.yml','luna-app-inspector.yml')),
 repository text not null check(repository='mr-tanq/paperworld'),
 run_id bigint not null check(run_id>0),
 run_attempt int not null check(run_attempt between 1 and 100),
 head_sha text not null check(head_sha ~ '^[0-9a-f]{40}$'),
 run_started_at timestamptz not null,
 run_updated_at timestamptz not null,
 artifact_id bigint not null check(artifact_id>0),
 artifact_created_at timestamptz not null,
 artifact_bytes int not null check(artifact_bytes between 22 and 1048576),
 artifact_sha256 text not null check(artifact_sha256 ~ '^[0-9a-f]{64}$'),
 artifact_digest_verified boolean not null,
 report_bytes int not null check(report_bytes between 2 and 524288),
 report_sha256 text not null check(report_sha256 ~ '^[0-9a-f]{64}$'),
 generated_at timestamptz not null,
 sources jsonb not null check(jsonb_typeof(sources)='object' and octet_length(sources::text)<=8192),
 summary jsonb not null check(jsonb_typeof(summary)='object' and octet_length(summary::text)<=1024),
 derived_summary jsonb not null default '{}'::jsonb check(jsonb_typeof(derived_summary)='object' and octet_length(derived_summary::text)<=256),
 checks_count int not null check(checks_count between 0 and 400),
 applied boolean not null,
 skip_reason text check(skip_reason in ('older_than_current')),
 ingested_at timestamptz not null default now(),
 check((applied and skip_reason is null) or (not applied and skip_reason is not null)),
 check((kind='data_health' and workflow='luna-data-health.yml' and schema_name='paperworld-listening-health-v2') or
       (kind='app_inspection' and workflow='luna-app-inspector.yml' and schema_name='paperworld-listening-inspection-v1')),
 check(run_updated_at>=run_started_at),
 check(artifact_created_at between run_started_at-interval '2 minutes' and run_updated_at+interval '2 minutes'),
 check(generated_at between run_started_at-interval '2 minutes' and artifact_created_at+interval '2 minutes'),
 unique(owner_id,workflow,run_id,run_attempt),
 unique(owner_id,report_sha256)
);
-- L6.1: which trigger produced the report (manual dispatch or the daily schedule). Additive; existing
-- rows were all manual. Only these two events are ever accepted (see paperworld_luna_ingest_v1).
alter table public.paperworld_luna_inspections_v1 add column if not exists event text not null default 'workflow_dispatch';
do $$ begin
 if not exists(select 1 from pg_catalog.pg_constraint where conname='paperworld_luna_inspections_v1_event_check') then
  alter table public.paperworld_luna_inspections_v1 add constraint paperworld_luna_inspections_v1_event_check check(event in ('workflow_dispatch','schedule'));
 end if;
end $$;
create index if not exists paperworld_luna_inspections_v1_current on public.paperworld_luna_inspections_v1(owner_id,kind,applied,generated_at desc);

create table if not exists public.paperworld_luna_checks_v1(
 inspection_id uuid not null references public.paperworld_luna_inspections_v1(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 check_id text not null check(check_id ~ '^[a-z][a-z0-9_.]{2,100}$'),
 area text not null check(area ~ '^[a-z][a-z_]{1,30}$'),
 repo text not null check(repo in ('concerts','friends','*')),
 status text not null check(status in ('ok','warning','fail','stale','unknown','pass','not_tested','blocked','inspector_error')),
 state text not null check(state in ('ok','warning','fail','stale','unknown')),
 reason text not null check(reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 evidence jsonb not null check(jsonb_typeof(evidence)='object' and octet_length(evidence::text)<=4096),
 -- whether this check may open or resolve a finding, and if not, why (visible to the owner)
 finding_use text not null check(finding_use in ('open_or_resolve','none')),
 finding_use_reason text check(finding_use_reason in ('older_than_current','unknown_state','version_unverified','policy_bypass_detected',
  'network_not_judged','inspector_error_in_viewport','passed_on_recheck','deployment_unverified','partial_coverage')),
 check((finding_use='open_or_resolve')=(finding_use_reason is null)),
 primary key(inspection_id,check_id)
);
create index if not exists paperworld_luna_checks_v1_owner on public.paperworld_luna_checks_v1(owner_id,check_id);

create table if not exists public.paperworld_luna_derived_checks_v1(
 inspection_id uuid not null references public.paperworld_luna_inspections_v1(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 check_id text not null check(check_id in ('friends.coverage_history')),
 area text not null check(area='friends'),
 repo text not null check(repo='friends'),
 state text not null check(state in ('ok','warning')),
 reason text not null check(reason in ('coverage_stable','coverage_dropped','coverage_recovered')),
 evidence jsonb not null check(jsonb_typeof(evidence)='object' and octet_length(evidence::text)<=512),
 derived_from text not null check(derived_from='friends_coverage_snapshots'),
 primary key(inspection_id,check_id)
);

create table if not exists public.paperworld_luna_findings_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('data_health','app_inspection')),
 check_id text not null check(check_id ~ '^[a-z][a-z0-9_.]{2,100}$'),
 check_key text not null check(check_key ~ '^[0-9a-f]{64}$'),      -- sha256(kind|check id): groups the causes of one check
 fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),  -- sha256(kind|check id|reason): ONE problem identity
 area text not null check(area ~ '^[a-z][a-z_]{1,30}$'),
 repo text not null check(repo in ('concerts','friends','*')),
 status text not null check(status in ('open','acknowledged','in_progress','resolved','regressed')),
 state text not null check(state in ('fail','warning','stale')),
 reason text not null check(reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 is_current_cause boolean not null,
 -- app inspection: the ids of the checks the viewport actually tested (pass or fail) when the problem
 -- was last seen; a recovery must have tested at least all of them
 coverage jsonb check(coverage is null or (jsonb_typeof(coverage)='array' and octet_length(coverage::text)<=8192)),
 occurrences int not null default 1 check(occurrences>=1),
 first_seen_at timestamptz not null,
 last_seen_at timestamptz not null,
 last_evaluated_at timestamptz not null,
 resolved_at timestamptz,
 last_inspection_id uuid references public.paperworld_luna_inspections_v1(id) on delete set null,
 updated_at timestamptz not null default now(),
 check((status='resolved')=(resolved_at is not null)),
 check(not (status='resolved' and is_current_cause)),
 check(last_seen_at>=first_seen_at and last_evaluated_at>=last_seen_at),
 unique(owner_id,fingerprint)
);
create index if not exists paperworld_luna_findings_v1_status on public.paperworld_luna_findings_v1(owner_id,status);
create index if not exists paperworld_luna_findings_v1_check on public.paperworld_luna_findings_v1(owner_id,check_key);
create unique index if not exists paperworld_luna_findings_v1_one_current on public.paperworld_luna_findings_v1(owner_id,check_key) where is_current_cause;

create table if not exists public.paperworld_luna_finding_transitions_v1(
 id bigint generated always as identity primary key,
 finding_id uuid not null references public.paperworld_luna_findings_v1(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 from_status text check(from_status in ('open','acknowledged','in_progress','resolved','regressed')),
 to_status text not null check(to_status in ('open','acknowledged','in_progress','resolved','regressed')),
 cause text not null check(cause in ('ingest','owner')),
 reason text not null check(reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 inspection_id uuid references public.paperworld_luna_inspections_v1(id) on delete set null,
 observed_at timestamptz not null,
 created_at timestamptz not null default now(),
 check(from_status is distinct from to_status)
);
create index if not exists paperworld_luna_finding_transitions_v1_finding on public.paperworld_luna_finding_transitions_v1(finding_id,id);

create table if not exists public.paperworld_luna_cause_changes_v1(
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('data_health','app_inspection')),
 check_id text not null check(check_id ~ '^[a-z][a-z0-9_.]{2,100}$'),
 from_finding_id uuid references public.paperworld_luna_findings_v1(id) on delete set null,
 to_finding_id uuid references public.paperworld_luna_findings_v1(id) on delete set null,
 from_reason text not null check(from_reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 to_reason text not null check(to_reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 inspection_id uuid references public.paperworld_luna_inspections_v1(id) on delete set null,
 observed_at timestamptz not null,
 created_at timestamptz not null default now(),
 check(from_reason<>to_reason)
);
create index if not exists paperworld_luna_cause_changes_v1_check on public.paperworld_luna_cause_changes_v1(owner_id,check_id,id);

create table if not exists public.paperworld_luna_snapshots_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 subject text not null check(subject='friends_coverage'),
 -- set null (not cascade): a snapshot outlives the 120-day report retention.
 inspection_id uuid unique references public.paperworld_luna_inspections_v1(id) on delete set null,
 generated_at timestamptz not null,
 events int not null check(events>=0),
 countries int not null check(countries>=0),
 countries_without_events int not null check(countries_without_events>=0),
 audit_published int not null check(audit_published>=0),
 -- the reference: during a drop it stays at the level from BEFORE the drop until a real recovery
 baseline_events int not null check(baseline_events>=0),
 previous_id uuid references public.paperworld_luna_snapshots_v1(id) on delete set null,
 history text not null check(history in ('not_tested','stable','dropped','recovered')),
 created_at timestamptz not null default now()
);
create index if not exists paperworld_luna_snapshots_v1_latest on public.paperworld_luna_snapshots_v1(owner_id,subject,generated_at desc);

create table if not exists public.paperworld_luna_watermarks_v1(
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('data_health','app_inspection')),
 generated_at timestamptz not null,
 run_id bigint not null check(run_id>0),
 run_attempt int not null check(run_attempt between 1 and 100),
 inspection_id uuid references public.paperworld_luna_inspections_v1(id) on delete set null,
 updated_at timestamptz not null default now(),
 primary key(owner_id,kind)
);

create table if not exists public.paperworld_luna_ingest_gate_v1(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 last_started_at timestamptz not null,
 window_started_at timestamptz not null,
 calls_in_window int not null check(calls_in_window between 0 and 1000)
);

-- Owner-only access: read your own rows; no direct writes for anyone but the service role.
do $$ declare t text; begin
 foreach t in array array['paperworld_luna_inspections_v1','paperworld_luna_checks_v1','paperworld_luna_derived_checks_v1',
  'paperworld_luna_findings_v1','paperworld_luna_finding_transitions_v1','paperworld_luna_cause_changes_v1',
  'paperworld_luna_snapshots_v1','paperworld_luna_watermarks_v1'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  execute format('drop policy if exists luna_owner_read on public.%I',t);
  execute format('create policy luna_owner_read on public.%I for select to authenticated using ((select auth.uid())=owner_id)',t);
 end loop;
end $$;
alter table public.paperworld_luna_ingest_gate_v1 enable row level security;
revoke all on public.paperworld_luna_ingest_gate_v1 from public,anon,authenticated;
grant all on public.paperworld_luna_ingest_gate_v1 to service_role;

-- ---------- rate limit (service role; called by the Edge Function before any GitHub request) ----------
-- At most one ingestion per owner every 60 seconds and 12 per hour.
create or replace function public.paperworld_luna_begin_ingest_v1(p_owner uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g record;
begin
 if p_owner is null or not exists(select 1 from auth.users u where u.id=p_owner) then raise exception 'luna_owner_unknown' using errcode='22023'; end if;
 insert into public.paperworld_luna_ingest_gate_v1(owner_id,last_started_at,window_started_at,calls_in_window)
 values(p_owner,'-infinity','-infinity',0) on conflict(owner_id) do nothing;
 select * into g from public.paperworld_luna_ingest_gate_v1 where owner_id=p_owner for update;
 if g.last_started_at>pg_catalog.now()-interval '60 seconds' then raise exception 'luna_rate_limited' using errcode='22023'; end if;
 if g.window_started_at>pg_catalog.now()-interval '1 hour' then
  if g.calls_in_window>=12 then raise exception 'luna_rate_limited' using errcode='22023'; end if;
  update public.paperworld_luna_ingest_gate_v1 set last_started_at=pg_catalog.now(),calls_in_window=calls_in_window+1 where owner_id=p_owner;
 else
  update public.paperworld_luna_ingest_gate_v1 set last_started_at=pg_catalog.now(),window_started_at=pg_catalog.now(),calls_in_window=1 where owner_id=p_owner;
 end if;
 -- the run attempts already stored (verified) in the last 8 days: the Edge Function skips them
 return pg_catalog.jsonb_build_object('state','allowed','known',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
   'workflow',k.workflow,'run_id',k.run_id,'run_attempt',k.run_attempt)),'[]'::jsonb)
  from (select i.workflow,i.run_id,i.run_attempt from public.paperworld_luna_inspections_v1 i
   where i.owner_id=p_owner and i.ingested_at>pg_catalog.now()-interval '8 days' order by i.ingested_at desc limit 200) k));
end $$;
revoke all on function public.paperworld_luna_begin_ingest_v1(uuid) from public,anon,authenticated;
grant execute on function public.paperworld_luna_begin_ingest_v1(uuid) to service_role;

-- ---------- retention (internal; called by ingestion only, never granted) ----------
-- The watermarks are NOT touched: deleting old reports can never bring back an older state.
create or replace function public.paperworld_luna_retain_v1(p_owner uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 delete from public.paperworld_luna_inspections_v1 where owner_id=p_owner and ingested_at<pg_catalog.now()-interval '120 days';
 -- newest first; a report is kept only while the running total stays inside BOTH budgets
 delete from public.paperworld_luna_inspections_v1 where id in(
  select x.id from(select i.id,pg_catalog.row_number() over w n,pg_catalog.sum(i.report_bytes) over w b
   from public.paperworld_luna_inspections_v1 i where i.owner_id=p_owner
   window w as (order by i.generated_at desc,i.ingested_at desc,i.id rows between unbounded preceding and current row)) x
  where x.n>1000 or x.b>50331648);
 delete from public.paperworld_luna_findings_v1 where owner_id=p_owner and status='resolved' and resolved_at<pg_catalog.now()-interval '365 days';
 delete from public.paperworld_luna_finding_transitions_v1 where owner_id=p_owner and created_at<pg_catalog.now()-interval '400 days';
 delete from public.paperworld_luna_cause_changes_v1 where owner_id=p_owner and created_at<pg_catalog.now()-interval '400 days';
 delete from public.paperworld_luna_snapshots_v1 where owner_id=p_owner and generated_at<pg_catalog.now()-interval '400 days';
end $$;
revoke all on function public.paperworld_luna_retain_v1(uuid) from public,anon,authenticated,service_role;

-- ---------- ingestion (service role only) ----------
create or replace function public.paperworld_luna_ingest_v1(p_owner uuid,p_meta jsonb,p_report jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 bad constant text:='22023';
 m_keys constant text[]:=array['artifact_bytes','artifact_created_at','artifact_digest_verified','artifact_id','artifact_sha256','event',
  'head_branch','head_sha','report_bytes','report_sha256','repository','run_attempt','run_id','run_started_at','run_updated_at','workflow'];
 m_text constant text[]:=array['artifact_created_at','artifact_sha256','event','head_branch','head_sha','report_sha256','repository',
  'run_started_at','run_updated_at','workflow'];
 m_int constant text[]:=array['artifact_bytes','artifact_id','report_bytes','run_attempt','run_id'];
 c_keys constant text[]:=array['area','evidence','id','reason','repo','state','status'];
 iso constant text:='^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$';
 k text; v_kind text; v_wf text; v_schema text; v_gen timestamptz; v_started timestamptz; v_updated timestamptz; v_art timestamptz;
 v_run bigint; v_attempt int; v_sha text; v_digest text; v_latest timestamptz; v_applied boolean; v_id uuid;
 v_existing record; v_fid uuid; c jsonb; r record; f record; v_cur record; v_new text; v_fp text; v_key text;
 v_status_map jsonb; v_id_re text; v_repos text[]; v_summary jsonb; v_untrusted jsonb:='{}'; v_coverage jsonb:='{}'; v_cov jsonb; v_blocked boolean;
 v_fc jsonb; v_prev record; v_hist text; v_base int; v_events int;
begin
 if p_owner is null then raise exception 'luna_owner_unknown' using errcode=bad; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paperworld-luna:'||p_owner::text,0));
 if not exists(select 1 from auth.users u where u.id=p_owner) then raise exception 'luna_owner_unknown' using errcode=bad; end if;

 -- 1. Provenance: exact keys, no nulls, exact types, then identity.
 if p_meta is null or pg_catalog.jsonb_typeof(p_meta) is distinct from 'object'
  or (select pg_catalog.array_agg(x order by x) from pg_catalog.jsonb_object_keys(p_meta) x) is distinct from m_keys then
  raise exception 'luna_meta_shape' using errcode=bad; end if;
 foreach k in array m_int loop
  -- CASE, not OR: the cast runs only after the type check
  if (case when pg_catalog.jsonb_typeof(p_meta->k) is distinct from 'number' then true
     else (p_meta->>k)::numeric<>pg_catalog.trunc((p_meta->>k)::numeric) or (p_meta->>k)::numeric<1 or (p_meta->>k)::numeric>9007199254740991 end) then
   raise exception 'luna_meta_numbers' using errcode=bad; end if;
 end loop;
 foreach k in array m_text loop
  if pg_catalog.jsonb_typeof(p_meta->k) is distinct from 'string' then raise exception 'luna_meta_type' using errcode=bad; end if;
 end loop;
 if pg_catalog.jsonb_typeof(p_meta->'artifact_digest_verified') is distinct from 'boolean' then raise exception 'luna_meta_type' using errcode=bad; end if;
 if p_meta->>'repository'<>'mr-tanq/paperworld' or p_meta->>'head_branch'<>'main'
  or p_meta->>'event' not in ('workflow_dispatch','schedule') then
  raise exception 'luna_meta_identity' using errcode=bad; end if;
 v_wf:=p_meta->>'workflow';
 if v_wf not in ('luna-data-health.yml','luna-app-inspector.yml') then raise exception 'luna_meta_workflow' using errcode=bad; end if;
 if (p_meta->>'run_attempt')::numeric>100 then raise exception 'luna_meta_numbers' using errcode=bad; end if;
 v_run:=(p_meta->>'run_id')::bigint; v_attempt:=(p_meta->>'run_attempt')::int; v_sha:=p_meta->>'head_sha'; v_digest:=p_meta->>'report_sha256';
 if (p_meta->>'artifact_bytes')::numeric not between 22 and 1048576 or (p_meta->>'report_bytes')::numeric not between 2 and 524288 then
  raise exception 'luna_meta_size' using errcode=bad; end if;
 if v_sha !~ '^[0-9a-f]{40}$' or v_digest !~ '^[0-9a-f]{64}$' or p_meta->>'artifact_sha256' !~ '^[0-9a-f]{64}$' then
  raise exception 'luna_meta_digest' using errcode=bad; end if;
 if p_meta->>'run_started_at' !~ iso or p_meta->>'run_updated_at' !~ iso or p_meta->>'artifact_created_at' !~ iso then
  raise exception 'luna_meta_time' using errcode=bad; end if;
 begin v_started:=(p_meta->>'run_started_at')::timestamptz; v_updated:=(p_meta->>'run_updated_at')::timestamptz; v_art:=(p_meta->>'artifact_created_at')::timestamptz;
 exception when others then raise exception 'luna_meta_time' using errcode=bad; end;
 if v_updated<v_started or v_updated>pg_catalog.now()+interval '5 minutes' then raise exception 'luna_meta_time' using errcode=bad; end if;
 -- The artifact was uploaded by THIS run attempt (2 minutes of clock tolerance).
 if v_art<v_started-interval '2 minutes' or v_art>v_updated+interval '2 minutes' then raise exception 'luna_artifact_outside_run' using errcode=bad; end if;

 -- 2. The report (the Edge Function already validated it with the full shared contract; this is
 --    the database's own fail-closed check of everything it stores or decides on).
 if p_report is null or pg_catalog.jsonb_typeof(p_report) is distinct from 'object' then raise exception 'luna_report_shape' using errcode=bad; end if;
 v_kind:=p_report->>'kind'; v_schema:=p_report->>'schema';
 if not ((v_kind='data_health' and v_wf='luna-data-health.yml' and v_schema='paperworld-listening-health-v2') or
         (v_kind='app_inspection' and v_wf='luna-app-inspector.yml' and v_schema='paperworld-listening-inspection-v1')) then
  raise exception 'luna_kind_workflow_mismatch' using errcode=bad; end if;
 if exists(select 1 from pg_catalog.jsonb_object_keys(p_report) x where x not in ('schema','kind','generatedAt','sources','summary','checks')
   and not (v_kind='data_health' and x='scheduleSource')) then raise exception 'luna_report_shape' using errcode=bad; end if;
 if pg_catalog.jsonb_typeof(p_report->'sources') is distinct from 'object' or pg_catalog.jsonb_typeof(p_report->'summary') is distinct from 'object'
  or pg_catalog.jsonb_typeof(p_report->'checks') is distinct from 'array' or pg_catalog.jsonb_typeof(p_report->'generatedAt') is distinct from 'string'
  or (p_report ? 'scheduleSource' and coalesce(p_report->>'scheduleSource','') not in ('checkouts','stored_inventory','none')) then
  raise exception 'luna_report_shape' using errcode=bad; end if;
 if p_report->>'generatedAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' then raise exception 'luna_report_time' using errcode=bad; end if;
 begin v_gen:=(p_report->>'generatedAt')::timestamptz; exception when others then raise exception 'luna_report_time' using errcode=bad; end;
 -- The report was produced by THIS run attempt, before its artifact was uploaded.
 if v_gen<v_started-interval '2 minutes' or v_gen>v_updated+interval '2 minutes' then raise exception 'luna_report_outside_run' using errcode=bad; end if;
 if v_gen>v_art+interval '2 minutes' then raise exception 'luna_report_after_artifact' using errcode=bad; end if;
 if v_gen>pg_catalog.now()+interval '5 minutes' then raise exception 'luna_report_in_future' using errcode=bad; end if;
 -- Artifacts live 7 days: anything older is not ingested.
 if v_gen<pg_catalog.now()-interval '8 days' then raise exception 'luna_report_expired' using errcode=bad; end if;
 if pg_catalog.jsonb_array_length(p_report->'checks')>400 then raise exception 'luna_report_checks' using errcode=bad; end if;
 if pg_catalog.octet_length((p_report->'sources')::text)>8192 then raise exception 'luna_report_sources' using errcode=bad; end if;
 if v_kind='data_health' then
  v_status_map:='{"ok":"ok","warning":"warning","fail":"fail","stale":"stale","unknown":"unknown"}';
  v_id_re:='^[a-z][a-z0-9_]{1,30}\.[a-z0-9_.]{2,80}$'; v_repos:=array['concerts','friends','*'];
 else
  v_status_map:='{"pass":"ok","fail":"fail","not_tested":"unknown","blocked":"unknown","inspector_error":"unknown"}';
  v_id_re:='^(inspect\.(concerts|friends)\.(mobile|desktop)\.(load|onboarding|settings|back|errors|images|network|coverage|view\.[a-z]{2,20})|deployment\.(concerts|friends))$';
  v_repos:=array['concerts','friends'];
  if exists(select 1 from pg_catalog.jsonb_each(p_report->'sources') s where s.key not in ('concerts','friends') or pg_catalog.jsonb_typeof(s.value)<>'object') then
   raise exception 'luna_report_sources' using errcode=bad; end if;
 end if;
 for c in select x from pg_catalog.jsonb_array_elements(p_report->'checks') x loop
  if pg_catalog.jsonb_typeof(c)<>'object' or (select pg_catalog.array_agg(x order by x) from pg_catalog.jsonb_object_keys(c) x) is distinct from c_keys
   or pg_catalog.jsonb_typeof(c->'id') is distinct from 'string' or pg_catalog.jsonb_typeof(c->'area') is distinct from 'string'
   or pg_catalog.jsonb_typeof(c->'repo') is distinct from 'string' or pg_catalog.jsonb_typeof(c->'status') is distinct from 'string'
   or pg_catalog.jsonb_typeof(c->'state') is distinct from 'string' or pg_catalog.jsonb_typeof(c->'reason') is distinct from 'string'
   or pg_catalog.jsonb_typeof(c->'evidence') is distinct from 'object'
   or c->>'id' !~ v_id_re or c->>'area' !~ '^[a-z][a-z_]{1,30}$' or not (c->>'repo' = any(v_repos))
   or (v_kind='app_inspection' and c->>'repo'<>pg_catalog.split_part(c->>'id','.',2))
   or v_status_map->>(c->>'status') is distinct from c->>'state' or c->>'reason' !~ '^[a-z][a-z0-9_]{0,60}$'
   or pg_catalog.octet_length((c->'evidence')::text)>4096 then
   raise exception 'luna_report_check' using errcode=bad; end if;
 end loop;
 if (select pg_catalog.count(distinct x->>'id') from pg_catalog.jsonb_array_elements(p_report->'checks') x)<>pg_catalog.jsonb_array_length(p_report->'checks') then
  raise exception 'luna_report_check_duplicate' using errcode=bad; end if;
 -- The summary must be exactly the kind's statuses, counted from the checks.
 select pg_catalog.jsonb_object_agg(s.key,(select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(p_report->'checks') x where x->>'status'=s.key))
  into v_summary from pg_catalog.jsonb_each_text(v_status_map) s;
 if p_report->'summary' is distinct from v_summary then raise exception 'luna_report_summary' using errcode=bad; end if;

 -- 3. Idempotency: the same run attempt, or the same report bytes, are stored once.
 select i.id,i.report_sha256 into v_existing from public.paperworld_luna_inspections_v1 i
  where i.owner_id=p_owner and i.workflow=v_wf and i.run_id=v_run and i.run_attempt=v_attempt;
 if found then
  if v_existing.report_sha256<>v_digest then raise exception 'luna_run_conflict' using errcode=bad; end if;
  return pg_catalog.jsonb_build_object('state','duplicate','inspection_id',v_existing.id);
 end if;
 select i.id into v_id from public.paperworld_luna_inspections_v1 i where i.owner_id=p_owner and i.report_sha256=v_digest;
 if found then return pg_catalog.jsonb_build_object('state','duplicate','inspection_id',v_id); end if;

 -- 4. Order: the kind's watermark (kept even when old reports are deleted) decides what is current.
 select w.generated_at into v_latest from public.paperworld_luna_watermarks_v1 w where w.owner_id=p_owner and w.kind=v_kind for update;
 v_applied:=v_latest is null or v_gen>v_latest;

 -- 5. App inspection trust, per viewport (app + viewport): which checks may move findings.
 if v_kind='app_inspection' then
  select coalesce(pg_catalog.jsonb_object_agg(s.scope,s.why) filter (where s.why is not null),'{}'::jsonb) into v_untrusted from (
   select sc.scope,case
    when coalesce(p_report->'sources'->pg_catalog.split_part(sc.scope,'.',1)->>'inspectedSha','') !~ '^[0-9a-f]{40}$' then 'version_unverified'
    when exists(select 1 from pg_catalog.jsonb_array_elements(p_report->'checks') x where x->>'id'='inspect.'||sc.scope||'.network' and x->>'status'='inspector_error') then 'policy_bypass_detected'
    when not exists(select 1 from pg_catalog.jsonb_array_elements(p_report->'checks') x where x->>'id'='inspect.'||sc.scope||'.network' and x->>'status' in ('pass','blocked')) then 'network_not_judged'
    when exists(select 1 from pg_catalog.jsonb_array_elements(p_report->'checks') x where pg_catalog.starts_with(x->>'id','inspect.'||sc.scope||'.') and x->>'status'='inspector_error') then 'inspector_error_in_viewport'
    end why
   from (select distinct pg_catalog.split_part(x->>'id','.',2)||'.'||pg_catalog.split_part(x->>'id','.',3) scope
         from pg_catalog.jsonb_array_elements(p_report->'checks') x where pg_catalog.starts_with(x->>'id','inspect.')) sc) s;
  -- what each viewport ACTUALLY tested: the ids of its checks with a real verdict (pass or fail)
  select coalesce(pg_catalog.jsonb_object_agg(t.scope,t.ids),'{}'::jsonb) into v_coverage from (
   select pg_catalog.split_part(x->>'id','.',2)||'.'||pg_catalog.split_part(x->>'id','.',3) scope,pg_catalog.jsonb_agg(x->>'id' order by x->>'id') ids
   from pg_catalog.jsonb_array_elements(p_report->'checks') x
   where pg_catalog.starts_with(x->>'id','inspect.') and x->>'status' in ('pass','fail') and x->>'id' !~ '\.coverage$'
   group by 1) t;
 end if;

 insert into public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,
  run_started_at,run_updated_at,artifact_id,artifact_created_at,artifact_bytes,artifact_sha256,artifact_digest_verified,
  report_bytes,report_sha256,generated_at,sources,summary,checks_count,applied,skip_reason,event)
 values(p_owner,v_kind,v_schema,v_wf,'mr-tanq/paperworld',v_run,v_attempt,v_sha,v_started,v_updated,(p_meta->>'artifact_id')::bigint,v_art,
  (p_meta->>'artifact_bytes')::int,p_meta->>'artifact_sha256',(p_meta->>'artifact_digest_verified')::boolean,
  (p_meta->>'report_bytes')::int,v_digest,v_gen,p_report->'sources',p_report->'summary',
  pg_catalog.jsonb_array_length(p_report->'checks'),v_applied,case when v_applied then null else 'older_than_current' end,p_meta->>'event')
 returning id into v_id;
 insert into public.paperworld_luna_checks_v1(inspection_id,owner_id,check_id,area,repo,status,state,reason,evidence,finding_use,finding_use_reason)
 select v_id,p_owner,y.id,y.area,y.repo,y.status,y.state,y.reason,y.evidence,case when y.why is null then 'open_or_resolve' else 'none' end,y.why
 from (select x->>'id' id,x->>'area' area,x->>'repo' repo,x->>'status' status,x->>'state' state,x->>'reason' reason,x->'evidence' evidence,
  case when not v_applied then 'older_than_current'
   when x->>'state'='unknown' then 'unknown_state'
   when pg_catalog.starts_with(x->>'id','inspect.') and v_untrusted ? (pg_catalog.split_part(x->>'id','.',2)||'.'||pg_catalog.split_part(x->>'id','.',3))
    then v_untrusted->>(pg_catalog.split_part(x->>'id','.',2)||'.'||pg_catalog.split_part(x->>'id','.',3))
   when x->>'state'='ok' and x->>'reason'='passed_on_recheck' then 'passed_on_recheck'
   -- a resolution needs the app's deployment fully verified in THIS report (deployed = latest main = inventory)
   when x->>'state'='ok' and pg_catalog.starts_with(x->>'id','inspect.') and not exists(select 1 from pg_catalog.jsonb_array_elements(p_report->'checks') d
    where d->>'id'='deployment.'||pg_catalog.split_part(x->>'id','.',2) and d->>'status'='pass') then 'deployment_unverified'
  end why
  from pg_catalog.jsonb_array_elements(p_report->'checks') x) y;
 if not v_applied then
  perform public.paperworld_luna_retain_v1(p_owner);
  return pg_catalog.jsonb_build_object('state','stored_not_applied','inspection_id',v_id,'reason','older_than_current');
 end if;
 insert into public.paperworld_luna_watermarks_v1(owner_id,kind,generated_at,run_id,run_attempt,inspection_id,updated_at)
 values(p_owner,v_kind,v_gen,v_run,v_attempt,v_id,pg_catalog.now())
 on conflict(owner_id,kind) do update set generated_at=excluded.generated_at,run_id=excluded.run_id,run_attempt=excluded.run_attempt,
  inspection_id=excluded.inspection_id,updated_at=excluded.updated_at;

 -- 6. Friends Edition coverage: a trusted snapshot (state ok/warning), linked to the previous one. During a
 --    drop the baseline stays at the level from BEFORE the drop, so 100 -> 70 -> 70 stays a drop until a
 --    real recovery (at least 80% of that baseline). A gap of more than 14 days restarts the comparison,
 --    unless a drop is still open.
 if v_kind='data_health' then
  select x into v_fc from pg_catalog.jsonb_array_elements(p_report->'checks') x where x->>'id'='friends.coverage' and x->>'state' in ('ok','warning');
  if v_fc is not null and pg_catalog.jsonb_typeof(v_fc->'evidence'->'events')='number' and pg_catalog.jsonb_typeof(v_fc->'evidence'->'countries')='number'
   and pg_catalog.jsonb_typeof(v_fc->'evidence'->'countriesWithoutEvents')='number' and pg_catalog.jsonb_typeof(v_fc->'evidence'->'auditPublished')='number' then
   if least((v_fc->'evidence'->>'events')::numeric,(v_fc->'evidence'->>'countries')::numeric,(v_fc->'evidence'->>'countriesWithoutEvents')::numeric,
    (v_fc->'evidence'->>'auditPublished')::numeric)<0 or greatest((v_fc->'evidence'->>'events')::numeric,(v_fc->'evidence'->>'countries')::numeric,
    (v_fc->'evidence'->>'countriesWithoutEvents')::numeric,(v_fc->'evidence'->>'auditPublished')::numeric)>1000000000 then
    raise exception 'luna_report_check' using errcode=bad; end if;
   v_events:=(v_fc->'evidence'->>'events')::int;
   select s.id,s.events,s.baseline_events,s.history,s.generated_at into v_prev from public.paperworld_luna_snapshots_v1 s
    where s.owner_id=p_owner and s.subject='friends_coverage' and s.generated_at<v_gen order by s.generated_at desc limit 1;
   if v_prev.id is null then v_hist:='not_tested'; v_base:=v_events;
   elsif v_prev.history='dropped' then
    if v_events<0.8*v_prev.baseline_events then v_hist:='dropped'; v_base:=v_prev.baseline_events; else v_hist:='recovered'; v_base:=v_events; end if;
   elsif v_prev.generated_at<v_gen-interval '14 days' then v_hist:='not_tested'; v_base:=v_events;
   elsif v_events<0.8*v_prev.events then v_hist:='dropped'; v_base:=v_prev.events;
   else v_hist:='stable'; v_base:=v_events; end if;
   insert into public.paperworld_luna_snapshots_v1(owner_id,subject,inspection_id,generated_at,events,countries,countries_without_events,audit_published,
    baseline_events,previous_id,history)
   values(p_owner,'friends_coverage',v_id,v_gen,v_events,(v_fc->'evidence'->>'countries')::int,
    (v_fc->'evidence'->>'countriesWithoutEvents')::int,(v_fc->'evidence'->>'auditPublished')::int,v_base,v_prev.id,v_hist);
   if v_hist<>'not_tested' then
    insert into public.paperworld_luna_derived_checks_v1(inspection_id,owner_id,check_id,area,repo,state,reason,evidence,derived_from)
    values(v_id,p_owner,'friends.coverage_history','friends','friends',case v_hist when 'dropped' then 'warning' else 'ok' end,
     'coverage_'||v_hist,pg_catalog.jsonb_build_object('events',v_events,'baselineEvents',case when v_hist='dropped' then v_base else coalesce(v_prev.baseline_events,v_prev.events) end,
      'previousEvents',v_prev.events),'friends_coverage_snapshots');
   end if;
  end if;
  update public.paperworld_luna_inspections_v1 set derived_summary=(select coalesce(pg_catalog.jsonb_object_agg(d.state,d.n),'{}'::jsonb)
   from (select dc.state,pg_catalog.count(*) n from public.paperworld_luna_derived_checks_v1 dc where dc.inspection_id=v_id group by dc.state) d) where id=v_id;
 end if;

 -- 7. Findings, from the trusted artifact checks and the derived checks.
 for r in
  select x.check_id,x.area,x.repo,x.state,x.reason,false derived from public.paperworld_luna_checks_v1 x where x.inspection_id=v_id and x.finding_use='open_or_resolve'
  union all
  select d.check_id,d.area,d.repo,d.state,d.reason,true from public.paperworld_luna_derived_checks_v1 d where d.inspection_id=v_id
 loop
  v_key:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_kind||'|'||r.check_id,'UTF8')),'hex');
  v_cov:=case when v_kind='app_inspection' and pg_catalog.starts_with(r.check_id,'inspect.')
   then coalesce(v_coverage->(pg_catalog.split_part(r.check_id,'.',2)||'.'||pg_catalog.split_part(r.check_id,'.',3)),'[]'::jsonb) end;
  if r.state in ('fail','warning','stale') then
   v_fp:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_kind||'|'||r.check_id||'|'||r.reason,'UTF8')),'hex');
   -- another cause was the current one: it stays as it is (not proven fixed), but is no longer current
   select * into v_cur from public.paperworld_luna_findings_v1 x where x.owner_id=p_owner and x.check_key=v_key and x.is_current_cause and x.fingerprint<>v_fp for update;
   if found then update public.paperworld_luna_findings_v1 set is_current_cause=false,updated_at=pg_catalog.now() where id=v_cur.id; end if;
   select * into f from public.paperworld_luna_findings_v1 x where x.owner_id=p_owner and x.fingerprint=v_fp for update;
   if not found then
    insert into public.paperworld_luna_findings_v1(owner_id,kind,check_id,check_key,fingerprint,area,repo,status,state,reason,is_current_cause,coverage,
     first_seen_at,last_seen_at,last_evaluated_at,last_inspection_id)
    values(p_owner,v_kind,r.check_id,v_key,v_fp,r.area,r.repo,'open',r.state,r.reason,true,v_cov,v_gen,v_gen,v_gen,v_id) returning id into v_fid;
    insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
    values(v_fid,p_owner,null,'open','ingest',r.reason,v_id,v_gen);
   else
    v_fid:=f.id;
    if f.last_evaluated_at<v_gen then
     v_new:=case when f.status='resolved' then 'regressed' else f.status end;
     update public.paperworld_luna_findings_v1 set status=v_new,state=r.state,is_current_cause=true,coverage=v_cov,occurrences=occurrences+1,
      last_seen_at=v_gen,last_evaluated_at=v_gen,resolved_at=null,last_inspection_id=v_id,updated_at=pg_catalog.now() where id=f.id;
     if v_new<>f.status then
      insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
      values(f.id,p_owner,f.status,v_new,'ingest',r.reason,v_id,v_gen);
     end if;
    end if;
   end if;
   if v_cur.id is not null then
    insert into public.paperworld_luna_cause_changes_v1(owner_id,kind,check_id,from_finding_id,to_finding_id,from_reason,to_reason,inspection_id,observed_at)
    values(p_owner,v_kind,r.check_id,v_cur.id,v_fid,v_cur.reason,r.reason,v_id,v_gen);
   end if;
   v_cur:=null;
  elsif r.state='ok' then
   -- a trusted pass resolves every open cause of this check, but only when it tested at least the same checks
   v_blocked:=false;
   for f in select * from public.paperworld_luna_findings_v1 x where x.owner_id=p_owner and x.check_key=v_key and x.status<>'resolved'
     and x.last_evaluated_at<v_gen for update loop
    if v_cov is not null and f.coverage is not null and not (v_cov @> f.coverage) then
     v_blocked:=true; continue;
    end if;
    update public.paperworld_luna_findings_v1 set status='resolved',is_current_cause=false,resolved_at=v_gen,last_evaluated_at=v_gen,
     last_inspection_id=v_id,updated_at=pg_catalog.now() where id=f.id;
    insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
    values(f.id,p_owner,f.status,'resolved','ingest',r.reason,v_id,v_gen);
   end loop;
   if v_blocked and not r.derived then
    update public.paperworld_luna_checks_v1 set finding_use='none',finding_use_reason='partial_coverage' where inspection_id=v_id and check_id=r.check_id;
   end if;
  end if;
 end loop;
 -- 8. Retention (free plan): bounded storage, run inside ingestion (no cron).
 perform public.paperworld_luna_retain_v1(p_owner);
 return pg_catalog.jsonb_build_object('state','applied','inspection_id',v_id);
end $$;
revoke all on function public.paperworld_luna_ingest_v1(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_luna_ingest_v1(uuid,jsonb,jsonb) to service_role;

-- ---------- the owner's own triage (acknowledged / in_progress only) ----------
-- Resolved and regressed come ONLY from verified reports; the owner cannot close a finding by hand.
create or replace function public.paperworld_luna_set_finding_status_v1(p_finding uuid,p_status text)
returns text language plpgsql security definer set search_path='' as $$
declare f record; v_owner uuid:=auth.uid();
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 if p_status is null or p_status not in ('acknowledged','in_progress') then raise exception 'luna_status_not_allowed' using errcode='22023'; end if;
 select * into f from public.paperworld_luna_findings_v1 x where x.id=p_finding and x.owner_id=v_owner for update;
 if not found then raise exception 'luna_finding_not_found' using errcode='42501'; end if;
 if f.status='resolved' then raise exception 'luna_finding_resolved' using errcode='22023'; end if;
 if f.status=p_status then return f.status; end if;
 update public.paperworld_luna_findings_v1 set status=p_status,updated_at=pg_catalog.now() where id=f.id;
 insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
 values(f.id,v_owner,f.status,p_status,'owner','owner_triage',null,pg_catalog.now());
 return p_status;
end $$;
revoke all on function public.paperworld_luna_set_finding_status_v1(uuid,text) from public,anon;
grant execute on function public.paperworld_luna_set_finding_status_v1(uuid,text) to authenticated;
commit;
