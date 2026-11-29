-- PAPERWORLD — Skills Engine V2, PR 1: Skill Evolution data foundation (2026-11-30). Safe to re-run.
-- ADDITIVE on top of v1-v3: no row, column or policy is dropped. Nothing here
-- proposes, evaluates or changes a skill: it only gives the later steps a
-- private, auditable place to write (service role) and the owner a place to
-- read and decide (RLS, RPC). No text from prompts, replies, briefs or notes.
--  1. runs: brief_fingerprint (HMAC of the normalised brief, server-side salt;
--     never the text) and run_purpose ('production' | 'evaluation'). Evaluation
--     runs never count as production experience: the Passport/Town Hall facts
--     views now show production runs only.
--  2. analysis snapshots: one row per owner x director x skill x version x
--     content sha x model x surface x week (incompatible runs never mixed), with
--     the readiness numbers and an outcome that may be insufficient_evidence,
--     unknown_attribution or no_change_needed (no proposal is ever mandatory).
--  3. proposals: target layer is ALWAYS 'skill' (identity, project knowledge,
--     owner preferences, memory, permissions and safety rules are out of scope);
--     at most one per owner x director x skill x week; aggregate evidence only;
--     owner decides through an RPC (approve only records the decision: it never
--     opens or merges a PR by itself); a rejection cools the topic for 4 weeks.
--  4. evaluations + blind A/B items: same model/settings recorded, randomised
--     order hidden from the owner (column grants), choices old/new/tie/
--     both_insufficient, evaluation runs linked but kept apart.
--  5. evolution history: append-only events; deployed and rolled_back events
--     require the exact content sha256 (and the previous one).
-- ROLLBACK (keeps v1-v3 data): drop the new views/functions/tables in reverse
--   order and `alter table public.paperworld_skill_runs_v1 drop column if exists
--   brief_fingerprint, drop column if exists run_purpose`; then re-run the v3
--   view section of sql/paperworld_skill_ledger_v3.sql.
begin;
-- ---------- 1. runs ----------
alter table public.paperworld_skill_runs_v1
 add column if not exists brief_fingerprint text check (brief_fingerprint ~ '^[0-9a-f]{64}$'),
 add column if not exists run_purpose text not null default 'production' check (run_purpose in ('production','evaluation'));
create index if not exists paperworld_skill_runs_brief on public.paperworld_skill_runs_v1(owner_id,director_id,brief_fingerprint);
-- Production facts only (same columns as v3, new ones appended).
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
where r.run_purpose='production';
create or replace view public.paperworld_skill_run_skill_facts_v1 with (security_invoker=true) as
select f.run_id,f.owner_id,f.director_id,f.surface,f.started_at,f.effective_status,f.verified_result,
 e->>'name' as skill_name,e->>'version' as skill_version,e->>'contentSha256' as content_sha256,e->>'source' as skill_source,
 f.skill_count,(f.skill_count>1) as usage_shared_with_other_skills,
 f.model_calls as run_model_calls,f.nano_aiu as run_nano_aiu,f.ai_credits_status as run_ai_credits_status,
 f.latest_verdict as associated_run_verdict,f.result_link_status,
 f.brief_fingerprint,f.request_key_sha256,f.requested_model,f.latest_reasons as associated_run_reasons
from public.paperworld_skill_run_facts_v1 f cross join lateral jsonb_array_elements(f.skills) e;
-- ---------- 2. analysis snapshots ----------
create table if not exists public.paperworld_skill_analysis_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 director_id text not null check (director_id in ('listening-director','pokemon-director','studio-director','shop-director')),
 skill_name text not null check (skill_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(skill_name)<=64),
 skill_version text not null check (skill_version ~ '^\d+\.\d+(\.\d+)?$'),
 content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
 model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
 surface text not null check (surface in ('chat','delegation','thursday-song','daily-idea','weekly-shop')),
 week date not null,
 -- Readiness numbers (independent experience: distinct requests; retries do not count twice).
 runs integer not null check (runs>=0),
 independent_requests integer not null check (independent_requests>=0),
 rated integer not null check (rated>=0),
 distinct_weeks integer not null check (distinct_weeks>=0),
 distinct_briefs integer check (distinct_briefs>=0),-- NULL when briefs could not be fingerprinted
 reason_counts jsonb not null default '{}'::jsonb check (jsonb_typeof(reason_counts)='object'),
 thresholds jsonb not null check (jsonb_typeof(thresholds)='object'),
 outcome text not null check (outcome in ('insufficient_evidence','no_change_needed','unknown_attribution','candidate')),
 analyzer_version text not null check (analyzer_version ~ '^[a-z0-9.-]{1,40}$'),
 created_at timestamptz not null default now(),
 unique (owner_id,director_id,skill_name,content_sha256,model,surface,week));
