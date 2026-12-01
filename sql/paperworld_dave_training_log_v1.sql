-- Owner-reported training log. Separate from calendar/notifications; no inferred completions.
begin;
create or replace function public.paperworld_dave_valid_exercises_v1(p jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare e jsonb;
begin
 if jsonb_typeof(p) is distinct from 'array' then return false; end if;
 if jsonb_array_length(p)>24 then return false; end if;
 for e in select value from jsonb_array_elements(p) loop
  if jsonb_typeof(e) is distinct from 'object' then return false; end if;
  if (e-array['name','side','sets','reps','seconds','kg','rpe'])<>'{}'::jsonb then return false; end if;
  if jsonb_typeof(e->'name') is distinct from 'string' or char_length(btrim(e->>'name')) not between 1 and 100 then return false; end if;
  if (e->>'side') is null or (e->>'side') not in ('left','right','both','unspecified') then return false; end if;
  if jsonb_typeof(e->'sets') is distinct from 'number' or (e->>'sets') !~ '^[0-9]+$' or (e->>'sets')::numeric not between 1 and 30 then return false; end if;
  if e->>'reps' is not null then
   if jsonb_typeof(e->'reps') is distinct from 'number' or (e->>'reps') !~ '^[0-9]+$' or (e->>'reps')::numeric not between 1 and 300 then return false; end if;
  end if;
  if e->>'seconds' is not null then
   if jsonb_typeof(e->'seconds') is distinct from 'number' or (e->>'seconds') !~ '^[0-9]+$' or (e->>'seconds')::numeric not between 1 and 3600 then return false; end if;
  end if;
  if (e->>'reps' is null)=(e->>'seconds' is null) then return false; end if;
  if e->>'kg' is not null then
   if jsonb_typeof(e->'kg') is distinct from 'number' or (e->>'kg')::numeric not between 0 and 500 then return false; end if;
  end if;
  if e->>'rpe' is not null then
   if jsonb_typeof(e->'rpe') is distinct from 'number' or (e->>'rpe')::numeric not between 0 and 10 then return false; end if;
  end if;
 end loop;
 return true;
end $$;
revoke all on function public.paperworld_dave_valid_exercises_v1(jsonb) from public,anon;
grant execute on function public.paperworld_dave_valid_exercises_v1(jsonb) to authenticated,service_role;
create table if not exists public.paperworld_dave_training_log_v1(
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 session_date date not null check(session_date between date '2000-01-01' and date '2100-12-31'),
 status text not null check(status in ('completed','partial','skipped')),
 exercises jsonb not null default '[]'::jsonb check(public.paperworld_dave_valid_exercises_v1(exercises)),
 pain_before smallint check(pain_before between 0 and 10),
 pain_after smallint check(pain_after between 0 and 10),
 pain_next_day smallint check(pain_next_day between 0 and 10),
 swelling_next_day boolean,
 notes text not null default '' check(char_length(notes)<=1500),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(owner_id,session_date),
 check(status<>'skipped' or jsonb_array_length(exercises)=0)
);
alter table public.paperworld_dave_training_log_v1 enable row level security;
revoke all on public.paperworld_dave_training_log_v1 from public,anon,authenticated;
grant select,delete on public.paperworld_dave_training_log_v1 to authenticated;
grant insert(session_date,status,exercises,pain_before,pain_after,pain_next_day,swelling_next_day,notes)
 on public.paperworld_dave_training_log_v1 to authenticated;
grant update(status,exercises,pain_before,pain_after,pain_next_day,swelling_next_day,notes)
 on public.paperworld_dave_training_log_v1 to authenticated;
grant all on public.paperworld_dave_training_log_v1 to service_role;
drop policy if exists dave_log_owner_read on public.paperworld_dave_training_log_v1;
create policy dave_log_owner_read on public.paperworld_dave_training_log_v1 for select to authenticated using ((select auth.uid())=owner_id);
drop policy if exists dave_log_owner_insert on public.paperworld_dave_training_log_v1;
create policy dave_log_owner_insert on public.paperworld_dave_training_log_v1 for insert to authenticated with check ((select auth.uid())=owner_id and session_date<=(now() at time zone 'Europe/Amsterdam')::date);
drop policy if exists dave_log_owner_update on public.paperworld_dave_training_log_v1;
create policy dave_log_owner_update on public.paperworld_dave_training_log_v1 for update to authenticated using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id and session_date<=(now() at time zone 'Europe/Amsterdam')::date);
drop policy if exists dave_log_owner_delete on public.paperworld_dave_training_log_v1;
create policy dave_log_owner_delete on public.paperworld_dave_training_log_v1 for delete to authenticated using ((select auth.uid())=owner_id);
create or replace function public.paperworld_dave_log_stamp_v1()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 new.updated_at:=now();
 return new;
end $$;
revoke all on function public.paperworld_dave_log_stamp_v1() from public,anon,authenticated;
drop trigger if exists dave_log_stamp_v1 on public.paperworld_dave_training_log_v1;
create trigger dave_log_stamp_v1 before update on public.paperworld_dave_training_log_v1 for each row execute function public.paperworld_dave_log_stamp_v1();
commit;
