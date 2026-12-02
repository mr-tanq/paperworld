-- Luna 2.0, L6.1 — Automatic Report Pipeline (storage + rules). Deterministic; no AI, no assignment.
-- ADDITIVE ONLY. NOT ACTIVATED BY THIS FILE: every owner starts 'off', and there is no cron here.
-- Activation is separate (sql/paperworld_luna_pipeline_schedule_v1.ACTIVATION.sql + owner approval).
-- Precondition: sql/paperworld_luna_health_v1.sql (L4) re-applied, so ingestion accepts the
-- 'schedule' event and records it.
--
-- What happens once activated (each step has its own off switch):
--   1. GitHub runs L2 at 05:17 UTC and L3 at 05:47 UTC, only while the repository variable
--      LUNA_SCHEDULED_REPORTS is 'on' (otherwise the scheduled job is skipped). Manual dispatch stays.
--   2. pg_cron wakes paperworld_luna_pipeline_wakeup() at :07 and :37 from 06:00 to 09:59 UTC. It calls
--      the Edge Function ONLY when an attempt is due (no HTTP call otherwise).
--   3. The Edge Function (existing trigger secret, owner = PAPERWORLD_OWNER_ID) claims the attempt
--      here, asks GitHub whether today's scheduled runs have really COMPLETED, ingests the successful
--      ones through the unchanged verified L4 path, and reports per kind with finish_v1.
-- Rules enforced HERE:
--   * at most 6 attempts per UTC day, at least 25 minutes apart, first not before 06:05 UTC;
--     one claim at a time (row lock): parallel wake-ups never run twice;
--   * a finish must carry the attempt it claimed (an older attempt cannot overwrite a newer result);
--   * per kind: stored / failed / skipped are final for the day; running / not_started / rejected /
--     error are retried within the bound; a kind once 'stored' stays stored;
--   * day state: done (both stored) / failed (both final, not both stored) / late (attempts used up)
--     / waiting;
--   * owner controls: enable (the approval; never offered in the app), disable, kill, clear_kill;
--   * retention: day rows older than 60 days (<=100 per claim).
-- Rollback: drop function public.paperworld_luna_pipeline_{wakeup,begin_v1,claim_v1,finish_v1,control_v1,due_v1};
--   drop table public.paperworld_luna_pipeline_{days,settings}_v1.
begin;

create table if not exists public.paperworld_luna_pipeline_settings_v1(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 mode text not null default 'off' check(mode in ('off','on')),
 killed boolean not null default false,
 enabled_at timestamptz,
 updated_at timestamptz not null default now(),
 check(not killed or mode='off'),
 check(mode<>'on' or enabled_at is not null)
);
create table if not exists public.paperworld_luna_pipeline_days_v1(
 owner_id uuid not null references auth.users(id) on delete cascade,
 day date not null,                                   -- UTC day of the scheduled runs
 state text not null default 'waiting' check(state in ('waiting','done','failed','late')),
 attempts int not null default 0 check(attempts between 0 and 6),
 last_attempt_at timestamptz,
 data_health text not null default 'not_started',
 app_inspection text not null default 'not_started',
 data_health_run_id bigint check(data_health_run_id is null or data_health_run_id>0),
 app_inspection_run_id bigint check(app_inspection_run_id is null or app_inspection_run_id>0),
 last_error text check(last_error is null or last_error ~ '^[a-z][a-z0-9_]{1,60}$'),
 finished_at timestamptz,
 updated_at timestamptz not null default now(),
 check(data_health in ('not_started','running','stored','failed','skipped','rejected','error')),
 check(app_inspection in ('not_started','running','stored','failed','skipped','rejected','error')),
 check((state='done')=(data_health='stored' and app_inspection='stored')),
 primary key(owner_id,day)
);

