-- Private owner-entered strength assessments. No seed data or clinical decisions.
begin;
create table if not exists public.paperworld_dave_strength_v1(
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 measured_on date not null check(measured_on between date '2000-01-01' and date '2100-12-31'),
 muscle text not null check(muscle in ('quadriceps','hamstrings','hip_abductors')),
 method text not null check(method in ('vald_dynamo_isometric_peak','other_isometric_peak')),
 left_n numeric(9,2) not null check(left_n>0 and left_n<=10000),
 right_n numeric(9,2) not null check(right_n>0 and right_n<=10000),
 target_left_n numeric(9,2) check(target_left_n>0 and target_left_n<=10000),
 notes text not null default '' check(char_length(notes)<=1000),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(owner_id,measured_on,muscle,method)
);
alter table public.paperworld_dave_strength_v1 enable row level security;
revoke all on public.paperworld_dave_strength_v1 from public,anon,authenticated;
grant select,delete on public.paperworld_dave_strength_v1 to authenticated;
grant insert(measured_on,muscle,method,left_n,right_n,target_left_n,notes) on public.paperworld_dave_strength_v1 to authenticated;
grant update(left_n,right_n,target_left_n,notes) on public.paperworld_dave_strength_v1 to authenticated;
grant all on public.paperworld_dave_strength_v1 to service_role;
drop policy if exists dave_strength_owner_read on public.paperworld_dave_strength_v1;
create policy dave_strength_owner_read on public.paperworld_dave_strength_v1 for select to authenticated using ((select auth.uid())=owner_id);
drop policy if exists dave_strength_owner_insert on public.paperworld_dave_strength_v1;
create policy dave_strength_owner_insert on public.paperworld_dave_strength_v1 for insert to authenticated with check ((select auth.uid())=owner_id and measured_on<=(now() at time zone 'Europe/Amsterdam')::date);
drop policy if exists dave_strength_owner_update on public.paperworld_dave_strength_v1;
create policy dave_strength_owner_update on public.paperworld_dave_strength_v1 for update to authenticated using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id and measured_on<=(now() at time zone 'Europe/Amsterdam')::date);
drop policy if exists dave_strength_owner_delete on public.paperworld_dave_strength_v1;
create policy dave_strength_owner_delete on public.paperworld_dave_strength_v1 for delete to authenticated using ((select auth.uid())=owner_id);
-- V4 timestamp helper is reused; no extra privileges.
drop trigger if exists dave_strength_stamp_v1 on public.paperworld_dave_strength_v1;
create trigger dave_strength_stamp_v1 before update on public.paperworld_dave_strength_v1 for each row execute function public.paperworld_dave_log_stamp_v1();
commit;
