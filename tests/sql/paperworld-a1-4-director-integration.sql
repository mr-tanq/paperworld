-- Synthetic PostgreSQL test for Shared Autonomy A1.4 (Director integration).
-- Builds the stack the owner-message writers meet in production: the V5 Task Engine, A0
-- (paperworld_execution_authority_v1), the registry, the v2 guard and the server-issued proposals table
-- (sql/paperworld_owner_proposals_v1.sql), with realistic Supabase grants. Then it checks the proposals table on its
-- own. Afterwards tests/integration/director-integration-postgres.cjs runs the REAL intake, direct chat and Matt
-- delegation code against this database (through a small PostgREST emulator; no AI, no network).
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
GRANT USAGE ON SCHEMA auth TO authenticated,anon,service_role; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,anon,service_role;
-- Realistic Supabase grants (worst case): every table and function is granted to the API roles by default.
GRANT ALL ON SCHEMA public TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon,authenticated,service_role;
CREATE TABLE public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES auth.users(id),
 agent_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(id,owner_id));
INSERT INTO public.paperworld_agent_threads(id,owner_id,agent_id) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','11111111-1111-4111-8111-111111111111','matt'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','11111111-1111-4111-8111-111111111111','listening-director'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','11111111-1111-4111-8111-111111111111','pokemon-director'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','22222222-2222-4222-8222-222222222222','matt');
\ir ../../sql/paperworld_autonomous_core_v5.sql
CREATE TABLE public.paperworld_autonomous_controller_v5(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton=true),
 last_tick_at timestamptz,tick_count bigint NOT NULL DEFAULT 0,
 recovered_steps bigint NOT NULL DEFAULT 0,ready_steps integer NOT NULL DEFAULT 0,
 waiting_missions integer NOT NULL DEFAULT 0,last_error text);
ALTER TABLE public.paperworld_autonomous_controller_v5 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paperworld_autonomous_controller_v5 FROM anon,authenticated;
INSERT INTO public.paperworld_autonomous_controller_v5(singleton) VALUES(true);
\ir ../../sql/paperworld_v5_dispatch_v1.sql
\ir ../../sql/paperworld_v5_task_engine_v1.sql
UPDATE public.paperworld_autonomous_controller_v5 SET engine='v1',dispatch_enabled=true,live_adapters=array['copilot_agent'];
CREATE TABLE IF NOT EXISTS public.paperworld_luna_findings_v1(id uuid PRIMARY KEY, owner_id uuid NOT NULL);
-- Minimal synthetic routine tables (production has the full ones; the v2 guard reads only these columns).
CREATE TABLE IF NOT EXISTS public.paperworld_routines_v1(id uuid PRIMARY KEY,owner_id uuid NOT NULL,thread_id uuid NOT NULL,
 project_id text NOT NULL,enabled boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS public.paperworld_routine_slots_v1(routine_id uuid NOT NULL,owner_id uuid NOT NULL,mission_id uuid,
 scheduled_at timestamptz NOT NULL);
-- A0, the registry and the v2 guard (as installed in production), then the A1.4 proposals table (twice: re-runnable).
\ir ../../sql/paperworld_execution_authority_v1.sql
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_execution_authority_v2.sql
\ir ../../sql/paperworld_owner_proposals_v1.sql
\ir ../../sql/paperworld_owner_proposals_v1.sql
-- The PostgREST emulator connects as service_role, like the server.
GRANT USAGE ON SCHEMA public TO service_role;

CREATE FUNCTION pg_temp.expect(p_sql text,p_error text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
 BEGIN EXECUTE p_sql; got:=NULL;
 EXCEPTION WHEN OTHERS THEN got:=SQLERRM; END;
 IF got IS DISTINCT FROM p_error AND NOT (p_error LIKE '%\%' AND got LIKE p_error) THEN
  RAISE EXCEPTION 'FAIL %: expected %, got %',p_label,coalesce(p_error,'success'),coalesce(got,'success'); END IF;
END $$;
CREATE FUNCTION pg_temp.proposal(p_id uuid,p_decision jsonb DEFAULT '{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}',
 p_thread uuid DEFAULT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',p_expires interval DEFAULT interval '30 minutes',p_status text DEFAULT 'open')
RETURNS text LANGUAGE sql AS $$
 SELECT format('INSERT INTO public.paperworld_owner_proposals_v1(id,owner_id,thread_id,director_id,source_request_id,decision,goal,offer,status,expires_at)'
  ' VALUES(%L,%L,%L,%L,%L,%L,%L,%L,%L,now()+%L::interval)',p_id,'11111111-1111-4111-8111-111111111111',p_thread,'listening-director',
  'c0000000-0000-4000-8000-000000000001',p_decision,'Synthetic proposal goal','Do you want me to fix it?',p_status,p_expires) $$;

-- ── Proposals table: only the server; never wider than an owner-message code change; single use; expiry
DO $$
DECLARE P1 constant uuid:='d0000000-0000-4000-8000-000000000001';
BEGIN
 -- the decision is always an owner-message code change with A0-valid protected paths
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"director_route","protectedPaths":[]}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','another basis');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"read_only","writes":false,"basis":"owner_message","protectedPaths":[]}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','not a code change');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[],"capabilities":["merge"]}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','extra field');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[],"noMerge":false}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','noMerge false');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":["../etc"]}'),
  'owner_proposal_invalid','path outside the A0 rule');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',interval '2 hours'),'%violates check constraint "paperworld_owner_proposals_v1_%','expiry over an hour');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',interval '30 minutes','consumed'),'owner_proposal_invalid','inserted consumed');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',interval '30 minutes','declined'),'owner_proposal_invalid','inserted closed');
 EXECUTE pg_temp.proposal(P1,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":["tests/"],"noMerge":true}');
 -- one open proposal per owner and thread
 PERFORM pg_temp.expect(pg_temp.proposal('d0000000-0000-4000-8000-000000000002'),'%paperworld_owner_proposals_v1_one_open%','second open proposal');
 -- immutable except the state
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET decision=jsonb_set(decision,'{protectedPaths}','[]') WHERE id=%L$q$,P1),
  'owner_proposal_immutable','decision widened');
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET goal='Another goal' WHERE id=%L$q$,P1),
  'owner_proposal_immutable','goal replaced');
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET expires_at=expires_at+interval '1 minute' WHERE id=%L$q$,P1),
  'owner_proposal_immutable','expiry extended');
 -- consumed once, naming the consuming request (never the source request)
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET status='consumed' WHERE id=%L$q$,P1),
  '%violates check constraint "paperworld_owner_proposals_v1_%','consumed without a request');
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET status='consumed',consumed_at=now(),
  consumed_request_id='c0000000-0000-4000-8000-000000000001' WHERE id=%L$q$,P1),'%violates check constraint "paperworld_owner_proposals_v1_%','consumed by its own source request');
 UPDATE public.paperworld_owner_proposals_v1 SET status='consumed',consumed_at=now(),consumed_request_id='c0000000-0000-4000-8000-000000000002' WHERE id=P1;
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET status='open',consumed_at=NULL,consumed_request_id=NULL WHERE id=%L$q$,P1),
  'owner_proposal_closed','reopened');
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET consumed_request_id='c0000000-0000-4000-8000-000000000003' WHERE id=%L$q$,P1),
  'owner_proposal_closed','consuming request replaced');
 -- one request consumes at most one proposal
 EXECUTE pg_temp.proposal('d0000000-0000-4000-8000-000000000003');
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_owner_proposals_v1 SET status='consumed',consumed_at=now(),
  consumed_request_id='c0000000-0000-4000-8000-000000000002' WHERE id='d0000000-0000-4000-8000-000000000003'$q$,
  '%paperworld_owner_proposals_v1_consumed_request_id_key%','one request, two proposals');
 UPDATE public.paperworld_owner_proposals_v1 SET status='superseded' WHERE id='d0000000-0000-4000-8000-000000000003';
