-- Shared Autonomy A1.4: server-issued proposals for contextual authorization (the Self benchmark).
-- Owner-applied, reviewed, never automatic. Re-runnable. Inert until the server runs with
-- PAPERWORLD_A1_CONTRACTS=on and PAPERWORLD_A1_CONFIRMATIONS=on (server/authority/owner-proposals.cjs).
--
-- A proposal is what a Director offered the owner, with the EXACT decision the server computed for it. A short owner
-- confirmation consumes it once. The table enforces, independently of the server:
--  1. only the server (service role) reads or writes it; anon and authenticated have nothing (RLS on, no policies);
--  2. the decision is always an owner-message code change with an A0-valid list of protected paths: never wider;
--  3. everything but the state is immutable; the state only leaves 'open', once, and 'consumed' names the request that
--     consumed it (unique: one request consumes at most one proposal, one proposal is consumed by one request);
--  4. at most one open proposal per owner and thread (a newer one supersedes the older first);
--  5. a proposal expires at most one hour after it was issued and can never be consumed after its expiry.
-- ROLLBACK: drop table public.paperworld_owner_proposals_v1 (no other object depends on it; missions keep their own
-- contract and attestation).
create table if not exists public.paperworld_owner_proposals_v1(
 id uuid primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 thread_id uuid not null,
 director_id text not null check (director_id in ('listening-director','pokemon-director')),
 source_request_id uuid not null,
 decision jsonb not null,
 goal text not null check (length(btrim(goal)) between 1 and 1200),
 offer text not null check (length(btrim(offer)) between 1 and 300),
 status text not null default 'open' check (status in ('open','consumed','declined','superseded','expired')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 consumed_request_id uuid unique,
 consumed_at timestamptz,
 check (expires_at>created_at and expires_at<=created_at+interval '1 hour'),
 check ((status='consumed')=(consumed_request_id is not null) and (status='consumed')=(consumed_at is not null)),
 check (consumed_at is null or consumed_at<=expires_at),
 check (consumed_request_id is null or consumed_request_id<>source_request_id),
 check (jsonb_typeof(decision)='object'
  and decision ?& array['basis','mode','protectedPaths','v','writes']
  and (decision - array['basis','mode','noMerge','protectedPaths','v','writes'])='{}'::jsonb
  and decision->'v'='1'::jsonb and decision->>'mode'='code_change' and decision->'writes'='true'::jsonb
  and decision->>'basis'='owner_message' and (not decision ? 'noMerge' or decision->'noMerge'='true'::jsonb)
  and jsonb_typeof(decision->'protectedPaths')='array' and jsonb_array_length(decision->'protectedPaths')<=16)
);
create unique index if not exists paperworld_owner_proposals_v1_one_open
 on public.paperworld_owner_proposals_v1(owner_id,thread_id) where status='open';
create index if not exists paperworld_owner_proposals_v1_lookup
 on public.paperworld_owner_proposals_v1(owner_id,thread_id,status,created_at desc);
alter table public.paperworld_owner_proposals_v1 enable row level security;
revoke all on public.paperworld_owner_proposals_v1 from public,anon,authenticated,service_role;
grant select,insert,update on public.paperworld_owner_proposals_v1 to service_role;

create or replace function public.paperworld_owner_proposals_v1_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  -- every protected path follows A0's path rule (the same rule as paperworld_execution_authority_v1)
  if exists(select 1 from jsonb_array_elements(new.decision->'protectedPaths') x where jsonb_typeof(x)<>'string'
   or length(x#>>'{}')>160 or position('..' in x#>>'{}')>0
   or (x#>>'{}') !~ '^(\.github/|[a-z0-9_][a-z0-9_.-]*(/[a-z0-9_.-]+)*/?)$') then
   raise exception 'owner_proposal_invalid' using errcode='23514';
  end if;
  if new.status<>'open' or new.consumed_request_id is not null then
   raise exception 'owner_proposal_invalid' using errcode='23514';
  end if;
  return new;
 end if;
 if (new.id,new.owner_id,new.thread_id,new.director_id,new.source_request_id,new.decision,new.goal,new.offer,
  new.created_at,new.expires_at) is distinct from (old.id,old.owner_id,old.thread_id,old.director_id,old.source_request_id,
  old.decision,old.goal,old.offer,old.created_at,old.expires_at) then
  raise exception 'owner_proposal_immutable' using errcode='23514';
 end if;
 -- a closed proposal (consumed, declined, superseded, expired) never changes again, including who consumed it
 if old.status<>'open' and (new.status,new.consumed_request_id,new.consumed_at) is distinct from
  (old.status,old.consumed_request_id,old.consumed_at) then
  raise exception 'owner_proposal_closed' using errcode='23514';
 end if;
 if new.status='consumed' and old.status='open' and clock_timestamp()>=old.expires_at then
  raise exception 'owner_proposal_expired' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_owner_proposals_v1_guard() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_owner_proposals_v1_guard on public.paperworld_owner_proposals_v1;
create trigger paperworld_owner_proposals_v1_guard before insert or update on public.paperworld_owner_proposals_v1
 for each row execute function public.paperworld_owner_proposals_v1_guard();
