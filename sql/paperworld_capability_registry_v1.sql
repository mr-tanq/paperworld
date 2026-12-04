-- Shared Autonomy A1.3: the Capability Registry in SQL, for the Authority Contract v2 guard
-- (paperworld_execution_authority_v2.sql).
-- Apply after the V5 Task Engine. Additive and re-runnable. No schedules, no policy rows, no permission widening.
--
-- The JS registry (supabase/functions/paperworld-task-dispatch/capability-registry.mjs) stays the reviewed source
-- of truth. The seed below is GENERATED from it (scripts/capability-registry-sql.cjs) and parity-tested
-- (tests/a1-sql-authority.test.cjs). Changing a capability means changing the JS registry in a reviewed PR,
-- regenerating this file and applying it.
--
-- Access: authenticated users and service_role may READ (the registry contains no private data); nobody may write
-- through the API, service_role included (explicit revoke, despite Supabase default grants and BYPASSRLS). Only a
-- migration (the table owner) changes rows.
--
-- ROLLBACK: drop table if exists public.paperworld_director_capabilities_v1, public.paperworld_directors_v1,
--   public.paperworld_capabilities_v1, public.paperworld_capability_registry_meta_v1;
-- (after rolling back paperworld_execution_authority_v2.sql, which reads them).
begin;

create table if not exists public.paperworld_capability_registry_meta_v1(
 singleton boolean primary key default true check(singleton),
 version integer not null check(version>0)
);
create table if not exists public.paperworld_capabilities_v1(
 id text primary key check(id ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'),
 status text not null check(status in ('implemented','planned','unavailable')),
 effect text not null check(effect in ('read','trigger','execute','write','restricted')),
 requires_project boolean not null,
 phase text check(phase is null or phase ~ '^[A-Za-z0-9_]{1,20}$'),
 check(not(effect='restricted' and status='implemented'))
);
create table if not exists public.paperworld_directors_v1(
 id text primary key check(id ~ '^[a-z][a-z0-9-]{1,40}$'),
 role text not null check(length(role) between 1 and 40),
 project_id text unique,
 repository text check(repository is null or repository ~ '^[a-z0-9-]+/[a-z0-9._-]+$'),
 max_files integer check(max_files is null or max_files between 1 and 50),
 route_grants_writes boolean not null,
 private boolean not null,
 check((project_id is null)=(repository is null) and (project_id is null)=(max_files is null)),
 check(not route_grants_writes or project_id is not null)
);
create table if not exists public.paperworld_director_capabilities_v1(
 director_id text not null references public.paperworld_directors_v1(id) on delete cascade,
 capability_id text not null references public.paperworld_capabilities_v1(id) on delete cascade,
 primary key(director_id,capability_id)
);
-- A restricted capability can never be registered for a Director, and a Director without an engine project can
-- never hold a write, execute or trigger capability (the same build-time checks as the JS registry).
create or replace function public.paperworld_director_capability_check_v1()
returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select 1 from public.paperworld_capabilities_v1 c where c.id=new.capability_id and c.effect='restricted') then
  raise exception 'registry_director_restricted' using errcode='23514';
 end if;
 if exists(select 1 from public.paperworld_capabilities_v1 c, public.paperworld_directors_v1 d
  where c.id=new.capability_id and d.id=new.director_id and d.project_id is null and c.effect in ('write','execute','trigger')) then
  raise exception 'registry_unbounded_write' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_director_capability_check_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_director_capability_check_v1 on public.paperworld_director_capabilities_v1;
create trigger paperworld_director_capability_check_v1 before insert or update on public.paperworld_director_capabilities_v1
 for each row execute function public.paperworld_director_capability_check_v1();

alter table public.paperworld_capability_registry_meta_v1 enable row level security;
alter table public.paperworld_capabilities_v1 enable row level security;
alter table public.paperworld_directors_v1 enable row level security;
alter table public.paperworld_director_capabilities_v1 enable row level security;
-- Supabase grants ALL on new public tables to anon, authenticated and service_role by default (and service_role
-- bypasses RLS), so every role is revoked explicitly and only SELECT is granted back.
revoke all on public.paperworld_capability_registry_meta_v1,public.paperworld_capabilities_v1,
 public.paperworld_directors_v1,public.paperworld_director_capabilities_v1 from public,anon,authenticated,service_role;
