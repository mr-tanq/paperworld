-- Luna 2.0, L4 — Storage & History for Luna's verified reports (data health, app inspection).
-- ADDITIVE ONLY: new tables and functions; nothing existing is altered or dropped.
-- No cron, no notification, no Developer assignment, no AI.
--
-- What is stored (counts and codes only, exactly as the reports carry them):
--   inspections   one row per ingested report (a verified artifact of an approved workflow run)
--   checks        the report's checks (id, area, repo, status, state, reason, small evidence)
--   findings      one row per problem identity (fingerprint = kind + check id), with a state:
--                 open -> acknowledged -> in_progress -> resolved -> regressed
--   transitions   every state change of a finding (cause: ingest or owner)
--   snapshots     trusted Friends Edition coverage snapshots, each linked to the previous one
--
-- Rules (enforced HERE, not only in the Edge Function):
--   * only the service role can ingest (paperworld_luna_ingest_v1); the owner only reads, and may
--     move a finding to acknowledged / in_progress (paperworld_luna_set_finding_status_v1);
--   * ingestion is idempotent (same run + attempt, or the same artifact digest = no change);
--   * a problem (state fail / warning / stale) opens a finding, or reopens a resolved one as
--     `regressed`; ONLY a verified healthy result (state ok) resolves it; unknown states
--     (L2 unknown, L3 not_tested / blocked / inspector_error) never close anything;
--   * a report older than the newest applied report of its kind is kept as history but never
--     changes current state; per finding, an older observation never overrides a newer one;
--   * retention fits the free plan (500 MB database): reports and checks 120 days, at most 1000
--     reports AND at most 48 MiB of report bytes per owner (newest kept); resolved findings 365
--     days after resolution; transitions and snapshots 400 days. Runs at every ingestion, no cron.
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
 artifact_bytes int not null check(artifact_bytes between 1 and 1048576),
 report_bytes int not null check(report_bytes between 2 and 524288),
 report_sha256 text not null check(report_sha256 ~ '^[0-9a-f]{64}$'),
 generated_at timestamptz not null,
 sources jsonb not null check(jsonb_typeof(sources)='object' and octet_length(sources::text)<=8192),
 summary jsonb not null check(jsonb_typeof(summary)='object' and octet_length(summary::text)<=1024),
 checks_count int not null check(checks_count between 0 and 400),
 applied boolean not null,
 skip_reason text check(skip_reason in ('older_than_current')),
 ingested_at timestamptz not null default now(),
 check((applied and skip_reason is null) or (not applied and skip_reason is not null)),
 check((kind='data_health' and workflow='luna-data-health.yml' and schema_name='paperworld-listening-health-v2') or
       (kind='app_inspection' and workflow='luna-app-inspector.yml' and schema_name='paperworld-listening-inspection-v1')),
 check(run_updated_at>=run_started_at),
 unique(owner_id,workflow,run_id,run_attempt),
 unique(owner_id,report_sha256)
);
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
 primary key(inspection_id,check_id)
);
create index if not exists paperworld_luna_checks_v1_owner on public.paperworld_luna_checks_v1(owner_id,check_id);

