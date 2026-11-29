-- PAPERWORLD — Skills Engine V1 Outcome Ledger, migration v2 (2026-11-29). Safe to re-run.
-- ADDITIVE ONLY, on top of the installed v1 (sql/paperworld_skill_ledger_v1.sql):
-- no column, row or policy is dropped; existing rows keep their values (the new
-- columns are NULL for them and the summary treats them exactly as before).
--  - request_key_sha256: groups the real executions (runs) of one request. A
--    retry that really calls the model again is a NEW run with its own prompt
--    fingerprint and usage; duplicate SDK events stay collapsed inside a run.
--  - usage_status: whether the usage rows were recorded, separately from the
--    task's technical_status (a failed usage write never hides the result).
--  - sdk_reported_calls / sdk_reported_nano_aiu / usage_reconciliation: the
--    SDK's own session totals, to show lost or extra events instead of hiding them.
--  - summary: effective_status = 'stale' for a run still 'started' after 30 min;
--    usage totals are NULL (unknown) when the usage write failed or is pending.
-- The server code works before and after this migration (it falls back to the
-- v1 columns), so it can run before or after the deploy.
-- ROLLBACK (keeps all rows): re-run sql/paperworld_skill_ledger_v1.sql's view section is NOT
--   enough because of the appended columns; instead:
--   drop view public.paperworld_skill_runs_summary_v1; then re-run sql/paperworld_skill_ledger_v1.sql;
--   alter table public.paperworld_skill_runs_v1 drop column if exists request_key_sha256,
--    drop column if exists usage_status, drop column if exists sdk_reported_calls,
--    drop column if exists sdk_reported_nano_aiu, drop column if exists usage_reconciliation;
begin;
alter table public.paperworld_skill_runs_v1
 add column if not exists request_key_sha256 text check (request_key_sha256 ~ '^[0-9a-f]{64}$'),
 add column if not exists usage_status text check (usage_status in ('pending','recorded','none','write_failed')),
 add column if not exists sdk_reported_calls integer check (sdk_reported_calls>=0),
 add column if not exists sdk_reported_nano_aiu bigint check (sdk_reported_nano_aiu>=0),
 add column if not exists usage_reconciliation text check (usage_reconciliation in ('match','mismatch','unavailable'));
create index if not exists paperworld_skill_runs_request on public.paperworld_skill_runs_v1(owner_id,request_key_sha256);
-- Same columns, same order as v1, then the new ones appended (CREATE OR REPLACE rule).
create or replace view public.paperworld_skill_runs_summary_v1 with (security_invoker=true) as
select r.run_id,r.owner_id,r.director_id,r.surface,r.engine,r.skills,r.fallbacks,r.denied,r.requested_model,
 r.technical_status,r.error_code,r.verified_result,r.verified_reason,r.owner_acceptance,r.started_at,r.finished_at,
 case when r.usage_status in ('pending','write_failed') then null else nullif(count(u.usage_id),0)::integer end as model_calls,
 case when r.usage_status in ('pending','write_failed') or count(u.usage_id)=0 or count(u.input_tokens)<count(u.usage_id) then null else sum(u.input_tokens) end as input_tokens,
 case when r.usage_status in ('pending','write_failed') or count(u.usage_id)=0 or count(u.output_tokens)<count(u.usage_id) then null else sum(u.output_tokens) end as output_tokens,
 case when r.usage_status in ('pending','write_failed') or count(u.usage_id)=0 then 'unavailable'
  when count(u.nano_aiu)=count(u.usage_id) then 'complete'
  when count(u.nano_aiu)=0 then 'unavailable' else 'partial' end as ai_credits_status,
 case when r.usage_status in ('pending','write_failed') or count(u.nano_aiu)=0 then null else sum(u.nano_aiu) end as nano_aiu,
 array_remove(array_agg(distinct u.model),null) as models,
 r.request_key_sha256,r.usage_status,r.usage_reconciliation,r.sdk_reported_calls,r.sdk_reported_nano_aiu,
 case when r.technical_status='started' and r.started_at<now()-interval '30 minutes' then 'stale' else r.technical_status end as effective_status
from public.paperworld_skill_runs_v1 r
left join public.paperworld_skill_run_usage_v1 u on u.run_id=r.run_id
group by r.run_id;
revoke all on public.paperworld_skill_runs_summary_v1 from public,anon;
grant select on public.paperworld_skill_runs_summary_v1 to authenticated,service_role;
commit;
