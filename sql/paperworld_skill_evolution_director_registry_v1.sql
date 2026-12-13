-- Shared Autonomy A1.R8 (table 4 of the Director-id CHECK migrations): paperworld_skill_evolution_v1.director_id.
-- The hardened A1.R5 pattern (sql/paperworld_skill_runs_director_registry_v1.sql, reused by A1.R6 and A1.R7), applied
-- to the append-only skill evolution history (versions, approvals, evaluations, deploys, rollbacks); the files are
-- identical apart from the table names, the error prefix (a1_r8_) and the generated list.
--
-- Replaces the hard-coded CHECK (director_id in (…four Directors…)) with two foreign keys:
--  1. director_id -> paperworld_directors_v1(id): only a registered Director (the Capability Registry);
--  2. director_id -> paperworld_skill_evolution_history_directors_v1(director_id): only a Director that the registry
--     explicitly lists for THIS table (`tables:[…,'paperworld_skill_evolution_v1']` in capability-registry.mjs,
--     generated below).
-- The list is named ..._evolution_history_directors_v1 because paperworld_skill_evolution_directors_v1 already exists:
-- it is the per-Director evolution GATE (a switch), which this migration never reads, writes or references.
-- The table keeps its own membership, exactly the four Directors of the old CHECK (Luna, Joey, Crow, James). Both keys
-- are ON UPDATE/DELETE RESTRICT.
--
-- Membership is not authority: the list only says which Directors a history row MAY name. It grants no skill
-- modification and no execution: whether anything is proposed, approved, evaluated, applied, deployed or rolled back
-- stays decided by the unchanged Skills/Evolution gates, the owner approval, the evaluation requirements and the
-- owner-only RPCs that write this history; the history stays append-only (its update trigger is untouched) and its
-- versioning checks are unchanged. RLS, policies, grants and every other check of the table are untouched; the new
-- tables are readable by no API role (foreign-key checks run as the table owner). No mission, setting, schedule or
-- authority guard is touched; the A1.8 cut-over stays as it is. Nothing references this table.
--
-- Preflight (nothing is changed before it passes): every existing object this migration would reuse or remove is
-- verified by its catalog definition, never by its name alone (see A1.R5); anything unexpected is refused with
-- a1_r8_unexpected_* / a1_r8_saved_definition_inconsistent and the transaction changes nothing.
-- Requires sql/paperworld_capability_registry_v1.sql (current) and the skill ledger (v4+). Idempotent. Every existing
-- row must already be a listed Director, or the migration aborts (a1_r8_unlisted_rows) and changes nothing.
-- Rollback: sql/paperworld_skill_evolution_director_registry_v1_rollback.sql restores the saved CHECK (digest-checked).
-- Note: re-applying an older ledger file never re-creates the CHECK (the table is created with `if not exists`).
begin;
-- Preflight (nothing is changed before it passes). Every existing object this migration would reuse or remove is
-- verified by its catalog definition, never by its name alone:
--  * the pre-R5 CHECK, if present: a validated CHECK holding a plain Director-id list, equal to the saved copy if any;
--  * the saved copy, if present: exactly the expected columns, one row, digest, name and shape consistent;
--  * the list table, if present: exactly director_id text, its primary key and one validated RESTRICT key to the registry;
--  * the two keys, if present under their names: single-column director_id keys to the expected table and column,
--    MATCH SIMPLE, ON UPDATE/DELETE RESTRICT, validated, not deferrable; and no other key from the ledger to either table.
-- Anything else (a same-name constraint of another kind or definition, a NOT VALID constraint, a malformed table, an
-- inconsistent saved definition) is refused with a1_r8_unexpected_* and the transaction changes nothing.
do $$ declare
 sr regclass:=to_regclass('public.paperworld_skill_evolution_v1');
 dr regclass:=to_regclass('public.paperworld_directors_v1');
 prev regclass:=to_regclass('public.paperworld_skill_evolution_director_check_previous_v1');
 lst regclass:=to_regclass('public.paperworld_skill_evolution_history_directors_v1');
 shape constant text:='^CHECK \(\(director_id = ANY \(ARRAY\[[a-z0-9:'', -]+\]\)\)\)$';
 chk record; n int; sname text; sdef text; sdigest text; k record;
begin
 if sr is null or dr is null then raise exception 'a1_r8_prerequisites_missing'; end if;
 if prev is not null then
  if (select array_agg(attname::text||':'||format_type(atttypid,atttypmod) order by attnum) from pg_attribute
      where attrelid=prev and attnum>0 and not attisdropped)
     is distinct from array['singleton:boolean','conname:text','definition:text','definition_md5:text','saved_at:timestamp with time zone']
   or not exists(select 1 from pg_constraint where conrelid=prev and contype='p' and conkey=array[1]::int2[]) then
   raise exception 'a1_r8_unexpected_object:saved_definition_table';
  end if;
  execute 'select count(*) from public.paperworld_skill_evolution_director_check_previous_v1' into n;
  execute 'select conname,definition,definition_md5 from public.paperworld_skill_evolution_director_check_previous_v1 where singleton'
   into sname,sdef,sdigest;
  if n<>1 or sdef is null or md5(sdef) is distinct from sdigest or sname is distinct from 'paperworld_skill_evolution_v1_director_id_check'
   or sdef !~ shape then
   raise exception 'a1_r8_saved_definition_inconsistent';
  end if;
 end if;
 select c.contype,c.convalidated,pg_get_constraintdef(c.oid) as def into chk from pg_constraint c
  where c.conrelid=sr and c.conname='paperworld_skill_evolution_v1_director_id_check';
 if found then
  if chk.contype<>'c' or not chk.convalidated or chk.def !~ shape or (sdef is not null and chk.def is distinct from sdef) then
   raise exception 'a1_r8_unexpected_check';
  end if;
 elsif prev is null then
  raise exception 'a1_r8_previous_check_unknown';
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
   raise exception 'a1_r8_unexpected_object:list_table';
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
   or not ((k.conname='paperworld_skill_evolution_v1_director_registry_fk' and k.confrelid=dr and k.refcol='id')
        or (k.conname='paperworld_skill_evolution_v1_director_member_fk' and lst is not null and k.confrelid=lst and k.refcol='director_id')) then
   raise exception 'a1_r8_unexpected_constraint:%',k.conname;
  end if;
 end loop;
