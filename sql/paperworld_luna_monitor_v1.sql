-- Luna 2.0, L6 — Proactive Monitoring (deterministic; no AI, no assignment, no cost).
-- ADDITIVE ONLY: new tables and functions; nothing existing is altered or dropped.
-- NOT ACTIVATED BY THIS FILE: every owner starts with mode 'off'. No cron here. Activation is a
-- separate, owner-approved step (sql/paperworld_luna_monitor_schedule_v1.ACTIVATION.sql + RPC).
-- Precondition: the safety PR that retired Luna's automatic Developer missions in paperworld-watch
-- is merged and deployed (the Edge Function also refuses to run without that confirmation).
--
-- What it does: compares the owner's L4 findings with the last snapshot Luna saw and records
-- events: new, worsened (stale < warning < fail), resolved, regressed. Owner triage
-- (acknowledged / in_progress) is not an event. Events can be told to Matt with their evidence.
--
-- Rules (enforced HERE, not only in the Edge Function):
--   * modes: off -> dry_run (7 days, owner approval) -> live (separate owner approval, only after
--     the dry run lasted 7 days AND ran on at least 7 distinct Amsterdam days). Never automatic.
--   * dry_run records exactly what WOULD be sent; it never writes a chat message.
--   * at most 3 notifications per Europe/Amsterdam day (dry_run and live alike);
--   * quiet hours 22:00–08:00 Europe/Amsterdam: nothing is delivered, events wait;
--   * pause (owner): detection continues, nothing is delivered;
--   * kill switch (owner): nothing runs at all; clearing it returns to 'off' (approvals start over).
--     The Edge Function has a second, independent kill switch (env PAPERWORLD_LUNA_MONITOR_KILL=1);
--   * deduplication: one event per (finding, transition, report) — a unique key;
--   * a newer event of the same finding supersedes an older undelivered one; undelivered events
--     expire after 72 hours.
-- Rollback: drop function public.paperworld_luna_monitor_control_v1(text),
--   public.paperworld_luna_monitor_record_v1(uuid,jsonb,jsonb,timestamptz),
--   public.paperworld_luna_monitor_deliver_v1(uuid,text,uuid[],text),
--   public.paperworld_luna_monitor_quiet_v1(timestamptz), public.paperworld_luna_monitor_day_v1(timestamptz);
--   drop table public.paperworld_luna_monitor_{runs,notifications,events,seen,settings}_v1.
begin;

