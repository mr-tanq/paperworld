-- Shared Autonomy A1.R5 (table 1 of the Director-id CHECK migrations): paperworld_skill_runs_v1.director_id.
--
-- Replaces the hard-coded CHECK (director_id in (…six Directors…)) with two foreign keys:
--  1. director_id -> paperworld_directors_v1(id): only a registered Director (the Capability Registry);
--  2. director_id -> paperworld_skill_runs_directors_v1(director_id): only a Director that the registry explicitly lists
--     for THIS table (`tables:['paperworld_skill_runs_v1']` in capability-registry.mjs, generated below).
-- Registering a Director therefore adds it to no table: the per-table list keeps the table's own membership, which today
-- is exactly the six Directors of the old CHECK. Both keys are ON UPDATE/DELETE RESTRICT, so a Director with ledger rows
-- cannot be removed or renamed silently.
--
-- Unchanged: RLS, policies, grants, triggers and every other check of the ledger (nothing here touches them); the new
-- list table is readable by no API role (foreign-key checks run as the table owner). No mission, setting, schedule or
-- authority guard is touched; the A1.8 cut-over stays as it is.
--
-- Requires sql/paperworld_capability_registry_v1.sql (current) and the skill ledger. Idempotent. Every existing row
-- must already be a listed Director, or the migration aborts (a1_r5_unlisted_rows) and changes nothing.
-- Rollback: sql/paperworld_skill_runs_director_registry_v1_rollback.sql restores the saved CHECK (digest-checked).
-- Note: re-applying an older ledger file never re-creates the CHECK (the table is created with `if not exists`).
begin;
do $$ begin
 if to_regclass('public.paperworld_directors_v1') is null or to_regclass('public.paperworld_skill_runs_v1') is null then
  raise exception 'a1_r5_prerequisites_missing';
 end if;
end $$;

-- The pre-R5 CHECK, saved once (owner only) so that the rollback restores exactly it without copying any literal.
create table if not exists public.paperworld_skill_runs_director_check_previous_v1(
 singleton boolean primary key default true check(singleton),
 conname text not null,
 definition text not null,
 definition_md5 text not null check(definition_md5 ~ '^[0-9a-f]{32}$'),
 saved_at timestamptz not null default now()
);
alter table public.paperworld_skill_runs_director_check_previous_v1 enable row level security;
revoke all on public.paperworld_skill_runs_director_check_previous_v1 from public,anon,authenticated,service_role;
insert into public.paperworld_skill_runs_director_check_previous_v1(conname,definition,definition_md5)
 select c.conname,pg_get_constraintdef(c.oid),md5(pg_get_constraintdef(c.oid))
 from pg_constraint c
 where c.conrelid='public.paperworld_skill_runs_v1'::regclass and c.conname='paperworld_skill_runs_v1_director_id_check'
 on conflict (singleton) do nothing;
do $$ begin
 if not exists(select 1 from public.paperworld_skill_runs_director_check_previous_v1) then
  raise exception 'a1_r5_previous_check_unknown';
 end if;
end $$;

-- The table's own Director list (generated from the registry; never written through the API).
create table if not exists public.paperworld_skill_runs_directors_v1(
 director_id text primary key references public.paperworld_directors_v1(id) on update restrict on delete restrict
);
alter table public.paperworld_skill_runs_directors_v1 enable row level security;
revoke all on public.paperworld_skill_runs_directors_v1 from public,anon,authenticated,service_role;
-- BEGIN GENERATED SKILL RUN DIRECTORS (scripts/capability-registry-sql.cjs; do not edit by hand)
insert into public.paperworld_skill_runs_directors_v1(director_id) values
 ('listening-director'),
 ('pokemon-director'),
 ('studio-director'),
 ('wellbeing-director'),
 ('shop-director'),
 ('markets-director')
 on conflict (director_id) do nothing;
delete from public.paperworld_skill_runs_directors_v1 where director_id not in ('listening-director','pokemon-director','studio-director','wellbeing-director','shop-director','markets-director');
-- END GENERATED SKILL RUN DIRECTORS

do $$ begin
 if exists(select 1 from public.paperworld_skill_runs_v1 r
  where not exists(select 1 from public.paperworld_skill_runs_directors_v1 m where m.director_id=r.director_id)) then
  raise exception 'a1_r5_unlisted_rows';
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.paperworld_skill_runs_v1'::regclass
  and conname='paperworld_skill_runs_v1_director_registry_fk') then
  alter table public.paperworld_skill_runs_v1 add constraint paperworld_skill_runs_v1_director_registry_fk
   foreign key(director_id) references public.paperworld_directors_v1(id) on update restrict on delete restrict;
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.paperworld_skill_runs_v1'::regclass
  and conname='paperworld_skill_runs_v1_director_member_fk') then
  alter table public.paperworld_skill_runs_v1 add constraint paperworld_skill_runs_v1_director_member_fk
   foreign key(director_id) references public.paperworld_skill_runs_directors_v1(director_id) on update restrict on delete restrict;
 end if;
end $$;
alter table public.paperworld_skill_runs_v1 drop constraint if exists paperworld_skill_runs_v1_director_id_check;
commit;