end $$;

-- The pre-R5 CHECK, saved once (owner only) so that the rollback restores exactly it without copying any literal.
create table if not exists public.paperworld_skill_evolution_director_check_previous_v1(
 singleton boolean primary key default true check(singleton),
 conname text not null,
 definition text not null,
 definition_md5 text not null check(definition_md5 ~ '^[0-9a-f]{32}$'),
 saved_at timestamptz not null default now()
);
alter table public.paperworld_skill_evolution_director_check_previous_v1 enable row level security;
revoke all on public.paperworld_skill_evolution_director_check_previous_v1 from public,anon,authenticated,service_role;
insert into public.paperworld_skill_evolution_director_check_previous_v1(conname,definition,definition_md5)
 select c.conname,pg_get_constraintdef(c.oid),md5(pg_get_constraintdef(c.oid))
 from pg_constraint c
 where c.conrelid='public.paperworld_skill_evolution_v1'::regclass and c.conname='paperworld_skill_evolution_v1_director_id_check'
 on conflict (singleton) do nothing;
do $$ begin
 if not exists(select 1 from public.paperworld_skill_evolution_director_check_previous_v1) then
  raise exception 'a1_r8_previous_check_unknown';
 end if;
end $$;

-- The table's own Director list (generated from the registry; never written through the API).
create table if not exists public.paperworld_skill_evolution_history_directors_v1(
 director_id text primary key references public.paperworld_directors_v1(id) on update restrict on delete restrict
);
alter table public.paperworld_skill_evolution_history_directors_v1 enable row level security;
revoke all on public.paperworld_skill_evolution_history_directors_v1 from public,anon,authenticated,service_role;
-- BEGIN GENERATED SKILL EVOLUTION DIRECTORS (scripts/capability-registry-sql.cjs; do not edit by hand)
insert into public.paperworld_skill_evolution_history_directors_v1(director_id) values
 ('listening-director'),
 ('pokemon-director'),
 ('studio-director'),
 ('shop-director')
 on conflict (director_id) do nothing;
delete from public.paperworld_skill_evolution_history_directors_v1 where director_id not in ('listening-director','pokemon-director','studio-director','shop-director');
-- END GENERATED SKILL EVOLUTION DIRECTORS

do $$ begin
 if exists(select 1 from public.paperworld_skill_evolution_v1 r
  where not exists(select 1 from public.paperworld_skill_evolution_history_directors_v1 m where m.director_id=r.director_id)) then
  raise exception 'a1_r8_unlisted_rows';
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.paperworld_skill_evolution_v1'::regclass
  and conname='paperworld_skill_evolution_v1_director_registry_fk') then
  alter table public.paperworld_skill_evolution_v1 add constraint paperworld_skill_evolution_v1_director_registry_fk
   foreign key(director_id) references public.paperworld_directors_v1(id) on update restrict on delete restrict;
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.paperworld_skill_evolution_v1'::regclass
  and conname='paperworld_skill_evolution_v1_director_member_fk') then
  alter table public.paperworld_skill_evolution_v1 add constraint paperworld_skill_evolution_v1_director_member_fk
   foreign key(director_id) references public.paperworld_skill_evolution_history_directors_v1(director_id) on update restrict on delete restrict;
 end if;
end $$;
-- Postcondition: exactly the two expected keys, checked by definition (never by name), before the CHECK goes.
do $$ begin
 if (select count(*) from pg_constraint c
   join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
   join pg_attribute f on f.attrelid=c.confrelid and f.attnum=c.confkey[1]
   where c.conrelid='public.paperworld_skill_evolution_v1'::regclass and c.contype='f'
    and cardinality(c.conkey)=1 and cardinality(c.confkey)=1 and a.attname='director_id'
    and c.confupdtype='r' and c.confdeltype='r' and c.confmatchtype='s' and c.convalidated and not c.condeferrable
    and ((c.conname='paperworld_skill_evolution_v1_director_registry_fk' and c.confrelid='public.paperworld_directors_v1'::regclass and f.attname='id')
      or (c.conname='paperworld_skill_evolution_v1_director_member_fk' and c.confrelid='public.paperworld_skill_evolution_history_directors_v1'::regclass
          and f.attname='director_id')))<>2 then
  raise exception 'a1_r8_postcondition_failed';
 end if;
end $$;
alter table public.paperworld_skill_evolution_v1 drop constraint if exists paperworld_skill_evolution_v1_director_id_check;
commit;
