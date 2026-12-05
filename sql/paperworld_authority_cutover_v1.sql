-- Shared Autonomy A1.8: the authority cut-over. INSTALLING this file changes nothing that runs today; ACTIVATING the
-- cut-over is a separate, owner-run step (paperworld_authority_cutover_activate_v1(), below).
-- Apply after sql/paperworld_execution_authority_v2.sql (re-applied with its A1.8 private-contract rule),
-- sql/paperworld_routine_contracts_v1.sql (A1.6) and sql/paperworld_source_contracts_v1.sql (A1.7).
-- Re-runnable. No schedules, no policy rows, no new capabilities, no grants to the browser.
--
-- What it installs:
--  1. paperworld_authority_cutover_v1: one settings row. cutover_at is NULL (inactive) until the owner activates. Nobody
--     can write it through the API (service_role included); a direct UPDATE or DELETE is refused, only the activation
--     and deactivation functions change it (and record it in paperworld_authority_cutover_events_v1).
--  2. Two TRUSTED columns on every mission, written only by the database:
--       authority_inserted_at  clock_timestamp() of the INSERT, taken after the settings row is locked; any value a
--                              writer sends is replaced; it never changes afterwards. Rows that exist before this file
--                              carry the installation time (always before any cut-over).
--       authority_era          'legacy' when the row was inserted while the cut-over was inactive, else 'contract'. It is
--                              the database's decision for that row and never changes afterwards.
--     created_at stays as it is and is NOT trusted for authority (a writer can send it).
--  3. The cut-over guard (trigger paperworld_authority_cutover_v1, runs before every other mission trigger): while the
--     cut-over is active, an INSERT without policy.contract (an object) is refused (authority_contract_required). A
--     retry or redo of a legacy row is an INSERT without a contract, so no new legacy descendant can exist. The settings
--     row is read FOR SHARE in the inserting transaction: an activation waits for inserts already running and every
--     later insert sees it (no insert can slip past a concurrent cut-over). A missing settings row refuses every
--     insert (authority_cutover_unavailable): fail closed.
--  4. Private contracts for the non-coding writers (Studio, Wellbeing): paperworld_v1_private_contract() and the routine
--     writer (the A1.6 writer plus one branch) give their reminders and drafts a non-executable contract instead of an
--     exemption. The mission API writes the same contract for owner drafts (server, A1.8).
--  5. paperworld_v5_authority_cutover_state(): {active, cutoverAt} for the server readers (service_role only).
--  6. paperworld_authority_legacy_open_v1: a read-only view of the legacy rows still open (no contract, not finished).
--  7. paperworld_authority_cutover_prerequisites_v1(): what the database can check before an activation.
--  8. (A1.8 review) While active, the guard re-checks the contract structure and attestation at every execution
--     boundary and refuses work while any authority guard is missing, disabled or replaced
--     (paperworld_authority_guards_intact_v1); initiative standing follows the ci_initiative contract provenance.
-- Existing rows are never changed: legacy missions keep the A0 rules (the A0 trigger and the readers' legacy reading)
-- and contract missions keep the v2 guard.
--
-- ACTIVATION (owner, SQL editor, after every prerequisite in docs/SHARED_AUTONOMY_A1_PLAN.md A1.8 holds):
--   select public.paperworld_authority_cutover_activate_v1();      -- refuses while a database prerequisite is missing
-- DEACTIVATION (the safe rollback of the activation; rows keep their era):
--   select public.paperworld_authority_cutover_deactivate_v1();
-- UNINSTALL: sql/paperworld_authority_cutover_v1_rollback.sql (deactivates first, restores the A1.6 routine writer).
begin;

-- 1. Settings (one row) and its history
create table if not exists public.paperworld_authority_cutover_v1(
 singleton boolean primary key default true check(singleton),
 cutover_at timestamptz,
 installed_at timestamptz not null default clock_timestamp(),
 changed_at timestamptz not null default clock_timestamp(),
 changed_by text not null default current_user
);
insert into public.paperworld_authority_cutover_v1(singleton) values(true) on conflict (singleton) do nothing;
alter table public.paperworld_authority_cutover_v1 enable row level security;
revoke all on public.paperworld_authority_cutover_v1 from public,anon,authenticated,service_role;
create table if not exists public.paperworld_authority_cutover_events_v1(
 id bigint generated always as identity primary key,
 action text not null check(action in ('activated','deactivated')),
 cutover_at timestamptz,
 at timestamptz not null default clock_timestamp(),
 by_role text not null default current_user
);
alter table public.paperworld_authority_cutover_events_v1 enable row level security;
revoke all on public.paperworld_authority_cutover_events_v1 from public,anon,authenticated,service_role;

-- Only the activation and deactivation functions change the settings row; it is never deleted.
create or replace function public.paperworld_authority_cutover_settings_v1()
returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' or current_setting('paperworld.authority_cutover',true) is distinct from 'change'
  or new.singleton is distinct from old.singleton or new.installed_at is distinct from old.installed_at then
  raise exception 'authority_cutover_settings_protected' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_authority_cutover_settings_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_authority_cutover_settings_v1 on public.paperworld_authority_cutover_v1;
create trigger paperworld_authority_cutover_settings_v1 before update or delete on public.paperworld_authority_cutover_v1
 for each row execute function public.paperworld_authority_cutover_settings_v1();
create or replace function public.paperworld_authority_cutover_events_v1()
returns trigger language plpgsql set search_path='' as $$
begin raise exception 'authority_cutover_events_append_only' using errcode='42501'; end $$;
revoke all on function public.paperworld_authority_cutover_events_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_authority_cutover_events_v1 on public.paperworld_authority_cutover_events_v1;
create trigger paperworld_authority_cutover_events_v1 before update or delete on public.paperworld_authority_cutover_events_v1
 for each row execute function public.paperworld_authority_cutover_events_v1();

-- 2. The trusted columns. Existing rows get a constant (fast default: no rewrite, no trigger fires); the default is then
-- dropped, so a row inserted without the guard below fails (NOT NULL): the guard is the only writer.
do $$
begin
 if not exists(select 1 from information_schema.columns where table_schema='public'
   and table_name='paperworld_autonomous_missions_v5' and column_name='authority_inserted_at') then
  execute format('alter table public.paperworld_autonomous_missions_v5 add column authority_inserted_at timestamptz not null default %L',
   clock_timestamp());
 end if;
 if not exists(select 1 from information_schema.columns where table_schema='public'
   and table_name='paperworld_autonomous_missions_v5' and column_name='authority_era') then
  alter table public.paperworld_autonomous_missions_v5 add column authority_era text not null default 'legacy'
   constraint paperworld_authority_era_v1 check(authority_era in ('legacy','contract'));
 end if;
end $$;
alter table public.paperworld_autonomous_missions_v5 alter column authority_inserted_at drop default;
alter table public.paperworld_autonomous_missions_v5 alter column authority_era drop default;

-- 3. The cut-over guard
-- A1.8 review: while the cut-over is active this guard does not rely on the other guards being present. It checks, at
-- every INSERT and at every execution boundary (an UPDATE that sets or changes the engine or spec, or moves a row into
-- an executable status), that every authority guard is installed and enabled (paperworld_authority_guards_intact_v1),
-- and for a contract row it re-checks the contract's structure (the registry's own check) and its attestation for
-- exactly this row (an inserted executable row only by an attested parent). A forged contract, or work started while a
-- guard is disabled, dropped or replaced, is refused here (authority_guards_unavailable, authority_contract_invalid,
-- authority_contract_unverified). The v2 guard checks this guard in turn (it refuses executable work while the
-- cut-over is active and this trigger is not enabled), so disabling one of them is never enough.
-- The guard functions as installed: every function an authority trigger runs or calls, with a digest of its body,
-- security and search_path, recorded when this file is applied (at the end, below). A function replaced afterwards
-- (create or replace, alter function) no longer matches and counts as a missing guard. Owner only; re-applying this
-- file (after the reviewed SQL files, in the documented order) records the reviewed versions again.
create table if not exists public.paperworld_authority_guard_digests_v1(
 fn text primary key,
 digest text not null,
 recorded_at timestamptz not null default clock_timestamp()
);
alter table public.paperworld_authority_guard_digests_v1 enable row level security;
revoke all on public.paperworld_authority_guard_digests_v1 from public,anon,authenticated,service_role;
create or replace function public.paperworld_authority_guard_functions_v1()
returns text[] language sql immutable set search_path='' as $$
 select array['public.paperworld_authority_cutover_guard_v1()','public.paperworld_authority_guards_intact_v1()',
  'public.paperworld_authority_guard_functions_v1()','public.paperworld_authority_guard_digest_v1(regprocedure)',
  'public.paperworld_execution_authority_v1()','public.paperworld_execution_authority_v2()',
  'public.paperworld_execution_contract_inherit_v2()','public.paperworld_execution_contract_structure_v2(jsonb,uuid,text)',
  'public.paperworld_contract_attested_v2(uuid,uuid,uuid,text,text,jsonb)','public.paperworld_contract_inert_status_v2(text)',
  'public.paperworld_contract_lineage_keys_v2()','public.paperworld_goal_sha256_v2(text)',
  'public.paperworld_initiative_mission_id_v2(text,text)','public.paperworld_contract_attestation_immutable_v2()',
  'public.paperworld_initiative_standing_v1()','public.paperworld_routine_standing_v1()','public.paperworld_luna_task_guard_v1()']
