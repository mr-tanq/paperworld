-- Shared Autonomy A1.R2 rollback: paperworld_v5_plan_task is re-created exactly as it was before A1.R2 (the definition
-- sql/paperworld_v5_plan_task_registry_v1.sql saved in public.paperworld_plan_task_previous_v1; its body digest is
-- checked after re-creation, so the restored function is byte for byte the one production ran). Then the engine project
-- scope table, its list check and the saved definition are dropped. The Capability Registry (paperworld_directors_v1
-- and the rest) is untouched; no mission row changes; the grants are the original ones.
-- Re-runnable: once rolled back, a second run changes nothing. Without a saved definition while A1.R2 is still
-- installed, it stops (nothing is changed). Re-apply sql/paperworld_v5_plan_task_registry_v1.sql to return to A1.R2.
begin;

do $$
declare d text; digest text; src text;
begin
 select p.prosrc into src from pg_proc p where p.oid=to_regprocedure('public.paperworld_v5_plan_task(uuid,jsonb)');
 if to_regclass('public.paperworld_plan_task_previous_v1') is not null then
  execute 'select definition,prosrc_md5 from public.paperworld_plan_task_previous_v1 where singleton' into d,digest;
 end if;
 if d is null then
  if src is not null and position('A1.R2' in src)=0 then return; end if;-- already rolled back
  raise exception 'a1_r2_rollback_definition_missing' using errcode='55000';
 end if;
 if position('A1.R2' in d)>0 or position('function public.paperworld_v5_plan_task(' in lower(d))=0 then
  raise exception 'a1_r2_rollback_definition_invalid' using errcode='55000';
 end if;
 execute d;
 if (select md5(p.prosrc) from pg_proc p where p.oid=to_regprocedure('public.paperworld_v5_plan_task(uuid,jsonb)')) is distinct from digest then
  raise exception 'a1_r2_rollback_digest_mismatch' using errcode='55000';
 end if;
end $$;
revoke all on function public.paperworld_v5_plan_task(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.paperworld_v5_plan_task(uuid,jsonb) to service_role;

drop table if exists public.paperworld_engine_projects_v1;
drop function if exists public.paperworld_engine_list_ok_v1(text[],text,integer,integer);
drop table if exists public.paperworld_plan_task_previous_v1;

commit;