-- ---------- 3. proposals ----------
create table if not exists public.paperworld_skill_proposals_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 director_id text not null check (director_id in ('listening-director','pokemon-director','studio-director','shop-director')),
 skill_name text not null check (skill_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(skill_name)<=64),
 target_layer text not null default 'skill' check (target_layer='skill'),
 week date not null,
 from_version text not null check (from_version ~ '^\d+\.\d+(\.\d+)?$'),
 from_content_sha256 text not null check (from_content_sha256 ~ '^[0-9a-f]{64}$'),
 to_version text check (to_version ~ '^\d+\.\d+(\.\d+)?$'),
 to_content_sha256 text check (to_content_sha256 ~ '^[0-9a-f]{64}$'),
 diff_sha256 text check (diff_sha256 ~ '^[0-9a-f]{64}$'),
 category text not null check (category in ('skill_weakness','owner_preference','missing_knowledge','one_off','unknown')),
 attribution text not null check (attribution in ('attributed','unknown')),
 evidence jsonb not null check (jsonb_typeof(evidence)='object'),-- aggregate counts only
 analysis_ids uuid[] not null default '{}',
 status text not null default 'draft' check (status in ('draft','presented','approved','rejected','superseded','withdrawn')),
 owner_category text check (owner_category in ('skill_weakness','owner_preference','missing_knowledge','one_off','unknown')),
 owner_decided_at timestamptz,
 cooldown_until date,
 pr_number integer check (pr_number>0),
 created_at timestamptz not null default now(),
 unique (owner_id,director_id,skill_name,week),
 check ((status in ('approved','rejected'))=(owner_decided_at is not null)),
 check (status<>'rejected' or cooldown_until is not null));
-- ---------- 4. evaluations ----------
create table if not exists public.paperworld_skill_evaluations_v1(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 proposal_id uuid not null references public.paperworld_skill_proposals_v1(id) on delete cascade,
 kind text not null check (kind in ('deterministic','blind_ab')),
 eval_set text not null check (eval_set in ('synthetic','private')),
 model text check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
 settings_sha256 text check (settings_sha256 ~ '^[0-9a-f]{64}$'),-- same settings + layers for both versions
 old_content_sha256 text not null check (old_content_sha256 ~ '^[0-9a-f]{64}$'),
 new_content_sha256 text not null check (new_content_sha256 ~ '^[0-9a-f]{64}$'),
 status text not null default 'planned' check (status in ('planned','running','awaiting_owner','done','cancelled')),
 created_at timestamptz not null default now(),
 check (old_content_sha256<>new_content_sha256),
 check (kind<>'blind_ab' or (model is not null and settings_sha256 is not null)));
