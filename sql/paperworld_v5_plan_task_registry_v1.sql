-- Shared Autonomy A1.R2: paperworld_v5_plan_task reads the Capability Registry.
--
-- Before: the planning check held the engine projects as literals (project ids, Directors, repositories, path roots,
-- test ids and the file limit). Now it derives them from the registry:
--  - Director, repository and file limit: public.paperworld_directors_v1 (A1.3);
--  - allowed path roots, test ids and test paths: public.paperworld_engine_projects_v1 (new, below), GENERATED from the
--    JS registry (scripts/capability-registry-sql.cjs; parity: tests/a1-sql-authority.test.cjs).
-- Every other check is unchanged: the spec shape and sizes, the draft-only transition, the Director and repository
-- binding, noAutoMerge/noAutoDeploy, the path and test-id syntax, the forbidden roots (.github/, .paperworld/, assets/,
-- addons/) and the event row. The file limit stays capped at the old 10 (a registry value can lower it, never raise it).
--
-- Fail closed: an unknown project, a project without a Director or scope row, a registry row that does not pass the
-- same shape checks as the table constraints, or a missing registry table returns false. Any NULL in a refusal
-- condition refuses (A1.R2 hardening: the old function let a spec without projectId or maxFiles, a null maxFiles, or a
-- null list element through a NULL comparison; the JS validators never send one).
--
-- Requires: sql/paperworld_capability_registry_v1.sql (applied, current). Additive and re-runnable. It changes no
-- authority guard (none of the A1.8 recorded guard functions; paperworld_authority_guards_intact_v1() is unaffected),
-- no mission row, no setting and no grant beyond the one it had: service_role may execute plan_task, authenticated and
-- service_role may read the new table, nobody may write it through the API.
-- Rollback: sql/paperworld_v5_plan_task_registry_v1_rollback.sql. Before replacing the function, this file saves the
-- definition installed now (pg_get_functiondef, owner only) in public.paperworld_plan_task_previous_v1; the rollback
-- re-creates exactly that function (byte for byte, checked by digest), so it restores what production ran, without
-- copying the project literals into another file.
begin;

do $$ begin
 if to_regclass('public.paperworld_directors_v1') is null or to_regclass('public.paperworld_capability_registry_meta_v1') is null then
  raise exception 'a1_r2_requires_capability_registry' using errcode='55000';
 end if;
end $$;

-- The function as installed before A1.R2, saved once (a re-application keeps the first saved version).
create table if not exists public.paperworld_plan_task_previous_v1(
 singleton boolean primary key default true check(singleton),
 definition text not null,
 prosrc_md5 text not null,
 saved_at timestamptz not null default clock_timestamp()
);
alter table public.paperworld_plan_task_previous_v1 enable row level security;
revoke all on public.paperworld_plan_task_previous_v1 from public,anon,authenticated,service_role;
do $$
declare d text; src text;
begin
 select pg_get_functiondef(p.oid),p.prosrc into d,src from pg_proc p where p.oid=to_regprocedure('public.paperworld_v5_plan_task(uuid,jsonb)');
 if d is null then raise exception 'a1_r2_requires_plan_task' using errcode='55000'; end if;
 if position('A1.R2' in src)=0 then
  insert into public.paperworld_plan_task_previous_v1(singleton,definition,prosrc_md5) values(true,d,md5(src))
   on conflict (singleton) do update set definition=excluded.definition,prosrc_md5=excluded.prosrc_md5,saved_at=excluded.saved_at;
 elsif not exists(select 1 from public.paperworld_plan_task_previous_v1 where singleton) then
  raise exception 'a1_r2_previous_definition_missing' using errcode='55000';
 end if;
end $$;

-- A list of registry strings: bounded size, no NULL, no duplicate, every element matching the pattern.
create or replace function public.paperworld_engine_list_ok_v1(p_list text[],p_pattern text,p_min integer,p_max integer)
returns boolean language sql immutable set search_path='' as $$
 select p_list is not null and coalesce(array_ndims(p_list),1)=1 and coalesce(cardinality(p_list),0) between p_min and p_max
  and array_position(p_list,null) is null
  and not exists(select 1 from unnest(p_list) x where (x ~ p_pattern) is not true)
  and (select count(distinct x) from unnest(p_list) x)=coalesce(cardinality(p_list),0)