create table if not exists public.paperworld_luna_monitor_settings_v1(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 mode text not null default 'off' check(mode in ('off','dry_run','live')),
 paused boolean not null default false,
 killed boolean not null default false,
 baseline_at timestamptz,
 dry_run_approved_at timestamptz,
 dry_run_until timestamptz,
 live_approved_at timestamptz,
 updated_at timestamptz not null default now(),
 check(not killed or mode='off'),
 check(mode<>'dry_run' or (dry_run_approved_at is not null and dry_run_until=dry_run_approved_at+interval '7 days' and live_approved_at is null)),
 check(mode<>'live' or (dry_run_until is not null and live_approved_at is not null and live_approved_at>=dry_run_until))
);
-- What Luna last saw of each finding (no FK: findings may be removed by retention).
create table if not exists public.paperworld_luna_monitor_seen_v1(
 owner_id uuid not null references auth.users(id) on delete cascade,
 finding_id uuid not null,
 status text not null check(status in ('open','acknowledged','in_progress','resolved','regressed')),
 state text not null check(state in ('fail','warning','stale')),
 last_inspection_id uuid,
 seen_at timestamptz not null,
 primary key(owner_id,finding_id)
);
create table if not exists public.paperworld_luna_monitor_notifications_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 mode text not null check(mode in ('dry_run','live')),
 day date not null,                                   -- Europe/Amsterdam calendar day
 text text not null check(char_length(text) between 1 and 1500),
 event_count int not null check(event_count between 1 and 5),
 message_id uuid,                                     -- the Matt chat message (live only)
 created_at timestamptz not null default now(),
 check((mode='live')=(message_id is not null))
);
create index if not exists paperworld_luna_monitor_notifications_day on public.paperworld_luna_monitor_notifications_v1(owner_id,day);
create table if not exists public.paperworld_luna_monitor_events_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 dedupe_key text not null check(dedupe_key ~ '^[0-9a-f]{64}$'),
 finding_id uuid not null,
 event text not null check(event in ('new','worsened','resolved','regressed')),
 kind text not null check(kind in ('data_health','app_inspection')),
 check_id text not null check(check_id ~ '^[a-z][a-z0-9_.]{2,100}$'),
 area text not null check(area ~ '^[a-z][a-z_]{1,30}$'),
 repo text not null check(repo in ('concerts','friends','*')),
 from_status text check(from_status in ('open','acknowledged','in_progress','resolved','regressed')),
 to_status text not null check(to_status in ('open','acknowledged','in_progress','resolved','regressed')),
 from_state text check(from_state in ('fail','warning','stale')),
 to_state text not null check(to_state in ('fail','warning','stale')),
 reason text not null check(reason ~ '^[a-z][a-z0-9_]{0,60}$'),
 evidence jsonb not null default '{}'::jsonb check(jsonb_typeof(evidence)='object' and octet_length(evidence::text)<=1024),
 inspection_id uuid,
 run_id bigint check(run_id is null or run_id>0),
 report_generated_at timestamptz,
 detected_at timestamptz not null,
 delivery text not null default 'pending' check(delivery in ('pending','sent','dry_run','superseded','expired')),
 notification_id uuid references public.paperworld_luna_monitor_notifications_v1(id),
 check((delivery in ('sent','dry_run'))=(notification_id is not null)),
 unique(owner_id,dedupe_key)
);
create index if not exists paperworld_luna_monitor_events_pending on public.paperworld_luna_monitor_events_v1(owner_id,delivery,detected_at);
create table if not exists public.paperworld_luna_monitor_runs_v1(
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 mode text not null check(mode in ('off','dry_run','live')),
 outcome text not null check(outcome ~ '^[a-z][a-z0-9_]{0,40}$'),
 detected int not null default 0 check(detected between 0 and 10000),
 delivered int not null default 0 check(delivered between 0 and 5),
 held int not null default 0 check(held between 0 and 10000),
 started_at timestamptz not null,
 finished_at timestamptz not null default now()
);