grant select on public.paperworld_capability_registry_meta_v1,public.paperworld_capabilities_v1,
 public.paperworld_directors_v1,public.paperworld_director_capabilities_v1 to authenticated,service_role;
drop policy if exists paperworld_capability_registry_meta_read on public.paperworld_capability_registry_meta_v1;
create policy paperworld_capability_registry_meta_read on public.paperworld_capability_registry_meta_v1
 for select to authenticated using (true);
drop policy if exists paperworld_capabilities_read on public.paperworld_capabilities_v1;
create policy paperworld_capabilities_read on public.paperworld_capabilities_v1 for select to authenticated using (true);
drop policy if exists paperworld_directors_read on public.paperworld_directors_v1;
create policy paperworld_directors_read on public.paperworld_directors_v1 for select to authenticated using (true);
drop policy if exists paperworld_director_capabilities_read on public.paperworld_director_capabilities_v1;
create policy paperworld_director_capabilities_read on public.paperworld_director_capabilities_v1
 for select to authenticated using (true);

-- BEGIN GENERATED REGISTRY (scripts/capability-registry-sql.cjs; do not edit by hand)
insert into public.paperworld_capability_registry_meta_v1(singleton,version) values (true,2)
 on conflict (singleton) do update set version=excluded.version;
insert into public.paperworld_capabilities_v1(id,status,effect,requires_project,phase) values
 ('plan','implemented','read',true,null),
 ('read_repo','implemented','read',true,null),
 ('write_branch','implemented','write',true,null),
 ('run_tests','implemented','execute',true,null),
 ('draft_pr','implemented','write',true,null),
 ('diagnostics.data_health.read_report','implemented','read',true,null),
 ('diagnostics.data_health.run','implemented','trigger',true,null),
 ('diagnostics.app_inspection.read_report','implemented','read',true,null),
 ('diagnostics.app_inspection.run','implemented','trigger',true,null),
 ('github.actions.list_runs','planned','read',true,'A2'),
 ('github.actions.read_jobs','planned','read',true,'A2'),
 ('github.actions.read_logs','planned','read',true,'A2'),
 ('repository.explore','planned','read',true,'A2'),
 ('project.coordinate','planned','trigger',true,'A3'),
 ('github.actions.rerun','unavailable','trigger',true,'owner_decision'),
 ('draft_lyrics','unavailable','read',false,'F'),
 ('draft_brief','unavailable','read',false,'F'),
 ('draft_plan','unavailable','read',false,'F'),
 ('research_public','unavailable','read',false,'F'),
 ('merge','unavailable','restricted',false,null),
 ('deploy','unavailable','restricted',false,null),
 ('publish','unavailable','restricted',false,null),
 ('send_email','unavailable','restricted',false,null),
 ('send_message','unavailable','restricted',false,null),
 ('external_health_data','unavailable','restricted',false,null),
 ('paid_suno','unavailable','restricted',false,null),
 ('purchase','unavailable','restricted',false,null),
 ('unlimited_ai','unavailable','restricted',false,null),
 ('run_untrusted_code_with_secrets','unavailable','restricted',false,null)
 on conflict (id) do update set status=excluded.status,effect=excluded.effect,requires_project=excluded.requires_project,phase=excluded.phase;
insert into public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private) values
 ('listening-director','Luna','listening','mr-tanq/concerts',10,false,false),
 ('pokemon-director','Joey','pokemon','mr-tanq/pokemon-echoes',10,true,false),
 ('studio-director','Crow',null,null,null,false,false),
 ('wellbeing-director','Dave',null,null,null,false,true),
 ('shop-director','James',null,null,null,false,false),
 ('markets-director','Mike',null,null,null,false,true)
 on conflict (id) do update set role=excluded.role,project_id=excluded.project_id,repository=excluded.repository,max_files=excluded.max_files,route_grants_writes=excluded.route_grants_writes,private=excluded.private;
