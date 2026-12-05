-- Shared Autonomy A1.4: server-issued proposals for contextual authorization (the Self benchmark).
-- Owner-applied, reviewed, never automatic. Re-runnable. Inert until the server runs with
-- PAPERWORLD_A1_CONTRACTS=on and PAPERWORLD_A1_CONFIRMATIONS=on (server/authority/owner-proposals.cjs).
-- Requires: paperworld_agent_messages, paperworld_autonomous_missions_v5 and sql/paperworld_execution_authority_v2.sql.
--
-- A proposal is what a Director offered the owner, with the EXACT decision the server computed for it. A short owner
-- confirmation consumes it once. The database enforces, independently of the server:
--  1. only the server (service role) reads or inserts it; anon and authenticated have nothing (RLS on, no policies);
--     every state change goes through the functions below (the service role has no UPDATE);
--  2. the decision is always an owner-message code change with an A0-valid list of protected paths: never wider;
--  3. a proposal is inserted 'pending' with the SHA-256 of the exact reply the owner will see. It becomes confirmable
--     ('open') only through paperworld_owner_proposal_arm_v1, once that exact reply is stored as the agent message of
--     its source request, that request is still the latest owner turn of the thread and nothing followed the reply.
--     A failed save, a stale reply or any later turn or message leaves it unconfirmable ('withdrawn');
--  4. next-message semantics: the server records every accepted owner request of a proposal thread as a turn
--     (paperworld_owner_turn_v1, at the start of every Matt and Director path, early returns included). A proposal is
--     consumed only by the turn that directly follows its source request, while that turn is still the latest, and
--     only when no agent message and no other owner message followed the stored reply;
--  5. everything but the state is immutable; the state only moves forward, once; 'consumed' names the request that
--     consumed it (unique); at most one open proposal per owner and thread;
--  6. the database sets the issue and expiry times (30 minutes); a proposal can never be armed or consumed after expiry;
--  7. a mission carrying policy.confirmation (or created under a request that consumed a proposal) must match the
--     consumed proposal exactly: owner, request, goal, its SHA-256, the decision and the Director's project.
-- ROLLBACK: drop the trigger paperworld_owner_confirmation_v1 on paperworld_autonomous_missions_v5, then the two
-- tables and the functions of this file (no other object depends on them; missions keep their own contract).
create table if not exists public.paperworld_owner_proposals_v1(
 id uuid primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 thread_id uuid not null,
 director_id text not null check (director_id in ('listening-director','pokemon-director')),
 source_request_id uuid not null,
 decision jsonb not null,
 goal text not null check (length(btrim(goal)) between 1 and 1200),
 offer text not null check (length(btrim(offer)) between 1 and 300),
 reply_sha256 text not null check (reply_sha256 ~ '^[0-9a-f]{64}$'),
 status text not null default 'pending'
  check (status in ('pending','open','consumed','declined','superseded','expired','withdrawn')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 armed_at timestamptz,
 consumed_request_id uuid unique,
 consumed_at timestamptz,
 check (expires_at>created_at and expires_at<=created_at+interval '1 hour'),
 check ((status='consumed')=(consumed_request_id is not null) and (status='consumed')=(consumed_at is not null)),
 check (status not in ('open','consumed') or armed_at is not null),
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
create unique index if not exists paperworld_owner_proposals_v1_one_per_source
 on public.paperworld_owner_proposals_v1(owner_id,thread_id,source_request_id);
create index if not exists paperworld_owner_proposals_v1_lookup
 on public.paperworld_owner_proposals_v1(owner_id,thread_id,status,created_at desc);
alter table public.paperworld_owner_proposals_v1 enable row level security;
revoke all on public.paperworld_owner_proposals_v1 from public,anon,authenticated,service_role;
grant select,insert on public.paperworld_owner_proposals_v1 to service_role;

-- Every accepted owner request of a thread where proposals can live, in arrival order. Written only by
-- paperworld_owner_turn_v1; a replayed request keeps its first position.
create table if not exists public.paperworld_owner_turns_v1(
 owner_id uuid not null references auth.users(id) on delete cascade,
 thread_id uuid not null,
 request_id uuid not null,
 seq bigint generated always as identity,
 created_at timestamptz not null default now(),
 primary key(owner_id,thread_id,request_id)
);
create index if not exists paperworld_owner_turns_v1_order on public.paperworld_owner_turns_v1(owner_id,thread_id,seq desc);
alter table public.paperworld_owner_turns_v1 enable row level security;
revoke all on public.paperworld_owner_turns_v1 from public,anon,authenticated,service_role;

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
  if new.status<>'pending' or new.consumed_request_id is not null or new.consumed_at is not null or new.armed_at is not null then
   raise exception 'owner_proposal_invalid' using errcode='23514';
  end if;
  -- the database clock sets the lifetime; a caller can neither backdate nor extend it
  new.created_at:=clock_timestamp();
  new.expires_at:=new.created_at+interval '30 minutes';
  return new;
 end if;
 if (new.id,new.owner_id,new.thread_id,new.director_id,new.source_request_id,new.decision,new.goal,new.offer,
  new.reply_sha256,new.created_at,new.expires_at) is distinct from (old.id,old.owner_id,old.thread_id,old.director_id,
  old.source_request_id,old.decision,old.goal,old.offer,old.reply_sha256,old.created_at,old.expires_at) then
  raise exception 'owner_proposal_immutable' using errcode='23514';
 end if;
 -- the state only moves forward: pending -> open | closed; open -> consumed | closed; a closed proposal never changes
 if old.status not in ('pending','open') and (new.status,new.armed_at,new.consumed_request_id,new.consumed_at) is distinct from
  (old.status,old.armed_at,old.consumed_request_id,old.consumed_at) then
  raise exception 'owner_proposal_closed' using errcode='23514';
 end if;
 if (old.status='pending' and new.status not in ('pending','open','withdrawn','superseded','expired'))
  or (old.status='open' and new.status not in ('open','consumed','declined','superseded','expired'))
  or (old.status='open' and new.armed_at is distinct from old.armed_at) then
  raise exception 'owner_proposal_transition' using errcode='23514';
 end if;
 if new.status in ('open','consumed') and old.status<>new.status and clock_timestamp()>=old.expires_at then
  raise exception 'owner_proposal_expired' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_owner_proposals_v1_guard() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_owner_proposals_v1_guard on public.paperworld_owner_proposals_v1;
create trigger paperworld_owner_proposals_v1_guard before insert or update on public.paperworld_owner_proposals_v1
 for each row execute function public.paperworld_owner_proposals_v1_guard();

-- One lock per owner thread serializes turns, arming and consumption (concurrent requests see one order).
create or replace function public.paperworld_owner_thread_lock_v1(p_owner uuid,p_thread uuid)
returns void language sql security definer set search_path='' as $$
 select pg_advisory_xact_lock(hashtextextended('paperworld_owner_thread:'||p_owner::text||':'||p_thread::text,0))
$$;
revoke all on function public.paperworld_owner_thread_lock_v1(uuid,uuid) from public,anon,authenticated,service_role;

-- The stored reply of a proposal, when it is exactly the reply that was hashed, and nothing that would make a
-- confirmation ambiguous followed it: no agent message at all, and at most one owner message (the confirmation itself,
-- with exactly the confirming text). p_text null: no owner message may follow (arming).
create or replace function public.paperworld_owner_proposal_reply_current_v1(p public.paperworld_owner_proposals_v1,p_text text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare reply record; humans int; human_text text;
begin
 select m.id,m.created_at into reply from public.paperworld_agent_messages m
  where m.id=p.source_request_id and m.owner_id=p.owner_id and m.thread_id=p.thread_id and m.role='agent'
   and encode(sha256(convert_to(m.content,'UTF8')),'hex')=p.reply_sha256;
 if not found then return false; end if;
 if exists(select 1 from public.paperworld_agent_messages m where m.thread_id=p.thread_id and m.id<>reply.id
  and m.role<>'human' and (m.created_at,m.id)>(reply.created_at,reply.id)) then return false; end if;
 select count(*),min(m.content) into humans,human_text from public.paperworld_agent_messages m
  where m.thread_id=p.thread_id and m.role='human' and (m.created_at,m.id)>(reply.created_at,reply.id);
 if humans=0 then return true; end if;
 return p_text is not null and humans=1 and btrim(human_text)=btrim(p_text);
end $$;
revoke all on function public.paperworld_owner_proposal_reply_current_v1(public.paperworld_owner_proposals_v1,text)
 from public,anon,authenticated,service_role;

-- 1. A turn: called at the start of every accepted owner request of a Matt or Director thread. Idempotent.
create or replace function public.paperworld_owner_turn_v1(p_owner uuid,p_thread uuid,p_request uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_owner is null or p_thread is null or p_request is null then raise exception 'owner_turn_invalid' using errcode='22023'; end if;
 perform public.paperworld_owner_thread_lock_v1(p_owner,p_thread);
 insert into public.paperworld_owner_turns_v1(owner_id,thread_id,request_id) values(p_owner,p_thread,p_request)
  on conflict do nothing;
 return true;
end $$;

-- 2. Arming: after the server stored the exact reply of the proposal's source request.
create or replace function public.paperworld_owner_proposal_arm_v1(p_proposal uuid,p_owner uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.paperworld_owner_proposals_v1; latest uuid;
begin
 select * into p from public.paperworld_owner_proposals_v1 where id=p_proposal and owner_id=p_owner;
 if not found then return false; end if;
 perform public.paperworld_owner_thread_lock_v1(p.owner_id,p.thread_id);
 select * into p from public.paperworld_owner_proposals_v1 where id=p_proposal for update;
 if p.status<>'pending' then return false; end if;
 select t.request_id into latest from public.paperworld_owner_turns_v1 t where t.owner_id=p.owner_id and t.thread_id=p.thread_id
  order by t.seq desc limit 1;
 if clock_timestamp()>=p.expires_at or latest is distinct from p.source_request_id
  or not public.paperworld_owner_proposal_reply_current_v1(p,null) then
  update public.paperworld_owner_proposals_v1 set status='withdrawn' where id=p.id;
  return false;
 end if;
 update public.paperworld_owner_proposals_v1 set status='superseded'
  where owner_id=p.owner_id and thread_id=p.thread_id and status='open';
 update public.paperworld_owner_proposals_v1 set status='open',armed_at=clock_timestamp() where id=p.id;
 return true;
end $$;

-- 3. Consumption by a short confirmation. Returns the consumed proposal (replayed: the same request again) or null.
-- p_director: the Director of a direct chat; null in Matt's thread (the proposal names its Director).
create or replace function public.paperworld_owner_proposal_consume_v1(p_owner uuid,p_thread uuid,p_request uuid,
 p_text text,p_director text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.paperworld_owner_proposals_v1; mine bigint; latest uuid; before uuid; n int;
begin
 if p_owner is null or p_thread is null or p_request is null then return null; end if;
 perform public.paperworld_owner_thread_lock_v1(p_owner,p_thread);
 select * into p from public.paperworld_owner_proposals_v1 where owner_id=p_owner and thread_id=p_thread
  and status='consumed' and consumed_request_id=p_request;
 if found then
  return case when p_director is null or p.director_id=p_director then to_jsonb(p)||jsonb_build_object('replayed',true) end;
 end if;
 select count(*) into n from public.paperworld_owner_proposals_v1 where owner_id=p_owner and thread_id=p_thread and status='open';
 if n<>1 then return null; end if;
 select * into p from public.paperworld_owner_proposals_v1 where owner_id=p_owner and thread_id=p_thread and status='open' for update;
 select t.seq into mine from public.paperworld_owner_turns_v1 t where t.owner_id=p_owner and t.thread_id=p_thread and t.request_id=p_request;
 select t.request_id into latest from public.paperworld_owner_turns_v1 t where t.owner_id=p_owner and t.thread_id=p_thread
  order by t.seq desc limit 1;
 select t.request_id into before from public.paperworld_owner_turns_v1 t where t.owner_id=p_owner and t.thread_id=p_thread
  and t.seq<mine order by t.seq desc limit 1;
 if mine is null or latest is distinct from p_request or before is distinct from p.source_request_id
  or (p_director is not null and p.director_id<>p_director) or clock_timestamp()>=p.expires_at
  or not public.paperworld_owner_proposal_reply_current_v1(p,p_text) then
  -- not the very next message, another Director, expired or an intervening message: it can never be confirmed again
  update public.paperworld_owner_proposals_v1 set status=case when clock_timestamp()>=p.expires_at then 'expired' else 'superseded' end
   where id=p.id;
  return null;
 end if;
 update public.paperworld_owner_proposals_v1 set status='consumed',consumed_request_id=p_request,consumed_at=clock_timestamp()
  where id=p.id returning * into p;
 return to_jsonb(p)||jsonb_build_object('replayed',false);
end $$;

-- 4. Closing: a decline, any other owner message, or a failed save. Pending proposals of the thread are withdrawn.
create or replace function public.paperworld_owner_proposal_close_v1(p_owner uuid,p_thread uuid,p_status text)
returns integer language plpgsql security definer set search_path='' as $$
declare n int;
begin
 if p_status is null or p_status not in ('declined','superseded','withdrawn') then raise exception 'owner_proposal_invalid' using errcode='22023'; end if;
 perform public.paperworld_owner_thread_lock_v1(p_owner,p_thread);
 update public.paperworld_owner_proposals_v1 set status=case when clock_timestamp()>=expires_at then 'expired'
   when p_status='declined' and status='pending' then 'withdrawn' when p_status='withdrawn' and status='open' then 'superseded'
   else p_status end
  where owner_id=p_owner and thread_id=p_thread and status in ('pending','open');
 get diagnostics n=row_count;
 return n;
end $$;
create or replace function public.paperworld_owner_proposal_withdraw_v1(p_proposal uuid,p_owner uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update public.paperworld_owner_proposals_v1 set status='withdrawn' where id=p_proposal and owner_id=p_owner and status='pending';
 return found;
end $$;
revoke all on function public.paperworld_owner_turn_v1(uuid,uuid,uuid),
 public.paperworld_owner_proposal_arm_v1(uuid,uuid),
 public.paperworld_owner_proposal_consume_v1(uuid,uuid,uuid,text,text),
 public.paperworld_owner_proposal_close_v1(uuid,uuid,text),
 public.paperworld_owner_proposal_withdraw_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.paperworld_owner_turn_v1(uuid,uuid,uuid),
 public.paperworld_owner_proposal_arm_v1(uuid,uuid),
 public.paperworld_owner_proposal_consume_v1(uuid,uuid,uuid,text,text),
 public.paperworld_owner_proposal_close_v1(uuid,uuid,text),
 public.paperworld_owner_proposal_withdraw_v1(uuid,uuid) to service_role;

-- 5. A confirmed mission is the consumed proposal, exactly. policy.confirmation is
-- {proposalId, sourceRequestId, goalSha256}; a retry or redo carries its parent's unchanged (A1.3.1 inheritance
-- keeps the goal, thread and contract).
create or replace function public.paperworld_owner_confirmation_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare c jsonb:=new.policy->'confirmation'; p public.paperworld_owner_proposals_v1; parent jsonb; k text; project text;
begin
 if tg_op='UPDATE' and (new.policy->'confirmation') is not distinct from (old.policy->'confirmation') and new.id=old.id
  and new.goal is not distinct from old.goal and new.owner_id=old.owner_id then
  return new;
 end if;
 if tg_op='UPDATE' and (new.policy ? 'confirmation' or old.policy ? 'confirmation') then
  raise exception 'owner_confirmation_immutable' using errcode='23514';
 end if;
 -- A retry or redo carries exactly its parent's confirmation. A confirmation is accepted on a retry or redo only
 -- from an existing parent of the same owner that carries the identical record (an unknown parent never stands in for
 -- the check: NULL never passes). Without a confirmation, the row falls through to the checks below, exactly as a
 -- row that is not a retry (pre-A1.4 retries and redos are unchanged).
 foreach k in array array['retryOf','redoOf'] loop
  if new.policy ? k then
   select m.policy->'confirmation' into parent from public.paperworld_autonomous_missions_v5 m
    where m.id::text=new.policy->>k and m.owner_id=new.owner_id;
   if (found and parent is distinct from c) or (not found and c is not null) then
    raise exception 'owner_confirmation_inheritance' using errcode='23514';
   end if;
   if c is not null then return new; end if;
   exit;
  end if;
 end loop;
 select * into p from public.paperworld_owner_proposals_v1 where consumed_request_id=new.id;
 if c is null and not found then return new; end if;
 project:=case p.director_id when 'listening-director' then 'listening' when 'pokemon-director' then 'pokemon' end;
 -- Fails closed: every comparison is NULL-safe, and a condition that still evaluates to NULL counts as a mismatch.
 if coalesce(c is null or p.id is null or jsonb_typeof(c) is distinct from 'object'
  or (select array_agg(x order by x) from jsonb_object_keys(case when jsonb_typeof(c)='object' then c else '{}'::jsonb end) x)
   is distinct from array['goalSha256','proposalId','sourceRequestId']
  or jsonb_typeof(c->'proposalId') is distinct from 'string' or jsonb_typeof(c->'sourceRequestId') is distinct from 'string'
  or jsonb_typeof(c->'goalSha256') is distinct from 'string'
  or c->>'proposalId' is distinct from p.id::text or c->>'sourceRequestId' is distinct from p.source_request_id::text
  or p.status is distinct from 'consumed' or p.owner_id is distinct from new.owner_id
  or p.goal is null or new.goal is distinct from p.goal
  or c->>'goalSha256' is distinct from encode(sha256(convert_to(p.goal,'UTF8')),'hex')
  or project is null or new.project_id is distinct from project
  or p.decision is null or (new.policy->'authority')-'finding' is distinct from p.decision
  or new.policy->'contract'->>'director' is distinct from p.director_id
  or new.policy->'contract'->'provenance'->'ref'->>'requestId' is distinct from new.id::text,true) then
  raise exception 'owner_confirmation_mismatch' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_owner_confirmation_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_owner_confirmation_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_owner_confirmation_v1 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_owner_confirmation_v1();
