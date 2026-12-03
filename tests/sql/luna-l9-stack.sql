-- Luna L9 test stack: everything L9 builds on, installed on top of L4 (roles, auth and L4 already exist).
-- Used by the L9 test, and by the L4 test when run with `-v with_l9=1` to prove that legitimate
-- L4 ingestion behaves EXACTLY the same with the L9 resolution guard installed.
GRANT USAGE ON SCHEMA auth TO anon;
CREATE TABLE IF NOT EXISTS public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES auth.users(id),
 agent_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(id,owner_id));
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
UPDATE public.paperworld_autonomous_controller_v5 SET engine='v1',dispatch_enabled=true;
\ir ../../sql/paperworld_luna_finding_tasks_v1.sql
-- L9 is additive and idempotent: applied twice.
\ir ../../sql/paperworld_luna_resolution_v1.sql
\ir ../../sql/paperworld_luna_resolution_v1.sql