do $$ declare t text; begin
 foreach t in array array['paperworld_luna_pipeline_settings_v1','paperworld_luna_pipeline_days_v1'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  execute format('drop policy if exists luna_pipeline_owner_read on public.%I',t);
  execute format('create policy luna_pipeline_owner_read on public.%I for select to authenticated using ((select auth.uid())=owner_id)',t);
 end loop;
end $$;

-- Is an attempt due at p_at? (internal; read-only)
create or replace function public.paperworld_luna_pipeline_due_v1(p_owner uuid,p_at timestamptz)
returns jsonb language sql stable set search_path='' as $$
 with s as (select * from public.paperworld_luna_pipeline_settings_v1 where owner_id=p_owner),
 d as (select * from public.paperworld_luna_pipeline_days_v1 where owner_id=p_owner and day=(p_at at time zone 'UTC')::date)
 select pg_catalog.jsonb_build_object('due',r is null,'reason',coalesce(r,'due'),'day',(p_at at time zone 'UTC')::date) from (select
  case when not exists(select 1 from s) or (select mode from s)<>'on' or (select killed from s) then 'off'
   when (p_at at time zone 'UTC')::time<'06:05' then 'too_early'
   when (p_at at time zone 'UTC')::time>='10:00' then 'window_closed'
   when (select state from d)<>'waiting' then 'day_'||(select state from d)
   when (select attempts from d)>=6 then 'attempts_used'
   when (select last_attempt_at from d)>p_at-interval '25 minutes' then 'too_soon'
  end r) x $$;
revoke all on function public.paperworld_luna_pipeline_due_v1(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.paperworld_luna_pipeline_due_v1(uuid,timestamptz) to service_role;

-- ---------- claim one attempt (atomic) ----------
-- Internal, at an explicit time (tests). Nobody may call it; begin_v1 below uses the real clock.
create or replace function public.paperworld_luna_pipeline_claim_v1(p_owner uuid,p_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_at timestamptz:=p_at; v_day date:=(p_at at time zone 'UTC')::date; v_due jsonb; d record;
begin
 if p_owner is null then raise exception 'luna_pipeline_invalid' using errcode='22023'; end if;
 -- serialise every claim of this owner (settings row lock), then re-check everything
 perform 1 from public.paperworld_luna_pipeline_settings_v1 where owner_id=p_owner for update;
 v_due:=public.paperworld_luna_pipeline_due_v1(p_owner,v_at);
 if (v_due->>'due')::boolean is not true then return pg_catalog.jsonb_build_object('state','not_due','reason',v_due->>'reason'); end if;
 insert into public.paperworld_luna_pipeline_days_v1(owner_id,day) values(p_owner,v_day) on conflict do nothing;
 update public.paperworld_luna_pipeline_days_v1 set attempts=attempts+1,last_attempt_at=v_at,updated_at=v_at
  where owner_id=p_owner and day=v_day returning * into d;
 delete from public.paperworld_luna_pipeline_days_v1 where (owner_id,day) in (select owner_id,day from public.paperworld_luna_pipeline_days_v1
  where owner_id=p_owner and day<v_day-60 order by day limit 100);
 -- 'stored': the run id per kind already stored today (null = still to do); those kinds are not re-read.
 return pg_catalog.jsonb_build_object('state','claimed','day',v_day,'attempt',d.attempts,
  'stored',pg_catalog.jsonb_build_object(
   'data_health',case when d.data_health='stored' then d.data_health_run_id end,
   'app_inspection',case when d.app_inspection='stored' then d.app_inspection_run_id end));
end $$;
revoke all on function public.paperworld_luna_pipeline_claim_v1(uuid,timestamptz) from public,anon,authenticated,service_role;
-- service: claim an attempt now
create or replace function public.paperworld_luna_pipeline_begin_v1(p_owner uuid)
returns jsonb language sql security definer set search_path='' as $$
 select public.paperworld_luna_pipeline_claim_v1(p_owner,pg_catalog.now()) $$;
revoke all on function public.paperworld_luna_pipeline_begin_v1(uuid) from public,anon,authenticated;
grant execute on function public.paperworld_luna_pipeline_begin_v1(uuid) to service_role;

-- ---------- service: record what one attempt found ----------
-- p_result: {"data_health":{"state":..,"run_id":..}, "app_inspection":{...}, "error":"code"|null}
create or replace function public.paperworld_luna_pipeline_finish_v1(p_owner uuid,p_day date,p_attempt int,p_result jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d record; k text; v jsonb; v_state text; v_run bigint; n_dh text; n_ai text; r_dh bigint; r_ai bigint; v_final text[]:=array['stored','failed','skipped'];
begin
 if p_owner is null or p_day is null or p_attempt is null or pg_catalog.jsonb_typeof(p_result) is distinct from 'object' then
  raise exception 'luna_pipeline_invalid' using errcode='22023'; end if;
 select * into d from public.paperworld_luna_pipeline_days_v1 where owner_id=p_owner and day=p_day for update;
 if not found then raise exception 'luna_pipeline_no_claim' using errcode='22023'; end if;
 -- only the latest claimed attempt may report; an older one is ignored
 if d.attempts<>p_attempt then return pg_catalog.jsonb_build_object('state','stale_attempt','attempt',d.attempts); end if;
 if d.state<>'waiting' then return pg_catalog.jsonb_build_object('state','already_final','day_state',d.state); end if;
 n_dh:=d.data_health; n_ai:=d.app_inspection; r_dh:=d.data_health_run_id; r_ai:=d.app_inspection_run_id;
 foreach k in array array['data_health','app_inspection'] loop
  v:=p_result->k;
  if pg_catalog.jsonb_typeof(v) is distinct from 'object' then raise exception 'luna_pipeline_invalid' using errcode='22023'; end if;
  v_state:=v->>'state';
  if v_state is null or v_state not in ('not_started','running','stored','failed','skipped','rejected','error') then
   raise exception 'luna_pipeline_invalid' using errcode='22023'; end if;
  v_run:=case when pg_catalog.jsonb_typeof(v->'run_id')='number' and (v->>'run_id')::numeric between 1 and 9007199254740991
   and (v->>'run_id')::numeric=pg_catalog.trunc((v->>'run_id')::numeric) then (v->>'run_id')::bigint end;
  if v_state='stored' and v_run is null then raise exception 'luna_pipeline_invalid' using errcode='22023'; end if;
  if k='data_health' then
   if n_dh<>'stored' then n_dh:=v_state; r_dh:=coalesce(v_run,r_dh); end if;
  else
   if n_ai<>'stored' then n_ai:=v_state; r_ai:=coalesce(v_run,r_ai); end if;
  end if;
 end loop;
 update public.paperworld_luna_pipeline_days_v1 set data_health=n_dh,app_inspection=n_ai,data_health_run_id=r_dh,app_inspection_run_id=r_ai,
  last_error=case when p_result->>'error' ~ '^[a-z][a-z0-9_]{1,60}$' then p_result->>'error' end,
  state=case when n_dh='stored' and n_ai='stored' then 'done'
   when n_dh=any(v_final) and n_ai=any(v_final) then 'failed'
   when attempts>=6 then 'late' else 'waiting' end,
  finished_at=pg_catalog.now(),updated_at=pg_catalog.now()
 where owner_id=p_owner and day=p_day returning * into d;
 return pg_catalog.jsonb_build_object('state','recorded','day_state',d.state,'data_health',d.data_health,'app_inspection',d.app_inspection,'attempts',d.attempts);
end $$;
revoke all on function public.paperworld_luna_pipeline_finish_v1(uuid,date,int,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_luna_pipeline_finish_v1(uuid,date,int,jsonb) to service_role;

-- ---------- the owner's controls ----------
-- enable is the activation approval (owner signed in; the app never offers it).
-- disable / kill are always allowed; clear_kill returns to 'off' (enable again needs a new approval).
create or replace function public.paperworld_luna_pipeline_control_v1(p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); s record;
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 if p_action is null or p_action not in ('enable','disable','kill','clear_kill') then
  raise exception 'luna_pipeline_action_not_allowed' using errcode='22023'; end if;
 insert into public.paperworld_luna_pipeline_settings_v1(owner_id) values(v_owner) on conflict do nothing;
 select * into s from public.paperworld_luna_pipeline_settings_v1 where owner_id=v_owner for update;
 if p_action='enable' then
  if s.killed then raise exception 'luna_pipeline_killed' using errcode='22023'; end if;
  update public.paperworld_luna_pipeline_settings_v1 set mode='on',enabled_at=pg_catalog.now(),updated_at=pg_catalog.now() where owner_id=v_owner;
 elsif p_action='disable' then
  update public.paperworld_luna_pipeline_settings_v1 set mode='off',updated_at=pg_catalog.now() where owner_id=v_owner;
 elsif p_action='kill' then
  update public.paperworld_luna_pipeline_settings_v1 set mode='off',killed=true,updated_at=pg_catalog.now() where owner_id=v_owner;
 else
  update public.paperworld_luna_pipeline_settings_v1 set mode='off',killed=false,updated_at=pg_catalog.now() where owner_id=v_owner;
 end if;
 select * into s from public.paperworld_luna_pipeline_settings_v1 where owner_id=v_owner;
 return pg_catalog.jsonb_build_object('mode',s.mode,'killed',s.killed,'enabled_at',s.enabled_at);
end $$;
revoke all on function public.paperworld_luna_pipeline_control_v1(text) from public,anon;
grant execute on function public.paperworld_luna_pipeline_control_v1(text) to authenticated;

-- ---------- the wake-up (called ONLY by the cron job of the ACTIVATION file) ----------
-- No HTTP call unless an attempt is due for an owner who enabled the pipeline.
create or replace function public.paperworld_luna_pipeline_wakeup()
returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text; rid bigint;
begin
 if not exists(select 1 from public.paperworld_luna_pipeline_settings_v1 s
   where s.mode='on' and not s.killed and (public.paperworld_luna_pipeline_due_v1(s.owner_id,pg_catalog.now())->>'due')::boolean) then
  return '{"state":"idle"}'::jsonb; end if;
 execute 'select decrypted_secret from vault.decrypted_secrets where name=$1 limit 1' into secret using 'paperworld_v5_dispatch_trigger';
 if secret is null or length(secret)<32 then return '{"state":"secret_missing"}'::jsonb; end if;
 execute 'select net.http_post(url:=$1,headers:=$2,body:=$3,timeout_milliseconds:=12000)'
 into rid using 'https://jrevhzvrgenucuozjowm.supabase.co/functions/v1/paperworld-luna-health',
  pg_catalog.jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||secret),
  '{"action":"ingest","source":"schedule"}'::jsonb;
 return pg_catalog.jsonb_build_object('state','submitted');
exception when others then
 return '{"state":"wakeup_failed"}'::jsonb;
end $$;
revoke all on function public.paperworld_luna_pipeline_wakeup() from public,anon,authenticated;
grant execute on function public.paperworld_luna_pipeline_wakeup() to service_role;
commit;
