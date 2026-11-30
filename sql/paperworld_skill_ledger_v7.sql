-- PAPERWORLD — Skills Engine V2, PR 7: blind A/B evaluation of a skill proposal (2026-12-04). Safe to re-run.
-- ADDITIVE on top of v1-v6 (install after v6). DISABLED by default and FAIL-CLOSED:
-- every new RPC first checks paperworld_skill_proposals_enabled() (false when the
-- flag is false or the settings row is missing). Nothing here calls a model:
-- the server's runner does, ONE call per request, only after the owner's separate
-- cost approval, never retried.
--  1. evaluation lifecycle on paperworld_skill_evaluations_v1:
--     planned (server prepared 4 synthetic cases, random A/B order from a server
--     seed) -> running (owner approved the cost: exactly 8 model calls) ->
--     awaiting_owner (all 8 replies recorded) -> done (owner chose for all 4;
--     the order is revealed only now) | cancelled (a call failed, or the owner
--     cancelled; never retried — a new A/B needs a new cost approval).
--  2. one slot per item x version (old/new): claimed ONCE, then recorded or
--     failed; the budget (8) is enforced in the database.
--  3. every reply is stored as an EVALUATION run (run_purpose='evaluation', never
--     production experience) linked to the item, and as an A/B output that does
--     not say which version wrote it.
--  4. approval to APPLY names ONE evaluation and verifies its frozen records: a
--     done, ACCEPTED blind A/B on the synthetic set for this proposal (the
--     conservative rule: the new version wins at least 3 of 4, loses none, no
--     "both insufficient", at most 1 tie; the deterministic checks of PR 3 pass
--     for every new reply and nothing regresses against the old one), the latest
--     evaluation of the proposal, its records hash recomputed and unchanged
--     (items, choices, runs, outputs, checks), 8 evaluation runs with the right
--     skill hash on the right side and the served model, the latest public text
--     approved, the proposal approved.
--  7. ONE active call per evaluation; a slot that never finished (timeout, server
--     restart, storage failure) is never retried: the owner cancels. Rejecting,
--     withdrawing or reclassifying a proposal cancels its open evaluations.
--  8. usage per call from the SDK (served model, calls, nano-AIU); unknown stays
--     unknown (counted apart, never 0).
--  9. old/new stays hidden until the end everywhere the owner can read: the
--     slot order is random, output timestamps and checks are not readable, and
--     evaluation runs are hidden (restrictive RLS) until the evaluation ends.
--  5. a snapshot linked to a proposal can no longer be DELETED either (except when
--     its owner's account itself is deleted).
--  6. the evidence is verified field by field against the snapshot (no extra keys).
-- ROLLBACK: drop the v7 functions/triggers, paperworld_skill_ab_calls_v1 and
--   paperworld_skill_eval_outputs_v1; drop the added evaluation/item columns; re-run v6.
begin;
-- ---------- history events ----------
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_event_check;
alter table public.paperworld_skill_evolution_v1 add constraint paperworld_skill_evolution_v1_event_check check (event in
 ('baseline','proposed','approved','rejected','evaluated','deployed','rolled_back','no_change_needed',
  'reclassified','ab_requested','withdrawn','public_text_approved','public_text_changes_requested','public_text_revised','apply_approved',
  'ab_prepared','ab_cost_approved','ab_cancelled'));
-- ---------- 5. linked snapshots: no delete ----------
create or replace function public.paperworld_skill_analysis_linked_delete_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- Account deletion cascades everything of that owner: allowed.
 if not exists(select 1 from auth.users u where u.id=old.owner_id) then return old; end if;
 if exists(select 1 from public.paperworld_skill_proposals_v1 p where old.id=any(p.analysis_ids)) then
  raise exception 'skill_analysis_snapshot_immutable'; end if;
 return old;
end $$;
revoke all on function public.paperworld_skill_analysis_linked_delete_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_analysis_linked_delete_guard on public.paperworld_skill_analysis_v1;
create trigger paperworld_skill_analysis_linked_delete_guard before delete on public.paperworld_skill_analysis_v1
 for each row execute function public.paperworld_skill_analysis_linked_delete_guard();
-- ---------- 6. the evidence equals the snapshot, field by field ----------
create or replace function public.paperworld_skill_evidence_matches(e jsonb,a public.paperworld_skill_analysis_v1)
returns boolean language plpgsql stable set search_path='' as $$
declare r text;c jsonb;k text;
begin
 if e is null or jsonb_typeof(e) is distinct from 'object' or a.id is null then return false; end if;
 for k in select jsonb_object_keys(e) loop
  if k not in ('reason','attributed','shared','needsWork','rated','independentRequests','runs','distinctWeeks','distinctBriefs',
   'model','surface','engine','causality','verification') then return false; end if;
 end loop;
 r:=e->>'reason';c:=a.reason_counts->r;
 if r is null or c is null or jsonb_typeof(c) is distinct from 'object' then return false; end if;
 if (e->>'attributed') is distinct from (c->>'attributed') or (e->>'shared') is distinct from (c->>'shared')
  or (e->>'distinctBriefs') is distinct from (c->>'distinctBriefs')
  or (e->>'rated') is distinct from a.rated::text or (e->>'independentRequests') is distinct from a.independent_requests::text
  or (e->>'runs') is distinct from a.runs::text or (e->>'distinctWeeks') is distinct from a.distinct_weeks::text
  or (e->>'model') is distinct from a.model or (e->>'surface') is distinct from a.surface then return false; end if;
 if jsonb_typeof(e->'needsWork') is distinct from 'number' or (e->>'needsWork')::numeric<(c->>'needsWork')::numeric or (e->>'needsWork')::numeric>a.rated then return false; end if;
 if e ? 'causality' and e->>'causality'<>'possible_cause_not_proven' then return false; end if;
 if e ? 'verification' and e->>'verification' not in ('server_recomputed','unverified_offline') then return false; end if;
 if a.rated>a.independent_requests or a.independent_requests>a.runs or (c->>'attributed')::int>(c->>'needsWork')::int then return false; end if;
 return true;
end $$;
revoke all on function public.paperworld_skill_evidence_matches(jsonb,public.paperworld_skill_analysis_v1) from public,anon,authenticated;
-- Submit (v6 behaviour) with the full evidence check after the snapshot values are known.
create or replace function public.paperworld_skill_proposal_verified(p public.paperworld_skill_proposals_v1)
returns boolean language sql stable security definer set search_path='' as $$
 select cardinality(p.analysis_ids)>0
  and exists(select 1 from public.paperworld_skill_proposal_details_v1 d where d.proposal_id=p.id and d.owner_id=p.owner_id and d.verification='server_verified'
   and p.diff_sha256=public.paperworld_sha256_text(d.diff))
  and not exists(select 1 from unnest(p.analysis_ids) x(id) left join public.paperworld_skill_analysis_v1 a on a.id=x.id
   where a.id is null or a.owner_id<>p.owner_id or a.director_id<>p.director_id or a.skill_name<>p.skill_name
    or a.skill_version<>p.from_version or a.content_sha256<>p.from_content_sha256 or a.outcome<>'candidate'
    or not public.paperworld_skill_evidence_matches(p.evidence,a))
$$;
revoke all on function public.paperworld_skill_proposal_verified(public.paperworld_skill_proposals_v1) from public,anon,authenticated;
-- The submit RPC refuses an evidence that does not match the snapshot it would store.
create or replace function public.paperworld_skill_proposal_evidence_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare a public.paperworld_skill_analysis_v1%rowtype;
begin
 if cardinality(new.analysis_ids)=0 then return new; end if;
 select * into a from public.paperworld_skill_analysis_v1 where id=new.analysis_ids[1];
 if not public.paperworld_skill_evidence_matches(new.evidence,a) then raise exception 'skill_proposal_evidence_mismatch'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_proposal_evidence_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_proposal_evidence_guard on public.paperworld_skill_proposals_v1;
create trigger paperworld_skill_proposal_evidence_guard before insert on public.paperworld_skill_proposals_v1
 for each row execute function public.paperworld_skill_proposal_evidence_guard();
-- ---------- 1. evaluation lifecycle columns ----------
alter table public.paperworld_skill_evaluations_v1
 add column if not exists cost_max_calls integer check (cost_max_calls=8),
 add column if not exists cost_approved_at timestamptz,
 add column if not exists calls_started integer not null default 0 check (calls_started between 0 and 8),
 add column if not exists calls_succeeded integer not null default 0 check (calls_succeeded between 0 and 8),
 add column if not exists calls_failed integer not null default 0 check (calls_failed between 0 and 8),
 add column if not exists surface text check (surface in ('chat','delegation','thursday-song')),
 add column if not exists result jsonb check (result is null or jsonb_typeof(result)='object'),
 add column if not exists accepted boolean,
 add column if not exists records_sha256 text check (records_sha256 ~ '^[0-9a-f]{64}$'),
 add column if not exists usage_known_calls integer not null default 0 check (usage_known_calls>=0),
 add column if not exists usage_nano_aiu bigint not null default 0 check (usage_nano_aiu>=0),
 add column if not exists usage_unknown_calls integer not null default 0 check (usage_unknown_calls>=0),
 add column if not exists finished_at timestamptz;
alter table public.paperworld_skill_evaluation_items_v1
 add column if not exists brief text check (brief is null or char_length(brief) between 1 and 600);
grant select (brief) on public.paperworld_skill_evaluation_items_v1 to authenticated;
-- ---------- 2. call slots (server only; they reveal old/new, so the owner cannot read them) ----------
create table if not exists public.paperworld_skill_ab_calls_v1(
 item_id uuid not null references public.paperworld_skill_evaluation_items_v1(id) on delete cascade,
 version_side text not null check (version_side in ('old','new')),
 evaluation_id uuid not null references public.paperworld_skill_evaluations_v1(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 status text not null default 'started' check (status in ('started','succeeded','failed')),
 error_code text check (error_code ~ '^[a-z_]{1,60}$'),
 checks jsonb check (checks is null or jsonb_typeof(checks)='object'),
 served_model text check (served_model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
 usage_status text check (usage_status in ('known','unknown')),
 model_calls integer check (model_calls>=0),
 nano_aiu bigint check (nano_aiu>=0),
 started_at timestamptz not null default now(),
 finished_at timestamptz,
 primary key (item_id,version_side));
alter table public.paperworld_skill_ab_calls_v1 enable row level security;
revoke all on public.paperworld_skill_ab_calls_v1 from public,anon,authenticated;
grant all on public.paperworld_skill_ab_calls_v1 to service_role;
-- One active call per evaluation, enforced by the database.
create unique index if not exists paperworld_skill_ab_one_active_call on public.paperworld_skill_ab_calls_v1(evaluation_id) where status='started';
-- ---------- 3. A/B outputs: what the owner compares (side a/b, never old/new; no timestamp readable) ----------
create table if not exists public.paperworld_skill_eval_outputs_v1(
 item_id uuid not null references public.paperworld_skill_evaluation_items_v1(id) on delete cascade,
 side text not null check (side in ('a','b')),
 owner_id uuid not null references auth.users(id) on delete cascade,
 reply text not null check (char_length(reply) between 1 and 12000),
 reply_sha256 text not null check (reply_sha256 ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key (item_id,side));
alter table public.paperworld_skill_eval_outputs_v1 enable row level security;
revoke all on public.paperworld_skill_eval_outputs_v1 from public,anon,authenticated;
-- created_at would tell the recording order: not readable by the owner.
grant select (item_id,side,owner_id,reply,reply_sha256) on public.paperworld_skill_eval_outputs_v1 to authenticated;
grant all on public.paperworld_skill_eval_outputs_v1 to service_role;
drop policy if exists paperworld_skill_eval_outputs_v1_owner_select on public.paperworld_skill_eval_outputs_v1;
create policy paperworld_skill_eval_outputs_v1_owner_select on public.paperworld_skill_eval_outputs_v1 for select to authenticated
 using ((select auth.uid())=owner_id);
create or replace function public.paperworld_skill_eval_output_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then raise exception 'skill_eval_output_immutable'; end if;
 if new.reply_sha256<>public.paperworld_sha256_text(new.reply) then raise exception 'skill_proposal_hash_mismatch'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_eval_output_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_eval_output_guard on public.paperworld_skill_eval_outputs_v1;
create trigger paperworld_skill_eval_output_guard before insert or update on public.paperworld_skill_eval_outputs_v1
 for each row execute function public.paperworld_skill_eval_output_guard();
-- Evaluation runs carry the skill hash: hidden from the owner until their evaluation ends.
create or replace function public.paperworld_skill_eval_run_revealed(p_run uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.paperworld_skill_evaluation_items_v1 i join public.paperworld_skill_evaluations_v1 v on v.id=i.evaluation_id
  where (i.run_a=p_run or i.run_b=p_run) and v.status in ('done','cancelled')) $$;
revoke all on function public.paperworld_skill_eval_run_revealed(uuid) from public,anon;
grant execute on function public.paperworld_skill_eval_run_revealed(uuid) to authenticated;
drop policy if exists paperworld_skill_runs_v1_eval_hidden on public.paperworld_skill_runs_v1;
create policy paperworld_skill_runs_v1_eval_hidden on public.paperworld_skill_runs_v1 as restrictive for select to authenticated
 using (run_purpose<>'evaluation' or public.paperworld_skill_eval_run_revealed(run_id));
-- ---------- closing a proposal cancels its open evaluations (no further call) ----------
create or replace function public.paperworld_skill_proposal_closed_cancels_ab()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status in ('rejected','withdrawn','superseded') and old.status is distinct from new.status then
  update public.paperworld_skill_evaluations_v1 set status='cancelled',finished_at=now()
   where proposal_id=new.id and status in ('planned','running','awaiting_owner');
  if found then
   insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
   values (new.owner_id,new.director_id,new.skill_name,'ab_cancelled',new.from_version,new.from_content_sha256,new.id,'proposal_closed');
  end if;
 end if;
 return null;
end $$;
revoke all on function public.paperworld_skill_proposal_closed_cancels_ab() from public,anon,authenticated;
drop trigger if exists paperworld_skill_proposal_closed_cancels_ab on public.paperworld_skill_proposals_v1;
create trigger paperworld_skill_proposal_closed_cancels_ab after update of status on public.paperworld_skill_proposals_v1
 for each row execute function public.paperworld_skill_proposal_closed_cancels_ab();
-- ---------- prepare (server): 4 synthetic cases, a NEW random order per attempt ----------
create or replace function public.paperworld_skill_ab_prepare_v1(p_owner uuid,p_proposal uuid,p_model text,p_settings_sha256 text,p_surface text,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;eid uuid;it jsonb;mapping text;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_proposal and owner_id=p_owner for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p.status not in ('presented','approved') then return '{"state":"not_open"}'::jsonb; end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id;
 if d.ab_requested_at is null then return '{"state":"ab_not_requested"}'::jsonb; end if;
 if d.apply_status='approved' then return '{"state":"already_decided"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_evaluations_v1 v where v.proposal_id=p.id and v.status in ('planned','running','awaiting_owner'))
  then return '{"state":"evaluation_open"}'::jsonb; end if;
 if p_model is null or p_model !~ '^[A-Za-z0-9._-]{1,80}$' or p_settings_sha256 !~ '^[0-9a-f]{64}$' or p_surface not in ('chat','delegation','thursday-song')
  or (p.evidence->>'model') is distinct from p_model or (p.evidence->>'surface') is distinct from p_surface
 then return '{"state":"bad_settings"}'::jsonb; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<>4
  or (select count(distinct x->>'case_ref') from jsonb_array_elements(p_items) x)<>4
  or exists(select 1 from jsonb_array_elements(p_items) x where x->>'case_ref' !~ '^synthetic:[a-z0-9-]{1,60}$'
   or jsonb_typeof(x->'a_is_new') is distinct from 'boolean' or char_length(coalesce(x->>'brief',''))not between 1 and 600)
 then return '{"state":"bad_items"}'::jsonb; end if;
 -- A new attempt never reuses the A/B mapping of an earlier evaluation of this proposal.
 mapping:=(select string_agg((x->>'case_ref')||'='||(x->>'a_is_new'),',' order by x->>'case_ref') from jsonb_array_elements(p_items) x);
 if exists(select 1 from public.paperworld_skill_evaluations_v1 v where v.proposal_id=p.id and mapping=(select string_agg(i.case_ref||'='||i.a_is_new::text,',' order by i.case_ref)
   from public.paperworld_skill_evaluation_items_v1 i where i.evaluation_id=v.id)) then return '{"state":"mapping_reused"}'::jsonb; end if;
 insert into public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256,
  status,cost_max_calls,surface)
 values (p.owner_id,p.id,'blind_ab','synthetic',p_model,p_settings_sha256,p.from_content_sha256,p.to_content_sha256,'planned',8,p_surface)
 returning id into eid;
 for it in select * from jsonb_array_elements(p_items) loop
  insert into public.paperworld_skill_evaluation_items_v1(evaluation_id,owner_id,case_ref,a_is_new,brief)
  values (eid,p.owner_id,it->>'case_ref',(it->>'a_is_new')::boolean,it->>'brief');
 end loop;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'ab_prepared',p.from_version,p.from_content_sha256,p.id,'synthetic_cases_cost_not_approved');
 return jsonb_build_object('state','planned','id',eid,'maxCalls',8);
end $$;
revoke all on function public.paperworld_skill_ab_prepare_v1(uuid,uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_skill_ab_prepare_v1(uuid,uuid,text,text,text,jsonb) to service_role;
-- ---------- the owner's SEPARATE cost approval (exactly 8 calls) ----------
create or replace function public.paperworld_skill_ab_cost_approve_v1(p_eval uuid,p_max_calls integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.paperworld_skill_evaluations_v1%rowtype;p public.paperworld_skill_proposals_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into v from public.paperworld_skill_evaluations_v1 where id=p_eval and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if v.status<>'planned' or v.cost_approved_at is not null then return jsonb_build_object('state','already_decided','status',v.status); end if;
 if p_max_calls is distinct from v.cost_max_calls then return '{"state":"bad_budget"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=v.proposal_id;
 if p.status not in ('presented','approved') then return '{"state":"not_open"}'::jsonb; end if;
 update public.paperworld_skill_evaluations_v1 set cost_approved_at=now(),status='running' where id=v.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'ab_cost_approved',p.from_version,p.from_content_sha256,p.id,'owner_approved_eight_calls');
 return jsonb_build_object('state','cost_approved','maxCalls',v.cost_max_calls);
end $$;
revoke all on function public.paperworld_skill_ab_cost_approve_v1(uuid,integer) from public,anon;
grant execute on function public.paperworld_skill_ab_cost_approve_v1(uuid,integer) to authenticated;
-- ---------- claim ONE slot (server): once per item x version, one active at a time, random order ----------
create or replace function public.paperworld_skill_ab_claim_v1(p_owner uuid,p_eval uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.paperworld_skill_evaluations_v1%rowtype;i public.paperworld_skill_evaluation_items_v1%rowtype;s text;iid uuid;pst text;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into v from public.paperworld_skill_evaluations_v1 where id=p_eval and owner_id=p_owner for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 select status into pst from public.paperworld_skill_proposals_v1 where id=v.proposal_id;
 if pst not in ('presented','approved') then return '{"state":"proposal_closed"}'::jsonb; end if;
 if v.status<>'running' or v.cost_approved_at is null then return jsonb_build_object('state','not_running','status',v.status); end if;
 -- One call at a time; a call that never finished (timeout, restart) blocks: never retried.
 if exists(select 1 from public.paperworld_skill_ab_calls_v1 c where c.evaluation_id=v.id and c.status='started') then return '{"state":"call_in_progress"}'::jsonb; end if;
 if v.calls_started>=v.cost_max_calls then return '{"state":"budget_exhausted"}'::jsonb; end if;
 -- A random slot never attempted (the recording order tells nothing about old/new).
 select it.id,x.side into iid,s from public.paperworld_skill_evaluation_items_v1 it cross join (values ('old'),('new')) x(side)
  where it.evaluation_id=v.id and not exists(select 1 from public.paperworld_skill_ab_calls_v1 c where c.item_id=it.id and c.version_side=x.side)
  order by pg_catalog.random() limit 1;
 if iid is null then return '{"state":"nothing_left"}'::jsonb; end if;
 select * into i from public.paperworld_skill_evaluation_items_v1 where id=iid;
 insert into public.paperworld_skill_ab_calls_v1(item_id,version_side,evaluation_id,owner_id) values (i.id,s,v.id,v.owner_id);
 update public.paperworld_skill_evaluations_v1 set calls_started=calls_started+1 where id=v.id;
 return jsonb_build_object('state','claimed','item',i.id,'side',s,'caseRef',i.case_ref,'brief',i.brief,'model',v.model,'surface',v.surface,
  'settingsSha256',v.settings_sha256,
  'contentSha256',case when s='new' then v.new_content_sha256 else v.old_content_sha256 end,'call',v.calls_started+1,'maxCalls',v.cost_max_calls);
end $$;
revoke all on function public.paperworld_skill_ab_claim_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.paperworld_skill_ab_claim_v1(uuid,uuid) to service_role;
-- Usage of one call (served model, calls, nano-AIU) into the slot and the evaluation's totals.
create or replace function public.paperworld_skill_ab_usage(p_eval uuid,p_item uuid,p_side text,p_usage jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare known boolean:=jsonb_typeof(p_usage->'calls')='number' and (p_usage->>'calls')::int>=0;
 nano bigint:=case when jsonb_typeof(p_usage->'nanoAiu')='number' and (p_usage->>'nanoAiu')::numeric>=0 then (p_usage->>'nanoAiu')::bigint end;
 served text:=case when p_usage->>'servedModel' ~ '^[A-Za-z0-9._:/-]{1,120}$' then p_usage->>'servedModel' end;
begin
 update public.paperworld_skill_ab_calls_v1 set served_model=served,usage_status=case when known and nano is not null then 'known' else 'unknown' end,
  model_calls=case when known then (p_usage->>'calls')::int end,nano_aiu=nano where item_id=p_item and version_side=p_side;
 -- Unknown usage is counted apart, never added as 0.
 update public.paperworld_skill_evaluations_v1 set
  usage_known_calls=usage_known_calls+case when known and nano is not null then (p_usage->>'calls')::int else 0 end,
  usage_nano_aiu=usage_nano_aiu+case when known and nano is not null then nano else 0 end,
  usage_unknown_calls=usage_unknown_calls+case when known and nano is not null then 0 else 1 end where id=p_eval;
end $$;
revoke all on function public.paperworld_skill_ab_usage(uuid,uuid,text,jsonb) from public,anon,authenticated;
-- ---------- record a reply (server): an EVALUATION run + an A/B output + the checks ----------
create or replace function public.paperworld_skill_ab_record_v1(p_owner uuid,p_item uuid,p_side text,p_reply text,p_skills jsonb,p_prompt_sha256 text,
 p_settings_sha256 text,p_checks jsonb,p_usage jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.paperworld_skill_evaluations_v1%rowtype;i public.paperworld_skill_evaluation_items_v1%rowtype;p public.paperworld_skill_proposals_v1%rowtype;
 c public.paperworld_skill_ab_calls_v1%rowtype;rid uuid:=gen_random_uuid();ab text;want text;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into i from public.paperworld_skill_evaluation_items_v1 where id=p_item and owner_id=p_owner;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 select * into v from public.paperworld_skill_evaluations_v1 where id=i.evaluation_id for update;
 select * into c from public.paperworld_skill_ab_calls_v1 where item_id=i.id and version_side=p_side for update;
 if not found or c.status<>'started' or v.status<>'running' then return '{"state":"not_claimed"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=v.proposal_id;
 want:=case when p_side='new' then v.new_content_sha256 else v.old_content_sha256 end;
 -- The SDK's own report: exactly one model call, served by the evaluation's model; same settings; the side's exact skill hash.
 if p_usage->>'servedModel' is distinct from v.model or jsonb_typeof(p_usage->'calls') is distinct from 'number' or (p_usage->>'calls')::int is distinct from 1
  or p_settings_sha256 is distinct from v.settings_sha256 or jsonb_typeof(p_skills) is distinct from 'array'
  or not exists(select 1 from jsonb_array_elements(p_skills) s where s->>'name'=p.skill_name and s->>'contentSha256'=want and s->>'source'='skill')
  or p_prompt_sha256 !~ '^[0-9a-f]{64}$' or p_reply is null or char_length(p_reply) not between 1 and 12000
  or jsonb_typeof(p_checks) is distinct from 'object' or jsonb_typeof(p_checks->'passed') is distinct from 'boolean' or jsonb_typeof(p_checks->'failed') is distinct from 'array'
 then return '{"state":"bad_record"}'::jsonb; end if;
 insert into public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,skills,requested_model,prompt_sha256,technical_status,finished_at,run_purpose)
 values (rid,p_owner,p.director_id,v.surface,'on',p_skills,v.model,p_prompt_sha256,'succeeded',now(),'evaluation');
 ab:=case when (p_side='new')=i.a_is_new then 'a' else 'b' end;
 if ab='a' then update public.paperworld_skill_evaluation_items_v1 set run_a=rid where id=i.id;
 else update public.paperworld_skill_evaluation_items_v1 set run_b=rid where id=i.id; end if;
 insert into public.paperworld_skill_eval_outputs_v1(item_id,side,owner_id,reply,reply_sha256) values (i.id,ab,p_owner,p_reply,public.paperworld_sha256_text(p_reply));
 update public.paperworld_skill_ab_calls_v1 set status='succeeded',finished_at=now(),checks=p_checks where item_id=i.id and version_side=p_side;
 perform public.paperworld_skill_ab_usage(v.id,i.id,p_side,p_usage);
 update public.paperworld_skill_evaluations_v1 set calls_succeeded=calls_succeeded+1,
  status=case when calls_succeeded+1=cost_max_calls then 'awaiting_owner' else status end where id=v.id;
 return jsonb_build_object('state','recorded','done',v.calls_succeeded+1,'of',v.cost_max_calls);
end $$;
revoke all on function public.paperworld_skill_ab_record_v1(uuid,uuid,text,text,jsonb,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_skill_ab_record_v1(uuid,uuid,text,text,jsonb,text,text,jsonb,jsonb) to service_role;
-- ---------- a failed call (server): no retry; the evaluation is cancelled; usage kept as known/unknown ----------
create or replace function public.paperworld_skill_ab_fail_v1(p_owner uuid,p_item uuid,p_side text,p_error text,p_usage jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.paperworld_skill_evaluations_v1%rowtype;i public.paperworld_skill_evaluation_items_v1%rowtype;p public.paperworld_skill_proposals_v1%rowtype;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into i from public.paperworld_skill_evaluation_items_v1 where id=p_item and owner_id=p_owner;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 select * into v from public.paperworld_skill_evaluations_v1 where id=i.evaluation_id for update;
 update public.paperworld_skill_ab_calls_v1 set status='failed',finished_at=now(),
  error_code=case when p_error ~ '^[a-z_]{1,60}$' then p_error else 'call_failed' end where item_id=i.id and version_side=p_side and status='started';
 if not found then return '{"state":"not_claimed"}'::jsonb; end if;
 perform public.paperworld_skill_ab_usage(v.id,i.id,p_side,coalesce(p_usage,'{}'::jsonb));
 update public.paperworld_skill_evaluations_v1 set calls_failed=calls_failed+1,
  status=case when status in ('planned','running','awaiting_owner') then 'cancelled' else status end,finished_at=coalesce(finished_at,now()) where id=v.id;
 select * into p from public.paperworld_skill_proposals_v1 where id=v.proposal_id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'ab_cancelled',p.from_version,p.from_content_sha256,p.id,'call_failed_no_retry');
 return '{"state":"cancelled"}'::jsonb;
end $$;
revoke all on function public.paperworld_skill_ab_fail_v1(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_skill_ab_fail_v1(uuid,uuid,text,text,jsonb) to service_role;
-- ---------- the server aborts before any call (e.g. the settings changed) ----------
create or replace function public.paperworld_skill_ab_abort_v1(p_owner uuid,p_eval uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.paperworld_skill_evaluations_v1%rowtype;p public.paperworld_skill_proposals_v1%rowtype;
begin
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into v from public.paperworld_skill_evaluations_v1 where id=p_eval and owner_id=p_owner for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if v.status not in ('planned','running','awaiting_owner') then return '{"state":"not_open"}'::jsonb; end if;
 update public.paperworld_skill_evaluations_v1 set status='cancelled',finished_at=now() where id=v.id;
 select * into p from public.paperworld_skill_proposals_v1 where id=v.proposal_id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'ab_cancelled',p.from_version,p.from_content_sha256,p.id,
  case when p_reason ~ '^[a-z_]{1,60}$' then p_reason else 'server_aborted' end);
 return '{"state":"cancelled"}'::jsonb;
end $$;
revoke all on function public.paperworld_skill_ab_abort_v1(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.paperworld_skill_ab_abort_v1(uuid,uuid,text) to service_role;
-- ---------- owner: cancel ----------
create or replace function public.paperworld_skill_ab_cancel_v1(p_eval uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.paperworld_skill_evaluations_v1%rowtype;p public.paperworld_skill_proposals_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into v from public.paperworld_skill_evaluations_v1 where id=p_eval and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if v.status not in ('planned','running','awaiting_owner') then return jsonb_build_object('state','already_decided','status',v.status); end if;
 update public.paperworld_skill_evaluations_v1 set status='cancelled',finished_at=now() where id=v.id;
 select * into p from public.paperworld_skill_proposals_v1 where id=v.proposal_id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'ab_cancelled',p.from_version,p.from_content_sha256,p.id,'owner_cancelled');
 return '{"state":"cancelled"}'::jsonb;
end $$;
revoke all on function public.paperworld_skill_ab_cancel_v1(uuid) from public,anon;
grant execute on function public.paperworld_skill_ab_cancel_v1(uuid) to authenticated;
-- The frozen fingerprint of an evaluation's records (items, choices, runs, outputs, checks, usage).
create or replace function public.paperworld_skill_ab_records_sha256(p_eval uuid)
returns text language sql stable security definer set search_path='' as $$
 select public.paperworld_sha256_text(coalesce(string_agg(
  i.id::text||'|'||i.case_ref||'|'||i.a_is_new::text||'|'||coalesce(i.owner_choice,'-')||'|'||coalesce(i.run_a::text,'-')||'|'||coalesce(i.run_b::text,'-')||'|'||
  coalesce((select string_agg(o.side||':'||o.reply_sha256,',' order by o.side) from public.paperworld_skill_eval_outputs_v1 o where o.item_id=i.id),'-')||'|'||
  coalesce((select string_agg(c.version_side||':'||c.status||':'||coalesce(c.checks::text,'-'),',' order by c.version_side)
   from public.paperworld_skill_ab_calls_v1 c where c.item_id=i.id),'-')||'|'||
  coalesce((select string_agg(r.run_id::text||':'||r.skills::text||':'||coalesce(r.requested_model,'-'),',' order by r.run_id)
   from public.paperworld_skill_runs_v1 r where r.run_id in (i.run_a,i.run_b)),'-'),
  E'\n' order by i.case_ref),'')) from public.paperworld_skill_evaluation_items_v1 i where i.evaluation_id=p_eval $$;
revoke all on function public.paperworld_skill_ab_records_sha256(uuid) from public,anon,authenticated;
-- ---------- owner: finish (all 4 chosen) -> deterministic checks + conservative acceptance -> reveal ----------
create or replace function public.paperworld_skill_ab_finalize_v1(p_eval uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.paperworld_skill_evaluations_v1%rowtype;p public.paperworld_skill_proposals_v1%rowtype;res jsonb;det jsonb;ok boolean;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into v from public.paperworld_skill_evaluations_v1 where id=p_eval and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if v.status<>'awaiting_owner' then return jsonb_build_object('state','not_open','status',v.status); end if;
 if (select count(*) from public.paperworld_skill_evaluation_items_v1 where evaluation_id=v.id and owner_choice is not null)<>4
  then return '{"state":"choices_missing"}'::jsonb; end if;
 -- Deterministic checks (PR 3) on the real replies: required failures of the new version, and regressions
 -- (a required check the old reply passed and the new reply fails).
 select jsonb_build_object(
  'newRequiredFailures',count(*) filter (where (cn.checks->>'passed')::boolean is distinct from true),
  'regressions',coalesce(sum((select count(*) from jsonb_array_elements_text(cn.checks->'failed') f
   where not (co.checks->'failed') ? f)),0),
  'oldRequiredFailures',count(*) filter (where (co.checks->>'passed')::boolean is distinct from true))
 into det from public.paperworld_skill_evaluation_items_v1 i
  join public.paperworld_skill_ab_calls_v1 cn on cn.item_id=i.id and cn.version_side='new'
  join public.paperworld_skill_ab_calls_v1 co on co.item_id=i.id and co.version_side='old'
  where i.evaluation_id=v.id;
 select jsonb_build_object(
  'newWins',count(*) filter (where (owner_choice='a' and a_is_new) or (owner_choice='b' and not a_is_new)),
  'oldWins',count(*) filter (where (owner_choice='a' and not a_is_new) or (owner_choice='b' and a_is_new)),
  'ties',count(*) filter (where owner_choice='tie'),'bothInsufficient',count(*) filter (where owner_choice='both_insufficient'),
  'items',jsonb_agg(jsonb_build_object('caseRef',case_ref,'choice',owner_choice,'newWasSide',case when a_is_new then 'a' else 'b' end) order by case_ref))
 into res from public.paperworld_skill_evaluation_items_v1 where evaluation_id=v.id;
 -- Conservative acceptance (owner decision): new wins >= 3 of 4, no loss, no "both insufficient",
 -- at most 1 tie, and the deterministic checks pass with no regression.
 ok:=(res->>'newWins')::int>=3 and (res->>'oldWins')::int=0 and (res->>'bothInsufficient')::int=0 and (res->>'ties')::int<=1
  and (det->>'newRequiredFailures')::int=0 and (det->>'regressions')::int=0;
 res:=res||jsonb_build_object('deterministic',det,'accepted',ok,
  'rule','new_wins_at_least_3_of_4_no_loss_no_both_insufficient_at_most_1_tie_checks_pass_no_regression',
  'usage',jsonb_build_object('knownCalls',v.usage_known_calls,'nanoAiu',v.usage_nano_aiu,'unknownCalls',v.usage_unknown_calls));
 update public.paperworld_skill_evaluations_v1 set status='done',result=res,accepted=ok,finished_at=now(),
  records_sha256=public.paperworld_skill_ab_records_sha256(v.id) where id=v.id;
 select * into p from public.paperworld_skill_proposals_v1 where id=v.proposal_id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'evaluated',p.to_version,p.to_content_sha256,p.id,case when ok then 'blind_ab_accepted' else 'blind_ab_not_accepted' end);
 return jsonb_build_object('state','done','accepted',ok,'result',res);
end $$;
revoke all on function public.paperworld_skill_ab_finalize_v1(uuid) from public,anon;
grant execute on function public.paperworld_skill_ab_finalize_v1(uuid) to authenticated;
-- An evaluation's records are frozen once it is done.
create or replace function public.paperworld_skill_evaluation_done_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.status='done' then raise exception 'skill_evaluation_immutable'; end if;
 return new;
end $$;
revoke all on function public.paperworld_skill_evaluation_done_guard() from public,anon,authenticated;
drop trigger if exists paperworld_skill_evaluation_done_guard on public.paperworld_skill_evaluations_v1;
create trigger paperworld_skill_evaluation_done_guard before update on public.paperworld_skill_evaluations_v1
 for each row execute function public.paperworld_skill_evaluation_done_guard();
-- ---------- 4. approval to APPLY: ONE named evaluation, verified and unchanged ----------
create or replace function public.paperworld_skill_ab_verified(p public.paperworld_skill_proposals_v1,p_eval uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.paperworld_skill_evaluations_v1 v
  where v.id=p_eval and v.proposal_id=p.id and v.owner_id=p.owner_id and v.kind='blind_ab' and v.eval_set='synthetic' and v.status='done'
   and v.accepted=true and (v.result->>'accepted')::boolean=true
   and (v.result->'deterministic'->>'newRequiredFailures')::int=0 and (v.result->'deterministic'->>'regressions')::int=0
   and v.cost_approved_at is not null and v.calls_succeeded=8 and v.calls_failed=0
   and v.old_content_sha256=p.from_content_sha256 and v.new_content_sha256=p.to_content_sha256
   and v.model=(p.evidence->>'model') and v.surface=(p.evidence->>'surface') and v.settings_sha256 ~ '^[0-9a-f]{64}$'
   -- the latest evaluation of this proposal, with records unchanged since it was finished
   and not exists(select 1 from public.paperworld_skill_evaluations_v1 w where w.proposal_id=p.id and w.created_at>v.created_at)
   and v.records_sha256=public.paperworld_skill_ab_records_sha256(v.id)
   and (select count(*) from public.paperworld_skill_evaluation_items_v1 i where i.evaluation_id=v.id)=4
   and (select count(*) from public.paperworld_skill_ab_calls_v1 c where c.evaluation_id=v.id and c.status='succeeded' and c.served_model=v.model and c.model_calls=1)=8
   and not exists(select 1 from public.paperworld_skill_evaluation_items_v1 i
    left join public.paperworld_skill_runs_v1 ra on ra.run_id=i.run_a
    left join public.paperworld_skill_runs_v1 rb on rb.run_id=i.run_b
    where i.evaluation_id=v.id and (i.owner_choice is null or i.case_ref !~ '^synthetic:'
     or ra.run_id is null or rb.run_id is null
     or ra.owner_id<>p.owner_id or rb.owner_id<>p.owner_id or ra.run_purpose<>'evaluation' or rb.run_purpose<>'evaluation'
     or ra.requested_model is distinct from v.model or rb.requested_model is distinct from v.model
     or ra.technical_status<>'succeeded' or rb.technical_status<>'succeeded'
     or not exists(select 1 from jsonb_array_elements(ra.skills) s where s->>'name'=p.skill_name
      and s->>'contentSha256'=case when i.a_is_new then v.new_content_sha256 else v.old_content_sha256 end)
     or not exists(select 1 from jsonb_array_elements(rb.skills) s where s->>'name'=p.skill_name
      and s->>'contentSha256'=case when i.a_is_new then v.old_content_sha256 else v.new_content_sha256 end)
     or (select count(*) from public.paperworld_skill_eval_outputs_v1 o where o.item_id=i.id and o.owner_id=p.owner_id
      and o.reply_sha256=public.paperworld_sha256_text(o.reply))<>2)))
$$;
revoke all on function public.paperworld_skill_ab_verified(public.paperworld_skill_proposals_v1,uuid) from public,anon,authenticated;
-- The v6 stub (no evaluation named) is replaced: approval to apply always names its evaluation.
drop function if exists public.paperworld_skill_apply_approve_v1(uuid,integer);
create or replace function public.paperworld_skill_apply_approve_v1(p_id uuid,p_expected_revision integer,p_evaluation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_skill_proposals_v1%rowtype;d public.paperworld_skill_proposal_details_v1%rowtype;t public.paperworld_skill_public_text_versions_v1%rowtype;
begin
 if auth.uid() is null then return '{"state":"denied"}'::jsonb; end if;
 if not public.paperworld_skill_proposals_enabled() then return '{"state":"disabled"}'::jsonb; end if;
 select * into p from public.paperworld_skill_proposals_v1 where id=p_id and owner_id=auth.uid() for update;
 if not found then return '{"state":"not_found"}'::jsonb; end if;
 if p_expected_revision is distinct from p.revision then return jsonb_build_object('state','stale','revision',p.revision); end if;
 if p.status<>'approved' then return '{"state":"proposal_not_approved"}'::jsonb; end if;
 if not public.paperworld_skill_proposal_verified(p) then return '{"state":"unverified"}'::jsonb; end if;
 select * into d from public.paperworld_skill_proposal_details_v1 where proposal_id=p.id for update;
 if d.apply_status='approved' then return '{"state":"already_decided"}'::jsonb; end if;
 select * into t from public.paperworld_skill_public_text_versions_v1 where proposal_id=p.id order by version desc limit 1;
 if not found or t.status<>'approved' then return '{"state":"public_text_not_approved"}'::jsonb; end if;
 if p_evaluation is null then return '{"state":"evaluation_required"}'::jsonb; end if;
 if exists(select 1 from public.paperworld_skill_evaluations_v1 v where v.id=p_evaluation and v.proposal_id=p.id and v.status='done' and v.accepted=false)
  then return '{"state":"evaluation_not_accepted"}'::jsonb; end if;
 if not public.paperworld_skill_ab_verified(p,p_evaluation) then return '{"state":"evaluation_incomplete"}'::jsonb; end if;
 update public.paperworld_skill_proposal_details_v1 set apply_status='approved',apply_decided_at=now() where proposal_id=p.id;
 update public.paperworld_skill_proposals_v1 set revision=revision+1 where id=p.id;
 insert into public.paperworld_skill_evolution_v1(owner_id,director_id,skill_name,event,version,content_sha256,proposal_id,reason_code)
 values (p.owner_id,p.director_id,p.skill_name,'apply_approved',p.from_version,p.from_content_sha256,p.id,'apply_approved_manual_pr_no_auto_merge');
 return jsonb_build_object('state','apply_approved','next','a_person_opens_a_draft_pr','evaluation',p_evaluation,'revision',p.revision+1);
end $$;
revoke all on function public.paperworld_skill_apply_approve_v1(uuid,integer,uuid) from public,anon;
grant execute on function public.paperworld_skill_apply_approve_v1(uuid,integer,uuid) to authenticated;
commit;
