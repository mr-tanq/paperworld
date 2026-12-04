-- Apply after SQL v10. Extends only Luna investigation-review message links.
begin;
create or replace function public.paperworld_skill_run_link_guard()
returns trigger language plpgsql security definer set search_path=public as $$
declare m record;expected_kind text;expected_agent text;
begin
 -- An existing link never changes (a deleted message clears it via ON DELETE SET NULL).
 if tg_op='UPDATE' and old.result_message_id is not null and new.result_message_id is distinct from old.result_message_id
  and new.result_message_id is not null then raise exception 'skill_run_link_immutable'; end if;
 -- The linked message was deleted (ON DELETE SET NULL): say so, never "linked".
 if tg_op='UPDATE' and new.result_message_id is null and old.result_message_id is not null then
  new.result_link_status:='message_deleted'; return new; end if;
 if new.result_message_id is null or (tg_op='UPDATE' and new.result_message_id is not distinct from old.result_message_id) then return new; end if;
 expected_kind:=case new.surface when 'chat' then 'director_reply' when 'delegation' then 'delegated_report'
  when 'thursday-song' then 'thursday_song' end;
 -- L18 delivers Luna's own review verbatim, in her thread or through Matt.
 if new.surface='investigation' and new.turn_kind='investigation_review'
  and new.result_author='director' and new.director_id='listening-director'
  and new.result_kind in ('director_reply','delegated_report') then
  expected_kind:=new.result_kind;
 end if;
 if expected_kind is null or new.result_kind is distinct from expected_kind then raise exception 'skill_run_link_kind'; end if;
 expected_agent:=case when new.result_kind='delegated_report' then 'matt' else new.director_id end;
 select msg.owner_id,msg.role,msg.created_at,t.owner_id as thread_owner,t.agent_id into m
  from public.paperworld_agent_messages msg join public.paperworld_agent_threads t on t.id=msg.thread_id
  where msg.id=new.result_message_id;
 if not found then raise exception 'skill_run_link_message_missing'; end if;
 if m.owner_id<>new.owner_id or m.thread_owner<>new.owner_id then raise exception 'skill_run_link_owner'; end if;
 if m.agent_id<>expected_agent then raise exception 'skill_run_link_scope'; end if;
 if m.role<>'agent' then raise exception 'skill_run_link_role'; end if;
 if m.created_at<new.started_at then raise exception 'skill_run_link_older_message'; end if;
 new.result_link_status:='linked';
 return new;
end $$;
revoke all on function public.paperworld_skill_run_link_guard() from public,anon,authenticated;
commit;
