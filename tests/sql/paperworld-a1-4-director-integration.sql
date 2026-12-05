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
CREATE EXTENSION IF NOT EXISTS pgcrypto;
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
-- The production message table shape (owner messages are 'human', server replies 'agent').
CREATE TABLE public.paperworld_agent_messages(id uuid PRIMARY KEY,thread_id uuid NOT NULL,owner_id uuid NOT NULL,
 role text NOT NULL,content text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(thread_id,owner_id) REFERENCES public.paperworld_agent_threads(id,owner_id));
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
-- Luna's diagnostic pipeline (L4, L6, L6.1, L18): the real findings table the v2 guard reads.
\ir ../../sql/paperworld_luna_health_v1.sql
\ir ../../sql/paperworld_luna_monitor_v1.sql
\ir ../../sql/paperworld_luna_pipeline_v1.sql
\ir ../../sql/paperworld_luna_execution_v1.sql
-- The production routine tables and writer (A1.6 review): Matt's notification table (production shape), the Routine Loop
-- release and Phase 5 (routines_start_work), exactly as installed in production before A1.6.
CREATE TABLE IF NOT EXISTS public.paperworld_matt_notifications_v5(
 mission_id uuid NOT NULL REFERENCES public.paperworld_autonomous_missions_v5(id) ON DELETE CASCADE,owner_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('completed','needs_you','stalled')),message_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY (mission_id,kind));
\ir ../../sql/paperworld_routine_loop_release_v1.sql
\ir ../../sql/paperworld_phase5_routines_do_work.sql
-- A0, the registry and the v2 guard (as installed in production), then the A1.4 proposals table (twice: re-runnable).
\ir ../../sql/paperworld_execution_authority_v1.sql
\ir ../../sql/paperworld_capability_registry_v1.sql
\ir ../../sql/paperworld_execution_authority_v2.sql
\ir ../../sql/paperworld_owner_proposals_v1.sql
\ir ../../sql/paperworld_owner_proposals_v1.sql
-- The A1.4 diagnostic boundary (twice: re-runnable).
\ir ../../sql/paperworld_diagnostic_capability_v1.sql
\ir ../../sql/paperworld_diagnostic_capability_v1.sql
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
CREATE FUNCTION pg_temp.proposal(p_id uuid,p_source uuid,p_decision jsonb DEFAULT '{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}',
 p_status text DEFAULT 'pending',p_thread uuid DEFAULT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',p_reply text DEFAULT 'Synthetic reply. Do you want me to fix it?')
RETURNS text LANGUAGE sql AS $$
 SELECT format('INSERT INTO public.paperworld_owner_proposals_v1(id,owner_id,thread_id,director_id,source_request_id,decision,goal,offer,reply_sha256,status,expires_at)'
  ' VALUES(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,now()+interval ''5 hours'')',p_id,'11111111-1111-4111-8111-111111111111',p_thread,'listening-director',
  p_source,p_decision,'Synthetic proposal goal','Do you want me to fix it?',encode(sha256(convert_to(p_reply,'UTF8')),'hex'),p_status) $$;
CREATE FUNCTION pg_temp.say(p_id uuid,p_role text,p_content text,p_thread uuid DEFAULT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2') RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at)
 VALUES(p_id,p_thread,'11111111-1111-4111-8111-111111111111',p_role,p_content,clock_timestamp()) $$;
CREATE FUNCTION pg_temp.turn(p_request uuid,p_thread uuid DEFAULT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2') RETURNS boolean LANGUAGE sql AS $$
 SELECT public.paperworld_owner_turn_v1('11111111-1111-4111-8111-111111111111',p_thread,p_request) $$;
CREATE FUNCTION pg_temp.arm(p_id uuid) RETURNS boolean LANGUAGE sql AS $$
 SELECT public.paperworld_owner_proposal_arm_v1(p_id,'11111111-1111-4111-8111-111111111111') $$;
CREATE FUNCTION pg_temp.consume(p_request uuid,p_text text,p_director text DEFAULT NULL,p_thread uuid DEFAULT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.paperworld_owner_proposal_consume_v1('11111111-1111-4111-8111-111111111111',p_thread,p_request,p_text,p_director) $$;
CREATE FUNCTION pg_temp.status(p_id uuid) RETURNS text LANGUAGE sql AS $$ SELECT status FROM public.paperworld_owner_proposals_v1 WHERE id=p_id $$;
-- A proposal issued for p_source, its exact reply stored and armed: the normal start of every scenario below.
CREATE FUNCTION pg_temp.armed(p_source uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE p uuid:=gen_random_uuid();
BEGIN
 PERFORM pg_temp.say(gen_random_uuid(),'human','Synthetic owner message');
 PERFORM pg_temp.turn(p_source);
 EXECUTE pg_temp.proposal(p,p_source);
 PERFORM pg_temp.say(p_source,'agent','Synthetic reply. Do you want me to fix it?');
 IF NOT pg_temp.arm(p) THEN RAISE EXCEPTION 'FAIL: a stored exact reply arms the proposal'; END IF;
 RETURN p;
END $$;

-- ── Proposals table: only the server; never wider than an owner-message code change; the database sets the lifetime
DO $$
DECLARE P1 constant uuid:='d0000000-0000-4000-8000-000000000001'; S constant uuid:='c0000000-0000-4000-8000-000000000001';
BEGIN
 PERFORM pg_temp.expect(pg_temp.proposal(P1,S,'{"v":1,"mode":"code_change","writes":true,"basis":"director_route","protectedPaths":[]}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','another basis');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,S,'{"v":1,"mode":"read_only","writes":false,"basis":"owner_message","protectedPaths":[]}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','not a code change');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,S,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[],"capabilities":["merge"]}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','extra field');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,S,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[],"noMerge":false}'),
  '%violates check constraint "paperworld_owner_proposals_v1_%','noMerge false');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,S,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":["../etc"]}'),
  'owner_proposal_invalid','path outside the A0 rule');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,S,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}','open'),'owner_proposal_invalid','inserted open (never confirmable before its reply is stored)');
 PERFORM pg_temp.expect(pg_temp.proposal(P1,S,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":[]}','consumed'),'owner_proposal_invalid','inserted consumed');
 EXECUTE pg_temp.proposal(P1,S,'{"v":1,"mode":"code_change","writes":true,"basis":"owner_message","protectedPaths":["tests/"],"noMerge":true}');
 ASSERT (SELECT expires_at-created_at FROM public.paperworld_owner_proposals_v1 WHERE id=P1)=interval '30 minutes','the database sets the lifetime';
 ASSERT pg_temp.status(P1)='pending';
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET decision=jsonb_set(decision,'{protectedPaths}','[]') WHERE id=%L$q$,P1),
  'owner_proposal_immutable','decision widened');
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET reply_sha256=repeat('0',64) WHERE id=%L$q$,P1),
  'owner_proposal_immutable','reply replaced');
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET status='consumed',consumed_at=now(),armed_at=now(),
  consumed_request_id=gen_random_uuid() WHERE id=%L$q$,P1),'owner_proposal_transition','pending straight to consumed');
 PERFORM pg_temp.expect(pg_temp.proposal(gen_random_uuid(),S),'%paperworld_owner_proposals_v1_one_per_source%','two proposals for one source request');
 -- the source request has no turn: never armed
 ASSERT NOT pg_temp.arm(P1),'no turn, no arming';
 ASSERT pg_temp.status(P1)='withdrawn';
 PERFORM pg_temp.expect(format($q$UPDATE public.paperworld_owner_proposals_v1 SET status='open',armed_at=now() WHERE id=%L$q$,P1),
  'owner_proposal_closed','a withdrawn proposal never reopens');
