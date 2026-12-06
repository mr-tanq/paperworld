-- Shared Autonomy A1.R8 rollback (paperworld_skill_evolution_v1): the A1.R5 rollback pattern
-- (sql/paperworld_skill_runs_director_registry_v1_rollback.sql) for the skill evolution history. Restores the saved
-- pre-R8 CHECK exactly (definition and name, digest-checked) and removes only what A1.R8 added; it copies no Director
-- id and never touches the evolution gate table (paperworld_skill_evolution_directors_v1). Roll back A1.R8 (and A1.R7,
-- A1.R6, A1.R5) before the Capability Registry: the registry's Directors table cannot be dropped while these foreign
-- keys reference it.
--
-- Preflight (nothing is changed before it passes); every object is verified by its catalog definition, not its name:
-- the saved copy, a CHECK already present under the original name (validated and equal to the saved copy), the list
-- table and the two keys. Refuses (a1_r8_rollback_*) and changes nothing otherwise, or when a row would violate the
-- restored CHECK. The CHECK is restored and re-verified before the keys are removed.
begin;
do $$ declare
 sr regclass:=to_regclass('public.paperworld_skill_evolution_v1');
 dr regclass:=to_regclass('public.paperworld_directors_v1');
 prev regclass:=to_regclass('public.paperworld_skill_evolution_director_check_previous_v1');
 lst regclass:=to_regclass('public.paperworld_skill_evolution_history_directors_v1');
 shape constant text:='^CHECK \(\(director_id = ANY \(ARRAY\[[a-z0-9:'', -]+\]\)\)\)$';
 chk record; n int; sname text; d text; digest text; k record;
begin
 if sr is null then raise exception 'a1_r8_rollback_prerequisites_missing'; end if;
 if prev is null then raise exception 'a1_r8_rollback_definition_missing'; end if;
 if (select array_agg(attname::text||':'||format_type(atttypid,atttypmod) order by attnum) from pg_attribute
     where attrelid=prev and attnum>0 and not attisdropped)
    is distinct from array['singleton:boolean','conname:text','definition:text','definition_md5:text','saved_at:timestamp with time zone']
  or not exists(select 1 from pg_constraint where conrelid=prev and contype='p' and conkey=array[1]::int2[]) then
  raise exception 'a1_r8_rollback_unexpected_object:saved_definition_table';
 end if;
 execute 'select count(*) from public.paperworld_skill_evolution_director_check_previous_v1' into n;
 execute 'select conname,definition,definition_md5 from public.paperworld_skill_evolution_director_check_previous_v1 where singleton'
  into sname,d,digest;
 if n=0 or d is null then raise exception 'a1_r8_rollback_definition_missing'; end if;
 if n<>1 or md5(d) is distinct from digest or sname is distinct from 'paperworld_skill_evolution_v1_director_id_check' or d !~ shape then
  raise exception 'a1_r8_rollback_digest_mismatch';
 end if;
 select c.contype,c.convalidated,pg_get_constraintdef(c.oid) as def into chk from pg_constraint c
  where c.conrelid=sr and c.conname=sname;
 if found and (chk.contype<>'c' or not chk.convalidated or chk.def is distinct from d) then
  raise exception 'a1_r8_rollback_unexpected_check';
 end if;
 if lst is not null then
  if (select array_agg(attname::text||':'||format_type(atttypid,atttypmod)||':'||attnotnull order by attnum) from pg_attribute
      where attrelid=lst and attnum>0 and not attisdropped) is distinct from array['director_id:text:true']
   or (select array_agg(contype::text order by contype) from pg_constraint where conrelid=lst) is distinct from array['f','p']
   or not exists(select 1 from pg_constraint where conrelid=lst and contype='p' and conkey=array[1]::int2[])
   or not exists(select 1 from pg_constraint c join pg_attribute f on f.attrelid=c.confrelid and f.attnum=c.confkey[1]
      where c.conrelid=lst and c.contype='f' and c.conkey=array[1]::int2[] and cardinality(c.confkey)=1
       and c.confrelid=dr and f.attname='id' and c.confupdtype='r' and c.confdeltype='r' and c.confmatchtype='s'
       and c.convalidated and not c.condeferrable) then
   raise exception 'a1_r8_rollback_unexpected_object:list_table';
  end if;
 end if;
 for k in select c.conname,c.contype,c.conkey,c.confkey,c.confrelid,c.confupdtype,c.confdeltype,c.confmatchtype,
   c.convalidated,c.condeferrable,a.attname as col,f.attname as refcol
  from pg_constraint c
  left join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
  left join pg_attribute f on f.attrelid=c.confrelid and f.attnum=c.confkey[1]
  where c.conrelid=sr and (c.conname in ('paperworld_skill_evolution_v1_director_registry_fk','paperworld_skill_evolution_v1_director_member_fk')
   or (c.contype='f' and c.confrelid=any(array_remove(array[dr,lst],null))))
 loop
  if k.contype<>'f' or cardinality(k.conkey)<>1 or cardinality(k.confkey)<>1 or k.col is distinct from 'director_id'
   or k.confupdtype<>'r' or k.confdeltype<>'r' or k.confmatchtype<>'s' or not k.convalidated or k.condeferrable
   or not ((k.conname='paperworld_skill_evolution_v1_director_registry_fk' and dr is not null and k.confrelid=dr and k.refcol='id')
        or (k.conname='paperworld_skill_evolution_v1_director_member_fk' and lst is not null and k.confrelid=lst and k.refcol='director_id')) then
   raise exception 'a1_r8_rollback_unexpected_constraint:%',k.conname;
  end if;
 end loop;
 if not exists(select 1 from pg_constraint where conrelid=sr and conname=sname) then
  execute format('alter table public.paperworld_skill_evolution_v1 add constraint %I %s',sname,d);
 end if;
end $$;
-- Postcondition: the restored CHECK is present, validated and exactly the saved definition before any key is removed.
do $$ declare d text; begin
 execute 'select definition from public.paperworld_skill_evolution_director_check_previous_v1 where singleton' into d;
 if not exists(select 1 from pg_constraint where conrelid='public.paperworld_skill_evolution_v1'::regclass
   and conname='paperworld_skill_evolution_v1_director_id_check' and contype='c' and convalidated and pg_get_constraintdef(oid)=d) then
  raise exception 'a1_r8_rollback_check_not_restored';
 end if;
end $$;
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_director_member_fk;
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_director_registry_fk;
drop table if exists public.paperworld_skill_evolution_history_directors_v1;
drop table if exists public.paperworld_skill_evolution_director_check_previous_v1;
commit;