$$;
revoke all on function public.paperworld_authority_guard_functions_v1() from public,anon,authenticated,service_role;
create or replace function public.paperworld_authority_guard_digest_v1(p regprocedure)
returns text language sql stable set search_path='' as $$
 select md5(f.prosrc||'|'||f.prosecdef::text||'|'||f.provolatile::text||'|'||coalesce(array_to_string(f.proconfig,','),'')||'|'||
  f.proowner::text) from pg_catalog.pg_proc f where f.oid=p
$$;
revoke all on function public.paperworld_authority_guard_digest_v1(regprocedure) from public,anon,authenticated,service_role;
create or replace function public.paperworld_authority_guards_intact_v1()
returns text[] language plpgsql stable security definer set search_path='' as $$
declare missing text[]:='{}'; t record; f text; p regprocedure;
begin
 -- every authority trigger exists, is enabled and runs exactly its own guard function
 for t in select * from (values
  ('public.paperworld_autonomous_missions_v5','paperworld_authority_cutover_v1','public.paperworld_authority_cutover_guard_v1()'),
  ('public.paperworld_autonomous_missions_v5','paperworld_execution_authority_v1','public.paperworld_execution_authority_v1()'),
  ('public.paperworld_autonomous_missions_v5','paperworld_execution_authority_v2','public.paperworld_execution_authority_v2()'),
  ('public.paperworld_autonomous_missions_v5','paperworld_execution_authority_v2_inherit','public.paperworld_execution_contract_inherit_v2()'),
  ('public.paperworld_autonomous_missions_v5','paperworld_initiative_standing_v1','public.paperworld_initiative_standing_v1()'),
  ('public.paperworld_autonomous_missions_v5','paperworld_routine_standing_v1','public.paperworld_routine_standing_v1()'),
  ('public.paperworld_autonomous_missions_v5','paperworld_luna_task_guard_missions_v1','public.paperworld_luna_task_guard_v1()'),
  ('public.paperworld_contract_attestations_v2','paperworld_contract_attestation_immutable_v2','public.paperworld_contract_attestation_immutable_v2()'))
  as x(tbl,tg,fn) loop
  if not exists(select 1 from pg_trigger g where g.tgrelid=to_regclass(t.tbl) and g.tgname=t.tg and g.tgenabled in ('O','A')
   and not g.tgisinternal and g.tgfoid=to_regprocedure(t.fn)) then missing:=missing||('trigger:'||t.tg); end if;
 end loop;
 if exists(select 1 from pg_trigger where tgrelid='public.paperworld_autonomous_missions_v5'::regclass
  and tgname='paperworld_execution_authority_v2_frozen') then missing:=missing||'v2_guard_frozen'::text; end if;
 -- every guard function is the one recorded at installation (nothing replaced since)
 foreach f in array public.paperworld_authority_guard_functions_v1() loop
  p:=to_regprocedure(f);
  if p is null or not exists(select 1 from public.paperworld_authority_guard_digests_v1 d where d.fn=f
   and d.digest=public.paperworld_authority_guard_digest_v1(p)) then missing:=missing||('function:'||f); end if;
 end loop;
 -- and the recorded versions are the reviewed A1.8 ones
 if position('A1.8 review: the cut-over guard' in coalesce((select prosrc from pg_proc
   where oid=to_regprocedure('public.paperworld_execution_authority_v2()')),''))=0 then missing:=missing||'v2_guard_version'::text; end if;
 if position('A1.8 review: ci_initiative provenance' in coalesce((select prosrc from pg_proc
   where oid=to_regprocedure('public.paperworld_initiative_standing_v1()')),''))=0 then missing:=missing||'initiative_standing_version'::text; end if;
 return missing;