create table if not exists public.paperworld_luna_findings_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('data_health','app_inspection')),
 check_id text not null check(check_id ~ '^[a-z][a-z0-9_.]{2,100}$'),
 fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
 area text not null check(area ~ '^[a-z][a-z_]{1,30}$'),
 repo text not null check(repo in ('concerts','friends','*')),
 status text not null check(status in ('open','acknowledged','in_progress','resolved','regressed')),
 state text not null check(state in ('fail','warning','stale')),
 reason text not null check(reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 occurrences int not null default 1 check(occurrences>=1),
 first_seen_at timestamptz not null,
 last_seen_at timestamptz not null,
 last_evaluated_at timestamptz not null,
 resolved_at timestamptz,
 last_inspection_id uuid references public.paperworld_luna_inspections_v1(id) on delete set null,
 updated_at timestamptz not null default now(),
 check((status='resolved')=(resolved_at is not null)),
 check(last_seen_at>=first_seen_at and last_evaluated_at>=last_seen_at),
 unique(owner_id,fingerprint)
);
create index if not exists paperworld_luna_findings_v1_status on public.paperworld_luna_findings_v1(owner_id,status);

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
 previous_id uuid references public.paperworld_luna_snapshots_v1(id) on delete set null,
 history text not null check(history in ('not_tested','stable','dropped')),
 created_at timestamptz not null default now()
);
create index if not exists paperworld_luna_snapshots_v1_latest on public.paperworld_luna_snapshots_v1(owner_id,subject,generated_at desc);
-- Owner-only access: read your own rows; no direct writes for anyone but the service role.
do $$ declare t text; begin
 foreach t in array array['paperworld_luna_inspections_v1','paperworld_luna_checks_v1','paperworld_luna_findings_v1',
  'paperworld_luna_finding_transitions_v1','paperworld_luna_snapshots_v1'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  execute format('drop policy if exists luna_owner_read on public.%I',t);
  execute format('create policy luna_owner_read on public.%I for select to authenticated using ((select auth.uid())=owner_id)',t);
 end loop;
end $$;

-- ---------- ingestion (service role only) ----------
-- ---------- retention (internal; called by ingestion only, never granted) ----------
create or replace function public.paperworld_luna_retain_v1(p_owner uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 delete from public.paperworld_luna_inspections_v1 where owner_id=p_owner and ingested_at<now()-interval '120 days';
 -- newest first; a report is kept only while the running total stays inside BOTH budgets
 delete from public.paperworld_luna_inspections_v1 where id in(
  select id from(select id,row_number() over w n,sum(report_bytes) over w b
   from public.paperworld_luna_inspections_v1 where owner_id=p_owner
   window w as (order by generated_at desc,ingested_at desc,id rows between unbounded preceding and current row)) x
  where n>1000 or b>50331648);
 delete from public.paperworld_luna_findings_v1 where owner_id=p_owner and status='resolved' and resolved_at<now()-interval '365 days';
 delete from public.paperworld_luna_finding_transitions_v1 where owner_id=p_owner and created_at<now()-interval '400 days';
 delete from public.paperworld_luna_snapshots_v1 where owner_id=p_owner and generated_at<now()-interval '400 days';
end $$;
revoke all on function public.paperworld_luna_retain_v1(uuid) from public,anon,authenticated,service_role;

create or replace function public.paperworld_luna_ingest_v1(p_owner uuid,p_meta jsonb,p_report jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v_kind text; v_wf text; v_schema text; v_gen timestamptz; v_started timestamptz; v_updated timestamptz;
 v_run bigint; v_attempt int; v_sha text; v_digest text; v_latest timestamptz; v_applied boolean; v_id uuid;
 v_existing record; v_fid uuid; c jsonb; v_state text; v_status text; v_fp text; f record; v_new text; v_n int;
 v_cov jsonb; v_prev record; v_hist text; v_snap uuid;
 v_status_map jsonb;
 c_keys constant text[]:=array['area','evidence','id','reason','repo','state','status'];
 m_keys constant text[]:=array['artifact_bytes','artifact_id','event','head_branch','head_sha','report_bytes','report_sha256',
  'repository','run_attempt','run_id','run_started_at','run_updated_at','workflow'];
 bad constant text:='22023';
begin
 perform pg_advisory_xact_lock(hashtextextended('paperworld-luna:'||coalesce(p_owner::text,''),0));
 if p_owner is null or not exists(select 1 from auth.users where id=p_owner) then raise exception 'luna_owner_unknown' using errcode=bad; end if;
 -- 1. Where the report came from: an approved workflow, on main, dispatched manually, in this repository.
 if jsonb_typeof(p_meta) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(p_meta) k)<>m_keys then
  raise exception 'luna_meta_shape' using errcode=bad; end if;
 if p_meta->>'repository'<>'mr-tanq/paperworld' or p_meta->>'head_branch'<>'main' or p_meta->>'event'<>'workflow_dispatch' then
  raise exception 'luna_meta_identity' using errcode=bad; end if;
 v_wf:=p_meta->>'workflow';
 if v_wf not in ('luna-data-health.yml','luna-app-inspector.yml') then raise exception 'luna_meta_workflow' using errcode=bad; end if;
 if jsonb_typeof(p_meta->'run_id')<>'number' or jsonb_typeof(p_meta->'run_attempt')<>'number' or jsonb_typeof(p_meta->'artifact_id')<>'number'
  or jsonb_typeof(p_meta->'artifact_bytes')<>'number' or jsonb_typeof(p_meta->'report_bytes')<>'number' then raise exception 'luna_meta_numbers' using errcode=bad; end if;
 v_run:=(p_meta->>'run_id')::bigint; v_attempt:=(p_meta->>'run_attempt')::int; v_sha:=p_meta->>'head_sha'; v_digest:=p_meta->>'report_sha256';
 if v_sha !~ '^[0-9a-f]{40}$' or v_digest !~ '^[0-9a-f]{64}$' then raise exception 'luna_meta_digest' using errcode=bad; end if;
 begin v_started:=(p_meta->>'run_started_at')::timestamptz; v_updated:=(p_meta->>'run_updated_at')::timestamptz;
 exception when others then raise exception 'luna_meta_time' using errcode=bad; end;
 if v_updated<v_started or v_updated>now()+interval '5 minutes' then raise exception 'luna_meta_time' using errcode=bad; end if;
 -- 2. The report itself (the Edge Function already validated it with the full shared contract;
 --    this is the database's own fail-closed check of what it stores).
 if jsonb_typeof(p_report) is distinct from 'object' then raise exception 'luna_report_shape' using errcode=bad; end if;
 v_kind:=p_report->>'kind'; v_schema:=p_report->>'schema';
 if not ((v_kind='data_health' and v_wf='luna-data-health.yml' and v_schema='paperworld-listening-health-v2') or
         (v_kind='app_inspection' and v_wf='luna-app-inspector.yml' and v_schema='paperworld-listening-inspection-v1')) then
  raise exception 'luna_kind_workflow_mismatch' using errcode=bad; end if;
 if coalesce(p_report->>'generatedAt','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' then raise exception 'luna_report_time' using errcode=bad; end if;
 v_gen:=(p_report->>'generatedAt')::timestamptz;
 -- The report was produced by THIS run: inside its run window (2 minutes of clock tolerance).
 if v_gen<v_started-interval '2 minutes' or v_gen>v_updated+interval '2 minutes' then raise exception 'luna_report_outside_run' using errcode=bad; end if;
 if v_gen>now()+interval '5 minutes' then raise exception 'luna_report_in_future' using errcode=bad; end if;
 -- Artifacts live 7 days: anything older is not ingested.
 if v_gen<now()-interval '8 days' then raise exception 'luna_report_expired' using errcode=bad; end if;
 if jsonb_typeof(p_report->'checks')<>'array' or jsonb_array_length(p_report->'checks')>400 then raise exception 'luna_report_checks' using errcode=bad; end if;
 v_status_map:=case v_kind when 'data_health' then '{"ok":"ok","warning":"warning","fail":"fail","stale":"stale","unknown":"unknown"}'::jsonb
  else '{"pass":"ok","fail":"fail","not_tested":"unknown","blocked":"unknown","inspector_error":"unknown"}'::jsonb end;
 for c in select * from jsonb_array_elements(p_report->'checks') loop
  if jsonb_typeof(c)<>'object' or (select array_agg(k order by k) from jsonb_object_keys(c) k)<>c_keys
   or v_status_map->>(c->>'status') is distinct from c->>'state' or jsonb_typeof(c->'evidence')<>'object' then
   raise exception 'luna_report_check' using errcode=bad; end if;
 end loop;
 -- 3. Idempotency: the same run attempt, or the same report bytes, are stored once.
 select id,report_sha256 into v_existing from public.paperworld_luna_inspections_v1
  where owner_id=p_owner and workflow=v_wf and run_id=v_run and run_attempt=v_attempt;
 if found then
  if v_existing.report_sha256<>v_digest then raise exception 'luna_run_conflict' using errcode=bad; end if;
  return jsonb_build_object('state','duplicate','inspection_id',v_existing.id);
 end if;
 select id into v_id from public.paperworld_luna_inspections_v1 where owner_id=p_owner and report_sha256=v_digest;
 if found then return jsonb_build_object('state','duplicate','inspection_id',v_id); end if;
 -- 4. An older report than the current state is history only.
 select max(generated_at) into v_latest from public.paperworld_luna_inspections_v1 where owner_id=p_owner and kind=v_kind and applied;
 v_applied:=v_latest is null or v_gen>v_latest;
 insert into public.paperworld_luna_inspections_v1(owner_id,kind,schema_name,workflow,repository,run_id,run_attempt,head_sha,
  run_started_at,run_updated_at,artifact_id,artifact_bytes,report_bytes,report_sha256,generated_at,sources,summary,checks_count,applied,skip_reason)
 values(p_owner,v_kind,v_schema,v_wf,'mr-tanq/paperworld',v_run,v_attempt,v_sha,v_started,v_updated,(p_meta->>'artifact_id')::bigint,
  (p_meta->>'artifact_bytes')::int,(p_meta->>'report_bytes')::int,v_digest,v_gen,coalesce(p_report->'sources','{}'::jsonb),p_report->'summary',
  jsonb_array_length(p_report->'checks'),v_applied,case when v_applied then null else 'older_than_current' end)
 returning id into v_id;
 insert into public.paperworld_luna_checks_v1(inspection_id,owner_id,check_id,area,repo,status,state,reason,evidence)
 select v_id,p_owner,x->>'id',x->>'area',x->>'repo',x->>'status',x->>'state',x->>'reason',x->'evidence'
 from jsonb_array_elements(p_report->'checks') x;
 if not v_applied then
  perform public.paperworld_luna_retain_v1(p_owner);
  return jsonb_build_object('state','stored_not_applied','inspection_id',v_id,'reason','older_than_current');
 end if;
 -- 5. Friends Edition coverage: a trusted snapshot (applied, verified, state ok/warning), linked to
 --    the previous trusted one (at most 14 days older); the history verdict becomes a check.
 if v_kind='data_health' then
  select x into v_cov from jsonb_array_elements(p_report->'checks') x where x->>'id'='friends.coverage' and x->>'state' in ('ok','warning');
  if v_cov is not null and jsonb_typeof(v_cov->'evidence'->'events')='number' and jsonb_typeof(v_cov->'evidence'->'countries')='number'
   and jsonb_typeof(v_cov->'evidence'->'countriesWithoutEvents')='number' and jsonb_typeof(v_cov->'evidence'->'auditPublished')='number' then
   select id,events into v_prev from public.paperworld_luna_snapshots_v1
    where owner_id=p_owner and subject='friends_coverage' and generated_at<v_gen and generated_at>=v_gen-interval '14 days'
    order by generated_at desc limit 1;
   v_hist:=case when v_prev.id is null then 'not_tested' when (v_cov->'evidence'->>'events')::int<0.8*v_prev.events then 'dropped' else 'stable' end;
   insert into public.paperworld_luna_snapshots_v1(owner_id,subject,inspection_id,generated_at,events,countries,countries_without_events,audit_published,previous_id,history)
   values(p_owner,'friends_coverage',v_id,v_gen,(v_cov->'evidence'->>'events')::int,(v_cov->'evidence'->>'countries')::int,
    (v_cov->'evidence'->>'countriesWithoutEvents')::int,(v_cov->'evidence'->>'auditPublished')::int,v_prev.id,v_hist) returning id into v_snap;
   if v_hist<>'not_tested' then
    insert into public.paperworld_luna_checks_v1(inspection_id,owner_id,check_id,area,repo,status,state,reason,evidence)
    values(v_id,p_owner,'friends.coverage_history','friends','friends',case v_hist when 'dropped' then 'warning' else 'ok' end,
     case v_hist when 'dropped' then 'warning' else 'ok' end,case v_hist when 'dropped' then 'coverage_dropped' else 'coverage_stable' end,
     jsonb_build_object('events',(v_cov->'evidence'->>'events')::int,'previousEvents',v_prev.events));
   end if;
  end if;
 end if;
 -- 6. Findings: problems open or regress; only a verified healthy result resolves; unknown never closes.
 for c in select jsonb_build_object('id',check_id,'area',area,'repo',repo,'state',state,'reason',reason) from public.paperworld_luna_checks_v1 where inspection_id=v_id loop
  v_state:=c->>'state';
  continue when v_state='unknown';
  v_fp:=encode(sha256(convert_to(v_kind||'|'||(c->>'id'),'UTF8')),'hex');
  select * into f from public.paperworld_luna_findings_v1 where owner_id=p_owner and fingerprint=v_fp for update;
  if v_state in ('fail','warning','stale') then
   if not found then
    insert into public.paperworld_luna_findings_v1(owner_id,kind,check_id,fingerprint,area,repo,status,state,reason,first_seen_at,last_seen_at,last_evaluated_at,last_inspection_id)
    values(p_owner,v_kind,c->>'id',v_fp,c->>'area',c->>'repo','open',v_state,c->>'reason',v_gen,v_gen,v_gen,v_id) returning id into v_fid;
    insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
    values(v_fid,p_owner,null,'open','ingest',c->>'reason',v_id,v_gen);
   elsif f.last_evaluated_at<v_gen then
    v_new:=case when f.status='resolved' then 'regressed' else f.status end;
    update public.paperworld_luna_findings_v1 set status=v_new,state=v_state,reason=c->>'reason',occurrences=occurrences+1,last_seen_at=v_gen,
     last_evaluated_at=v_gen,resolved_at=null,last_inspection_id=v_id,updated_at=now() where id=f.id;
    if v_new<>f.status then
     insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
     values(f.id,p_owner,f.status,v_new,'ingest',c->>'reason',v_id,v_gen);
    end if;
   end if;
  elsif v_state='ok' and found and f.last_evaluated_at<v_gen then
   if f.status<>'resolved' then
    update public.paperworld_luna_findings_v1 set status='resolved',resolved_at=v_gen,last_evaluated_at=v_gen,last_inspection_id=v_id,updated_at=now() where id=f.id;
    insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
    values(f.id,p_owner,f.status,'resolved','ingest',c->>'reason',v_id,v_gen);
   else
    update public.paperworld_luna_findings_v1 set last_evaluated_at=v_gen,updated_at=now() where id=f.id;
   end if;
  end if;
 end loop;
 -- 7. Retention (free plan): bounded storage, run inside ingestion (no cron).
 perform public.paperworld_luna_retain_v1(p_owner);
 return jsonb_build_object('state','applied','inspection_id',v_id);
end $$;
revoke all on function public.paperworld_luna_ingest_v1(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_luna_ingest_v1(uuid,jsonb,jsonb) to service_role;

-- ---------- the owner's own triage (acknowledged / in_progress only) ----------
-- Resolved and regressed come ONLY from verified reports; the owner cannot close a finding by hand.
create or replace function public.paperworld_luna_set_finding_status_v1(p_finding uuid,p_status text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare f record; v_owner uuid:=auth.uid();
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 if p_status not in ('acknowledged','in_progress') then raise exception 'luna_status_not_allowed' using errcode='22023'; end if;
 select * into f from public.paperworld_luna_findings_v1 where id=p_finding and owner_id=v_owner for update;
 if not found then raise exception 'luna_finding_not_found' using errcode='42501'; end if;
 if f.status='resolved' then raise exception 'luna_finding_resolved' using errcode='22023'; end if;
 if f.status=p_status then return f.status; end if;
 update public.paperworld_luna_findings_v1 set status=p_status,updated_at=now() where id=f.id;
 insert into public.paperworld_luna_finding_transitions_v1(finding_id,owner_id,from_status,to_status,cause,reason,inspection_id,observed_at)
 values(f.id,v_owner,f.status,p_status,'owner','owner_triage',null,now());
 return p_status;
end $$;
revoke all on function public.paperworld_luna_set_finding_status_v1(uuid,text) from public,anon;
grant execute on function public.paperworld_luna_set_finding_status_v1(uuid,text) to authenticated;
commit;