delete from public.paperworld_director_capabilities_v1 where (director_id,capability_id) not in (values
 ('listening-director','plan'),
 ('listening-director','read_repo'),
 ('listening-director','write_branch'),
 ('listening-director','run_tests'),
 ('listening-director','draft_pr'),
 ('listening-director','diagnostics.data_health.read_report'),
 ('listening-director','diagnostics.data_health.run'),
 ('listening-director','diagnostics.app_inspection.read_report'),
 ('listening-director','diagnostics.app_inspection.run'),
 ('listening-director','github.actions.list_runs'),
 ('listening-director','github.actions.read_jobs'),
 ('listening-director','github.actions.read_logs'),
 ('listening-director','github.actions.rerun'),
 ('listening-director','repository.explore'),
 ('listening-director','project.coordinate'),
 ('pokemon-director','plan'),
 ('pokemon-director','read_repo'),
 ('pokemon-director','write_branch'),
 ('pokemon-director','run_tests'),
 ('pokemon-director','draft_pr'),
 ('pokemon-director','github.actions.list_runs'),
 ('pokemon-director','github.actions.read_jobs'),
 ('pokemon-director','github.actions.read_logs'),
 ('pokemon-director','github.actions.rerun'),
 ('pokemon-director','repository.explore'),
 ('pokemon-director','project.coordinate'),
 ('studio-director','plan'),
 ('studio-director','draft_lyrics'),
 ('studio-director','draft_brief'),
 ('studio-director','research_public'),
 ('wellbeing-director','plan'),
 ('wellbeing-director','draft_plan'),
 ('wellbeing-director','research_public'));
insert into public.paperworld_director_capabilities_v1(director_id,capability_id) values
 ('listening-director','plan'),
 ('listening-director','read_repo'),
 ('listening-director','write_branch'),
 ('listening-director','run_tests'),
 ('listening-director','draft_pr'),
 ('listening-director','diagnostics.data_health.read_report'),
 ('listening-director','diagnostics.data_health.run'),
 ('listening-director','diagnostics.app_inspection.read_report'),
 ('listening-director','diagnostics.app_inspection.run'),
 ('listening-director','github.actions.list_runs'),
 ('listening-director','github.actions.read_jobs'),
 ('listening-director','github.actions.read_logs'),
 ('listening-director','github.actions.rerun'),
 ('listening-director','repository.explore'),
 ('listening-director','project.coordinate'),
 ('pokemon-director','plan'),
 ('pokemon-director','read_repo'),
 ('pokemon-director','write_branch'),
 ('pokemon-director','run_tests'),
 ('pokemon-director','draft_pr'),
 ('pokemon-director','github.actions.list_runs'),
 ('pokemon-director','github.actions.read_jobs'),
 ('pokemon-director','github.actions.read_logs'),
 ('pokemon-director','github.actions.rerun'),
 ('pokemon-director','repository.explore'),
 ('pokemon-director','project.coordinate'),
 ('studio-director','plan'),
 ('studio-director','draft_lyrics'),
 ('studio-director','draft_brief'),
 ('studio-director','research_public'),
 ('wellbeing-director','plan'),
 ('wellbeing-director','draft_plan'),
 ('wellbeing-director','research_public')
 on conflict do nothing;
delete from public.paperworld_directors_v1 where id not in ('listening-director','pokemon-director','studio-director','wellbeing-director','shop-director','markets-director');
delete from public.paperworld_capabilities_v1 where id not in ('plan','read_repo','write_branch','run_tests','draft_pr','diagnostics.data_health.read_report','diagnostics.data_health.run','diagnostics.app_inspection.read_report','diagnostics.app_inspection.run','github.actions.list_runs','github.actions.read_jobs','github.actions.read_logs','repository.explore','project.coordinate','github.actions.rerun','draft_lyrics','draft_brief','draft_plan','research_public','merge','deploy','publish','send_email','send_message','external_health_data','paid_suno','purchase','unlimited_ai','run_untrusted_code_with_secrets');
-- END GENERATED REGISTRY
commit;
