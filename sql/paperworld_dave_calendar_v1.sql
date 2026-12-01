-- Dave V2: private owner-specific calendar configuration, no scheduler yet.
begin;
create or replace function public.paperworld_dave_valid_days_v1(p_days jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare d jsonb;
begin
 if jsonb_typeof(p_days) is distinct from 'array' then return false; end if;
 if jsonb_array_length(p_days) not between 1 and 60 then return false; end if;
 for d in select value from jsonb_array_elements(p_days) loop
  if jsonb_typeof(d) is distinct from 'object' then return false; end if;
  if (d - array['label','training','time']) <> '{}'::jsonb then return false; end if;
  if jsonb_typeof(d->'label') is distinct from 'string' or
     char_length(btrim(d->>'label')) not between 1 and 80 or
     (d->>'label') ~ '[[:cntrl:]]' or
     jsonb_typeof(d->'training') is distinct from 'boolean' then return false; end if;
  if d ? 'time' and jsonb_typeof(d->'time') is distinct from 'null' then
   if jsonb_typeof(d->'time') is distinct from 'string' or
      (d->>'time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or
      (d->>'training') is distinct from 'true' then return false; end if;
  end if;
 end loop;
 return true;
end $$;
revoke all on function public.paperworld_dave_valid_days_v1(jsonb) from public,anon;
grant execute on function public.paperworld_dave_valid_days_v1(jsonb) to authenticated,service_role;
create table if not exists public.paperworld_dave_calendar_v1 (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 anchor_date date not null check(anchor_date between date '1000-01-01' and date '9999-12-31'),
 anchor_day smallint not null,
 timezone text not null default 'Europe/Amsterdam' check(timezone in ('Europe/Amsterdam','UTC')),
 days jsonb not null check(public.paperworld_dave_valid_days_v1(days)),
 paused boolean not null default true,
 updated_at timestamptz not null default now(),
 check(anchor_day between 1 and jsonb_array_length(days))
);
alter table public.paperworld_dave_calendar_v1 enable row level security;
revoke all on public.paperworld_dave_calendar_v1 from public,anon,authenticated;
grant select on public.paperworld_dave_calendar_v1 to authenticated;
grant select,insert,update,delete on public.paperworld_dave_calendar_v1 to service_role;
drop policy if exists dave_calendar_owner_select on public.paperworld_dave_calendar_v1;
create policy dave_calendar_owner_select on public.paperworld_dave_calendar_v1
 for select to authenticated using ((select auth.uid())=owner_id);
-- No browser/model write rights in this release. No real rows seeded in Git.
commit;