end $$;
revoke all on function public.paperworld_authority_guards_intact_v1() from public,anon,authenticated,service_role;

create or replace function public.paperworld_authority_cutover_guard_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare active timestamptz; c jsonb:=new.policy->'contract'; why text; missing text[]; boundary boolean; k text; parent uuid;
declare verified boolean:=false;
begin
 if tg_op='UPDATE' then
  if new.authority_inserted_at is distinct from old.authority_inserted_at or new.authority_era is distinct from old.authority_era then
   raise exception 'authority_cutover_immutable' using errcode='23514';
  end if;
  -- a contract-era row keeps its contract (the v2 guard also makes the contract immutable)
  if new.authority_era='contract' and (jsonb_typeof(new.policy->'contract')='object') is not true then
   raise exception 'authority_contract_required' using errcode='23514';
  end if;
  -- an execution boundary: the scope is set or changed, or the row moves into an executable status
  boundary:=new.engine is distinct from old.engine or new.spec is distinct from old.spec
   or (new.status is distinct from old.status and not public.paperworld_contract_inert_status_v2(new.status));
  if not boundary then return new; end if;
  select s.cutover_at into active from public.paperworld_authority_cutover_v1 s where s.singleton;
  if not found then raise exception 'authority_cutover_unavailable' using errcode='23514'; end if;
  if active is null then return new; end if;
  missing:=public.paperworld_authority_guards_intact_v1();
  if cardinality(missing)>0 then
   raise exception 'authority_guards_unavailable:%',array_to_string(missing,',') using errcode='23514';
  end if;
  if c is null then return new; end if;  -- a legacy row: the A0 guard (checked present above) decides
  why:=public.paperworld_execution_contract_structure_v2(c,new.owner_id,new.project_id);
  if why is not null then raise exception 'authority_contract_invalid:%',why using errcode='23514'; end if;
  -- a Luna finding task is a plan only; a private contract is never executable
  if c#>>'{provenance,basis}'='luna_finding' then
   if (new.policy->>'source'='luna_finding' and new.status in ('draft','planned','cancelled')) is true then return new; end if;
   raise exception 'authority_contract_unverified' using errcode='23514';
  end if;
  if c->'repository'='null'::jsonb
   or not public.paperworld_contract_attested_v2(new.id,new.owner_id,new.thread_id,new.project_id,new.goal,c) then
   raise exception 'authority_contract_unverified' using errcode='23514';
  end if;
  return new;
 end if;
 -- INSERT: read the switch under a row lock (an activation waits for this transaction; a later insert sees it)
 select s.cutover_at into active from public.paperworld_authority_cutover_v1 s where s.singleton for share;
 if not found then raise exception 'authority_cutover_unavailable' using errcode='23514'; end if;
 new.authority_inserted_at:=clock_timestamp();
 new.authority_era:=case when active is null then 'legacy' else 'contract' end;
 if new.authority_era='contract' and (jsonb_typeof(new.policy->'contract')='object') is not true then
  raise exception 'authority_contract_required' using errcode='23514';
 end if;
 if active is null then return new; end if;
 missing:=public.paperworld_authority_guards_intact_v1();
 if cardinality(missing)>0 then
  raise exception 'authority_guards_unavailable:%',array_to_string(missing,',') using errcode='23514';
 end if;
 why:=public.paperworld_execution_contract_structure_v2(c,new.owner_id,new.project_id);
 if why is not null then raise exception 'authority_contract_invalid:%',why using errcode='23514'; end if;
 -- an executable row at INSERT exists only as a retry or redo of an attested parent bound to exactly this row
 if not public.paperworld_contract_inert_status_v2(new.status) or new.engine is not null or new.spec is not null then
  if c->'repository'<>'null'::jsonb and coalesce(c#>>'{provenance,basis}','')<>'luna_finding' then
   foreach k in array array['retryOf','redoOf'] loop
    continue when (jsonb_typeof(new.policy->k)='string'
     and new.policy->>k ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') is not true;
    parent:=(new.policy->>k)::uuid;
    verified:=verified or public.paperworld_contract_attested_v2(parent,new.owner_id,new.thread_id,new.project_id,new.goal,c);
   end loop;
  end if;
  if not verified then raise exception 'authority_contract_unverified' using errcode='23514'; end if;
 end if;
 return new;
end $$;
revoke all on function public.paperworld_authority_cutover_guard_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_authority_cutover_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_authority_cutover_v1 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_authority_cutover_guard_v1();

-- 4. Private contracts (Studio, Wellbeing): built from trusted values only; NULL when the v2 structure check refuses.
create or replace function public.paperworld_v1_private_contract(p_owner uuid,p_project text,p_mission uuid,p_basis text,p_ref jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare registry integer; c jsonb; director text;
begin
 director:=case p_project when 'studio' then 'studio-director' when 'wellbeing' then 'wellbeing-director' end;
 if p_owner is null or p_mission is null or director is null or p_basis not in ('owner_draft','routine') then return null; end if;
 if not exists(select 1 from public.paperworld_directors_v1 d where d.id=director and d.project_id is null) then return null; end if;
 select version into registry from public.paperworld_capability_registry_meta_v1 where singleton;
 if registry is null then return null; end if;
 c:=jsonb_build_object('v',2,'registry',registry,'director',director,'project',p_project,'repository',null,
  'mode','conversation','writes',false,'capabilities','[]'::jsonb,
  'subject',jsonb_build_object('owner',p_owner::text,'mission',p_mission::text),
  'provenance',jsonb_build_object('basis',p_basis,'ref',p_ref),'protectedPaths','[]'::jsonb,
  'boundaries',jsonb_build_object('maxFiles',0,'merge','never','deploy','never','additionalSpendUsd',0));
 if public.paperworld_execution_contract_structure_v2(c,p_owner,p_project) is not null then return null; end if;
 return c;
end $$;
revoke all on function public.paperworld_v1_private_contract(uuid,text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_v1_private_contract(uuid,text,uuid,text,jsonb) to service_role;

-- The routine writer: byte for byte the A1.6 writer, plus the private-contract branch for Studio and Wellbeing.
create or replace function public.paperworld_v1_stage_routine_draft(p_routine uuid, p_slot timestamp with time zone)
 returns uuid
 language plpgsql
 set search_path to 'public'
as $function$
declare r public.paperworld_routines_v1%rowtype;
declare existing uuid;
declare new_id uuid:=gen_random_uuid();
declare speaker text;
declare stored uuid;
declare started boolean:=false;
declare standing boolean:=false;
declare spec jsonb;
declare contract jsonb;
begin
 if p_routine is null or p_slot is null or p_slot>now() or
    p_slot<=now()-interval '8 days' then return null; end if;
 select * into r from public.paperworld_routines_v1
 where id=p_routine and enabled=true for update;
 if not found or r.max_ai_calls<>0 or r.additional_spend_usd<>0 or
    r.next_review_at is distinct from p_slot then return null; end if;
 -- The slot must be a genuine local occurrence of the schedule.
 if public.paperworld_routine_slot_after(r.day_of_week,r.local_hour,r.local_minute,
     r.timezone,p_slot-interval '1 second') is distinct from p_slot then return null; end if;
 select mission_id into existing from public.paperworld_routine_slots_v1
 where routine_id=r.id and scheduled_at=p_slot;
 if existing is null then
  -- Phase 5 standing decision (read once, from the database): coding projects start real work when switched on.
  spec:=public.paperworld_v1_routine_task_spec(r.project_id,r.goal);
  standing:=spec is not null and exists(select 1 from public.paperworld_autonomous_controller_v5
     where singleton and routines_start_work and engine='v1' and dispatch_enabled);
  -- A1.6: the v2 contract of this exact routine, slot, owner, project and mission; writes per the standing decision.
  if spec is not null then
   contract:=public.paperworld_v1_routine_contract(r.owner_id,r.project_id,r.id,p_slot,new_id,standing,
    (spec->>'maxFiles')::integer);
   -- a coding routine whose contract cannot be built never starts work (review-only draft, fail closed)
   if contract is null then standing:=false; end if;
  else
   -- A1.8: a routine of a Director without an engine project (Studio, Wellbeing) is a reminder or a review draft. It
   -- carries a PRIVATE contract (never executable); after the cut-over a routine without a contract cannot be written.
   contract:=public.paperworld_v1_private_contract(r.owner_id,r.project_id,new_id,'routine',
    jsonb_build_object('routineId',r.id::text,'scheduledAt',to_jsonb(p_slot)#>>'{}'));
  end if;
  insert into public.paperworld_autonomous_missions_v5
   (id,owner_id,thread_id,project_id,goal,status,policy)
  values(new_id,r.owner_id,r.thread_id,r.project_id,r.goal,'draft',
   jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,
    'additionalSpendUsd',0,'noAutoMerge',true,'noAutoDeploy',true,
    'source','routine','routineId',r.id,'scheduledAt',p_slot)||
   case when contract is not null then jsonb_build_object('contract',contract) else '{}'::jsonb end);
  insert into public.paperworld_routine_slots_v1(routine_id,owner_id,scheduled_at,mission_id)
  values(r.id,r.owner_id,p_slot,new_id);
  existing:=new_id;
  if standing then
   begin
    -- attestation first (the routine and its slot, verified by the database), then the executable scope
    if contract is not null and public.paperworld_execution_contract_attest_v2(new_id,r.owner_id)
      is distinct from 'database_record' then raise exception 'routine_contract_not_attested'; end if;
    started:=public.paperworld_v5_plan_task(new_id,spec) and public.paperworld_v5_queue_task(new_id);
    if not started then raise exception 'routine_task_not_queued'; end if;
   exception when others then
    -- Never lose the slot: fall back to the review-only draft (attestation, plan and queue roll back together).
    started:=false;
   end;
  end if;
  -- Friendly, idempotent message in the owner's Matt thread.
  if exists(select 1 from public.paperworld_agent_threads t
            where t.id=r.thread_id and t.owner_id=r.owner_id and t.agent_id='matt') then
   speaker:=case r.project_id when 'pokemon' then 'Ο Joey' when 'listening' then 'Η Luna'
    when 'studio' then 'Ο Crow' else 'Ο Dave' end;
   stored:=md5(new_id::text||':routine_due')::uuid;
   insert into public.paperworld_matt_notifications_v5(mission_id,owner_id,kind,message_id)
   values(new_id,r.owner_id,'routine_due',stored) on conflict do nothing;
   if found then
    insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content)
    values(stored,r.thread_id,r.owner_id,'agent','@paperworld-matt:v1:'||jsonb_build_object(
     'director',case r.project_id when 'pokemon' then 'pokemon-director'
      -- The Messenger only accepts these senders; Dave's reminder comes via Matt.
      when 'studio' then 'studio-director' when 'wellbeing' then 'matt'
      else 'listening-director' end,
     'text',case when r.project_id='wellbeing' then
       -- Phase 4: Dave's routines are gentle reminders; private content never
       -- appears in Matt's thread.
       'Ο Dave: ήρθε η ώρα για το πρόγραμμά σου. Αν θέλεις, πες μου μετά πώς πήγε.'
      when started then
       speaker||': ξεκίνησα την εβδομαδιαία εργασία «'||left(r.goal,140)||
       '». Θα την ελέγξω με τον Developer, θα διορθώσουμε ό,τι βρούμε και θα σου πω τι έγινε.'
      else speaker||': ήρθε η ώρα για την εβδομαδιαία εργασία «'||left(r.goal,140)||
       '». Την ετοίμασα για να τη δεις — δεν ξεκινά τίποτα χωρίς εσένα.' end,
     'kind','notification')::text)
    on conflict (id) do nothing;
   end if;
  end if;
 end if;
 -- Advance to the next LOCAL occurrence (DST-correct, never "+7 days").
 update public.paperworld_routines_v1 set next_review_at=
  public.paperworld_routine_slot_after(r.day_of_week,r.local_hour,r.local_minute,r.timezone,p_slot)
 where id=r.id;
 return existing;
end $function$;
revoke all on function public.paperworld_v1_stage_routine_draft(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.paperworld_v1_stage_routine_draft(uuid,timestamptz) to service_role;

-- 4b. Initiative standing (the A1.7 trigger, A1.8 review). A1.7 classified initiative work by policy.initiative only.
-- The owner's redo of an initiative drops that metadata but inherits the ci_initiative contract, so an AUTOMATIC retry
-- of that redo carried no initiative flag and was not held to initiatives_paused. Now a row is initiative work when its
-- policy says so OR its (immutable, attested) contract's provenance is ci_initiative. The only exception is the owner's
-- explicit redo itself: a row whose stored lineage is redoOf without retryOf, of a mission of the same owner, project and
-- thread with exactly this contract (the owner decided it; A1.5). Its automatic retries carry retryOf and need the
-- switch again. Lineage (initiative keys, retryOf, redoOf) stays immutable for every such row.
create or replace function public.paperworld_initiative_standing_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare p jsonb:=case when tg_op='UPDATE' then old.policy else new.policy end;
declare ctrl jsonb;
declare initiative boolean;
begin
 -- A1.8 review: ci_initiative provenance classifies the row, whatever its other policy keys say
 initiative:=(p->'initiative'='true'::jsonb) is true
  or (jsonb_typeof(p->'contract')='object' and p#>>'{contract,provenance,basis}'='ci_initiative') is true;
 if tg_op='UPDATE' and (initiative or new.policy->'initiative'='true'::jsonb
    or new.policy#>>'{contract,provenance,basis}'='ci_initiative') and
    (new.policy->'initiative',new.policy->'initiativeKey',new.policy->'initiativeWorkflow',new.policy->'initiativeRun',
     new.policy->'retryOf',new.policy->'redoOf',new.policy->'contract')
    is distinct from
    (old.policy->'initiative',old.policy->'initiativeKey',old.policy->'initiativeWorkflow',old.policy->'initiativeRun',
     old.policy->'retryOf',old.policy->'redoOf',old.policy->'contract')
 then raise exception 'initiative_lineage_immutable' using errcode='23514'; end if;
 if not initiative then return new; end if;
 if new.status not in ('planned','queued') then return new; end if;
 -- in-flight transitions (queued, running, stopped) and same-status updates are not execution boundaries
 if tg_op='UPDATE' and (old.status not in ('draft','planned') or old.status=new.status) then return new; end if;
 -- the owner's explicit redo: classified by its STORED lineage, and only of the same owner's mission with this contract
 if tg_op='UPDATE' and p ? 'redoOf' and not p ? 'retryOf' and (p->'initiative'='true'::jsonb) is not true
  and jsonb_typeof(p->'contract')='object' and exists(select 1 from public.paperworld_autonomous_missions_v5 o
   where o.id::text=p->>'redoOf' and o.owner_id=new.owner_id and o.project_id=new.project_id and o.thread_id=new.thread_id
    and o.policy->'contract'=p->'contract') then return new; end if;
 -- read as jsonb: a controller without the initiatives column (initiatives never installed) reads as paused
 if new.status='queued' then
  select to_jsonb(x) into ctrl from public.paperworld_autonomous_controller_v5 x where singleton for update;
 else
  select to_jsonb(x) into ctrl from public.paperworld_autonomous_controller_v5 x where singleton;
 end if;
 if (ctrl ? 'initiatives_paused' and ctrl->'initiatives_paused'='false'::jsonb and ctrl->>'engine'='v1'
  and ctrl->'dispatch_enabled'='true'::jsonb and new.engine is not distinct from 'v1') is not true then
  raise exception 'initiative_standing_revoked' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_initiative_standing_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_initiative_standing_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_initiative_standing_v1
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_initiative_standing_v1();

-- 5. The switch as the server readers see it (service_role only). Readers treat any error as "active" (fail closed).
create or replace function public.paperworld_v5_authority_cutover_state()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s record;
begin
 select cutover_at into s from public.paperworld_authority_cutover_v1 where singleton;
 if not found then raise exception 'authority_cutover_unavailable' using errcode='23514'; end if;
 return jsonb_build_object('active',s.cutover_at is not null,'cutoverAt',s.cutover_at);
end $$;
revoke all on function public.paperworld_v5_authority_cutover_state() from public,anon,authenticated;
grant execute on function public.paperworld_v5_authority_cutover_state() to service_role;

-- 6. Monitoring: legacy missions (no contract) that are still open. Read-only; it counts, it never changes a row.
create or replace view public.paperworld_authority_legacy_open_v1 with (security_invoker=true) as
 select m.project_id,m.status,count(*)::integer as missions,min(m.authority_inserted_at) as oldest_inserted_at,
  max(m.authority_inserted_at) as newest_inserted_at
 from public.paperworld_autonomous_missions_v5 m
 where m.authority_era='legacy' and not (m.policy ? 'contract') and m.status not in ('completed','failed','cancelled')
 group by m.project_id,m.status;
revoke all on public.paperworld_authority_legacy_open_v1 from public,anon,authenticated;
grant select on public.paperworld_authority_legacy_open_v1 to service_role;

-- 7. What the database can check before an activation. Returns the missing items (empty: ready). The server-side
-- prerequisites (contracts flag on, A1.8 readers deployed) are in the runbook; the database cannot see them.
create or replace function public.paperworld_authority_cutover_prerequisites_v1()
returns text[] language plpgsql stable set search_path='' as $$
declare missing text[]; probe uuid:='00000000-0000-4000-8000-000000000001';
begin
 missing:=public.paperworld_authority_guards_intact_v1();
 if not exists(select 1 from pg_trigger where tgrelid='public.paperworld_authority_cutover_v1'::regclass
  and tgname='paperworld_authority_cutover_settings_v1' and tgenabled='O') then missing:=missing||'trigger:settings_protection'::text; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='paperworld_autonomous_missions_v5'
  and column_name in ('authority_inserted_at','authority_era') and (column_default is not null or is_nullable='YES'))
  or (select count(*) from information_schema.columns where table_schema='public' and table_name='paperworld_autonomous_missions_v5'
  and column_name in ('authority_inserted_at','authority_era'))<>2 then missing:=missing||'trusted_columns'::text; end if;
 if public.paperworld_v1_private_contract(probe,'studio',probe,'owner_draft',jsonb_build_object('missionId',probe::text)) is null
  or public.paperworld_v1_private_contract(probe,'wellbeing',probe,'routine',
   jsonb_build_object('routineId',probe::text,'scheduledAt','2026-01-05T08:00:00+00:00')) is null
  then missing:=missing||'v2_private_contract'::text; end if;
 if position('A1.8: a private contract' in (select prosrc from pg_proc where oid='public.paperworld_execution_authority_v2()'::regprocedure))=0
  then missing:=missing||'v2_private_rule'::text; end if;
 if position('paperworld_v1_private_contract' in (select prosrc from pg_proc
   where oid='public.paperworld_v1_stage_routine_draft(uuid,timestamptz)'::regprocedure))=0
  then missing:=missing||'routine_writer_private_contract'::text; end if;
 if coalesce(position('paperworld_v1_finding_contract' in (select string_agg(prosrc,'') from pg_proc
   where proname='paperworld_luna_create_finding_task_v1' and pronamespace='public'::regnamespace)),0)=0
  then missing:=missing||'finding_writer_contract'::text; end if;
 return missing;
end $$;
revoke all on function public.paperworld_authority_cutover_prerequisites_v1() from public,anon,authenticated,service_role;

-- Activation and deactivation: owner only (the table owner; execute is revoked from every API role). Idempotent.
create or replace function public.paperworld_authority_cutover_activate_v1()
returns timestamptz language plpgsql set search_path='' as $$
declare current timestamptz; missing text[]; v timestamptz;
begin
 select cutover_at into current from public.paperworld_authority_cutover_v1 where singleton for update;
 if not found then raise exception 'authority_cutover_unavailable' using errcode='23514'; end if;
 if current is not null then return current; end if;
 missing:=public.paperworld_authority_cutover_prerequisites_v1();
 if cardinality(missing)>0 then
  raise exception 'authority_cutover_prerequisites:%',array_to_string(missing,',') using errcode='23514';
 end if;
 v:=clock_timestamp();
 perform set_config('paperworld.authority_cutover','change',true);
 update public.paperworld_authority_cutover_v1 set cutover_at=v,changed_at=v,changed_by=current_user where singleton;
 perform set_config('paperworld.authority_cutover','',true);
 insert into public.paperworld_authority_cutover_events_v1(action,cutover_at) values('activated',v);
 return v;
end $$;
revoke all on function public.paperworld_authority_cutover_activate_v1() from public,anon,authenticated,service_role;
create or replace function public.paperworld_authority_cutover_deactivate_v1()
returns timestamptz language plpgsql set search_path='' as $$
declare current timestamptz; v timestamptz;
begin
 select cutover_at into current from public.paperworld_authority_cutover_v1 where singleton for update;
 if not found then raise exception 'authority_cutover_unavailable' using errcode='23514'; end if;
 if current is null then return null; end if;
 v:=clock_timestamp();
 perform set_config('paperworld.authority_cutover','change',true);
 update public.paperworld_authority_cutover_v1 set cutover_at=null,changed_at=v,changed_by=current_user where singleton;
 perform set_config('paperworld.authority_cutover','',true);
 insert into public.paperworld_authority_cutover_events_v1(action,cutover_at) values('deactivated',current);
 return null;
end $$;
revoke all on function public.paperworld_authority_cutover_deactivate_v1() from public,anon,authenticated,service_role;
-- Record the guard functions as installed now (see paperworld_authority_guards_intact_v1). Last, so every function
-- of this file and of the files applied before it is recorded in its final form.
delete from public.paperworld_authority_guard_digests_v1;
insert into public.paperworld_authority_guard_digests_v1(fn,digest)
 select fn,public.paperworld_authority_guard_digest_v1(to_regprocedure(fn))
 from unnest(public.paperworld_authority_guard_functions_v1()) fn where to_regprocedure(fn) is not null;

commit;