create table if not exists public.paperworld_skill_evaluation_items_v1(
 id uuid primary key default gen_random_uuid(),
 evaluation_id uuid not null references public.paperworld_skill_evaluations_v1(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 case_ref text not null check (case_ref ~ '^(synthetic:[a-z0-9-]{1,60}|brief:[0-9a-f]{64})$'),
 a_is_new boolean not null,-- random order; HIDDEN from the owner until they choose (column grants)
 run_a uuid references public.paperworld_skill_runs_v1(run_id) on delete set null,
 run_b uuid references public.paperworld_skill_runs_v1(run_id) on delete set null,
 checks_a jsonb,checks_b jsonb,
 owner_choice text check (owner_choice in ('a','b','tie','both_insufficient')),
 chosen_at timestamptz,
 unique (evaluation_id,case_ref),
 check ((owner_choice is null)=(chosen_at is null)));
-- Evaluation runs must be marked as such (never production experience).
create or replace function public.paperworld_skill_eval_runs_guard()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if (new.run_a is not null and exists(select 1 from public.paperworld_skill_runs_v1 where run_id=new.run_a and run_purpose<>'evaluation'))
  or (new.run_b is not null and exists(select 1 from public.paperworld_skill_runs_v1 where run_id=new.run_b and run_purpose<>'evaluation'))
 then raise exception 'skill_eval_run_not_evaluation'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_eval_runs_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_eval_runs_guard on public.paperworld_skill_evaluation_items_v1;
create trigger paperworld_skill_eval_runs_guard before insert or update of run_a,run_b on public.paperworld_skill_evaluation_items_v1
 for each row execute function public.paperworld_skill_eval_runs_guard();
-- ---------- 5. evolution history (append-only) ----------
create table if not exists public.paperworld_skill_evolution_v1(
 seq bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 director_id text not null check (director_id in ('listening-director','pokemon-director','studio-director','shop-director')),
 skill_name text not null check (skill_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(skill_name)<=64),
 event text not null check (event in ('baseline','proposed','approved','rejected','evaluated','deployed','rolled_back','no_change_needed')),
 version text check (version ~ '^\d+\.\d+(\.\d+)?$'),
 content_sha256 text check (content_sha256 ~ '^[0-9a-f]{64}$'),
 previous_version text check (previous_version ~ '^\d+\.\d+(\.\d+)?$'),
 previous_content_sha256 text check (previous_content_sha256 ~ '^[0-9a-f]{64}$'),
 proposal_id uuid references public.paperworld_skill_proposals_v1(id) on delete set null,
 pr_number integer check (pr_number>0),
 reason_code text check (reason_code ~ '^[a-z_]{1,60}$'),
 at timestamptz not null default now(),
 check (event not in ('deployed','rolled_back','baseline') or (version is not null and content_sha256 is not null)),
 check (event not in ('deployed','rolled_back') or (previous_version is not null and previous_content_sha256 is not null)));
create or replace function public.paperworld_skill_evolution_append_only()
returns trigger language plpgsql as $$ begin raise exception 'skill_evolution_append_only'; end $$;
drop trigger if exists paperworld_skill_evolution_append_only on public.paperworld_skill_evolution_v1;
-- Rows are never edited. (Deleting is only possible by cascade when the owner's account is deleted.)
create trigger paperworld_skill_evolution_append_only before update on public.paperworld_skill_evolution_v1
 for each row execute function public.paperworld_skill_evolution_append_only();
-- ---------- RLS + grants: the owner reads; the server (service role) writes ----------
alter table public.paperworld_skill_analysis_v1 enable row level security;
alter table public.paperworld_skill_proposals_v1 enable row level security;
alter table public.paperworld_skill_evaluations_v1 enable row level security;
alter table public.paperworld_skill_evaluation_items_v1 enable row level security;
alter table public.paperworld_skill_evolution_v1 enable row level security;
revoke all on public.paperworld_skill_analysis_v1,public.paperworld_skill_proposals_v1,public.paperworld_skill_evaluations_v1,
 public.paperworld_skill_evaluation_items_v1,public.paperworld_skill_evolution_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_analysis_v1,public.paperworld_skill_proposals_v1,public.paperworld_skill_evaluations_v1,
 public.paperworld_skill_evolution_v1 to authenticated;
-- Blind A/B: the owner never sees which side is the new version.
grant select (id,evaluation_id,owner_id,case_ref,checks_a,checks_b,owner_choice,chosen_at) on public.paperworld_skill_evaluation_items_v1 to authenticated;
grant all on public.paperworld_skill_analysis_v1,public.paperworld_skill_proposals_v1,public.paperworld_skill_evaluations_v1,
 public.paperworld_skill_evaluation_items_v1,public.paperworld_skill_evolution_v1 to service_role;
do $$ declare t text; begin
 foreach t in array array['paperworld_skill_analysis_v1','paperworld_skill_proposals_v1','paperworld_skill_evaluations_v1',
  'paperworld_skill_evaluation_items_v1','paperworld_skill_evolution_v1'] loop
  execute format('drop policy if exists %I on public.%I',t||'_owner_select',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid())=owner_id)',t||'_owner_select',t);
 end loop;
end $$;
-- ---------- owner decisions (RPC only) ----------
-- Records the owner's decision. "approve" NEVER opens or merges a PR by itself.
create or replace function public.paperworld_skill_proposal_decide(p_id uuid,p_decision text,p_category text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p public.paperworld_skill_proposals_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if p_decision not in ('approve','reject','recategorize') then return '{"state":"bad_decision"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found or p.status not in ('draft','presented') then return '{"state":"not_open"}'::jsonb; end if;
 if p_decision='recategorize' then
  if p_category is null or p_category not in ('skill_weakness','owner_preference','missing_knowledge','one_off','unknown') then
   return '{"state":"bad_category"}'::jsonb; end if;
  -- Not a skill weakness any more: the skill proposal is withdrawn (no other layer is ever changed here).
  update public.paperworld_skill_proposals_v1 set owner_category=p_category,
   status=case when p_category='skill_weakness' then status else 'withdrawn' end where id=p_id;
  insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
  values (p.owner_id,p.director_id,p.skill_name,case when p_category='skill_weakness' then 'proposed' else 'rejected' end,
   p.from_version,p.from_content_sha256,p.id,'owner_recategorized_'||p_category);
  return jsonb_build_object('state','recategorized','category',p_category);
 end if;
 update public.paperworld_skill_proposals_v1 set status=case when p_decision='approve' then 'approved' else 'rejected' end,
  owner_decided_at=now(),cooldown_until=case when p_decision='reject' then (now()+interval '28 days')::date end where id=p_id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,case when p_decision='approve' then 'approved' else 'rejected' end,
  p.from_version,p.from_content_sha256,p.id,'owner_'||p_decision);
 return jsonb_build_object('state',case when p_decision='approve' then 'approved' else 'rejected' end,'id',p_id);
end $$;
revoke all on function public.paperworld_skill_proposal_decide(uuid,text,text) from public,anon;
grant execute on function public.paperworld_skill_proposal_decide(uuid,text,text) to authenticated;
-- The owner's blind A/B choice (once per item).
create or replace function public.paperworld_skill_ab_choose(p_item uuid,p_choice text)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null or p_choice not in ('a','b','tie','both_insufficient') then return '{"state":"denied"}'::jsonb; end if;
 update public.paperworld_skill_evaluation_items_v1 set owner_choice=p_choice,chosen_at=now()
  where id=p_item and owner_id=auth.uid() and owner_choice is null;
 if not found then return '{"state":"not_open"}'::jsonb; end if;
 return jsonb_build_object('state','recorded','choice',p_choice);
end $$;
revoke all on function public.paperworld_skill_ab_choose(uuid,text) from public,anon;
grant execute on function public.paperworld_skill_ab_choose(uuid,text) to authenticated;
commit;
