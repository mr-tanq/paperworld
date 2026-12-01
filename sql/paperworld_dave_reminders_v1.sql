-- Dave V3: rotating, opt-in reminders through the EXISTING phone push cron.
-- Install after V2; no owner data, no reminder activation, no AI or new cron.
begin;
create table if not exists public.paperworld_dave_reminder_settings_v1 (
 owner_id uuid primary key references public.paperworld_dave_calendar_v1(owner_id) on delete cascade,
 enabled boolean not null default false,
 lead_minutes smallint not null default 30 check(lead_minutes between 0 and 120),
 enabled_at timestamptz not null default now()
);
create table if not exists public.paperworld_dave_reminder_slots_v1 (
 owner_id uuid not null references auth.users(id) on delete cascade,
 local_day date not null,
 due_at timestamptz not null,
 message_id uuid not null unique,
 created_at timestamptz not null default now(),
 primary key(owner_id,local_day)
);
alter table public.paperworld_dave_reminder_settings_v1 enable row level security;
alter table public.paperworld_dave_reminder_slots_v1 enable row level security;
revoke all on public.paperworld_dave_reminder_settings_v1,public.paperworld_dave_reminder_slots_v1 from public,anon,authenticated;
grant select on public.paperworld_dave_reminder_settings_v1,public.paperworld_dave_reminder_slots_v1 to authenticated;
grant select,insert,update,delete on public.paperworld_dave_reminder_settings_v1 to service_role;
grant select,insert on public.paperworld_dave_reminder_slots_v1 to service_role;
drop policy if exists dave_reminder_settings_owner_read on public.paperworld_dave_reminder_settings_v1;
create policy dave_reminder_settings_owner_read on public.paperworld_dave_reminder_settings_v1
 for select to authenticated using ((select auth.uid())=owner_id);
drop policy if exists dave_reminder_slots_owner_read on public.paperworld_dave_reminder_slots_v1;
create policy dave_reminder_slots_owner_read on public.paperworld_dave_reminder_slots_v1
 for select to authenticated using ((select auth.uid())=owner_id);

-- Only service/cron can stage. The argument permits deterministic SQL tests.
-- Same local calendar math as V1. Only a known session time can produce a slot.
create or replace function public.paperworld_dave_stage_due_v1(p_now timestamptz)
returns integer language plpgsql security invoker set search_path='' as $$
declare r record; mid uuid; staged integer:=0;
begin
 if p_now is null then return 0; end if;
 if not pg_try_advisory_xact_lock(534128,73) then return 0; end if;
 for r in
  select c.owner_id,t.id as thread_id,d.local_day,slot.due_at
  from public.paperworld_dave_calendar_v1 c
  join public.paperworld_dave_reminder_settings_v1 s on s.owner_id=c.owner_id
  join public.paperworld_agent_threads t on t.owner_id=c.owner_id and t.agent_id='matt'
  cross join lateral (values ((p_now at time zone c.timezone)::date),
    ((p_now at time zone c.timezone)::date+1)) d(local_day)
  cross join lateral (select c.days->mod(mod(d.local_day-c.anchor_date+c.anchor_day-1,
    jsonb_array_length(c.days))+jsonb_array_length(c.days),jsonb_array_length(c.days)) as item) x
  cross join lateral (select ((d.local_day+(x.item->>'time')::time) at time zone c.timezone)
    -make_interval(mins=>s.lead_minutes) as due_at) slot
  where s.enabled and not c.paused and x.item->>'training'='true'
    and x.item->>'time' is not null
    and slot.due_at<=p_now and slot.due_at>p_now-interval '15 minutes'
    and slot.due_at>=s.enabled_at
    and not exists(select 1 from public.paperworld_dave_reminder_slots_v1 z
      where z.owner_id=c.owner_id and z.local_day=d.local_day)
  order by slot.due_at,c.owner_id
  limit 25 for update of c,s skip locked
 loop
  mid:=gen_random_uuid();
  insert into public.paperworld_dave_reminder_slots_v1(owner_id,local_day,due_at,message_id)
   values(r.owner_id,r.local_day,r.due_at,mid) on conflict(owner_id,local_day) do nothing;
  if found then
   -- Generic, privacy-safe message only. Never copy schedule, labels or health notes.
   -- Existing Web Push function recognizes this exact envelope and owner/thread.
   insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content)
   values(mid,r.thread_id,r.owner_id,'agent','@paperworld-matt:v1:'||
    jsonb_build_object('director','wellbeing-director','kind','notification',
     'text','Έχεις μια προγραμματισμένη δραστηριότητα. Άνοιξε τον Dave για το πλάνο σου.')::text);
   staged:=staged+1;
  end if;
 end loop;
 return staged;
end $$;
revoke all on function public.paperworld_dave_stage_due_v1(timestamptz) from public,anon,authenticated;
grant execute on function public.paperworld_dave_stage_due_v1(timestamptz) to service_role;

-- Preserve the existing push wakeup function and isolate staging failures.
create or replace function public.paperworld_dave_push_tick_v1()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare dave jsonb; push_result jsonb;
begin
 begin
  dave:=jsonb_build_object('state','ok','staged',public.paperworld_dave_stage_due_v1(now()));
 exception when others then
  dave:='{"state":"failed"}'::jsonb;
 end;
 push_result:=public.paperworld_push_wakeup();
 return push_result||jsonb_build_object('dave',dave);
end $$;
revoke all on function public.paperworld_dave_push_tick_v1() from public,anon,authenticated;
grant execute on function public.paperworld_dave_push_tick_v1() to service_role;

-- Replace only the command of the existing minute job. Refuse unexpected live drift.
do $$
declare j record;
begin
 select jobid,command,schedule,active into strict j from cron.job where jobname='paperworld-push';
 if j.schedule<>'* * * * *' or not j.active or
  j.command not in ('select public.paperworld_push_wakeup()','select public.paperworld_dave_push_tick_v1()')
 then raise exception 'unexpected_push_cron_configuration'; end if;
 if j.command='select public.paperworld_push_wakeup()' then
  perform cron.alter_job(j.jobid,command=>'select public.paperworld_dave_push_tick_v1()');
 end if;
end $$;
commit;
-- Rollback integration only (preserve ledger/history): disable settings, then
-- select cron.alter_job(jobid,command=>'select public.paperworld_push_wakeup()')
-- from cron.job where jobname='paperworld-push' and command='select public.paperworld_dave_push_tick_v1()';
