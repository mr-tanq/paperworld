-- Shared Autonomy A1.3: the database guard for Authority Contract v2 (policy->'contract').
-- Apply after paperworld_execution_authority_v1.sql (A0) and paperworld_capability_registry_v1.sql.
-- Additive and re-runnable. No schedules, no policy rows, no new capabilities.
--
-- A0's trigger (paperworld_execution_authority_v1) is NOT changed: every A0 safeguard stays exactly as it is. This
-- file adds a SECOND trigger. PostgreSQL fires triggers of the same event in name order, so the v1 checks always run
-- first. Rows without policy->'contract' (all rows today) pass this trigger untouched, so production behaviour is
-- unchanged until a writer emits contracts (A1.4).
--
-- Two separate questions, never confused:
--  STRUCTURE (paperworld_execution_contract_structure_v2): is the contract well formed, inside the SQL registry and
--    bound to this row (owner, mission, project, provenance fields of the row)? A structurally valid contract
--    authorizes NOTHING by itself.
--  AUTHORIZATION (paperworld_execution_contract_attest_v2 -> paperworld_contract_attestations_v2): has a trusted
--    verifier confirmed the provenance? Routine, CI initiative and Luna finding are verified against database records
--    here. An owner message cannot be verified by SQL (the owner's session is a JWT checked by the server), so the
--    attestation records that the service-role server verified it (verifyBinding with the authenticated owner id).
--    A contract mission can become executable (any status other than draft, completed, failed, cancelled) only with
--    an attestation of exactly its contract, or by exact inheritance from an attested parent.
--
-- When policy->'contract' is present, the trigger enforces:
--  1. structure: v2, the registry version, no unknown field; Director, project and repository from the SQL registry;
--     capabilities registered, implemented, never restricted, and the exact grant per mode; retrieval apart from
--     trigger; protected paths (A0's rule); boundaries (maxFiles, merge, deploy never, spend 0);
--  2. row binding on INSERT: subject.owner is the row's owner; an original row's subject.mission is its id; its
--     provenance equals the row's own fields and the owner's records (enabled routine of the same project, finding);
--  3. v1/v2 consistency: for owner bases policy->'authority' equals the contract's v1 view exactly; others have none;
--  4. immutability: the contract, the row's id, owner, thread and project, and the lineage and provenance fields of
--     policy (retryOf, redoOf, retryDepth, retryReason, initiative*, routineId, scheduledAt, source) never change
--     after INSERT;
--  5. exact inheritance: a retry (retryOf) or redo (redoOf) of a contract row carries the SAME contract, owner and
--     project; a contract can be neither dropped, changed nor added by a retry or redo;
--  6. execution: only with an attestation (above); only a writing contract gets an engine; the spec stays inside the
--     contract's maxFiles and protected paths;
--  7. (A1.3.1) the attestation is bound to the mission's goal, thread, project and source request as well as its
--     contract; the goal of a contract row never changes; engine and spec are set once (the execution scope) and never
--     replaced; inert statuses (draft, completed, failed, cancelled) never skip the engine checks; a row without a
--     contract can never be pointed at a contract parent afterwards.
--  8. (A1.7) a luna_finding contract (writes:false) marks a Luna finding task: draft, planned or cancelled only, and
--     never executable, even with an attestation; the planner's engine v1 and object spec are its plan, not a grant.
--  9. (A1.8) a PRIVATE contract (a Director without an engine project: Studio, Wellbeing; repository null, no writes,
--     no capability, zero files) records an owner draft or a routine reminder: inert statuses only, no engine, no spec,
--     never attested, never executable.
-- 10. (A1.8 review) once the A1.8 cut-over is installed, an INSERT or an execution boundary is refused while the
--     cut-over trigger is disabled, missing or rebound (the cut-over guard checks this guard the same way).
-- Every condition fails closed: a NULL (a missing field) refuses. Errors use errcode 23514 and 'execution_contract_*'.
--
-- ROLLBACK: never a bare "drop trigger". Apply sql/paperworld_execution_authority_v2_rollback.sql: it refuses while
-- any contract mission is executable, and replaces this guard with a freeze that refuses every new or executable
-- contract, so no v2 writer can run unguarded. A0 keeps enforcing policy->'authority' throughout.
begin;

-- Attestations: the trusted authorization record. Written only by paperworld_execution_contract_attest_v2 (or by
-- exact inheritance); nobody can write, change or delete one through the API, service_role included.
create table if not exists public.paperworld_contract_attestations_v2(
 mission_id uuid primary key references public.paperworld_autonomous_missions_v5(id) on delete cascade,
 owner_id uuid not null,
 basis text not null check(basis in ('owner_message','director_route','routine','ci_initiative','luna_finding')),
 contract jsonb not null check(jsonb_typeof(contract)='object'),
 verified_by text not null check(verified_by in ('server_owner_session','database_record','inherited')),
 parent_id uuid,
 verified_at timestamptz not null default now(),
 check((verified_by='inherited')=(parent_id is not null))
);
-- A1.3.1: the attestation is bound to the mission it authorized: its goal (SHA-256), thread, project and source request
-- (the provenance). Rows attested before these columns existed have NULL there and no longer authorize anything.
alter table public.paperworld_contract_attestations_v2 add column if not exists goal_sha256 text;
alter table public.paperworld_contract_attestations_v2 add column if not exists thread_id uuid;
alter table public.paperworld_contract_attestations_v2 add column if not exists project_id text;
alter table public.paperworld_contract_attestations_v2 add column if not exists source jsonb;
alter table public.paperworld_contract_attestations_v2 enable row level security;
revoke all on public.paperworld_contract_attestations_v2 from public,anon,authenticated,service_role;
create or replace function public.paperworld_contract_attestation_immutable_v2()
returns trigger language plpgsql set search_path='' as $$
begin
 raise exception 'execution_contract_attestation_immutable' using errcode='23514';
end $$;
revoke all on function public.paperworld_contract_attestation_immutable_v2() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_contract_attestation_immutable_v2 on public.paperworld_contract_attestations_v2;
create trigger paperworld_contract_attestation_immutable_v2 before update on public.paperworld_contract_attestations_v2
 for each row execute function public.paperworld_contract_attestation_immutable_v2();

create or replace function public.paperworld_goal_sha256_v2(p_goal text)
returns text language sql immutable set search_path='' as $$
 select encode(sha256(convert_to(p_goal,'UTF8')),'hex')
$$;
revoke all on function public.paperworld_goal_sha256_v2(text) from public,anon;
-- Does an attestation authorize exactly this mission (contract, owner, goal, thread, project, source request)?
create or replace function public.paperworld_contract_attested_v2(p_id uuid,p_owner uuid,p_thread uuid,p_project text,
 p_goal text,p_contract jsonb)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.paperworld_contract_attestations_v2 t where t.mission_id=p_id and t.owner_id=p_owner
  and t.contract=p_contract and t.thread_id=p_thread and t.project_id=p_project
  and t.goal_sha256=public.paperworld_goal_sha256_v2(p_goal) and t.source=p_contract->'provenance')
$$;
revoke all on function public.paperworld_contract_attested_v2(uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;

-- The mission id the CI initiative writer derives from its key (paperworld-watch uuidFrom: SHA-256, version and variant
-- bits set). A CI contract can only live on the row its own key names.
create or replace function public.paperworld_initiative_mission_id_v2(p_project text,p_key text)
returns uuid language sql immutable strict set search_path='' as $$
 select (substr(h,1,12)||lpad(to_hex((('x'||substr(h,13,2))::bit(8)::int&15)|64),2,'0')||substr(h,15,2)||
  lpad(to_hex((('x'||substr(h,17,2))::bit(8)::int&63)|128),2,'0')||substr(h,19,14))::uuid
 from (select encode(sha256(convert_to('paperworld-initiative:'||p_project||':'||p_key,'UTF8')),'hex') h) x
$$;
revoke all on function public.paperworld_initiative_mission_id_v2(text,text) from public,anon;
grant execute on function public.paperworld_initiative_mission_id_v2(text,text) to authenticated,service_role;

-- STRUCTURE. Returns NULL for a structurally valid contract, else the first reason. It reads only the SQL registry and
-- never trusts the contract's own claims about it. It authorizes nothing. Every refusal condition is written as
-- "(...) is not true" / "(...) is not false", so a NULL refuses.
drop function if exists public.paperworld_execution_contract_check_v2(jsonb,uuid,text);
create or replace function public.paperworld_execution_contract_structure_v2(c jsonb,p_owner uuid,p_project text)
returns text language plpgsql stable security definer set search_path='' as $$
declare d public.paperworld_directors_v1%rowtype;
declare b jsonb; s jsonb; p jsonb; r jsonb; basis text; mode text; writes boolean;
declare cap record; caps text[]; registry integer; engine_set text[];
declare uuid_re constant text:='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
begin
 if (c is null or jsonb_typeof(c)<>'object') is not false then return 'contract_not_object'; end if;
 if (exists(select 1 from jsonb_object_keys(c) k where k not in ('v','registry','director','project','repository','mode',
   'writes','capabilities','subject','provenance','protectedPaths','boundaries','finding'))
  or not (c ?& array['v','registry','director','project','repository','mode','writes','capabilities','subject','provenance',
   'protectedPaths','boundaries'])) is not false then return 'contract_fields'; end if;
 if (c->'v' = '2'::jsonb) is not true then return 'contract_version'; end if;
 select version into registry from public.paperworld_capability_registry_meta_v1 where singleton;
 if (c->'registry' = to_jsonb(registry)) is not true then return 'contract_registry_version'; end if;
 if (jsonb_typeof(c->'director')='string') is not true then return 'director_unknown'; end if;
 select * into d from public.paperworld_directors_v1 where id=c->>'director';
 if not found then return 'director_unknown'; end if;
 -- A1.8: a PRIVATE contract. A Director without an engine project (Studio: Crow, Wellbeing: Dave) records the owner's
 -- draft or a routine reminder under a contract that is non-executable by its shape: no repository, conversation mode,
 -- no writes, no capability, no protected path, zero files, never merge or deploy, no spend; basis owner_draft or
 -- routine only. The project comes from this fixed map (the JS registry's legacyProject), never from the contract.
 if d.project_id is null then
  if (p_project=case d.id when 'studio-director' then 'studio' when 'wellbeing-director' then 'wellbeing' end
   and jsonb_typeof(c->'project')='string' and c->>'project'=p_project and c->'repository'='null'::jsonb) is not true
   then return 'director_without_project'; end if;
  if (c->'mode'='"conversation"'::jsonb and c->'writes'='false'::jsonb and c->'capabilities'='[]'::jsonb
   and c->'protectedPaths'='[]'::jsonb and not (c ? 'finding')
   and c->'boundaries'='{"maxFiles":0,"merge":"never","deploy":"never","additionalSpendUsd":0}'::jsonb) is not true
   then return 'private_contract_invalid'; end if;
  s:=c->'subject';
  if (jsonb_typeof(s)='object' and (select count(*) from jsonb_object_keys(s))=2 and s ?& array['owner','mission']
   and jsonb_typeof(s->'owner')='string' and jsonb_typeof(s->'mission')='string'
   and s->>'owner' ~ uuid_re and s->>'mission' ~ uuid_re) is not true then return 'subject_invalid'; end if;
  if (lower(s->>'owner')=p_owner::text) is not true then return 'subject_owner_mismatch'; end if;
  p:=c->'provenance';
  if (jsonb_typeof(p)='object' and (select count(*) from jsonb_object_keys(p))=2 and p ?& array['basis','ref']
   and jsonb_typeof(p->'ref')='object' and not exists(select 1 from jsonb_each(p->'ref') e where jsonb_typeof(e.value)<>'string')
   and case p->>'basis'
    when 'owner_draft' then (select array_agg(k order by k) from jsonb_object_keys(p->'ref') k)=array['missionId']
     and p#>>'{ref,missionId}' ~ uuid_re
    when 'routine' then (select array_agg(k order by k) from jsonb_object_keys(p->'ref') k)=array['routineId','scheduledAt']
     and p#>>'{ref,routineId}' ~ uuid_re
     and p#>>'{ref,scheduledAt}' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$'
    else false end) is not true then return 'provenance_invalid'; end if;
  return null;
 end if;
 if (jsonb_typeof(c->'project')='string' and jsonb_typeof(c->'repository')='string' and c->>'project'=d.project_id
  and c->>'repository'=d.repository and p_project=d.project_id) is not true then return 'project_scope_mismatch'; end if;
 mode:=c->>'mode';
 if (jsonb_typeof(c->'mode')='string' and mode in ('code_change','maintenance','read_only','conversation')
  and jsonb_typeof(c->'writes')='boolean') is not true then return 'mode_invalid'; end if;
 writes:=(c->>'writes')::boolean;
 if (writes and mode not in ('code_change','maintenance')) is not false then return 'writes_without_write_mode'; end if;
 -- owner binding
 s:=c->'subject';
 if (jsonb_typeof(s)='object' and (select count(*) from jsonb_object_keys(s))=2 and s ?& array['owner','mission']
  and jsonb_typeof(s->'owner')='string' and jsonb_typeof(s->'mission')='string'
  and s->>'owner' ~ uuid_re and s->>'mission' ~ uuid_re) is not true then return 'subject_invalid'; end if;
 if (lower(s->>'owner')=p_owner::text) is not true then return 'subject_owner_mismatch'; end if;
 -- provenance: one id-only reference shape per basis
 p:=c->'provenance';
 if (jsonb_typeof(p)='object' and (select count(*) from jsonb_object_keys(p))=2 and p ?& array['basis','ref']
  and jsonb_typeof(p->'basis')='string' and jsonb_typeof(p->'ref')='object') is not true then return 'provenance_invalid'; end if;
 basis:=p->>'basis'; r:=p->'ref';
 if exists(select 1 from jsonb_each(r) e where jsonb_typeof(e.value)<>'string') then return 'provenance_invalid'; end if;
 if (case basis
  when 'owner_message' then (select array_agg(k order by k) from jsonb_object_keys(r) k)=array['requestId'] and r->>'requestId' ~ uuid_re
  when 'director_route' then (select array_agg(k order by k) from jsonb_object_keys(r) k)=array['requestId'] and r->>'requestId' ~ uuid_re
  when 'routine' then (select array_agg(k order by k) from jsonb_object_keys(r) k)=array['routineId','scheduledAt']
   and r->>'routineId' ~ uuid_re
   and r->>'scheduledAt' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$'
  when 'ci_initiative' then (select array_agg(k order by k) from jsonb_object_keys(r) k)=array['initiativeKey','run']
   and r->>'initiativeKey' ~ '^ci:[1-9][0-9]*:[0-9a-f]{40}$'
   and left(r->>'run',length('https://github.com/'||d.repository||'/actions/runs/'))='https://github.com/'||d.repository||'/actions/runs/'
   and substr(r->>'run',length('https://github.com/'||d.repository||'/actions/runs/')+1) ~ '^[1-9][0-9]*$'
  when 'luna_finding' then (select array_agg(k order by k) from jsonb_object_keys(r) k)=array['findingId'] and r->>'findingId' ~ uuid_re
  when 'owner_draft' then (select array_agg(k order by k) from jsonb_object_keys(r) k)=array['missionId'] and r->>'missionId' ~ uuid_re
  else false end) is not true then return 'provenance_invalid'; end if;
 if (writes and basis in ('luna_finding','owner_draft')) is not false then return 'basis_cannot_write'; end if;
 if (writes and basis='director_route' and not d.route_grants_writes) is not false then return 'route_cannot_write'; end if;
 -- capabilities: registered for the Director, implemented, never restricted
 if (jsonb_typeof(c->'capabilities')='array'
  and not exists(select 1 from jsonb_array_elements(c->'capabilities') e where jsonb_typeof(e)<>'string')
  and (select count(*) from jsonb_array_elements_text(c->'capabilities'))=(select count(distinct e) from jsonb_array_elements_text(c->'capabilities') e))
  is not true then return 'capabilities_invalid'; end if;
 select coalesce(array_agg(e),'{}') into caps from jsonb_array_elements_text(c->'capabilities') e;
 for cap in select e as id,k.status,k.effect,
   exists(select 1 from public.paperworld_director_capabilities_v1 x where x.director_id=d.id and x.capability_id=e) as registered
  from unnest(caps) e left join public.paperworld_capabilities_v1 k on k.id=e loop
  if cap.status is null then return 'capability_unknown'; end if;
  if (cap.effect='restricted') is not false then return 'capability_restricted'; end if;
  if cap.registered is not true then return 'capability_not_registered_for_director'; end if;
  if cap.status='planned' then return 'capability_planned'; end if;
  if (cap.status='implemented') is not true then return 'capability_unavailable'; end if;
 end loop;
 -- retrieval and trigger are separate: a trigger needs a read-only owner_message contract and its retrieval
 if exists(select 1 from unnest(caps) e join public.paperworld_capabilities_v1 k on k.id=e where k.effect='trigger') then
  if (mode='read_only') is not true then return 'trigger_outside_read_only'; end if;
  if (basis='owner_message') is not true then return 'trigger_without_owner_basis'; end if;
  if exists(select 1 from unnest(caps) e join public.paperworld_capabilities_v1 k on k.id=e
   where k.effect='trigger' and ((e ~ '\.run$' and (left(e,length(e)-4)||'.read_report')=any(caps)) is not true))
   then return 'trigger_without_retrieval'; end if;
 end if;
 -- the exact grant per mode: no writer can add a capability the builder would not compute
 select coalesce(array_agg(x.capability_id),'{}') into engine_set from public.paperworld_director_capabilities_v1 x
  join public.paperworld_capabilities_v1 k on k.id=x.capability_id
  where x.director_id=d.id and k.status='implemented'
   and x.capability_id in ('plan','read_repo','write_branch','run_tests','draft_pr');
 if writes then
  if (caps @> engine_set and engine_set @> caps and 'write_branch'=any(caps)) is not true then return 'capabilities_not_granted'; end if;
 elsif mode='read_only' then
  if ('read_repo'=any(caps)) is not true or exists(select 1 from unnest(caps) e join public.paperworld_capabilities_v1 k on k.id=e
    where e<>'read_repo' and ((k.effect in ('read','trigger') and e ~ '^(diagnostics|github\.actions|repository|project)\.') is not true))
   then return 'capabilities_not_granted'; end if;
 elsif cardinality(caps)>0 then return 'capabilities_not_granted';
 end if;
 -- protected paths (the A0 rules)
 if (jsonb_typeof(c->'protectedPaths')='array' and jsonb_array_length(c->'protectedPaths')<=16
  and not exists(select 1 from jsonb_array_elements(c->'protectedPaths') x where (jsonb_typeof(x)='string' and length(x#>>'{}')<=160
   and (x#>>'{}') not like '%..%' and (x#>>'{}') ~ '^(\.github/|[a-z0-9_][a-z0-9_.-]*(/[a-z0-9_.-]+)*/?)$') is not true)
  and (select count(*) from jsonb_array_elements_text(c->'protectedPaths'))=
   (select count(distinct x) from jsonb_array_elements_text(c->'protectedPaths') x)) is not true
  then return 'protected_paths_invalid'; end if;
 -- execution boundaries
 b:=c->'boundaries';
 if (jsonb_typeof(b)='object' and (select count(*) from jsonb_object_keys(b))=4
  and b ?& array['maxFiles','merge','deploy','additionalSpendUsd']
  and jsonb_typeof(b->'maxFiles')='number' and (b->>'maxFiles') ~ '^[1-9][0-9]*$' and (b->>'maxFiles')::numeric<=d.max_files
  and jsonb_typeof(b->'merge')='string' and b->>'merge' in ('owner_switch','never')
  and b->'deploy' = '"never"'::jsonb
  and jsonb_typeof(b->'additionalSpendUsd')='number' and (b->>'additionalSpendUsd')::numeric=0) is not true
  then return 'boundaries_invalid'; end if;
 if c ? 'finding' and (jsonb_typeof(c->'finding')='object' and c#>>'{finding,diagnosis}'='unverified'
  and mode='maintenance') is not true then return 'finding_invalid'; end if;
 return null;
end $$;
revoke all on function public.paperworld_execution_contract_structure_v2(jsonb,uuid,text) from public,anon;
grant execute on function public.paperworld_execution_contract_structure_v2(jsonb,uuid,text) to authenticated,service_role;

-- Lineage and provenance fields of policy that never change on a contract row.
create or replace function public.paperworld_contract_lineage_keys_v2()
returns text[] language sql immutable set search_path='' as $$
 select array['retryOf','redoOf','retryDepth','retryReason','initiative','initiativeKey','initiativeWorkflow',
  'initiativeRun','routineId','scheduledAt','source']
$$;
revoke all on function public.paperworld_contract_lineage_keys_v2() from public,anon;
-- A contract mission is executable in every status but these.
create or replace function public.paperworld_contract_inert_status_v2(p_status text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_status in ('draft','completed','failed','cancelled'),false)
$$;
revoke all on function public.paperworld_contract_inert_status_v2(text) from public,anon;

create or replace function public.paperworld_execution_authority_v2()
returns trigger language plpgsql security definer set search_path='' as $$
declare c jsonb:=new.policy->'contract';
declare a jsonb:=new.policy->'authority';
declare why text; basis text; ref jsonb; expected jsonb; parent_ref text; parent_id uuid;
declare parent record; has_parent boolean:=false; parent_attested boolean:=true; protected_path text;
declare uuid_re constant text:='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
-- parent references are looked up with ANY uuid shape (a retry's own id is not version-checked), so no shape escapes
declare any_uuid constant text:='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
 if tg_op='UPDATE' then
  if (old.policy->'contract') is distinct from c then
   raise exception 'execution_contract_immutable' using errcode='23514';
  end if;
  if c is not null and (new.id is distinct from old.id or new.owner_id is distinct from old.owner_id
   or new.thread_id is distinct from old.thread_id or new.project_id is distinct from old.project_id
   or exists(select 1 from unnest(public.paperworld_contract_lineage_keys_v2()) k
    where (old.policy->k) is distinct from (new.policy->k))) then
   raise exception 'execution_contract_lineage_immutable' using errcode='23514';
  end if;
  -- the authorized goal is never replaced
  if c is not null and new.goal is distinct from old.goal then
   raise exception 'execution_contract_goal_immutable' using errcode='23514';
  end if;
  -- the execution scope (engine and spec) is set once, by planning, and never replaced or cleared
  if c is not null and old.engine is not null and (new.engine is distinct from old.engine or new.spec is distinct from old.spec) then
   raise exception 'execution_contract_scope_immutable' using errcode='23514';
  end if;
  -- a row without a contract can never be pointed at a contract parent afterwards (that would be an unguarded retry)
  if c is null and exists(select 1 from unnest(array['retryOf','redoOf']) k
   join public.paperworld_autonomous_missions_v5 m on new.policy->>k ~ any_uuid and m.id=(new.policy->>k)::uuid
   where (old.policy->k) is distinct from (new.policy->k) and m.policy ? 'contract') then
   raise exception 'execution_contract_inheritance' using errcode='23514';
  end if;
 end if;
 if tg_op='INSERT' then
  -- exact inheritance: every parent named by a retry or redo is checked, with or without a contract on this row
  foreach parent_ref in array array['retryOf','redoOf'] loop
   continue when not (new.policy ? parent_ref);
   if (jsonb_typeof(new.policy->parent_ref)='string' and new.policy->>parent_ref ~ any_uuid) is not true then
    if c is not null then raise exception 'execution_contract_inheritance' using errcode='23514'; end if;
    continue;
   end if;
   parent_id:=(new.policy->>parent_ref)::uuid;
   select m.owner_id,m.project_id,m.thread_id,m.goal,m.policy->'contract' as contract,
    public.paperworld_contract_attested_v2(m.id,m.owner_id,m.thread_id,m.project_id,m.goal,m.policy->'contract') as attested
    into parent from public.paperworld_autonomous_missions_v5 m where m.id=parent_id;
   if not found then
    if c is not null then raise exception 'execution_contract_inheritance' using errcode='23514'; end if;
    continue;
   end if;
   has_parent:=true;
   if parent.contract is distinct from c or (c is not null and (parent.owner_id=new.owner_id and parent.project_id=new.project_id
    and parent.thread_id=new.thread_id and parent.goal=new.goal) is not true)
    then raise exception 'execution_contract_inheritance' using errcode='23514'; end if;
   parent_attested:=parent_attested and parent.attested;
  end loop;
 end if;
 -- A1.8 review: the cut-over guard checks this guard; this guard checks the cut-over guard. Once the cut-over is
 -- installed (its guard function exists), no INSERT and no execution boundary passes while its trigger is disabled,
 -- dropped or bound to another function (a writer could otherwise send its own era and insertion time), so disabling
 -- one of the two guards is never enough.
 if to_regprocedure('public.paperworld_authority_cutover_guard_v1()') is not null
  and (tg_op='INSERT' or not public.paperworld_contract_inert_status_v2(new.status) or new.engine is not null or new.spec is not null)
  and not exists(select 1 from pg_trigger g where g.tgrelid='public.paperworld_autonomous_missions_v5'::regclass
   and g.tgname='paperworld_authority_cutover_v1' and g.tgenabled in ('O','A')
   and g.tgfoid=to_regprocedure('public.paperworld_authority_cutover_guard_v1()')) then
  raise exception 'authority_guards_unavailable:trigger:paperworld_authority_cutover_v1' using errcode='23514';
 end if;
 if c is null then return new; end if;
 -- An UPDATE that only moves a row between inert states (a draft not yet authorized, or a finished mission) and changes
 -- neither engine nor spec is not re-validated, so cancelling or failing a contract mission always works, even after the
 -- registry narrowed. Any engine or spec change is validated in every status.
 if tg_op='UPDATE' and public.paperworld_contract_inert_status_v2(new.status)
  and new.engine is not distinct from old.engine and new.spec is not distinct from old.spec then return new; end if;
 why:=public.paperworld_execution_contract_structure_v2(c,new.owner_id,new.project_id);
 if why is not null then raise exception 'execution_contract_invalid:%',why using errcode='23514'; end if;
 basis:=c#>>'{provenance,basis}'; ref:=c#>'{provenance,ref}';
 if tg_op='INSERT' then
  -- v1/v2 consistency (dual-write): owner bases store the contract's exact v1 view beside it; other bases have none
  if basis in ('owner_message','director_route') then
   expected:=jsonb_build_object('v',1,'mode',c->'mode','writes',c->'writes','basis',basis,'protectedPaths',c->'protectedPaths')
    ||case when c#>>'{boundaries,merge}'='never' then '{"noMerge":true}'::jsonb else '{}'::jsonb end
    ||case when c ? 'finding' then jsonb_build_object('finding',c->'finding') else '{}'::jsonb end;
   if (a = expected) is not true then raise exception 'execution_contract_v1_mismatch' using errcode='23514'; end if;
  elsif a is not null then raise exception 'execution_contract_v1_mismatch' using errcode='23514';
  end if;
  -- mission and provenance binding on the ORIGINAL row (a retry or redo carries its parent's, checked above)
  if not has_parent then
   if (lower(c#>>'{subject,mission}')=new.id::text) is not true then
    raise exception 'execution_contract_mission' using errcode='23514'; end if;
   if (case basis
    when 'owner_message' then lower(ref->>'requestId')=new.id::text
    when 'director_route' then lower(ref->>'requestId')=new.id::text
    when 'owner_draft' then lower(ref->>'missionId')=new.id::text
    when 'ci_initiative' then jsonb_typeof(new.policy->'initiativeKey')='string' and jsonb_typeof(new.policy->'initiativeRun')='string'
     and jsonb_typeof(new.policy->'initiativeWorkflow')='string'
     and ref->>'initiativeKey'=new.policy->>'initiativeKey' and ref->>'run'=new.policy->>'initiativeRun'
     and split_part(ref->>'initiativeKey',':',2)=new.policy->>'initiativeWorkflow'
     and new.policy->'initiative'='true'::jsonb
     and new.id=public.paperworld_initiative_mission_id_v2(new.project_id,ref->>'initiativeKey')
    when 'routine' then jsonb_typeof(new.policy->'routineId')='string' and jsonb_typeof(new.policy->'scheduledAt')='string'
     and ref->>'routineId'=new.policy->>'routineId' and ref->>'scheduledAt'=new.policy->>'scheduledAt'
     and to_regclass('public.paperworld_routines_v1') is not null
     and exists(select 1 from public.paperworld_routines_v1 rt where rt.id=(ref->>'routineId')::uuid
      and rt.owner_id=new.owner_id and rt.project_id=new.project_id and rt.thread_id=new.thread_id and rt.enabled is true)
    when 'luna_finding' then to_regclass('public.paperworld_luna_findings_v1') is not null
     and exists(select 1 from public.paperworld_luna_findings_v1 f where f.id=(ref->>'findingId')::uuid and f.owner_id=new.owner_id)
    else false end) is not true
   then raise exception 'execution_contract_provenance' using errcode='23514'; end if;
  end if;
 end if;
 -- A1.7: a Luna finding task keeps its non-executable contract (writes:false, structure-checked above) as an owner-visible
 -- PLAN only: it is a source='luna_finding' row (the Luna task guard's marker), may be draft, planned or cancelled, and
 -- its scope is the V5 planner's (engine v1 with an object spec). Nothing below can make it executable: it is never
 -- queued, even with an attestation, and never written by a later step (the Luna task guard refuses steps).
 if basis='luna_finding' then
  if (new.policy->>'source'='luna_finding' and new.status in ('draft','planned','cancelled')) is not true then
   raise exception 'execution_contract_denied' using errcode='23514';
  end if;
  if (new.engine is null and new.spec is null) or (new.engine='v1' and jsonb_typeof(new.spec)='object') then return new; end if;
  raise exception 'execution_contract_boundary' using errcode='23514';
 end if;
 -- A1.8: a private contract (no repository: Studio, Wellbeing) is a record of the owner's draft or reminder only: inert
 -- statuses, no engine, no spec, never executable, even with an attestation (none can be made: attest refuses it).
 if c->'repository'='null'::jsonb then
  if public.paperworld_contract_inert_status_v2(new.status) and new.engine is null and new.spec is null then return new; end if;
  raise exception 'execution_contract_denied' using errcode='23514';
 end if;
 -- AUTHORIZATION: an executable contract mission needs an attestation of exactly this contract (an INSERT can only
 -- inherit its attested parent's; see paperworld_execution_contract_attest_v2).
 if not public.paperworld_contract_inert_status_v2(new.status) or new.engine is not null or new.spec is not null then
  if tg_op='INSERT' then
   if not (has_parent and parent_attested) then raise exception 'execution_contract_unverified' using errcode='23514'; end if;
  elsif not public.paperworld_contract_attested_v2(new.id,new.owner_id,new.thread_id,new.project_id,new.goal,c) then
   raise exception 'execution_contract_unverified' using errcode='23514';
  end if;
 end if;
 -- execution boundaries on the engine: only a writing contract is planned, and the spec stays inside it
 if new.engine is not null or new.spec is not null then
  if ((c->>'writes')::boolean and c->'capabilities' ? 'write_branch') is not true then
   raise exception 'execution_contract_denied' using errcode='23514';
  end if;
  -- the execution scope must be complete and inside the contract: an engine needs a spec with a file limit and paths
  if (new.engine is not null and jsonb_typeof(new.spec)='object'
   and jsonb_typeof(new.spec->'maxFiles')='number' and (new.spec->>'maxFiles') ~ '^[1-9][0-9]*$'
   and (new.spec->>'maxFiles')::numeric<=(c#>>'{boundaries,maxFiles}')::numeric
   and jsonb_typeof(new.spec->'allowedPaths')='array' and jsonb_array_length(new.spec->'allowedPaths')>0
   and not exists(select 1 from jsonb_array_elements(new.spec->'allowedPaths') x where jsonb_typeof(x)<>'string' or x#>>'{}'=''))
   is not true then
   raise exception 'execution_contract_boundary' using errcode='23514';
  end if;
  begin
   for protected_path in select jsonb_array_elements_text(c->'protectedPaths') loop
    protected_path:=rtrim(protected_path,'/');
    if exists(select 1 from jsonb_array_elements_text(new.spec->'allowedPaths') allowed
     where (rtrim(lower(allowed),'/')=protected_path
      or left(rtrim(lower(allowed),'/'),length(protected_path)+1)=protected_path||'/') is not false) then
     raise exception 'execution_contract_protected_path' using errcode='23514';
    end if;
   end loop;
  end;
 end if;
 return new;
end $$;
revoke all on function public.paperworld_execution_authority_v2() from public,anon,authenticated,service_role;

-- A retry or redo inserted from an attested parent inherits the attestation (exact contract, owner and project were
-- checked by the BEFORE trigger, and the lineage fields can never change afterwards).
create or replace function public.paperworld_execution_contract_inherit_v2()
returns trigger language plpgsql security definer set search_path='' as $$
declare parent_id uuid;
begin
 if new.policy ? 'contract' then
  -- the parent's attestation must bind the same contract, owner, goal, thread, project and source request
  select t.mission_id into parent_id from public.paperworld_contract_attestations_v2 t
   where t.mission_id in (select (new.policy->>k)::uuid from unnest(array['retryOf','redoOf']) k
    where new.policy->>k ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$')
    and public.paperworld_contract_attested_v2(t.mission_id,new.owner_id,new.thread_id,new.project_id,new.goal,new.policy->'contract')
   order by t.mission_id limit 1;
  if parent_id is not null then
   insert into public.paperworld_contract_attestations_v2(mission_id,owner_id,basis,contract,verified_by,parent_id,
    goal_sha256,thread_id,project_id,source)
   values(new.id,new.owner_id,new.policy#>>'{contract,provenance,basis}',new.policy->'contract','inherited',parent_id,
    public.paperworld_goal_sha256_v2(new.goal),new.thread_id,new.project_id,new.policy#>'{contract,provenance}')
   on conflict (mission_id) do nothing;
  end if;
 end if;
 return null;
end $$;
revoke all on function public.paperworld_execution_contract_inherit_v2() from public,anon,authenticated,service_role;

-- AUTHORIZATION entry point. The attestation binds the contract AND the mission as it stands: goal (SHA-256), thread,
-- project and source request; any later difference makes it authorize nothing. Only the service-role server calls it, after verifyBinding() against records it fetched
-- itself. p_owner is the owner id the server took from the owner's verified session (owner bases) or from the record
-- that started the work (other bases), never from a request body or model output. It verifies everything SQL can:
--   routine        an enabled routine of the owner, project and thread, and its slot for this exact time and mission;
--   ci_initiative  the row id is the one the CI key derives, the run and workflow are the row's own;
--   luna_finding   the finding belongs to the owner;
--   owner bases    the owner equals the row's owner; the session itself was verified by the server (recorded as such).
-- Owner drafts never execute. A retry or redo is attested only by inheritance. Returns the attestation kind.
create or replace function public.paperworld_execution_contract_attest_v2(p_mission uuid,p_owner uuid)
returns text language plpgsql security definer set search_path='' as $$
declare m record; c jsonb; why text; basis text; ref jsonb; kind text;
begin
 select * into m from public.paperworld_autonomous_missions_v5 where id=p_mission for update;
 if not found then raise exception 'execution_contract_unverified:mission_missing' using errcode='23514'; end if;
 c:=m.policy->'contract';
 if c is null then raise exception 'execution_contract_unverified:no_contract' using errcode='23514'; end if;
 if exists(select 1 from public.paperworld_contract_attestations_v2 t where t.mission_id=m.id) then
  if public.paperworld_contract_attested_v2(m.id,m.owner_id,m.thread_id,m.project_id,m.goal,c) then return 'already_attested'; end if;
  raise exception 'execution_contract_unverified:attestation_mismatch' using errcode='23514';
 end if;
 if (m.status='draft' and m.engine is null) is not true then
  raise exception 'execution_contract_unverified:not_draft' using errcode='23514'; end if;
 if (p_owner=m.owner_id and lower(c#>>'{subject,owner}')=p_owner::text) is not true then
  raise exception 'execution_contract_unverified:owner_mismatch' using errcode='23514'; end if;
 why:=public.paperworld_execution_contract_structure_v2(c,m.owner_id,m.project_id);
 if why is not null then raise exception 'execution_contract_unverified:%',why using errcode='23514'; end if;
 if m.policy ? 'retryOf' or m.policy ? 'redoOf' then
  raise exception 'execution_contract_unverified:inherit_only' using errcode='23514'; end if;
 -- A1.8: a private contract (Studio, Wellbeing) is never executable, so it is never attested
 if c->'repository'='null'::jsonb then
  raise exception 'execution_contract_unverified:not_executable' using errcode='23514'; end if;
 basis:=c#>>'{provenance,basis}'; ref:=c#>'{provenance,ref}';
 if (lower(c#>>'{subject,mission}')=m.id::text) is not true then
  raise exception 'execution_contract_unverified:mission' using errcode='23514'; end if;
 kind:=case basis
  when 'owner_message' then 'server_owner_session'
  when 'director_route' then 'server_owner_session'
  when 'routine' then case when to_regclass('public.paperworld_routine_slots_v1') is not null
   and exists(select 1 from public.paperworld_routines_v1 rt join public.paperworld_routine_slots_v1 sl on sl.routine_id=rt.id
    where rt.id=(ref->>'routineId')::uuid and rt.owner_id=m.owner_id and rt.project_id=m.project_id and rt.thread_id=m.thread_id
     and rt.enabled is true and sl.owner_id=m.owner_id and sl.mission_id=m.id
     and sl.scheduled_at=(ref->>'scheduledAt')::timestamptz) then 'database_record' end
  when 'ci_initiative' then case when m.id=public.paperworld_initiative_mission_id_v2(m.project_id,ref->>'initiativeKey')
   and ref->>'run'=m.policy->>'initiativeRun' and split_part(ref->>'initiativeKey',':',2)=m.policy->>'initiativeWorkflow'
   then 'database_record' end
  when 'luna_finding' then case when to_regclass('public.paperworld_luna_findings_v1') is not null
   and exists(select 1 from public.paperworld_luna_findings_v1 f where f.id=(ref->>'findingId')::uuid and f.owner_id=m.owner_id)
   then 'database_record' end
  end;
 if kind is null then raise exception 'execution_contract_unverified:provenance' using errcode='23514'; end if;
 if (length(btrim(m.goal))>0) is not true then raise exception 'execution_contract_unverified:goal' using errcode='23514'; end if;
 insert into public.paperworld_contract_attestations_v2(mission_id,owner_id,basis,contract,verified_by,goal_sha256,thread_id,
  project_id,source)
 values(m.id,m.owner_id,basis,c,kind,public.paperworld_goal_sha256_v2(m.goal),m.thread_id,m.project_id,c->'provenance');
 return kind;
end $$;
revoke all on function public.paperworld_execution_contract_attest_v2(uuid,uuid) from public,anon,authenticated;
grant execute on function public.paperworld_execution_contract_attest_v2(uuid,uuid) to service_role;

-- Re-applying this file after a rollback lifts the freeze and restores the full guard.
drop trigger if exists paperworld_execution_authority_v2_frozen on public.paperworld_autonomous_missions_v5;
drop trigger if exists paperworld_execution_authority_v2 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_execution_authority_v2
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_execution_authority_v2();
drop trigger if exists paperworld_execution_authority_v2_inherit on public.paperworld_autonomous_missions_v5;
create trigger paperworld_execution_authority_v2_inherit
 after insert on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_execution_contract_inherit_v2();
commit;
