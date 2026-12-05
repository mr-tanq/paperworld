-- Shared Autonomy A1.7 ROLLBACK (owner-run). Restores the pre-A1.7 Luna finding writer byte for byte (from
-- sql/paperworld_luna_finding_tasks_v1.sql), removes the finding contract builder and the initiative standing trigger.
-- It never changes the controller, a switch or a mission row. Rows that already carry an A1.7 contract stay guarded:
-- the v2 guard (with its luna_finding rule) and the Luna task guard are left in place.
-- The functions go back to the pre-A1.7 paperworld-watch, paperworld-task-dispatch and Render release (redeploy those
-- from the commit before A1.7) only after this file: the old watcher writes no contract, which the guards accept.
begin;
create or replace function public.paperworld_luna_create_finding_task_v1(p_finding uuid,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare f public.paperworld_luna_findings_v1; v_owner uuid:=auth.uid(); v_spec jsonb; v_digest text;
 v_refusal text; v_thread uuid; v_mission uuid:=pg_catalog.gen_random_uuid(); t record;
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
 insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy)
 values(v_mission,v_owner,v_thread,'listening',v_spec->>'title','draft',
  pg_catalog.jsonb_build_object('executionMode','draft_review_only','maxAiCalls',0,'additionalSpendUsd',0,
   'noAutoMerge',true,'noAutoDeploy',true,'noAutoAssign',true,'source','luna_finding',
   'taskMode',public.paperworld_luna_finding_task_mode_v1(f),
   'findingId',f.id,'fingerprint',f.fingerprint,'specDigest',v_digest,'inspectionId',f.last_inspection_id));
 -- the V5 engine's own validator; planned is the end of the road here
 if not public.paperworld_v5_plan_task(v_mission,v_spec) then raise exception 'luna_task_plan_refused' using errcode='22023'; end if;
 insert into public.paperworld_luna_finding_tasks_v1(owner_id,finding_id,mission_id,fingerprint,spec_digest,inspection_id)
 values(v_owner,f.id,v_mission,f.fingerprint,v_digest,f.last_inspection_id);
 return pg_catalog.jsonb_build_object('state','planned','missionId',v_mission,'digest',v_digest);
end $$;
revoke all on function public.paperworld_luna_create_finding_task_v1(uuid,text) from public,anon;
grant execute on function public.paperworld_luna_create_finding_task_v1(uuid,text) to authenticated;

drop trigger if exists paperworld_initiative_standing_v1 on public.paperworld_autonomous_missions_v5;
drop function if exists public.paperworld_initiative_standing_v1();
drop function if exists public.paperworld_v1_finding_contract(uuid,uuid,uuid,integer);
commit;
