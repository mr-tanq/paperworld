-- Luna 2.0, L6.1 — ACTIVATION ONLY. DO NOT APPLY as part of the L6.1 review/merge.
-- Apply ONLY after the owner's separate approval, and only after:
--   1. sql/paperworld_luna_health_v1.sql is re-applied (accepts + records the 'schedule' event) and
--      sql/paperworld_luna_pipeline_v1.sql is applied;
--   2. paperworld-luna-health is redeployed WITH verify_jwt=false (it authenticates every request itself:
--      owner JWT via /auth/v1/user for manual, trigger secret for scheduled); env PAPERWORLD_LUNA_INGEST_CRON_OFF unset;
--   3. the GitHub repository variable LUNA_SCHEDULED_REPORTS is set to 'on' (otherwise the scheduled
--      L2/L3 jobs are skipped and every attempt reports 'skipped');
--   4. the owner calls rpc paperworld_luna_pipeline_control_v1('enable') signed in as themselves.
-- L6 monitoring stays OFF: it has its own approvals (approve_dry_run, approve_live).
-- Cost: at most 10 database-only wake-ups and at most 6 Edge invocations a day; no AI, no paid service.
-- Independent off switches (any one is enough):
--   GitHub variable LUNA_SCHEDULED_REPORTS != 'on'   -> no scheduled L2/L3 job runs
--   env PAPERWORLD_LUNA_INGEST_CRON_OFF=1             -> the Edge Function refuses scheduled ingestion
--   rpc control('kill') or ('disable')                -> the wake-up makes no call at all
--   select cron.unschedule('paperworld-luna-pipeline'); -> nothing wakes up
begin;
do $$
begin
 if exists(select 1 from cron.job where jobname='paperworld-luna-pipeline')
 then perform cron.unschedule('paperworld-luna-pipeline'); end if;
 -- :07 and :37, 06:00–10:59 UTC (after L2 05:17 and L3 05:47). Most wake-ups make no HTTP call;
 -- the 10:07 and 10:37 ones only finalize days that can no longer finish.
 perform cron.schedule('paperworld-luna-pipeline','7,37 6-10 * * *','select public.paperworld_luna_pipeline_wakeup()');
end $$;
commit;
