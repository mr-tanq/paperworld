-- Shared Autonomy A1.3: the database guard for Authority Contract v2 (policy->'contract').
-- Apply after paperworld_execution_authority_v1.sql (A0) and paperworld_capability_registry_v1.sql.
-- Additive and re-runnable. No schedules, no policy rows, no new capabilities.
--
-- A0's trigger (paperworld_execution_authority_v1) is NOT changed: every A0 safeguard stays exactly as it is. This
-- file adds a SECOND trigger. PostgreSQL fires triggers of the same event in name order, so the v1 checks always run
-- first. Rows without policy->'contract' (all rows today) pass this trigger untouched, so production behaviour is
-- unchanged until a writer emits contracts (A1.4).
--
-- When policy->'contract' is present, this trigger enforces, in the same terms as authority-contract.mjs:
--  1. shape and version: v2, the registry version of paperworld_capability_registry_meta_v1, no unknown field;
--  2. project scope: the Director exists in the SQL registry, has an engine project, and the contract's project and
--     repository are that project's; the row's project_id is the same project;
--  3. capabilities: each registered for the Director, implemented, never restricted; the exact grant per mode
--     (a write mission holds the engine set; a read-only mission read_repo plus evidence; other modes nothing), so a
--     capability can never be widened by a writer; triggers only for a read-only owner_message contract with the
--     matching retrieval;
--  4. owner and mission binding: subject.owner is the row's owner_id; on an original row subject.mission is the
--     row's id and the provenance record is the row's own (the request id IS the mission id; a routine, CI run or
--     finding must match the row's policy and belong to the owner);
--  5. execution boundaries: maxFiles within the project's limit, merge 'owner_switch' or 'never', deploy 'never',
--     additional spend 0; once planned, the engine spec stays inside them (maxFiles, protected paths, writes);
--  6. v1/v2 consistency: for owner bases policy->'authority' must equal the contract's v1 view exactly;
--  7. immutability: the contract can only be written with the row's INSERT, never added, changed or removed later;
--  8. exact inheritance: a retry (policy.retryOf) or redo (policy.redoOf) of a row with a contract carries the SAME
--     contract, the same owner and project; a contract can neither be dropped, changed nor added by a retry or redo.
-- Errors use errcode 23514 and names starting with 'execution_contract_'.
--
-- ROLLBACK: drop trigger if exists paperworld_execution_authority_v2 on public.paperworld_autonomous_missions_v5;
--   drop function if exists public.paperworld_execution_authority_v2();
--   drop function if exists public.paperworld_execution_contract_check_v2(jsonb,uuid,text);
-- Stored contracts stay in policy and are inert without the trigger; A0 keeps enforcing policy->'authority'.
begin;

-- The validator, shared by the trigger and the tests. Returns NULL for a valid contract, else the first reason.
-- It reads only the SQL registry; it never trusts the contract's own claims about the registry.
-- Both functions are SECURITY DEFINER with an empty search_path: the guard reads the registry, routines and findings
-- with the owner's rights, so it never depends on (or widens) the grants of the writer (service_role or a user).
create or replace function public.paperworld_execution_contract_check_v2(c jsonb,p_owner uuid,p_project text)
returns text language plpgsql stable security definer set search_path='' as $$
declare d public.paperworld_directors_v1%rowtype;
declare b jsonb; s jsonb; p jsonb; r jsonb; basis text; mode text; writes boolean;
declare cap record; caps text[]; registry integer; engine_set text[];
declare uuid_re constant text:='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
begin
 if c is null or jsonb_typeof(c)<>'object' then return 'contract_not_object'; end if;
 if exists(select 1 from jsonb_object_keys(c) k where k not in ('v','registry','director','project','repository','mode',
   'writes','capabilities','subject','provenance','protectedPaths','boundaries','finding'))
  or not (c ?& array['v','registry','director','project','repository','mode','writes','capabilities','subject','provenance',
   'protectedPaths','boundaries']) then return 'contract_fields'; end if;
 if c->'v' is distinct from '2'::jsonb then return 'contract_version'; end if;
 select version into registry from public.paperworld_capability_registry_meta_v1 where singleton;
 if registry is null or c->'registry' is distinct from to_jsonb(registry) then return 'contract_registry_version'; end if;
 if jsonb_typeof(c->'director')<>'string' then return 'director_unknown'; end if;
 select * into d from public.paperworld_directors_v1 where id=c->>'director';
 if not found then return 'director_unknown'; end if;
 if d.project_id is null then return 'director_without_project'; end if;
 if jsonb_typeof(c->'project')<>'string' or jsonb_typeof(c->'repository')<>'string' or c->>'project'<>d.project_id
  or c->>'repository'<>d.repository or p_project is distinct from d.project_id then return 'project_scope_mismatch'; end if;
 mode:=c->>'mode';
 if jsonb_typeof(c->'mode')<>'string' or mode not in ('code_change','maintenance','read_only','conversation')
  or jsonb_typeof(c->'writes')<>'boolean' then return 'mode_invalid'; end if;
 writes:=(c->>'writes')::boolean;
 if writes and mode not in ('code_change','maintenance') then return 'writes_without_write_mode'; end if;
 -- owner binding
 s:=c->'subject';
 if jsonb_typeof(s)<>'object' or (select count(*) from jsonb_object_keys(s))<>2 or not (s ?& array['owner','mission'])
  or jsonb_typeof(s->'owner')<>'string' or jsonb_typeof(s->'mission')<>'string'
  or s->>'owner' !~ uuid_re or s->>'mission' !~ uuid_re then return 'subject_invalid'; end if;
 if p_owner is null or lower(s->>'owner')<>p_owner::text then return 'subject_owner_mismatch'; end if;
 -- provenance: one id-only reference shape per basis
 p:=c->'provenance';
 if jsonb_typeof(p)<>'object' or (select count(*) from jsonb_object_keys(p))<>2 or not (p ?& array['basis','ref'])
  or jsonb_typeof(p->'basis')<>'string' or jsonb_typeof(p->'ref')<>'object' then return 'provenance_invalid'; end if;
 basis:=p->>'basis'; r:=p->'ref';
 if exists(select 1 from jsonb_each(r) e where jsonb_typeof(e.value)<>'string') then return 'provenance_invalid'; end if;
 if not (case basis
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
  else false end) then return 'provenance_invalid'; end if;
 if writes and basis in ('luna_finding','owner_draft') then return 'basis_cannot_write'; end if;
 if writes and basis='director_route' and not d.route_grants_writes then return 'route_cannot_write'; end if;
 -- capabilities: registered for the Director, implemented, never restricted
 if jsonb_typeof(c->'capabilities')<>'array' or exists(select 1 from jsonb_array_elements(c->'capabilities') e where jsonb_typeof(e)<>'string')
  or (select count(*) from jsonb_array_elements_text(c->'capabilities'))<>(select count(distinct e) from jsonb_array_elements_text(c->'capabilities') e)
  then return 'capabilities_invalid'; end if;
 select coalesce(array_agg(e),'{}') into caps from jsonb_array_elements_text(c->'capabilities') e;
 for cap in select e as id,k.status,k.effect,k.requires_project,
   exists(select 1 from public.paperworld_director_capabilities_v1 x where x.director_id=d.id and x.capability_id=e) as registered
  from unnest(caps) e left join public.paperworld_capabilities_v1 k on k.id=e loop
  if cap.status is null then return 'capability_unknown'; end if;
  if cap.effect='restricted' then return 'capability_restricted'; end if;
  if not cap.registered then return 'capability_not_registered_for_director'; end if;
  if cap.status='planned' then return 'capability_planned'; end if;
  if cap.status<>'implemented' then return 'capability_unavailable'; end if;
 end loop;
 -- retrieval and trigger are separate: a trigger needs a read-only owner_message contract and its retrieval
 if exists(select 1 from unnest(caps) e join public.paperworld_capabilities_v1 k on k.id=e where k.effect='trigger') then
  if mode<>'read_only' then return 'trigger_outside_read_only'; end if;
  if basis<>'owner_message' then return 'trigger_without_owner_basis'; end if;
  if exists(select 1 from unnest(caps) e join public.paperworld_capabilities_v1 k on k.id=e
   where k.effect='trigger' and (e !~ '\.run$' or not (left(e,length(e)-4)||'.read_report')=any(caps)))
   then return 'trigger_without_retrieval'; end if;
 end if;
 -- the exact grant per mode: no writer can add a capability the builder would not compute
 select coalesce(array_agg(x.capability_id),'{}') into engine_set from public.paperworld_director_capabilities_v1 x
  join public.paperworld_capabilities_v1 k on k.id=x.capability_id
  where x.director_id=d.id and k.status='implemented'
   and x.capability_id in ('plan','read_repo','write_branch','run_tests','draft_pr');
 if writes then
  if not (caps @> engine_set and engine_set @> caps) or not ('write_branch'=any(caps)) then return 'capabilities_not_granted'; end if;
 elsif mode='read_only' then
  if not ('read_repo'=any(caps)) or exists(select 1 from unnest(caps) e join public.paperworld_capabilities_v1 k on k.id=e
    where e<>'read_repo' and (k.effect not in ('read','trigger') or e !~ '^(diagnostics|github\.actions|repository|project)\.'))
   then return 'capabilities_not_granted'; end if;
 elsif cardinality(caps)>0 then return 'capabilities_not_granted';
 end if;
 -- protected paths (the A0 rules)
 if jsonb_typeof(c->'protectedPaths')<>'array' or jsonb_array_length(c->'protectedPaths')>16
  or exists(select 1 from jsonb_array_elements(c->'protectedPaths') x where jsonb_typeof(x)<>'string' or length(x#>>'{}')>160
   or (x#>>'{}') like '%..%' or (x#>>'{}') !~ '^(\.github/|[a-z0-9_][a-z0-9_.-]*(/[a-z0-9_.-]+)*/?)$')
  or (select count(*) from jsonb_array_elements_text(c->'protectedPaths'))<>
   (select count(distinct x) from jsonb_array_elements_text(c->'protectedPaths') x)
  then return 'protected_paths_invalid'; end if;
 -- execution boundaries
 b:=c->'boundaries';
 if jsonb_typeof(b)<>'object' or (select count(*) from jsonb_object_keys(b))<>4
  or not (b ?& array['maxFiles','merge','deploy','additionalSpendUsd'])
  or jsonb_typeof(b->'maxFiles')<>'number' or (b->>'maxFiles') !~ '^[1-9][0-9]*$' or (b->>'maxFiles')::numeric>d.max_files
  or b->>'merge' not in ('owner_switch','never') or jsonb_typeof(b->'merge')<>'string'
  or b->'deploy' is distinct from '"never"'::jsonb
  or jsonb_typeof(b->'additionalSpendUsd')<>'number' or (b->>'additionalSpendUsd')::numeric<>0
  then return 'boundaries_invalid'; end if;
 if c ? 'finding' and (jsonb_typeof(c->'finding')<>'object' or c#>>'{finding,diagnosis}' is distinct from 'unverified'
  or mode<>'maintenance') then return 'finding_invalid'; end if;
 return null;
end $$;
revoke all on function public.paperworld_execution_contract_check_v2(jsonb,uuid,text) from public,anon;
grant execute on function public.paperworld_execution_contract_check_v2(jsonb,uuid,text) to authenticated,service_role;

create or replace function public.paperworld_execution_authority_v2()
returns trigger language plpgsql security definer set search_path='' as $$
declare c jsonb:=new.policy->'contract';
declare a jsonb:=new.policy->'authority';
declare why text; basis text; ref jsonb; expected jsonb; parent_ref text; parent_id uuid;
declare parent record; has_parent boolean:=false; protected_path text;
begin
 if tg_op='UPDATE' and (old.policy->'contract') is distinct from c then
  raise exception 'execution_contract_immutable' using errcode='23514';
 end if;
 if tg_op='INSERT' then
  -- exact inheritance: every parent named by a retry or redo is checked, with or without a contract on this row
  foreach parent_ref in array array['retryOf','redoOf'] loop
   continue when not (new.policy ? parent_ref);
   if jsonb_typeof(new.policy->parent_ref)<>'string' or new.policy->>parent_ref !~
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' then
    if c is not null then raise exception 'execution_contract_inheritance' using errcode='23514'; end if;
    continue;
   end if;
   parent_id:=(new.policy->>parent_ref)::uuid;
   select m.owner_id,m.project_id,m.policy->'contract' as contract into parent
    from public.paperworld_autonomous_missions_v5 m where m.id=parent_id;
   if not found then
    if c is not null then raise exception 'execution_contract_inheritance' using errcode='23514'; end if;
    continue;
   end if;
   has_parent:=true;
   if parent.contract is distinct from c or (c is not null and (parent.owner_id<>new.owner_id or parent.project_id<>new.project_id))
   then raise exception 'execution_contract_inheritance' using errcode='23514'; end if;
  end loop;
 end if;
 if c is null then return new; end if;
 why:=public.paperworld_execution_contract_check_v2(c,new.owner_id,new.project_id);
 if why is not null then raise exception 'execution_contract_invalid:%',why using errcode='23514'; end if;
 basis:=c#>>'{provenance,basis}'; ref:=c#>'{provenance,ref}';
 if tg_op='INSERT' then
  -- v1/v2 consistency (dual-write): owner bases store the contract's exact v1 view beside it; other bases have none
  if basis in ('owner_message','director_route') then
   expected:=jsonb_build_object('v',1,'mode',c->'mode','writes',c->'writes','basis',basis,'protectedPaths',c->'protectedPaths')
    ||case when c#>>'{boundaries,merge}'='never' then '{"noMerge":true}'::jsonb else '{}'::jsonb end
    ||case when c ? 'finding' then jsonb_build_object('finding',c->'finding') else '{}'::jsonb end;
   if a is null or a is distinct from expected then raise exception 'execution_contract_v1_mismatch' using errcode='23514'; end if;
  elsif a is not null then raise exception 'execution_contract_v1_mismatch' using errcode='23514';
  end if;
  -- mission and provenance binding on the ORIGINAL row (a retry or redo carries its parent's, checked above)
  if not has_parent then
   if lower(c#>>'{subject,mission}')<>new.id::text then raise exception 'execution_contract_mission' using errcode='23514'; end if;
   if not (case basis
    when 'owner_message' then lower(ref->>'requestId')=new.id::text
    when 'director_route' then lower(ref->>'requestId')=new.id::text
    when 'owner_draft' then lower(ref->>'missionId')=new.id::text
    when 'ci_initiative' then ref->>'initiativeKey'=new.policy->>'initiativeKey' and ref->>'run'=new.policy->>'initiativeRun'
    when 'routine' then ref->>'routineId'=new.policy->>'routineId' and ref->>'scheduledAt'=new.policy->>'scheduledAt'
     and to_regclass('public.paperworld_routines_v1') is not null
     and exists(select 1 from public.paperworld_routines_v1 rt where rt.id=(ref->>'routineId')::uuid
      and rt.owner_id=new.owner_id and rt.project_id=new.project_id)
    when 'luna_finding' then to_regclass('public.paperworld_luna_findings_v1') is not null
     and exists(select 1 from public.paperworld_luna_findings_v1 f where f.id=(ref->>'findingId')::uuid and f.owner_id=new.owner_id)
    else false end)
   then raise exception 'execution_contract_provenance' using errcode='23514'; end if;
  end if;
 end if;
 -- execution boundaries on the engine: only a writing contract is planned, and the spec stays inside it
 if new.engine is not null then
  if not (c->>'writes')::boolean or not (c->'capabilities' ? 'write_branch') then
   raise exception 'execution_contract_denied' using errcode='23514';
  end if;
  if jsonb_typeof(new.spec->'maxFiles')='number' and (new.spec->>'maxFiles')::numeric>(c#>>'{boundaries,maxFiles}')::numeric then
   raise exception 'execution_contract_boundary' using errcode='23514';
  end if;
  if jsonb_typeof(new.spec->'allowedPaths')='array' then
   for protected_path in select jsonb_array_elements_text(c->'protectedPaths') loop
    protected_path:=rtrim(protected_path,'/');
    if exists(select 1 from jsonb_array_elements_text(new.spec->'allowedPaths') allowed
     where rtrim(lower(allowed),'/')=protected_path
      or left(rtrim(lower(allowed),'/'),length(protected_path)+1)=protected_path||'/') then
     raise exception 'execution_contract_protected_path' using errcode='23514';
    end if;
   end loop;
  end if;
 end if;
 return new;
end $$;
revoke all on function public.paperworld_execution_authority_v2() from public,anon,authenticated;
drop trigger if exists paperworld_execution_authority_v2 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_execution_authority_v2
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_execution_authority_v2();
commit;