$$;
revoke all on function public.paperworld_engine_list_ok_v1(text[],text,integer,integer) from public,anon,authenticated,service_role;

-- One row per Task Engine project. The project must be a registered Director's project (paperworld_directors_v1 holds
-- its Director, repository and file limit); a Director's project can only be removed after its scope row.
create table if not exists public.paperworld_engine_projects_v1(
 project_id text primary key references public.paperworld_directors_v1(project_id) on update restrict on delete restrict,
 allowed_paths text[] not null,
 test_ids text[] not null,
 test_paths text[] not null
);
alter table public.paperworld_engine_projects_v1 drop constraint if exists paperworld_engine_projects_v1_shape;
alter table public.paperworld_engine_projects_v1 add constraint paperworld_engine_projects_v1_shape check(
 public.paperworld_engine_list_ok_v1(allowed_paths,'^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*/$',1,16)
 and public.paperworld_engine_list_ok_v1(test_ids,'^[A-Za-z][A-Za-z0-9_.-]{1,79}$',1,10)
 and public.paperworld_engine_list_ok_v1(test_paths,'^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*/$',0,8)
 and test_paths <@ allowed_paths
 and not allowed_paths && array['assets/','addons/','node_modules/']::text[]);
alter table public.paperworld_engine_projects_v1 enable row level security;
revoke all on public.paperworld_engine_projects_v1 from public,anon,authenticated,service_role;
grant select on public.paperworld_engine_projects_v1 to authenticated,service_role;
drop policy if exists paperworld_engine_projects_read on public.paperworld_engine_projects_v1;
create policy paperworld_engine_projects_read on public.paperworld_engine_projects_v1 for select to authenticated using (true);

-- BEGIN GENERATED ENGINE PROJECTS (scripts/capability-registry-sql.cjs; do not edit by hand)
insert into public.paperworld_engine_projects_v1(project_id,allowed_paths,test_ids,test_paths) values
 ('listening',array['js/','css/','scripts/','tests/','workers/','server/']::text[],array['festival_revisit','festival_discovery','identity_profile','setlist_resolver']::text[],array['scripts/','tests/']::text[]),
 ('pokemon',array['scripts/','scenes/','tests/']::text[],array['godot_smoke','battle_damage']::text[],array['tests/']::text[])
 on conflict (project_id) do update set allowed_paths=excluded.allowed_paths,test_ids=excluded.test_ids,test_paths=excluded.test_paths;
delete from public.paperworld_engine_projects_v1 where project_id not in ('listening','pokemon');
-- END GENERATED ENGINE PROJECTS

