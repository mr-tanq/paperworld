-- PAPERWORLD — Skills Engine V1.1, PR 1: result linking + feedback history (2026-11-29). Safe to re-run.
-- ADDITIVE on top of v1 + v2: no row, column or policy is dropped.
-- 1. Result linking: a run points to the ONE stored message the owner actually
--    sees. The database verifies ownership, thread/project scope, message role,
--    timing (created after the run started, so a retry or an old duplicate is
--    never claimed) and uniqueness (one message, one run). Links are immutable.
--      chat          -> director_reply   (the Director's own thread)
--      delegation    -> delegated_report (Matt's thread; for Crow the stored
--                       message is Crow's own report, not Matt's paraphrase)
--      thursday-song -> thursday_song    (the Director's own thread)
-- 2. Feedback history: append-only rows, owner only, through one RPC. The
--    LATEST row per run is the single source of truth; runs.owner_acceptance /
--    owner_decided_at are kept as a mirror (trigger) for v1/v2 readers. Earlier
--    v1/v2 decisions are copied in once as history (source 'ledger_v1_decide').
--    paperworld_skill_run_decide keeps working and now writes through the same
--    path, so the owner can change a decision with the full history kept.
--    The private note (<=280 chars) is readable only by its owner and is in NO view.
-- 3. Passport facts (generic for every Director): per run, and per run x skill.
--    Usage is the WHOLE run's (shared by its skills, never per skill); feedback
--    is the run's (associated with its skills, never a skill score).
-- ROLLBACK (keeps runs/usage): drop view public.paperworld_skill_run_skill_facts_v1,
--   public.paperworld_skill_run_facts_v1, public.paperworld_skill_run_latest_feedback_v1;
--   drop function public.paperworld_skill_run_feedback(uuid,text,text[],text);
--   re-run sql/paperworld_skill_ledger_v1.sql's decide function;
--   drop table public.paperworld_skill_run_feedback_v1;
--   alter table public.paperworld_skill_runs_v1 drop column if exists result_message_id, ...;
begin;
-- ---------- 1. result linking ----------
alter table public.paperworld_skill_runs_v1
 add column if not exists result_message_id uuid references public.paperworld_agent_messages(id) on delete set null,
 add column if not exists result_kind text check (result_kind in ('director_reply','delegated_report','thursday_song')),
 add column if not exists result_link_status text check (result_link_status in ('linked','not_persisted','link_rejected','message_deleted')),
 add column if not exists result_linked_at timestamptz;
create unique index if not exists paperworld_skill_runs_one_run_per_message
 on public.paperworld_skill_runs_v1(result_message_id) where result_message_id is not null;
create or replace function public.paperworld_skill_run_link_guard()
returns trigger language plpgsql security definer set search_path=public as $$
declare m record;expected_kind text;expected_agent text;
begin
 -- An existing link never changes (a deleted message clears it via ON DELETE SET NULL).
 if tg_op='UPDATE' and old.result_message_id is not null and new.result_message_id is distinct from old.result_message_id
  and new.result_message_id is not null then raise exception 'skill_run_link_immutable'; end if;
 -- The linked message was deleted (ON DELETE SET NULL): say so, never "linked".
 if tg_op='UPDATE' and new.result_message_id is null and old.result_message_id is not null then
  new.result_link_status:='message_deleted'; return new; end if;
 if new.result_message_id is null or (tg_op='UPDATE' and new.result_message_id is not distinct from old.result_message_id) then return new; end if;
 expected_kind:=case new.surface when 'chat' then 'director_reply' when 'delegation' then 'delegated_report'
  when 'thursday-song' then 'thursday_song' end;
 if expected_kind is null or new.result_kind is distinct from expected_kind then raise exception 'skill_run_link_kind'; end if;
 expected_agent:=case when new.result_kind='delegated_report' then 'matt' else new.director_id end;
 select msg.owner_id,msg.role,msg.created_at,t.owner_id as thread_owner,t.agent_id into m
  from public.paperworld_agent_messages msg join public.paperworld_agent_threads t on t.id=msg.thread_id
  where msg.id=new.result_message_id;
 if not found then raise exception 'skill_run_link_message_missing'; end if;
 if m.owner_id<>new.owner_id or m.thread_owner<>new.owner_id then raise exception 'skill_run_link_owner'; end if;
 if m.agent_id<>expected_agent then raise exception 'skill_run_link_scope'; end if;
 if m.role<>'agent' then raise exception 'skill_run_link_role'; end if;
 if m.created_at<new.started_at then raise exception 'skill_run_link_older_message'; end if;
 new.result_link_status:='linked';
 return new;
end $$;
revoke all on function public.paperworld_skill_run_link_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_run_link_guard on public.paperworld_skill_runs_v1;
create trigger paperworld_skill_run_link_guard before insert or update of result_message_id,result_kind
 on public.paperworld_skill_runs_v1 for each row execute function public.paperworld_skill_run_link_guard();
-- ---------- 2. feedback history ----------
create table if not exists public.paperworld_skill_run_feedback_v1(
 seq bigint generated always as identity primary key,
 run_id uuid not null references public.paperworld_skill_runs_v1(run_id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 verdict text not null check (verdict in ('useful','needs_work')),
 reasons text[] not null default '{}' check (cardinality(reasons)<=6 and reasons <@ array['ignored_brief','wrong_style',
  'weak_lyrics','incomplete_package','too_long','other']::text[]),
 note text check (note is null or char_length(note) between 1 and 280),
 source text not null default 'owner' check (source in ('owner','ledger_v1_decide')),
 created_at timestamptz not null default now());
create index if not exists paperworld_skill_feedback_run on public.paperworld_skill_run_feedback_v1(run_id,seq desc);
alter table public.paperworld_skill_run_feedback_v1 enable row level security;
revoke all on public.paperworld_skill_run_feedback_v1 from public,anon,authenticated;
grant select on public.paperworld_skill_run_feedback_v1 to authenticated;
grant all on public.paperworld_skill_run_feedback_v1 to service_role;
drop policy if exists skill_feedback_owner_select on public.paperworld_skill_run_feedback_v1;
create policy skill_feedback_owner_select on public.paperworld_skill_run_feedback_v1
 for select to authenticated using ((select auth.uid())=owner_id);
-- Keep earlier v1/v2 decisions as history, once.
insert into public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,source,created_at)
select r.run_id,r.owner_id,case r.owner_acceptance when 'accepted' then 'useful' else 'needs_work' end,'ledger_v1_decide',r.owner_decided_at
from public.paperworld_skill_runs_v1 r
where r.owner_acceptance is not null
 and not exists(select 1 from public.paperworld_skill_run_feedback_v1 f where f.run_id=r.run_id);
-- The latest row is the truth; the runs columns mirror it for v1/v2 readers.
create or replace function public.paperworld_skill_feedback_mirror()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 update public.paperworld_skill_runs_v1 set owner_acceptance=case new.verdict when 'useful' then 'accepted' else 'rejected' end,
  owner_decided_at=new.created_at where run_id=new.run_id;
 return new;
end $$;
revoke all on function public.paperworld_skill_feedback_mirror() from public,anon,authenticated;
drop trigger if exists paperworld_skill_feedback_mirror on public.paperworld_skill_run_feedback_v1;
create trigger paperworld_skill_feedback_mirror after insert on public.paperworld_skill_run_feedback_v1
 for each row execute function public.paperworld_skill_feedback_mirror();
create or replace view public.paperworld_skill_run_latest_feedback_v1 with (security_invoker=true) as
select distinct on (f.run_id) f.run_id,f.owner_id,f.verdict,f.reasons,f.source,f.created_at as decided_at,
 (select count(*) from public.paperworld_skill_run_feedback_v1 h where h.run_id=f.run_id)::integer as changes
from public.paperworld_skill_run_feedback_v1 f order by f.run_id,f.seq desc;
revoke all on public.paperworld_skill_run_latest_feedback_v1 from public,anon;
grant select on public.paperworld_skill_run_latest_feedback_v1 to authenticated,service_role;
-- One internal path for every owner decision (not callable directly).
create or replace function public.paperworld_skill_run_feedback_internal(p_run uuid,p_verdict text,p_reasons text[],p_note text,p_require_link boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.paperworld_skill_runs_v1%rowtype;n integer;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if p_verdict is null or p_verdict not in ('useful','needs_work') then return '{"state":"bad_verdict"}'::jsonb; end if;
 if p_note is not null and (char_length(btrim(p_note))=0 or char_length(p_note)>280) then return '{"state":"bad_note"}'::jsonb; end if;
 if cardinality(coalesce(p_reasons,'{}'))>6 or not (coalesce(p_reasons,'{}') <@ array['ignored_brief','wrong_style','weak_lyrics',
  'incomplete_package','too_long','other']::text[]) then return '{"state":"bad_reasons"}'::jsonb; end if;
 select * into r from public.paperworld_skill_runs_v1 where run_id=p_run and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_open"}'::jsonb; end if;
 if r.technical_status='started' then return '{"state":"not_open"}'::jsonb; end if;
 if p_require_link and r.result_link_status is distinct from 'linked' then return '{"state":"not_linked"}'::jsonb; end if;
 select count(*) into n from public.paperworld_skill_run_feedback_v1 where run_id=p_run;
 if n>=50 then return '{"state":"too_many_changes"}'::jsonb; end if;
 insert into public.paperworld_skill_run_feedback_v1(run_id,owner_id,verdict,reasons,note,source)
 values (p_run,r.owner_id,p_verdict,coalesce(p_reasons,'{}'),nullif(btrim(p_note),''),'owner');
 return jsonb_build_object('state',p_verdict,'runId',p_run,'changes',n+1);
end $$;
revoke all on function public.paperworld_skill_run_feedback_internal(uuid,text,text[],text,boolean) from public,anon,authenticated;
-- Owner feedback on a linked result (the app's buttons).
create or replace function public.paperworld_skill_run_feedback(p_run uuid,p_verdict text,p_reasons text[] default '{}',p_note text default null)
returns jsonb language sql security definer set search_path=public as $$
 select public.paperworld_skill_run_feedback_internal(p_run,p_verdict,p_reasons,p_note,true) $$;
revoke all on function public.paperworld_skill_run_feedback(uuid,text,text[],text) from public,anon;
grant execute on function public.paperworld_skill_run_feedback(uuid,text,text[],text) to authenticated;
-- The v1 entry point keeps working, through the same path (now changeable, with history).
create or replace function public.paperworld_skill_run_decide(p_run uuid,p_accept boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare res jsonb;
begin
 if p_accept is null then return '{"state":"denied"}'::jsonb; end if;
 res:=public.paperworld_skill_run_feedback_internal(p_run,case when p_accept then 'useful' else 'needs_work' end,'{}',null,false);
 if res->>'state'='useful' then return jsonb_build_object('state','accepted','runId',p_run); end if;
 if res->>'state'='needs_work' then return jsonb_build_object('state','rejected','runId',p_run); end if;
 return res;
end $$;
revoke all on function public.paperworld_skill_run_decide(uuid,boolean) from public,anon;
grant execute on function public.paperworld_skill_run_decide(uuid,boolean) to authenticated;
-- ---------- 3. Passport facts (generic, every Director) ----------
create or replace view public.paperworld_skill_run_facts_v1 with (security_invoker=true) as
select s.run_id,s.owner_id,s.director_id,s.surface,s.engine,s.started_at,s.finished_at,s.technical_status,s.effective_status,
 s.verified_result,s.verified_reason,s.model_calls,s.ai_credits_status,s.nano_aiu,s.usage_status,s.usage_reconciliation,
 jsonb_array_length(s.skills) as skill_count,s.skills,s.fallbacks,
 r.result_kind,r.result_link_status,r.result_message_id,
 lf.verdict as latest_verdict,lf.reasons as latest_reasons,lf.decided_at,coalesce(lf.changes,0) as feedback_changes
from public.paperworld_skill_runs_summary_v1 s
join public.paperworld_skill_runs_v1 r on r.run_id=s.run_id
left join public.paperworld_skill_run_latest_feedback_v1 lf on lf.run_id=s.run_id;
-- One row per run x skill. run_* columns are the WHOLE run's usage, shared by
-- every skill of that run: never sum them across skills (count distinct runs).
create or replace view public.paperworld_skill_run_skill_facts_v1 with (security_invoker=true) as
select f.run_id,f.owner_id,f.director_id,f.surface,f.started_at,f.effective_status,f.verified_result,
 e->>'name' as skill_name,e->>'version' as skill_version,e->>'contentSha256' as content_sha256,e->>'source' as skill_source,
 f.skill_count,(f.skill_count>1) as usage_shared_with_other_skills,
 f.model_calls as run_model_calls,f.nano_aiu as run_nano_aiu,f.ai_credits_status as run_ai_credits_status,
 f.latest_verdict as associated_run_verdict,f.result_link_status
from public.paperworld_skill_run_facts_v1 f cross join lateral jsonb_array_elements(f.skills) e;
revoke all on public.paperworld_skill_run_facts_v1,public.paperworld_skill_run_skill_facts_v1 from public,anon;
grant select on public.paperworld_skill_run_facts_v1,public.paperworld_skill_run_skill_facts_v1 to authenticated,service_role;
commit;
