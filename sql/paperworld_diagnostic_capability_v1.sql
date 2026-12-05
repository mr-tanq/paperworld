-- Shared Autonomy A1.4: diagnostic report retrieval versus workflow trigger, enforced at the execution boundary.
-- Owner-applied, reviewed, never automatic. Re-runnable. Requires sql/paperworld_luna_execution_v1.sql and
-- sql/paperworld_execution_authority_v2.sql. Inert until paperworld-luna-health receives a missionId (the server sends
-- one only with PAPERWORLD_A1_CONTRACTS=on).
--
-- The registry keeps the two apart (A1.2): diagnostics.<kind>.read_report retrieves an EXISTING report and starts
-- nothing; diagnostics.<kind>.run starts a NEW run of the reviewed workflow. A contract investigation names its own
-- mission, and the database answers from that mission's stored, attested contract only:
--   'run'   the contract grants read_report and run for this kind: reading, and a new run, are allowed;
--   'read'  the contract grants read_report only: an existing report may be read, a new run is NEVER started;
--   'none'  anything else (another owner, another kind, no attestation, a finished mission, a mission without a
--           contract, a widened or replaced contract, any missing or NULL field): nothing. Fails closed on NULL.
-- paperworld_luna_diagnostic_claim_v2 is the only claim that precedes a workflow dispatch for a contract mission: it
-- refuses ('not_permitted') unless the answer is 'run', then claims exactly like v1.
-- ROLLBACK: drop the two functions (nothing else depends on them; v1 claims are unchanged).
create or replace function public.paperworld_luna_diagnostic_permission_v1(p_owner uuid,p_mission uuid,p_kind text)
returns text language plpgsql stable security definer set search_path='' as $$
declare m record; caps jsonb;
begin
 if p_owner is null or p_mission is null or p_kind is null or p_kind not in ('data_health','app_inspection') then
  return 'none';
 end if;
 select id,owner_id,thread_id,project_id,goal,status,engine,policy,report into m
  from public.paperworld_autonomous_missions_v5 where id=p_mission and owner_id=p_owner;
 if not found then return 'none'; end if;
 caps:=m.policy->'contract'->'capabilities';
 -- Fails closed: a missing field, a JSON null or any condition that evaluates to NULL answers 'none'.
 if coalesce(m.project_id is distinct from 'listening' or m.engine is not null or m.status is distinct from 'verifying'
  or m.policy->>'executionMode' is distinct from 'read_only' or not (m.policy ? 'contract')
  or m.policy->'contract'->>'mode' is distinct from 'read_only' or m.policy->'contract'->'writes' is distinct from 'false'::jsonb
  or m.report->>'kind' is distinct from 'diagnostics' or jsonb_typeof(m.report->'kinds') is distinct from 'array'
  or not (m.report->'kinds' ? p_kind)
  or jsonb_typeof(caps) is distinct from 'array' or not (caps ? ('diagnostics.'||p_kind||'.read_report'))
  or not public.paperworld_contract_attested_v2(m.id,m.owner_id,m.thread_id,m.project_id,m.goal,m.policy->'contract'),true) then
  return 'none';
 end if;
 return case when caps ? ('diagnostics.'||p_kind||'.run') then 'run' else 'read' end;
end $$;
revoke all on function public.paperworld_luna_diagnostic_permission_v1(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.paperworld_luna_diagnostic_permission_v1(uuid,uuid,text) to service_role;

create or replace function public.paperworld_luna_diagnostic_claim_v2(p_owner uuid,p_kind text,p_mission uuid)
returns text language plpgsql security definer set search_path='' as $$
begin
 if public.paperworld_luna_diagnostic_permission_v1(p_owner,p_mission,p_kind) is distinct from 'run' then return 'not_permitted'; end if;
 return public.paperworld_luna_diagnostic_claim_v1(p_owner,p_kind);
end $$;
revoke all on function public.paperworld_luna_diagnostic_claim_v2(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.paperworld_luna_diagnostic_claim_v2(uuid,text,uuid) to service_role;
