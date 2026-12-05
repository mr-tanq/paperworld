-- Synthetic PostgreSQL test for Shared Autonomy A1.5 (retry and redo authority inheritance).
-- Builds the A1.4 stack (V5 Task Engine, A0, registry, v2 guard, proposals, diagnostic boundary) and adds the L8
-- finding-task guard, so the triggers on paperworld_autonomous_missions_v5 are exactly the production set (checked
-- below). Then tests/integration/retry-redo-postgres.cjs runs the REAL retry writer (paperworld-task-dispatch
-- queueRetry), the REAL owner redo (Render mission API) and adversarial direct writes against it.
-- NEVER run against a real Supabase project. Synthetic ids and text only.
\ir paperworld-a1-4-director-integration.sql
-- L8 Finding to Developer Task: the second Luna guard installed in production on the missions and steps tables.
\ir ../../sql/paperworld_luna_finding_tasks_v1.sql

-- ── Production parity: the same five triggers on the missions table as in production (checked read-only, 2026-12-05)
DO $$ BEGIN
 ASSERT (SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger
  WHERE tgrelid='public.paperworld_autonomous_missions_v5'::regclass AND NOT tgisinternal)=
  array['paperworld_execution_authority_v1','paperworld_execution_authority_v2','paperworld_execution_authority_v2_inherit',
   'paperworld_luna_block_read_only_task_v1','paperworld_luna_task_guard_missions_v1','paperworld_owner_confirmation_v1'],
  'the production triggers, plus the A1.4 confirmation trigger';
END $$;

\echo 'A1.5 retry and redo: SQL setup ready'
