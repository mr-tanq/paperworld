-- L18. Apply after skill ledger v10 and Luna L6.1. No schedules or policy rows are activated.
begin;

create table if not exists public.paperworld_luna_diagnostic_requests_v1(
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check (kind in ('data_health','app_inspection')),
 requested_at timestamptz not null,
 primary key(owner_id,kind)
);
alter table public.paperworld_luna_diagnostic_requests_v1 enable row level security;
revoke all on public.paperworld_luna_diagnostic_requests_v1 from public,anon,authenticated;

create or replace function public.paperworld_luna_diagnostic_report_v1(p_owner uuid,p_kind text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('kind',i.kind,'runId',i.run_id,'attempt',i.run_attempt,
   'generatedAt',i.generated_at,'summary',i.summary,'derivedSummary',i.derived_summary,
   'checks',coalesce((select jsonb_agg(to_jsonb(c)) from (
    select check_id,repo,state,reason from public.paperworld_luna_checks_v1
    where owner_id=p_owner and inspection_id=i.id
    order by case state when 'fail' then 0 when 'warning' then 1 else 2 end,check_id limit 20
   ) c),'[]'::jsonb))
 from public.paperworld_luna_inspections_v1 i
 where i.owner_id=p_owner and i.kind=p_kind and i.applied and i.artifact_digest_verified
 and i.generated_at>now()-interval '48 hours' and i.generated_at<=now()+interval '5 minutes'
 order by i.generated_at desc limit 1
$$;
revoke all on function public.paperworld_luna_diagnostic_report_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.paperworld_luna_diagnostic_report_v1(uuid,text) to service_role;

-- Serialize on the existing pipeline control row. A failed or uncertain send
-- consumes the slot as well, so callers cannot repeat a possible dispatch.
create or replace function public.paperworld_luna_diagnostic_claim_v1(p_owner uuid,p_kind text)
returns text language plpgsql security definer set search_path='' as $$
declare settings record;
begin
 if p_owner is null or p_kind is null or p_kind not in ('data_health','app_inspection') then return 'unavailable'; end if;
 select * into settings from public.paperworld_luna_pipeline_settings_v1 where owner_id=p_owner for update;
 if not found or settings.mode<>'on' or settings.killed then return 'unavailable'; end if;
 if public.paperworld_luna_diagnostic_report_v1(p_owner,p_kind) is not null then return 'verified'; end if;
 insert into public.paperworld_luna_diagnostic_requests_v1 as requests(owner_id,kind,requested_at)
 values(p_owner,p_kind,now())
 on conflict(owner_id,kind) do update set requested_at=excluded.requested_at
 where requests.requested_at<=now()-interval '24 hours';
 if found then return 'claimed'; end if;
 return 'pending';
end $$;
revoke all on function public.paperworld_luna_diagnostic_claim_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.paperworld_luna_diagnostic_claim_v1(uuid,text) to service_role;
-- Reconcile only the owner's pending L18 missions with applied L4 evidence.
-- Keep partial evidence visible until every requested kind has verified evidence.
create or replace function public.paperworld_luna_reconcile_diagnostics_v1(p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m record; k text; evidence jsonb; reports jsonb; pending text[]:='{}'; missing text[]; next_state text;
begin
 for m in select id,created_at,report from public.paperworld_autonomous_missions_v5
  where owner_id=p_owner and project_id='listening' and engine is null and status='verifying'
   and policy->>'executionMode'='read_only' and report->>'kind'='diagnostics'
   and report->'kinds' in ('["data_health"]','["app_inspection"]','["data_health","app_inspection"]')
  order by created_at,id limit 100 for update
 loop
  reports:='{}'; missing:='{}';
  for k in select jsonb_array_elements_text(m.report->'kinds') loop
   evidence:=public.paperworld_luna_diagnostic_report_v1(p_owner,k);
   if evidence is null then missing:=array_append(missing,k);
   else reports:=reports||jsonb_build_object(k,evidence); end if;
  end loop;
  next_state:=case when cardinality(missing)=0 then 'completed'
   when m.created_at<=now()-interval '36 hours' then 'failed' else 'verifying' end;
  if next_state='verifying' then pending:=pending||missing; end if;
  update public.paperworld_autonomous_missions_v5 set status=next_state,updated_at=now(),
   report=jsonb_build_object('kind','diagnostics','kinds',m.report->'kinds','evidence',reports,
    'verified',next_state='completed','diagnosticState',
    case next_state when 'completed' then 'verified' when 'failed' then 'expired' else 'pending' end)
   where id=m.id and (status is distinct from next_state or report->'evidence' is distinct from reports);
 end loop;
 return to_jsonb(array(select distinct unnest(pending) order by 1));
end $$;
revoke all on function public.paperworld_luna_reconcile_diagnostics_v1(uuid) from public,anon,authenticated;
grant execute on function public.paperworld_luna_reconcile_diagnostics_v1(uuid) to service_role;

-- L4 checks and summaries must exist before a pending mission claims the packet.
-- A deferred trigger sees the report and its checks from the same ingestion transaction.
create or replace function public.paperworld_luna_reconcile_on_ingest_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform public.paperworld_luna_reconcile_diagnostics_v1(new.owner_id);
 return null;
end $$;
revoke all on function public.paperworld_luna_reconcile_on_ingest_v1() from public,anon,authenticated;
drop trigger if exists paperworld_luna_reconcile_on_ingest_v1 on public.paperworld_luna_inspections_v1;
create constraint trigger paperworld_luna_reconcile_on_ingest_v1
 after insert on public.paperworld_luna_inspections_v1 deferrable initially deferred
 for each row when (new.applied and new.artifact_digest_verified)
 execute function public.paperworld_luna_reconcile_on_ingest_v1();

create or replace function public.paperworld_luna_block_read_only_task_v1()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.policy->>'executionMode'='read_only' and new.engine is not null then
  raise exception 'luna_read_only_engine_denied' using errcode='23514';
 end if;
 if tg_op='UPDATE' and old.policy->>'executionMode'='read_only'
  and new.policy->>'executionMode' is distinct from 'read_only' then
  raise exception 'luna_read_only_mode_immutable' using errcode='23514';
 end if;
 return new;
end $$;
drop trigger if exists paperworld_luna_block_read_only_task_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_luna_block_read_only_task_v1
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_luna_block_read_only_task_v1();
commit;