END $$;
-- an expired proposal can never be consumed
BEGIN;
DO $$ BEGIN
 EXECUTE pg_temp.proposal('d0000000-0000-4000-8000-000000000004','{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',interval '1 second');
 PERFORM pg_sleep(1.2);
 PERFORM pg_temp.expect($q$UPDATE public.paperworld_owner_proposals_v1 SET status='consumed',consumed_at=now(),
  consumed_request_id='c0000000-0000-4000-8000-000000000009' WHERE id='d0000000-0000-4000-8000-000000000004'$q$,
  '%', 'expired: refused by the check or the guard');
 ASSERT (SELECT status FROM public.paperworld_owner_proposals_v1 WHERE id='d0000000-0000-4000-8000-000000000004')='open','still open, never consumed';
END $$;
ROLLBACK;
-- only the server: anon and authenticated have nothing, service_role cannot delete
DO $$ BEGIN
 ASSERT NOT has_table_privilege('anon','public.paperworld_owner_proposals_v1','SELECT'),'anon reads nothing';
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_owner_proposals_v1','SELECT'),'authenticated reads nothing';
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_owner_proposals_v1','INSERT'),'authenticated writes nothing';
 ASSERT has_table_privilege('service_role','public.paperworld_owner_proposals_v1','UPDATE'),'the server writes';
 ASSERT NOT has_table_privilege('service_role','public.paperworld_owner_proposals_v1','DELETE'),'nobody deletes through the API';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_owner_proposals_v1_guard()','EXECUTE'),'guard not callable';
END $$;
-- clean the table for the Node integration test
ALTER TABLE public.paperworld_owner_proposals_v1 DISABLE TRIGGER paperworld_owner_proposals_v1_guard;
DELETE FROM public.paperworld_owner_proposals_v1;
ALTER TABLE public.paperworld_owner_proposals_v1 ENABLE TRIGGER paperworld_owner_proposals_v1_guard;
\echo 'A1.4 director integration: all SQL assertions passed'