END $$;

-- ── Arming: only after the EXACT reply of the source request is stored, while it is still the latest turn
DO $$
DECLARE s uuid; p uuid;
BEGIN
 -- failed persistence: no stored reply
 s:=gen_random_uuid();p:=gen_random_uuid();PERFORM pg_temp.turn(s);EXECUTE pg_temp.proposal(p,s);
 ASSERT NOT pg_temp.arm(p),'reply not stored';ASSERT pg_temp.status(p)='withdrawn';
 -- a different stored text than the one the proposal was issued for
 s:=gen_random_uuid();p:=gen_random_uuid();PERFORM pg_temp.turn(s);EXECUTE pg_temp.proposal(p,s);
 PERFORM pg_temp.say(s,'agent','Another reply');
 ASSERT NOT pg_temp.arm(p),'other reply text';
 -- delayed issuance: a newer owner turn arrived before the reply was stored and armed
 s:=gen_random_uuid();p:=gen_random_uuid();PERFORM pg_temp.turn(s);EXECUTE pg_temp.proposal(p,s);
 PERFORM pg_temp.turn(gen_random_uuid());
 PERFORM pg_temp.say(s,'agent','Synthetic reply. Do you want me to fix it?');
 ASSERT NOT pg_temp.arm(p),'stale: a later turn exists';ASSERT pg_temp.status(p)='withdrawn';
 -- a stale reply: another message already followed it
 s:=gen_random_uuid();p:=gen_random_uuid();PERFORM pg_temp.turn(s);EXECUTE pg_temp.proposal(p,s);
 PERFORM pg_temp.say(s,'agent','Synthetic reply. Do you want me to fix it?');
 PERFORM pg_temp.say(gen_random_uuid(),'agent','Matt: a notification');
 ASSERT NOT pg_temp.arm(p),'stale: a message follows the reply';
 -- the normal case, and a newer armed proposal supersedes the older one
 p:=pg_temp.armed(gen_random_uuid());ASSERT pg_temp.status(p)='open';
 ASSERT NOT pg_temp.arm(p),'armed once';
