-- Luna 2.0, L6 — ACTIVATION ONLY. DO NOT APPLY as part of the L6 review/merge.
-- Apply ONLY after the owner's separate approval to start the 7-day dry run, and only after:
--   1. the safety PR (no automatic Listening Mirror Developer missions in paperworld-watch) is merged
--      AND paperworld-watch is redeployed;
--   2. sql/paperworld_luna_monitor_v1.sql is applied and paperworld-luna-monitor is deployed with
--      env PAPERWORLD_LUNA_LEGACY_MISSIONS_OFF=1 (PAPERWORLD_OWNER_ID and the existing trigger secret
--      are reused; no new secret);
--   3. the owner calls rpc paperworld_luna_monitor_control_v1('approve_dry_run') signed in as themselves
--      (this starts a NEW activation epoch with a NEW baseline; nothing from an earlier activation is reused).
-- Live mode needs ANOTHER approval later (approve_live). SQL refuses it unless the 7 days passed AND,
-- for each report kind, >=3 NEW applied + digest-verified reports (generated after the dry-run approval,
-- on >=3 distinct days) were judged by dry-run runs. Re-reading the same old reports never qualifies.
-- IMPORTANT: this schedule only re-reads existing findings. The L2/L3 workflows and the ingestion stay
-- MANUAL; without new reports every run ends 'stale_reports' (>48 h) and judges nothing. Automatic
-- report generation + ingestion is a separate approval (docs/LUNA_L6_REPORT_AUTOMATION_DESIGN.md).
-- Live writes Matt CHAT messages (kind 'chat_notice'), not phone push notifications.
-- Cost: database reads only, every 2 hours (12 Edge invocations a day); no AI, no paid service.
-- Undo: select cron.unschedule('paperworld-luna-monitor'); and/or rpc control('kill').
begin;
create or replace function public.paperworld_luna_monitor_wakeup()
returns jsonb language plpgsql security definer set search_path=public as $$
declare secret text;rid bigint;
begin
 execute 'select decrypted_secret from vault.decrypted_secrets where name=$1 limit 1'
 into secret using 'paperworld_v5_dispatch_trigger';
 if secret is null or length(secret)<32 then return '{"state":"secret_missing"}'::jsonb; end if;
 execute 'select net.http_post(url:=$1,headers:=$2,body:=$3,timeout_milliseconds:=12000)'
 into rid using 'https://jrevhzvrgenucuozjowm.supabase.co/functions/v1/paperworld-luna-monitor',
  jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||secret),
  '{"source":"cron"}'::jsonb;
 return jsonb_build_object('state','submitted','requestId',rid);
exception when others then
 return '{"state":"wakeup_failed"}'::jsonb;
end $$;
revoke all on function public.paperworld_luna_monitor_wakeup() from public,anon,authenticated;
grant execute on function public.paperworld_luna_monitor_wakeup() to service_role;
do $$
begin
 if exists(select 1 from cron.job where jobname='paperworld-luna-monitor')
 then perform cron.unschedule('paperworld-luna-monitor'); end if;
 -- Every 2 hours at :23 UTC; quiet hours and the daily cap are enforced by the function and SQL.
 perform cron.schedule('paperworld-luna-monitor','23 */2 * * *','select public.paperworld_luna_monitor_wakeup()');
end $$;
commit;
