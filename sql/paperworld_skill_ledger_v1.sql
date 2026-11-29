-- PAPERWORLD — Skills Engine V1, step 4: Outcome Ledger & usage (2026-11-29). Safe to re-run.
-- One row per AI run that used skills (V1: Crow only), listing every skill and
-- the exact text fingerprint that reached the model. Usage is stored per real
-- model call (one row per SDK `assistant.usage` event, keyed by its usage id),
-- so retries and duplicate events never double count, and the run totals are
-- computed ONCE per run in the summary view. Missing usage is NULL, never 0.
-- Three separate outcomes: technical_status (server), verified_result (a
-- deterministic check, e.g. a complete song package), owner_acceptance (only
-- the owner, through paperworld_skill_run_decide).
-- PRIVACY: no prompt or reply text. Only hashes, sizes, names, codes, counts.
-- The server writes with the service role; the owner can only read own rows
-- and record own acceptance.
-- ROLLBACK: drop view public.paperworld_skill_runs_summary_v1;
--   drop function public.paperworld_skill_run_decide(uuid,boolean);
--   drop table public.paperworld_skill_run_usage_v1, public.paperworld_skill_runs_v1;
begin;
create table if not exists public.paperworld_skill_runs_v1(
 run_id uuid primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 director_id text not null check (director_id in ('listening-director','pokemon-director','studio-director',
  'wellbeing-director','shop-director','markets-director')),
 surface text not null check (surface in ('chat','delegation','daily-idea','thursday-song','weekly-shop')),
 engine text not null check (engine in ('on','off')),
 -- [{name,version,sha256,contentSha256,source}] exactly as the router/fallback used them.
 skills jsonb not null default '[]'::jsonb check (jsonb_typeof(skills)='array' and jsonb_array_length(skills)<=16),
 fallbacks jsonb not null default '[]'::jsonb check (jsonb_typeof(fallbacks)='array' and jsonb_array_length(fallbacks)<=16),
 denied jsonb not null default '[]'::jsonb check (jsonb_typeof(denied)='array' and jsonb_array_length(denied)<=16),
 requested_model text check (requested_model ~ '^[A-Za-z0-9._-]{1,80}$'),
 prompt_sha256 text check (prompt_sha256 ~ '^[0-9a-f]{64}$'),
 prompt_chars integer check (prompt_chars between 0 and 1000000),
 technical_status text not null default 'started' check (technical_status in ('started','succeeded','failed')),
 error_code text check (error_code ~ '^[a-z_]{1,60}$'),
 started_at timestamptz not null default now(),
 finished_at timestamptz,
 verified_result text check (verified_result in ('verified','not_verified')),-- NULL = not checked
 verified_reason text check (verified_reason ~ '^[a-z_]{1,60}$'),
 owner_acceptance text check (owner_acceptance in ('accepted','rejected')),-- NULL = not decided
 owner_decided_at timestamptz,
 check (technical_status<>'failed' or error_code is not null),
 check ((owner_acceptance is null)=(owner_decided_at is null)));
create index if not exists paperworld_skill_runs_owner on public.paperworld_skill_runs_v1(owner_id,started_at desc);
create table if not exists public.paperworld_skill_run_usage_v1(
 run_id uuid not null references public.paperworld_skill_runs_v1(run_id) on delete cascade,
 usage_id text not null check (usage_id ~ '^[A-Za-z0-9._:-]{1,200}$'),
 model text check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
 input_tokens bigint check (input_tokens>=0),
 output_tokens bigint check (output_tokens>=0),
 cache_read_tokens bigint check (cache_read_tokens>=0),
 cache_write_tokens bigint check (cache_write_tokens>=0),
 reasoning_tokens bigint check (reasoning_tokens>=0),
 nano_aiu bigint check (nano_aiu>=0),-- NULL = the SDK reported no amount (not a zero charge)
 duration_ms integer check (duration_ms>=0),
 finish_reason text check (finish_reason ~ '^[a-z_]{1,40}$'),
 recorded_at timestamptz not null default now(),
 primary key (run_id,usage_id));
alter table public.paperworld_skill_runs_v1 enable row level security;
alter table public.paperworld_skill_run_usage_v1 enable row level security;
revoke all on public.paperworld_skill_runs_v1, public.paperworld_skill_run_usage_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_runs_v1, public.paperworld_skill_run_usage_v1 to authenticated;
grant all on public.paperworld_skill_runs_v1, public.paperworld_skill_run_usage_v1 to service_role;
drop policy if exists skill_runs_owner_select on public.paperworld_skill_runs_v1;
create policy skill_runs_owner_select on public.paperworld_skill_runs_v1
 for select to authenticated using ((select auth.uid())=owner_id);
drop policy if exists skill_usage_owner_select on public.paperworld_skill_run_usage_v1;
create policy skill_usage_owner_select on public.paperworld_skill_run_usage_v1
 for select to authenticated using (exists(select 1 from public.paperworld_skill_runs_v1 r
  where r.run_id=paperworld_skill_run_usage_v1.run_id and r.owner_id=(select auth.uid())));
-- Totals once per run. model_calls / tokens / nano_aiu are NULL when unknown.
create or replace view public.paperworld_skill_runs_summary_v1 with (security_invoker=true) as
select r.run_id,r.owner_id,r.director_id,r.surface,r.engine,r.skills,r.fallbacks,r.denied,r.requested_model,
 r.technical_status,r.error_code,r.verified_result,r.verified_reason,r.owner_acceptance,r.started_at,r.finished_at,
 nullif(count(u.usage_id),0)::integer as model_calls,
 case when count(u.usage_id)=0 or count(u.input_tokens)<count(u.usage_id) then null else sum(u.input_tokens) end as input_tokens,
 case when count(u.usage_id)=0 or count(u.output_tokens)<count(u.usage_id) then null else sum(u.output_tokens) end as output_tokens,
 case when count(u.usage_id)=0 then 'unavailable'
  when count(u.nano_aiu)=count(u.usage_id) then 'complete'
  when count(u.nano_aiu)=0 then 'unavailable' else 'partial' end as ai_credits_status,
 -- a subtotal only when partial; NULL when nothing was reported
 case when count(u.nano_aiu)=0 then null else sum(u.nano_aiu) end as nano_aiu,
 array_remove(array_agg(distinct u.model),null) as models
from public.paperworld_skill_runs_v1 r
left join public.paperworld_skill_run_usage_v1 u on u.run_id=r.run_id
group by r.run_id;
revoke all on public.paperworld_skill_runs_summary_v1 from public,anon;
grant select on public.paperworld_skill_runs_summary_v1 to authenticated,service_role;
-- The owner records acceptance of their own finished run, once.
create or replace function public.paperworld_skill_run_decide(p_run uuid,p_accept boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.paperworld_skill_runs_v1%rowtype;
begin
 if auth.uid() is null or p_accept is null then return '{"state":"denied"}'::jsonb; end if;
 update public.paperworld_skill_runs_v1
  set owner_acceptance=case when p_accept then 'accepted' else 'rejected' end,owner_decided_at=now()
  where run_id=p_run and owner_id=auth.uid() and owner_acceptance is null and technical_status<>'started'
  returning * into r;
 if not found then return '{"state":"not_open"}'::jsonb; end if;
 return jsonb_build_object('state',r.owner_acceptance,'runId',r.run_id);
end $$;
revoke all on function public.paperworld_skill_run_decide(uuid,boolean) from public,anon;
grant execute on function public.paperworld_skill_run_decide(uuid,boolean) to authenticated;
commit;