-- Owner reads own rows; only the service role / these functions write.
do $$ declare t text; begin
 foreach t in array array['paperworld_luna_monitor_settings_v1','paperworld_luna_monitor_seen_v1','paperworld_luna_monitor_notifications_v1',
  'paperworld_luna_monitor_events_v1','paperworld_luna_monitor_runs_v1'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  execute format('drop policy if exists luna_monitor_owner_read on public.%I',t);
  execute format('create policy luna_monitor_owner_read on public.%I for select to authenticated using ((select auth.uid())=owner_id)',t);
 end loop;
end $$;
grant usage on sequence public.paperworld_luna_monitor_runs_v1_id_seq to service_role;

-- Europe/Amsterdam calendar day and quiet hours (22:00–08:00), DST-aware.
create or replace function public.paperworld_luna_monitor_day_v1(p_at timestamptz) returns date
language sql immutable set search_path='' as $$ select (p_at at time zone 'Europe/Amsterdam')::date $$;
create or replace function public.paperworld_luna_monitor_quiet_v1(p_at timestamptz) returns boolean
language sql immutable set search_path='' as $$
 select extract(hour from (p_at at time zone 'Europe/Amsterdam'))>=22 or extract(hour from (p_at at time zone 'Europe/Amsterdam'))<8 $$;
grant execute on function public.paperworld_luna_monitor_day_v1(timestamptz),public.paperworld_luna_monitor_quiet_v1(timestamptz) to authenticated,service_role;

-- ---------- the owner's controls ----------
-- pause / resume / kill / clear_kill / off are always allowed (safety). approve_dry_run and
-- approve_live are the separate activation approvals; live needs a completed 7-day dry run.
create or replace function public.paperworld_luna_monitor_control_v1(p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); s record; v_days int;
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 if p_action is null or p_action not in ('pause','resume','kill','clear_kill','off','approve_dry_run','approve_live') then
  raise exception 'luna_monitor_action_not_allowed' using errcode='22023'; end if;
 insert into public.paperworld_luna_monitor_settings_v1(owner_id) values(v_owner) on conflict do nothing;
 select * into s from public.paperworld_luna_monitor_settings_v1 where owner_id=v_owner for update;
 if p_action='pause' then
  update public.paperworld_luna_monitor_settings_v1 set paused=true,updated_at=pg_catalog.now() where owner_id=v_owner;
 elsif p_action='resume' then
  update public.paperworld_luna_monitor_settings_v1 set paused=false,updated_at=pg_catalog.now() where owner_id=v_owner;
 elsif p_action='kill' then
  update public.paperworld_luna_monitor_settings_v1 set killed=true,mode='off',updated_at=pg_catalog.now() where owner_id=v_owner;
 elsif p_action='clear_kill' then
  update public.paperworld_luna_monitor_settings_v1 set killed=false,mode='off',dry_run_approved_at=null,dry_run_until=null,
   live_approved_at=null,updated_at=pg_catalog.now() where owner_id=v_owner;
 elsif p_action='off' then
  update public.paperworld_luna_monitor_settings_v1 set mode='off',live_approved_at=null,updated_at=pg_catalog.now() where owner_id=v_owner;
 elsif p_action='approve_dry_run' then
  if s.killed then raise exception 'luna_monitor_killed' using errcode='22023'; end if;
  if s.mode<>'off' then raise exception 'luna_monitor_not_off' using errcode='22023'; end if;
  update public.paperworld_luna_monitor_settings_v1 set mode='dry_run',dry_run_approved_at=pg_catalog.now(),
   dry_run_until=pg_catalog.now()+interval '7 days',live_approved_at=null,updated_at=pg_catalog.now() where owner_id=v_owner;
 else -- approve_live
  if s.killed then raise exception 'luna_monitor_killed' using errcode='22023'; end if;
  if s.mode<>'dry_run' then raise exception 'luna_monitor_needs_dry_run' using errcode='22023'; end if;
  if pg_catalog.now()<s.dry_run_until then raise exception 'luna_monitor_dry_run_not_finished' using errcode='22023'; end if;
  select pg_catalog.count(distinct public.paperworld_luna_monitor_day_v1(r.started_at)) into v_days
   from public.paperworld_luna_monitor_runs_v1 r
   where r.owner_id=v_owner and r.mode='dry_run' and r.started_at>=s.dry_run_approved_at and r.outcome not in ('error','incomplete');
  if v_days<7 then raise exception 'luna_monitor_dry_run_too_few_days' using errcode='22023'; end if;
  update public.paperworld_luna_monitor_settings_v1 set mode='live',live_approved_at=pg_catalog.now(),updated_at=pg_catalog.now() where owner_id=v_owner;
 end if;
 select * into s from public.paperworld_luna_monitor_settings_v1 where owner_id=v_owner;
 return pg_catalog.jsonb_build_object('mode',s.mode,'paused',s.paused,'killed',s.killed,'dry_run_until',s.dry_run_until,'live_approved_at',s.live_approved_at);
end $$;
revoke all on function public.paperworld_luna_monitor_control_v1(text) from public,anon;
grant execute on function public.paperworld_luna_monitor_control_v1(text) to authenticated;

-- ---------- service: record detected events + the new snapshot (atomic) ----------
-- p_events: [{dedupe_key, finding_id, event, kind, check_id, area, repo, from_status, to_status, from_state,
--   to_state, reason, evidence, inspection_id, run_id, report_generated_at}]
-- p_seen:   the COMPLETE current findings [{finding_id, status, state, last_inspection_id}] (replaces the snapshot)
create or replace function public.paperworld_luna_monitor_record_v1(p_owner uuid,p_events jsonb,p_seen jsonb,p_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s record; v_new int:=0; v_sup int; v_exp int; v_baseline boolean;
begin
 if p_owner is null or p_at is null or jsonb_typeof(p_events)<>'array' or jsonb_typeof(p_seen)<>'array'
  or pg_catalog.jsonb_array_length(p_events)>500 or pg_catalog.jsonb_array_length(p_seen)>5000 then
  raise exception 'luna_monitor_invalid' using errcode='22023'; end if;
 select * into s from public.paperworld_luna_monitor_settings_v1 where owner_id=p_owner for update;
 if not found or s.killed or s.mode='off' then raise exception 'luna_monitor_not_active' using errcode='22023'; end if;
 v_baseline:=s.baseline_at is null;
 -- The first look is a baseline: it records what exists without announcing all of it.
 if not v_baseline then
  with ins as (
   insert into public.paperworld_luna_monitor_events_v1(owner_id,dedupe_key,finding_id,event,kind,check_id,area,repo,from_status,to_status,
    from_state,to_state,reason,evidence,inspection_id,run_id,report_generated_at,detected_at)
   select p_owner,e->>'dedupe_key',(e->>'finding_id')::uuid,e->>'event',e->>'kind',e->>'check_id',e->>'area',e->>'repo',
    nullif(e->>'from_status',''),e->>'to_status',nullif(e->>'from_state',''),e->>'to_state',e->>'reason',coalesce(e->'evidence','{}'::jsonb),
    nullif(e->>'inspection_id','')::uuid,nullif(e->>'run_id','')::bigint,nullif(e->>'report_generated_at','')::timestamptz,p_at
   from pg_catalog.jsonb_array_elements(p_events) e
   on conflict (owner_id,dedupe_key) do nothing returning 1)
  select pg_catalog.count(*) into v_new from ins;
 end if;
 -- A newer event of the same finding supersedes an older undelivered one.
 with ranked as (select id,pg_catalog.row_number() over(partition by finding_id order by detected_at desc,id desc) rn
   from public.paperworld_luna_monitor_events_v1 where owner_id=p_owner and delivery='pending'),
  upd as (update public.paperworld_luna_monitor_events_v1 e set delivery='superseded' from ranked r where e.id=r.id and r.rn>1 returning 1)
 select pg_catalog.count(*) into v_sup from upd;
 with upd as (update public.paperworld_luna_monitor_events_v1 set delivery='expired'
   where owner_id=p_owner and delivery='pending' and detected_at<p_at-interval '72 hours' returning 1)
 select pg_catalog.count(*) into v_exp from upd;
 delete from public.paperworld_luna_monitor_seen_v1 x where x.owner_id=p_owner
  and not exists(select 1 from pg_catalog.jsonb_array_elements(p_seen) f where (f->>'finding_id')::uuid=x.finding_id);
 insert into public.paperworld_luna_monitor_seen_v1(owner_id,finding_id,status,state,last_inspection_id,seen_at)
 select p_owner,(f->>'finding_id')::uuid,f->>'status',f->>'state',nullif(f->>'last_inspection_id','')::uuid,p_at
 from pg_catalog.jsonb_array_elements(p_seen) f
 on conflict (owner_id,finding_id) do update set status=excluded.status,state=excluded.state,
  last_inspection_id=excluded.last_inspection_id,seen_at=excluded.seen_at;
 if v_baseline then update public.paperworld_luna_monitor_settings_v1 set baseline_at=p_at where owner_id=p_owner; end if;
 return pg_catalog.jsonb_build_object('baseline',v_baseline,'inserted',v_new,'superseded',v_sup,'expired',v_exp);
end $$;
revoke all on function public.paperworld_luna_monitor_record_v1(uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.paperworld_luna_monitor_record_v1(uuid,jsonb,jsonb,timestamptz) to service_role;

-- ---------- service: deliver ONE notification (atomic; every rule re-checked here) ----------
-- Returns {state:'delivered'|'quiet_hours'|'daily_cap'|'paused', ...}. Raises on anything invalid.
create or replace function public.paperworld_luna_monitor_deliver_v1(p_owner uuid,p_mode text,p_events uuid[],p_text text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s record; v_day date:=public.paperworld_luna_monitor_day_v1(pg_catalog.now()); v_count int; v_n int;
 v_thread uuid; v_msg uuid; v_id uuid:=gen_random_uuid();
begin
 if p_owner is null or p_mode not in ('dry_run','live') or p_events is null or pg_catalog.cardinality(p_events) not between 1 and 5
  or p_text is null or char_length(p_text) not between 1 and 1500 then raise exception 'luna_monitor_invalid' using errcode='22023'; end if;
 select * into s from public.paperworld_luna_monitor_settings_v1 where owner_id=p_owner for update;
 if not found or s.killed or s.mode<>p_mode then raise exception 'luna_monitor_mode_mismatch' using errcode='22023'; end if;
 if p_mode='live' and s.live_approved_at is null then raise exception 'luna_monitor_live_not_approved' using errcode='22023'; end if;
 if s.paused then return pg_catalog.jsonb_build_object('state','paused'); end if;
 if public.paperworld_luna_monitor_quiet_v1(pg_catalog.now()) then return pg_catalog.jsonb_build_object('state','quiet_hours'); end if;
 select pg_catalog.count(*) into v_count from public.paperworld_luna_monitor_notifications_v1 where owner_id=p_owner and day=v_day;
 if v_count>=3 then return pg_catalog.jsonb_build_object('state','daily_cap','today',v_count); end if;
 select pg_catalog.count(*) into v_n from public.paperworld_luna_monitor_events_v1
  where owner_id=p_owner and delivery='pending' and id=any(p_events);
 if v_n<>pg_catalog.cardinality(p_events) then raise exception 'luna_monitor_events_not_pending' using errcode='22023'; end if;
 if p_mode='live' then
  select t.id into v_thread from public.paperworld_agent_threads t where t.owner_id=p_owner and t.agent_id='matt' order by t.created_at asc limit 1;
  if v_thread is null then raise exception 'luna_monitor_no_matt_thread' using errcode='22023'; end if;
  v_msg:=gen_random_uuid();
  insert into public.paperworld_luna_monitor_notifications_v1(id,owner_id,mode,day,text,event_count,message_id)
  values(v_id,p_owner,p_mode,v_day,p_text,v_n,v_msg);
  insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content)
  values(v_msg,v_thread,p_owner,'agent','@paperworld-matt:v1:'||pg_catalog.jsonb_build_object('director','listening-director','kind','notification','text',p_text)::text);
 else
  insert into public.paperworld_luna_monitor_notifications_v1(id,owner_id,mode,day,text,event_count,message_id)
  values(v_id,p_owner,p_mode,v_day,p_text,v_n,null);
 end if;
 update public.paperworld_luna_monitor_events_v1 set delivery=case when p_mode='live' then 'sent' else 'dry_run' end,notification_id=v_id
  where owner_id=p_owner and id=any(p_events);
 return pg_catalog.jsonb_build_object('state','delivered','notification',v_id,'mode',p_mode,'today',v_count+1);
end $$;
revoke all on function public.paperworld_luna_monitor_deliver_v1(uuid,text,uuid[],text) from public,anon,authenticated;
grant execute on function public.paperworld_luna_monitor_deliver_v1(uuid,text,uuid[],text) to service_role;
commit;
