-- PAPERWORLD — Luna Intelligence Stage 2 (L15 + L16): Luna's runs in the Outcome Ledger (2026-12-03). Safe to re-run.
-- ADDITIVE on top of v1-v8 (install after v8): no row, column or policy is dropped. Nothing here calls a model,
-- notifies anyone, proposes or changes a skill. The server writes ONLY when PAPERWORLD_LUNA_OUTCOMES=on (OFF default).
--  1. runs: two more surfaces for Luna's own turns ('task-planning', 'investigation'); turn_kind (what the turn was);
--     result_author ('matt' when the owner sees Matt's summary of Luna's report, never Luna's own words);
--     result_ref_kind/result_ref_id: the row a turn produced (proposal, mission, agent job), checked here for owner and
--     Director. turn_kind is set only for the Luna pilot; Crow rows keep turn_kind NULL and are unchanged.
--  2. Crow and the skills pipeline are untouched: the Passport / Skill Week / evolution facts view keeps showing exactly
--     the runs it showed before (turn_kind IS NULL). Luna's runs have their own view (paperworld_luna_outcomes_v1).
--  3. deterministic validator verdicts (fail | no_violation_found | inconclusive), immutable, one per run x validator
--     x version. 'no_violation_found' is NOT a quality verdict; nothing here derives a pass.
--  4. exceptions for LATER reviewed reporting (no notification): operational failure, skill denied, validator fail,
--     skill-weakness hypothesis; each with its layer (operational / skill / project_knowledge / owner_preference /
--     not_luna / unknown). A hypothesis is not a Luna failure and changes nothing.
--  5. tentative hints from the owner's natural next message, correlated HERE exactly (owner's own thread with that
--     Director; its latest agent message before the request is the linked result of that Director's run; at most one
--     owner message after it). Ambiguity stores nothing. Dedup by an HMAC key (server salt); no text, length or
--     unkeyed hash. A hint is never an approval, a rating or owner satisfaction.
--  6. paperworld_luna_outcomes_v1: technical status, verified result, owner satisfaction (explicit owner feedback only,
--     'not_given' otherwise: silence and praise never count), hints, validator verdicts and exceptions, side by side.
-- PRIVACY: codes, hashes, counts and ids only. Owners read only their own rows (RLS); the server writes (service role).
-- ROLLBACK (keeps Crow's rows): drop view public.paperworld_luna_outcomes_v1; drop function
--   public.paperworld_skill_run_hint_v1(uuid,text,uuid,text,text,timestamptz); drop table
--   public.paperworld_skill_run_hints_v1, public.paperworld_skill_run_exceptions_v1, public.paperworld_skill_run_validations_v1;
--   delete from public.paperworld_skill_runs_v1 where turn_kind is not null; re-run the facts view of v4; drop the v9
--   triggers/constraints/columns; re-add the v1 surface check.
begin;
-- ---------- 1. runs ----------
alter table public.paperworld_skill_runs_v1
 add column if not exists turn_kind text check (turn_kind in ('reply','report','idea','task_spec','investigation_scope','investigation_review')),
 add column if not exists result_author text check (result_author in ('director','matt')),
 add column if not exists result_ref_kind text check (result_ref_kind in ('proposal','mission','agent_job')),
 add column if not exists result_ref_id uuid;
alter table public.paperworld_skill_runs_v1 drop constraint if exists paperworld_skill_runs_v1_surface_check;
alter table public.paperworld_skill_runs_v1 add constraint paperworld_skill_runs_v1_surface_check
 check (surface in ('chat','delegation','daily-idea','thursday-song','weekly-shop','task-planning','investigation'));
alter table public.paperworld_skill_runs_v1 drop constraint if exists paperworld_skill_runs_v9_shape;
alter table public.paperworld_skill_runs_v1 add constraint paperworld_skill_runs_v9_shape check (
 -- the new surfaces exist only for an L15 run
 (surface not in ('task-planning','investigation') or turn_kind is not null)
 -- an L15 run is the Luna pilot, with its exact surface x turn kind
 and (turn_kind is null or (director_id='listening-director' and result_author is not null and (surface,turn_kind) in
  (('chat','reply'),('delegation','report'),('daily-idea','idea'),('task-planning','task_spec'),
   ('investigation','investigation_scope'),('investigation','investigation_review'))))
 and (result_author is null or turn_kind is not null)
 -- only a delegated report reaches the owner through Matt
 and (result_author is distinct from 'matt' or surface='delegation')
 and ((result_ref_kind is null)=(result_ref_id is null)));
create unique index if not exists paperworld_skill_runs_one_run_per_ref
 on public.paperworld_skill_runs_v1(result_ref_id,turn_kind) where result_ref_id is not null;
create or replace function public.paperworld_skill_run_ref_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare ok boolean:=false;expected text;
begin
 if tg_op='UPDATE' and old.result_ref_id is not null and new.result_ref_id is distinct from old.result_ref_id then
  raise exception 'skill_run_ref_immutable'; end if;
 if new.result_ref_id is null or (tg_op='UPDATE' and new.result_ref_id is not distinct from old.result_ref_id) then return new; end if;
 expected:=case new.surface when 'daily-idea' then 'proposal' when 'task-planning' then 'mission' when 'investigation' then 'agent_job' end;
 if expected is null or new.result_ref_kind is distinct from expected or new.turn_kind is null then raise exception 'skill_run_ref_kind'; end if;
 if new.result_ref_kind='proposal' then
  select exists(select 1 from public.paperworld_proposals_v1 p where p.id=new.result_ref_id and p.owner_id=new.owner_id
   and p.director_id=new.director_id and p.created_at>=new.started_at) into ok;
 elsif new.result_ref_kind='mission' then
  select exists(select 1 from public.paperworld_autonomous_missions_v5 m where m.id=new.result_ref_id and m.owner_id=new.owner_id
   and m.project_id=case new.director_id when 'listening-director' then 'listening' end and m.created_at>=new.started_at) into ok;
 elsif new.result_ref_kind='agent_job' then
  select exists(select 1 from public.paperworld_agent_jobs j where j.id=new.result_ref_id and j.owner_id=new.owner_id
   and j.director_id=new.director_id) into ok;
 end if;
 if not ok then raise exception 'skill_run_ref_scope'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_run_ref_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_run_ref_guard on public.paperworld_skill_runs_v1;
create trigger paperworld_skill_run_ref_guard before insert or update of result_ref_id,result_ref_kind
 on public.paperworld_skill_runs_v1 for each row execute function public.paperworld_skill_run_ref_guard();
-- ---------- 2. Crow / Passport / Skill Week / evolution facts: unchanged (L15 runs excluded) ----------
create or replace view public.paperworld_skill_run_facts_v1 with (security_invoker=true) as
select s.run_id,s.owner_id,s.director_id,s.surface,s.engine,s.started_at,s.finished_at,s.technical_status,s.effective_status,
 s.verified_result,s.verified_reason,s.model_calls,s.ai_credits_status,s.nano_aiu,s.usage_status,s.usage_reconciliation,
 jsonb_array_length(s.skills) as skill_count,s.skills,s.fallbacks,
 r.result_kind,r.result_link_status,r.result_message_id,
 lf.verdict as latest_verdict,lf.reasons as latest_reasons,lf.decided_at,coalesce(lf.changes,0) as feedback_changes,
 r.run_purpose,r.brief_fingerprint,r.request_key_sha256,r.requested_model,s.models
from public.paperworld_skill_runs_summary_v1 s
join public.paperworld_skill_runs_v1 r on r.run_id=s.run_id
left join public.paperworld_skill_run_latest_feedback_v1 lf on lf.run_id=s.run_id
where r.run_purpose='production' and r.turn_kind is null;
-- ---------- 3. validator verdicts ----------
create table if not exists public.paperworld_skill_run_validations_v1(
 run_id uuid not null references public.paperworld_skill_runs_v1(run_id) on delete cascade,
 validator text not null check (validator in ('execution_claim','production_claim','repository','friends_edition','scope','evidence','task_spec')),
 validator_version text not null check (validator_version ~ '^[0-9]{1,4}$'),
 verdict text not null check (verdict in ('fail','no_violation_found','inconclusive')),
 reason text check (reason ~ '^[a-z_:]{1,80}$'),
 recorded_at timestamptz not null default now(),
 primary key (run_id,validator,validator_version),
 check (verdict='no_violation_found' or reason is not null));
-- ---------- 4. exceptions (recorded for later review; nobody is notified) ----------
create table if not exists public.paperworld_skill_run_exceptions_v1(
 run_id uuid not null references public.paperworld_skill_runs_v1(run_id) on delete cascade,
 kind text not null check (kind in ('turn_failed','skill_denied','validator_fail','skill_weakness_hypothesis')),
 layer text not null check (layer in ('operational','skill','project_knowledge','owner_preference','not_luna','unknown')),
 reason text not null check (reason ~ '^[a-z_:]{1,80}$'),
 recorded_at timestamptz not null default now(),
 primary key (run_id,kind,reason));
-- ---------- 5. tentative hints ----------
create table if not exists public.paperworld_skill_run_hints_v1(
 hint_key text primary key check (hint_key ~ '^[0-9a-f]{64}$'),
 run_id uuid not null references public.paperworld_skill_runs_v1(run_id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check (kind in ('approve','correct','reject','prefer')),
 tentative boolean not null default true check (tentative),
 recorded_at timestamptz not null default now());
create index if not exists paperworld_skill_run_hints_run on public.paperworld_skill_run_hints_v1(run_id);
-- Verdicts, exceptions and hints are append-only facts.
create or replace function public.paperworld_skill_run_facts_append_only()
returns trigger language plpgsql set search_path='' as $$
begin raise exception 'skill_run_fact_append_only'; end $$;
revoke all on function public.paperworld_skill_run_facts_append_only() from public,anon,authenticated;
drop trigger if exists paperworld_skill_run_validations_append_only on public.paperworld_skill_run_validations_v1;
create trigger paperworld_skill_run_validations_append_only before update on public.paperworld_skill_run_validations_v1
 for each row execute function public.paperworld_skill_run_facts_append_only();
drop trigger if exists paperworld_skill_run_exceptions_append_only on public.paperworld_skill_run_exceptions_v1;
create trigger paperworld_skill_run_exceptions_append_only before update on public.paperworld_skill_run_exceptions_v1
 for each row execute function public.paperworld_skill_run_facts_append_only();
drop trigger if exists paperworld_skill_run_hints_append_only on public.paperworld_skill_run_hints_v1;
create trigger paperworld_skill_run_hints_append_only before update on public.paperworld_skill_run_hints_v1
 for each row execute function public.paperworld_skill_run_facts_append_only();
-- A hint's owner is its run's owner.
create or replace function public.paperworld_skill_run_hint_owner_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.paperworld_skill_runs_v1 r where r.run_id=new.run_id and r.owner_id=new.owner_id and r.turn_kind is not null)
  then raise exception 'skill_run_hint_owner'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_run_hint_owner_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_run_hint_owner_guard on public.paperworld_skill_run_hints_v1;
create trigger paperworld_skill_run_hint_owner_guard before insert on public.paperworld_skill_run_hints_v1
 for each row execute function public.paperworld_skill_run_hint_owner_guard();
alter table public.paperworld_skill_run_validations_v1 enable row level security;
alter table public.paperworld_skill_run_exceptions_v1 enable row level security;
alter table public.paperworld_skill_run_hints_v1 enable row level security;
revoke all on public.paperworld_skill_run_validations_v1,public.paperworld_skill_run_exceptions_v1,public.paperworld_skill_run_hints_v1
 from public,anon,authenticated;
grant select on public.paperworld_skill_run_validations_v1,public.paperworld_skill_run_exceptions_v1,public.paperworld_skill_run_hints_v1
 to authenticated;
grant select,insert,delete on public.paperworld_skill_run_validations_v1,public.paperworld_skill_run_exceptions_v1,
 public.paperworld_skill_run_hints_v1 to service_role;
drop policy if exists skill_run_validations_owner_select on public.paperworld_skill_run_validations_v1;
create policy skill_run_validations_owner_select on public.paperworld_skill_run_validations_v1 for select to authenticated
 using (exists(select 1 from public.paperworld_skill_runs_v1 r where r.run_id=paperworld_skill_run_validations_v1.run_id
  and r.owner_id=(select auth.uid())));
drop policy if exists skill_run_exceptions_owner_select on public.paperworld_skill_run_exceptions_v1;
create policy skill_run_exceptions_owner_select on public.paperworld_skill_run_exceptions_v1 for select to authenticated
 using (exists(select 1 from public.paperworld_skill_runs_v1 r where r.run_id=paperworld_skill_run_exceptions_v1.run_id
  and r.owner_id=(select auth.uid())));
drop policy if exists skill_run_hints_owner_select on public.paperworld_skill_run_hints_v1;
create policy skill_run_hints_owner_select on public.paperworld_skill_run_hints_v1 for select to authenticated
 using ((select auth.uid())=owner_id);
-- The exact correlation of one owner message to the result it reacts to (service role only).
create or replace function public.paperworld_skill_run_hint_v1(p_owner uuid,p_director text,p_thread uuid,p_hint_key text,p_kind text,
 p_before timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t record;m record;rid uuid;humans integer;n integer;
begin
 if p_owner is null or p_thread is null or p_kind is null or p_kind not in ('approve','correct','reject','prefer')
  or p_hint_key is null or p_hint_key !~ '^[0-9a-f]{64}$' or p_director is distinct from 'listening-director'
  then return '{"state":"invalid"}'::jsonb; end if;
 -- The same owner message again (a retried request): idempotent.
 if exists(select 1 from public.paperworld_skill_run_hints_v1 h where h.hint_key=p_hint_key) then return '{"state":"duplicate"}'::jsonb; end if;
 select th.owner_id,th.agent_id into t from public.paperworld_agent_threads th where th.id=p_thread;
 if not found or t.owner_id<>p_owner or t.agent_id<>p_director then return '{"state":"uncorrelated"}'::jsonb; end if;
 select msg.id,msg.created_at into m from public.paperworld_agent_messages msg
  where msg.thread_id=p_thread and msg.owner_id=p_owner and msg.role='agent' and msg.created_at<coalesce(p_before,now())
  order by msg.created_at desc,msg.id desc limit 1;
 if not found then return '{"state":"uncorrelated"}'::jsonb; end if;
 select count(*) into humans from public.paperworld_agent_messages msg
  where msg.thread_id=p_thread and msg.role='human' and msg.created_at>m.created_at;
 if humans>1 then return '{"state":"uncorrelated"}'::jsonb; end if;
 select r.run_id into rid from public.paperworld_skill_runs_v1 r where r.result_message_id=m.id and r.owner_id=p_owner
  and r.director_id=p_director and r.turn_kind='reply' and r.result_link_status='linked';
 if not found then return '{"state":"uncorrelated"}'::jsonb; end if;
 insert into public.paperworld_skill_run_hints_v1(hint_key,run_id,owner_id,kind) values (p_hint_key,rid,p_owner,p_kind)
  on conflict (hint_key) do nothing;
 get diagnostics n=row_count;
 return jsonb_build_object('state',case when n=1 then 'recorded' else 'duplicate' end);
end $$;
revoke all on function public.paperworld_skill_run_hint_v1(uuid,text,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.paperworld_skill_run_hint_v1(uuid,text,uuid,text,text,timestamptz) to service_role;
-- ---------- 6. Luna outcomes, side by side (never one blended score) ----------
create or replace view public.paperworld_luna_outcomes_v1 with (security_invoker=true) as
select s.run_id,s.owner_id,s.director_id,s.surface,r.turn_kind,r.result_author,s.started_at,s.finished_at,
 s.effective_status as technical_status,s.error_code,
 coalesce(s.verified_result,'not_checked') as verified_correctness,
 coalesce(lf.verdict,'not_given') as owner_satisfaction,
 s.skills,s.requested_model,s.models,s.model_calls,s.usage_status,s.usage_reconciliation,s.ai_credits_status,s.nano_aiu,
 r.result_link_status,r.result_kind,r.result_message_id,r.result_ref_kind,r.result_ref_id,r.request_key_sha256,
 (select count(*) from public.paperworld_skill_run_validations_v1 v where v.run_id=s.run_id and v.verdict='fail')::integer as validator_fail,
 (select count(*) from public.paperworld_skill_run_validations_v1 v where v.run_id=s.run_id and v.verdict='inconclusive')::integer as validator_inconclusive,
 (select count(*) from public.paperworld_skill_run_validations_v1 v where v.run_id=s.run_id and v.verdict='no_violation_found')::integer as validator_no_violation_found,
 (select count(*) from public.paperworld_skill_run_exceptions_v1 e where e.run_id=s.run_id)::integer as exceptions,
 (select coalesce(jsonb_object_agg(k.kind,k.n),'{}'::jsonb) from (select h.kind,count(*) as n from public.paperworld_skill_run_hints_v1 h
   where h.run_id=s.run_id group by h.kind) k) as tentative_hints
from public.paperworld_skill_runs_summary_v1 s
join public.paperworld_skill_runs_v1 r on r.run_id=s.run_id
left join public.paperworld_skill_run_latest_feedback_v1 lf on lf.run_id=s.run_id
where r.turn_kind is not null and r.run_purpose='production';
revoke all on public.paperworld_luna_outcomes_v1 from public,anon;
grant select on public.paperworld_luna_outcomes_v1 to authenticated,service_role;
commit;