END $$;

-- ── Consumption: only the very next owner turn, with nothing in between; once; replay-safe
DO $$
DECLARE s uuid; p uuid; c uuid; c2 uuid; r jsonb;
BEGIN
 -- the normal confirmation (the client stored the owner's "ναι" before calling the server)
 s:=gen_random_uuid();p:=pg_temp.armed(s);c:=gen_random_uuid();
 PERFORM pg_temp.say(gen_random_uuid(),'human','ναι');PERFORM pg_temp.turn(c);
 r:=pg_temp.consume(c,'ναι');
 ASSERT r->>'id'=p::text AND r->>'status'='consumed' AND r->>'consumed_request_id'=c::text AND r->'replayed'='false','confirmed';
 r:=pg_temp.consume(c,'ναι');ASSERT r->>'id'=p::text AND r->'replayed'='true','a replay of the same request returns the same proposal';
 ASSERT pg_temp.consume(gen_random_uuid(),'ναι') IS NULL,'single use';
 ASSERT pg_temp.consume(c,'ναι','pokemon-director') IS NULL,'a replay through another Director gets nothing';
 -- an intervening owner request (e.g. a status question answered without a model turn), then "yes"
 s:=gen_random_uuid();p:=pg_temp.armed(s);
 PERFORM pg_temp.turn(gen_random_uuid());c:=gen_random_uuid();PERFORM pg_temp.turn(c);
 ASSERT pg_temp.consume(c,'yes') IS NULL,'not the very next message';ASSERT pg_temp.status(p)='superseded','and it can never be confirmed again';
 -- an agent message (a notification, another path's reply) between the offer and "yes"
 s:=gen_random_uuid();p:=pg_temp.armed(s);
 PERFORM pg_temp.say(gen_random_uuid(),'agent','Matt: routine finished');c:=gen_random_uuid();PERFORM pg_temp.turn(c);
 ASSERT pg_temp.consume(c,'yes') IS NULL,'intervening agent message';
 -- two owner messages stored after the offer (one of them went through another path)
 s:=gen_random_uuid();p:=pg_temp.armed(s);
 PERFORM pg_temp.say(gen_random_uuid(),'human','what about the login?');PERFORM pg_temp.say(gen_random_uuid(),'human','yes');
 c:=gen_random_uuid();PERFORM pg_temp.turn(c);
 ASSERT pg_temp.consume(c,'yes') IS NULL,'intervening owner message';
 -- the stored owner message must be exactly the confirming text
 s:=gen_random_uuid();p:=pg_temp.armed(s);
 PERFORM pg_temp.say(gen_random_uuid(),'human','yes, and delete the tests');c:=gen_random_uuid();PERFORM pg_temp.turn(c);
 ASSERT pg_temp.consume(c,'yes') IS NULL,'the stored owner message is not the confirmation';
 -- concurrent requests: two "yes" sent at once; the later turn is the latest, the earlier is not the next of the source
 s:=gen_random_uuid();p:=pg_temp.armed(s);c:=gen_random_uuid();c2:=gen_random_uuid();
 PERFORM pg_temp.turn(c);PERFORM pg_temp.turn(c2);
 ASSERT pg_temp.consume(c,'yes') IS NULL,'concurrent: the first is no longer the latest';
 ASSERT pg_temp.consume(c2,'yes') IS NULL,'concurrent: the second does not follow the source';
 -- a confirmation without its own turn is nothing
 s:=gen_random_uuid();p:=pg_temp.armed(s);
 ASSERT pg_temp.consume(gen_random_uuid(),'yes') IS NULL,'no turn';
 -- another Director's chat cannot consume it
 s:=gen_random_uuid();p:=pg_temp.armed(s);c:=gen_random_uuid();PERFORM pg_temp.turn(c);
 ASSERT pg_temp.consume(c,'yes','pokemon-director') IS NULL,'another Director';
 -- another thread or owner: nothing
 s:=gen_random_uuid();p:=pg_temp.armed(s);c:=gen_random_uuid();PERFORM pg_temp.turn(c,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
 ASSERT pg_temp.consume(c,'yes',NULL,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3') IS NULL,'another thread';
 ASSERT public.paperworld_owner_proposal_consume_v1('22222222-2222-4222-8222-222222222222','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',c,'yes',NULL) IS NULL,'another owner';
 ASSERT pg_temp.status(p)='open','still open for its own next message';
 -- decline and close
 ASSERT public.paperworld_owner_proposal_close_v1('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','declined')=1;
 ASSERT pg_temp.status(p)='declined';
 PERFORM pg_temp.expect($q$SELECT public.paperworld_owner_proposal_close_v1('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','consumed')$q$,
  'owner_proposal_invalid','close cannot consume');
END $$;
-- expired: never consumed (the lifetime is moved back with the guard bypassed, as only a test can)
DO $$
DECLARE s uuid:=gen_random_uuid(); p uuid; c uuid:=gen_random_uuid();
BEGIN
 p:=pg_temp.armed(s);
 SET LOCAL session_replication_role=replica;
 UPDATE public.paperworld_owner_proposals_v1 SET created_at=now()-interval '40 minutes',expires_at=now()-interval '10 minutes',
  armed_at=now()-interval '39 minutes' WHERE id=p;
 SET LOCAL session_replication_role=origin;
 PERFORM pg_temp.turn(c);
 ASSERT pg_temp.consume(c,'ναι') IS NULL,'expired';ASSERT pg_temp.status(p)='expired';
END $$;

-- ── Only the server, and only through the functions
DO $$ BEGIN
 ASSERT NOT has_table_privilege('anon','public.paperworld_owner_proposals_v1','SELECT'),'anon reads nothing';
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_owner_proposals_v1','SELECT'),'authenticated reads nothing';
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_owner_proposals_v1','INSERT'),'authenticated writes nothing';
 ASSERT has_table_privilege('service_role','public.paperworld_owner_proposals_v1','INSERT'),'the server inserts';
 ASSERT NOT has_table_privilege('service_role','public.paperworld_owner_proposals_v1','UPDATE'),'no direct state changes, even by the server';
 ASSERT NOT has_table_privilege('service_role','public.paperworld_owner_proposals_v1','DELETE'),'nobody deletes through the API';
 ASSERT NOT has_table_privilege('service_role','public.paperworld_owner_turns_v1','INSERT'),'turns only through the function';
 ASSERT NOT has_table_privilege('authenticated','public.paperworld_owner_turns_v1','SELECT'),'turns are private';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_owner_turn_v1(uuid,uuid,uuid)','EXECUTE'),'turn: server only';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_owner_proposal_consume_v1(uuid,uuid,uuid,text,text)','EXECUTE'),'consume: server only';
 ASSERT NOT has_function_privilege('anon','public.paperworld_owner_proposal_arm_v1(uuid,uuid)','EXECUTE'),'arm: server only';
 ASSERT has_function_privilege('service_role','public.paperworld_owner_proposal_consume_v1(uuid,uuid,uuid,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','public.paperworld_owner_thread_lock_v1(uuid,uuid)','EXECUTE'),'internal';
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_diagnostic_permission_v1(uuid,uuid,text)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.paperworld_luna_diagnostic_claim_v2(uuid,text,uuid)','EXECUTE');
 ASSERT public.paperworld_luna_diagnostic_permission_v1('11111111-1111-4111-8111-111111111111',gen_random_uuid(),'data_health')='none';
 ASSERT public.paperworld_luna_diagnostic_claim_v2('11111111-1111-4111-8111-111111111111','data_health',gen_random_uuid())='not_permitted';
 -- NULL never passes
 ASSERT public.paperworld_luna_diagnostic_permission_v1('11111111-1111-4111-8111-111111111111',gen_random_uuid(),NULL)='none';
 ASSERT public.paperworld_luna_diagnostic_permission_v1(NULL,NULL,NULL)='none';
 ASSERT public.paperworld_luna_diagnostic_claim_v2(NULL,NULL,NULL)='not_permitted';
 PERFORM pg_temp.expect($q$SELECT public.paperworld_owner_proposal_close_v1('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',NULL)$q$,
  'owner_proposal_invalid','close with a NULL status');
END $$;
-- clean the tables for the Node integration test
SET session_replication_role=replica;
DELETE FROM public.paperworld_owner_proposals_v1;
DELETE FROM public.paperworld_owner_turns_v1;
DELETE FROM public.paperworld_agent_messages;
SET session_replication_role=origin;
\echo 'A1.4 director integration: all SQL assertions passed'
