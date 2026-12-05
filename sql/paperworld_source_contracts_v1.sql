-- Shared Autonomy A1.7: every automatic or owner-visible source of mission rows writes its OWN v2 contract.
-- Apply AFTER sql/paperworld_execution_authority_v2.sql (re-applied with its A1.7 luna_finding rule),
-- sql/paperworld_luna_finding_tasks_v1.sql, sql/paperworld_initiatives_v1.sql and sql/paperworld_routine_contracts_v1.sql.
-- Additive and re-runnable. No schedules, no network, no table change, no controller or flag change.
--
--  1. paperworld_v1_finding_contract: the builder of a Luna finding task's contract. It takes ids only (never the
--     finding's text): basis luna_finding, ref {findingId}, mode conversation, writes:false, no capabilities,
--     merge never, deploy never, spend 0. Structure-checked by the v2 validator, otherwise NULL (the writer refuses).
--  2. paperworld_luna_create_finding_task_v1: the same owner-confirmed writer, byte for byte, plus that contract in
--     the mission policy. The task stays planned and is never executable: the Luna task guard and the v2 guard's
--     luna_finding rule refuse queueing, retries, redo, steps and the Copilot pilot, with or without an attestation.
--  3. paperworld_initiative_standing_v1: the transactional boundary of a CI initiative (policy.initiative=true). Every
--     transition into executable work (planned, queued) of an initiative row or of its retry re-reads the owner's
--     switch (controller.initiatives_paused, engine v1, dispatch on) in the same transaction; queueing locks the
--     controller row, so pausing initiatives and queueing serialise. In-flight missions are unchanged. The initiative
--     lineage fields of policy never change after INSERT (contract rows are also covered by the v2 guard).
-- The CI watcher (paperworld-watch) writes basis ci_initiative itself and attests before planning; owner drafts
-- (mission API) carry basis owner_draft, which the attestations table never accepts, so they are never executable.
--
-- ROLLBACK (owner-run): sql/paperworld_source_contracts_v1_rollback.sql
begin;

create or replace function public.paperworld_v1_finding_contract(p_owner uuid,p_finding uuid,p_mission uuid,
 p_max_files integer default 6)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare d public.paperworld_directors_v1%rowtype;
declare registry integer;
declare c jsonb;
begin
 if p_owner is null or p_finding is null or p_mission is null or p_max_files is null or p_max_files<1 then return null; end if;
 select * into d from public.paperworld_directors_v1
  where id='listening-director' and project_id='listening' and repository is not null;
 if not found then return null; end if;
 select version into registry from public.paperworld_capability_registry_meta_v1 where singleton;
 if registry is null then return null; end if;
 c:=jsonb_build_object('v',2,'registry',registry,'director',d.id,'project',d.project_id,'repository',d.repository,
  'mode','conversation','writes',false,'capabilities','[]'::jsonb,
  'subject',jsonb_build_object('owner',p_owner::text,'mission',p_mission::text),
  'provenance',jsonb_build_object('basis','luna_finding','ref',jsonb_build_object('findingId',p_finding::text)),
  'protectedPaths','[]'::jsonb,
  'boundaries',jsonb_build_object('maxFiles',least(p_max_files,d.max_files),'merge','never','deploy','never',
   'additionalSpendUsd',0));
 if public.paperworld_execution_contract_structure_v2(c,p_owner,'listening') is not null then return null; end if;
 return c;
