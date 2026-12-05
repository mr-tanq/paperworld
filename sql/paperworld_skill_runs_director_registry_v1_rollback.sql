-- Shared Autonomy A1.R5 rollback (paperworld_skill_runs_v1): restores the saved pre-R5 CHECK exactly (definition and
-- name, digest-checked) and removes only what A1.R5 added. It copies no Director id: the definition comes from the
-- table the migration filled. Refuses (and changes nothing) when the saved definition is missing or altered, or when a
-- row would violate the restored CHECK. Roll back A1.R5 before the Capability Registry: the registry's Directors table
-- cannot be dropped while these foreign keys reference it.
begin;
do $$ declare n text; d text; digest text; begin
 if to_regclass('public.paperworld_skill_runs_director_check_previous_v1') is null then
  raise exception 'a1_r5_rollback_definition_missing';
 end if;
 execute 'select conname,definition,definition_md5 from public.paperworld_skill_runs_director_check_previous_v1 where singleton'
  into n,d,digest;
 if d is null then raise exception 'a1_r5_rollback_definition_missing'; end if;
 if md5(d) is distinct from digest or n is distinct from 'paperworld_skill_runs_v1_director_id_check' or
  d !~ '^CHECK \(\(director_id = ANY \(ARRAY\[[a-z0-9:'', -]+\]\)\)\)$' then
  raise exception 'a1_r5_rollback_digest_mismatch';
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.paperworld_skill_runs_v1'::regclass and conname=n) then
  execute format('alter table public.paperworld_skill_runs_v1 add constraint %I %s',n,d);
 end if;
end $$;
alter table public.paperworld_skill_runs_v1 drop constraint if exists paperworld_skill_runs_v1_director_member_fk;
alter table public.paperworld_skill_runs_v1 drop constraint if exists paperworld_skill_runs_v1_director_registry_fk;
drop table if exists public.paperworld_skill_runs_directors_v1;
drop table if exists public.paperworld_skill_runs_director_check_previous_v1;
commit;