-- Spec is accepted only for a registered Task Engine project (A1.R2: read from the Capability Registry).
-- The strict JS validator rejects more shapes before reaching this function;
-- SQL repeats security-critical project and path restrictions.
create or replace function public.paperworld_v5_plan_task(p_mission uuid,p_spec jsonb)
returns boolean language plpgsql security invoker set search_path=public as $$
declare m public.paperworld_autonomous_missions_v5%rowtype;
declare paths text[];
declare required text[];
declare acceptance text[];
declare reg record;
declare root_re constant text:='^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*/$';
declare test_re constant text:='^[A-Za-z][A-Za-z0-9_.-]{1,79}$';
begin
 -- A1.R2: every refusal condition is "(...) is not false", so a NULL refuses
 if (p_spec is null or jsonb_typeof(p_spec)<>'object' or
    octet_length(p_spec::text)>7000 or
    jsonb_typeof(p_spec->'projectId')<>'string' or
    jsonb_typeof(p_spec->'acceptance')<>'array' or
    jsonb_typeof(p_spec->'allowedPaths')<>'array' or
    jsonb_typeof(p_spec->'requiredTests')<>'array' or
    (case when jsonb_typeof(p_spec->'acceptance')='array' then jsonb_array_length(p_spec->'acceptance') end) not between 1 and 5 or
    (case when jsonb_typeof(p_spec->'requiredTests')='array' then jsonb_array_length(p_spec->'requiredTests') end) not between 1 and 10 or
    (case when jsonb_typeof(p_spec->'allowedPaths')='array' then jsonb_array_length(p_spec->'allowedPaths') end) not between 1 and 8 or
    coalesce(p_spec->>'maxFiles','') !~ '^[1-9][0-9]?$' or
    length(btrim(coalesce(p_spec->>'title',''))) not between 1 and 120 or
    length(btrim(coalesce(p_spec->>'summary',''))) not between 1 and 800) is not false
 then return false; end if;
 -- A1.R2: the project, its Director, repository, file limit, path roots and test ids come from the registry. A missing
 -- table, an unknown project or a row without its Director or scope is a refusal.
 if to_regclass('public.paperworld_engine_projects_v1') is null or to_regclass('public.paperworld_directors_v1') is null
 then return false; end if;
 select d.id as director,d.repository,d.max_files,e.allowed_paths,e.test_ids,e.test_paths into reg
  from public.paperworld_directors_v1 d join public.paperworld_engine_projects_v1 e on e.project_id=d.project_id
  where d.project_id=p_spec->>'projectId';
 if not found then return false; end if;
 -- the registry row is re-checked here too (the same shape as the table constraints), so a damaged row refuses
 if (reg.director !~ '^[a-z][a-z0-9-]{1,40}$' or reg.repository !~ '^[a-z0-9-]+/[a-z0-9._-]+$' or
    reg.max_files not between 1 and 50 or
    not public.paperworld_engine_list_ok_v1(reg.allowed_paths,root_re,1,16) or
    not public.paperworld_engine_list_ok_v1(reg.test_ids,test_re,1,10) or
    not public.paperworld_engine_list_ok_v1(reg.test_paths,root_re,0,8) or
    not reg.test_paths <@ reg.allowed_paths or
    reg.allowed_paths && array['assets/','addons/','node_modules/']::text[]) is not false
 then return false; end if;
 select * into m from public.paperworld_autonomous_missions_v5
 where id=p_mission for update;
 if (not found or m.status<>'draft' or m.project_id<>p_spec->>'projectId') is not false then return false; end if;
 if (p_spec->>'directorId' is distinct from reg.director or
   p_spec->>'repository' is distinct from reg.repository or
   p_spec->>'noAutoMerge' is distinct from 'true' or
   p_spec->>'noAutoDeploy' is distinct from 'true' or
   (p_spec->>'maxFiles')::integer>least(10,reg.max_files)) is not false
 then return false; end if;
 select array_agg(value) into paths
  from jsonb_array_elements_text(p_spec->'allowedPaths') value;
 select array_agg(value) into required
  from jsonb_array_elements_text(p_spec->'requiredTests') value;
 select array_agg(value) into acceptance
  from jsonb_array_elements_text(p_spec->'acceptance') value;
 if (exists(select 1 from unnest(paths) p
   where (p !~ '^[A-Za-z0-9_./-]{2,160}$' or
    p like '/%' or p like '%..%' or p like '%//%' or
    p like '.github/%' or p like '.paperworld/%' or
    p like 'assets/%' or p like 'addons/%' or
    not exists(select 1 from unnest(reg.allowed_paths) r where starts_with(p,r))) is not false)
 or exists(select 1 from unnest(required) t
   where (t !~ test_re or not t=any(reg.test_ids)) is not false)
 or exists(select 1 from unnest(acceptance) t
   where (length(btrim(t)) not between 1 and 240) is not false)) is not false
 then return false; end if;
 update public.paperworld_autonomous_missions_v5
 set engine='v1',status='planned',spec=p_spec,updated_at=now()
 where id=p_mission;
 insert into public.paperworld_autonomous_events_v5
 (mission_id,owner_id,event_type,payload,actor)
 values(m.id,m.owner_id,'task_planned',jsonb_build_object(
  'project',m.project_id,'title',p_spec->>'title'),'render');
 return true;
end $$;
revoke all on function public.paperworld_v5_plan_task(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_v5_plan_task(uuid,jsonb) to service_role;
-- plan_task runs as its caller (service_role, or a writer's owner), so the caller needs the list check.
grant execute on function public.paperworld_engine_list_ok_v1(text[],text,integer,integer) to service_role;

commit;