end $$;
revoke all on function public.paperworld_v1_finding_contract(uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.paperworld_v1_finding_contract(uuid,uuid,uuid,integer) to service_role;

create or replace function public.paperworld_luna_create_finding_task_v1(p_finding uuid,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare f public.paperworld_luna_findings_v1; v_owner uuid:=auth.uid(); v_spec jsonb; v_digest text;
 v_refusal text; v_thread uuid; v_mission uuid:=pg_catalog.gen_random_uuid(); t record; v_contract jsonb;
begin
 if v_owner is null then raise exception 'luna_not_signed_in' using errcode='42501'; end if;
 if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'luna_task_digest_invalid' using errcode='22023'; end if;
 -- the row lock serialises every create for this finding: one active task, even under races
 select * into f from public.paperworld_luna_findings_v1 x where x.id=p_finding and x.owner_id=v_owner for update;
 if not found then raise exception 'luna_finding_not_found' using errcode='42501'; end if;
 select l.mission_id,m.status into t from public.paperworld_luna_finding_tasks_v1 l
  join public.paperworld_autonomous_missions_v5 m on m.id=l.mission_id and m.owner_id=l.owner_id
  where l.owner_id=v_owner and l.finding_id=f.id and m.status not in ('completed','failed','cancelled')
  order by l.id desc limit 1;
 if t.mission_id is not null then
  return pg_catalog.jsonb_build_object('state','task_exists','missionId',t.mission_id,'status',t.status);
 end if;
 v_refusal:=public.paperworld_luna_finding_task_refusal_v1(f);
 if v_refusal is not null then raise exception 'luna_task_refused:%',v_refusal using errcode='22023'; end if;
 select th.id into v_thread from public.paperworld_agent_threads th
  where th.owner_id=v_owner and th.agent_id='listening-director' order by th.created_at,th.id limit 1;
 if v_thread is null then raise exception 'luna_task_refused:no_director_thread' using errcode='22023'; end if;
 v_spec:=public.paperworld_luna_finding_task_spec_v1(f);
 v_digest:=public.paperworld_luna_finding_task_digest_v1(f,v_spec);
 if v_digest<>p_digest then raise exception 'luna_task_preview_stale' using errcode='40001'; end if;
 -- A1.7: the task's own non-executable v2 contract (basis luna_finding, writes:false), bound to this finding and row
 v_contract:=public.paperworld_v1_finding_contract(v_owner,f.id,v_mission);
 if v_contract is null then raise exception 'luna_task_refused:contract' using errcode='22023'; end if;
 insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 values(v_mission,v_owner,v_thread,'listening',v_spec->>'title','draft',
  pg_catalog.jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,'additionalSpendUsd',0,
   'noAutoMerge',true,'noAutoDeploy',true,'noAutoAssign',true,'source','luna_finding',
   'taskMode',public.paperworld_luna_finding_task_mode_v1(f),
   'findingId',f.id,'fingerprint',f.fingerprint,'specDigest',v_digest,'inspectionId',f.last_inspection_id,
   'contract',v_contract));
 -- the V5 engine's own validator; planned is the end of the road here
 if not public.paperworld_v5_plan_task(v_mission,v_spec) then raise exception 'luna_task_plan_refused' using errcode='22023'; end if;
 insert into public.paperworld_luna_finding_tasks_v1(owner_id,finding_id,mission_id,fingerprint,spec_digest,inspection_id)
 values(v_owner,f.id,v_mission,f.fingerprint,v_digest,f.last_inspection_id);
 return pg_catalog.jsonb_build_object('state','planned','missionId',v_mission,'digest',v_digest);
end $$;
revoke all on function public.paperworld_luna_create_finding_task_v1(uuid,text) from public,anon;
grant execute on function public.paperworld_luna_create_finding_task_v1(uuid,text) to authenticated;

create or replace function public.paperworld_initiative_standing_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare p jsonb:=case when tg_op='UPDATE' then old.policy else new.policy end;
declare ctrl jsonb;
begin
 if tg_op='UPDATE' and (old.policy->'initiative'='true'::jsonb or new.policy->'initiative'='true'::jsonb) and
    (new.policy->'initiative',new.policy->'initiativeKey',new.policy->'initiativeWorkflow',new.policy->'initiativeRun',
     new.policy->'retryOf',new.policy->'redoOf')
    is distinct from
    (old.policy->'initiative',old.policy->'initiativeKey',old.policy->'initiativeWorkflow',old.policy->'initiativeRun',
     old.policy->'retryOf',old.policy->'redoOf')
 then raise exception 'initiative_lineage_immutable' using errcode='23514'; end if;
 if (p->'initiative'='true'::jsonb) is not true then return new; end if;
 if new.status not in ('planned','queued') then return new; end if;
 -- in-flight transitions (queued, running, stopped) and same-status updates are not execution boundaries
 if tg_op='UPDATE' and (old.status not in ('draft','planned') or old.status=new.status) then return new; end if;
 -- read as jsonb: a controller without the initiatives column (initiatives never installed) reads as paused
 if new.status='queued' then
  select to_jsonb(x) into ctrl from public.paperworld_autonomous_controller_v5 x where singleton for update;
 else
  select to_jsonb(x) into ctrl from public.paperworld_autonomous_controller_v5 x where singleton;
 end if;
 if (ctrl ? 'initiatives_paused' and ctrl->'initiatives_paused'='false'::jsonb and ctrl->>'engine'='v1'
  and ctrl->'dispatch_enabled'='true'::jsonb and new.engine is not distinct from 'v1') is not true then
  raise exception 'initiative_standing_revoked' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function public.paperworld_initiative_standing_v1() from public,anon,authenticated,service_role;
drop trigger if exists paperworld_initiative_standing_v1 on public.paperworld_autonomous_missions_v5;
create trigger paperworld_initiative_standing_v1
 before insert or update on public.paperworld_autonomous_missions_v5
 for each row execute function public.paperworld_initiative_standing_v1();

commit;
