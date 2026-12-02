begin;
do $$
declare
  founder uuid;
  other_user uuid;
  saved jsonb;
  conversation uuid;
  expected bigint;
  task uuid;
  run uuid;
  rejected boolean;
  canonical_count integer;
begin
  select id into founder from public.profiles where role='owner' limit 1;
  select id into other_user from public.profiles where id<>founder limit 1;
  if founder is null or other_user is null then raise exception 'Test requires existing Founder and non-Founder accounts'; end if;
  perform set_config('request.jwt.claim.sub',other_user::text,true);
  rejected:=false;
  begin perform public.gb_ai_workspace_append(null,0,'test','test');
  exception when others then rejected:=true; end;
  if not rejected then raise exception 'Non-Founder appended a conversation'; end if;
  perform set_config('request.jwt.claim.sub',founder::text,true);
  insert into public.ai_conversations(user_id,source,channel_id,title,created_at)
    values(founder,'web','founder-workspace','Rollback-only shared workspace',now()+interval '1 second');
  saved:=public.gb_ai_workspace_append(null,0,'Rollback-only acceptance question','Rollback-only acceptance answer');
  conversation:=(saved->>'conversationId')::uuid;
  expected:=(saved->>'lastMessageId')::bigint;
  if (select count(*) from public.ai_messages where conversation_id=conversation)<>2 then
    raise exception 'Conversation turn was not saved atomically';
  end if;
  select count(*) into canonical_count from public.ai_conversations where user_id=founder and channel_id='founder-workspace';
  rejected:=false;
  begin perform public.gb_ai_workspace_append(null,0,'Concurrent first turn','must not fork');
  exception when others then rejected:=true; end;
  if not rejected or (select count(*) from public.ai_conversations where user_id=founder and channel_id='founder-workspace')<>canonical_count then
    raise exception 'A stale first turn forked the shared workspace';
  end if;
  rejected:=false;
  begin perform public.gb_ai_workspace_append(conversation,0,'stale','must fail');
  exception when others then rejected:=true; end;
  if not rejected then raise exception 'Stale conversation revision accepted'; end if;
  perform public.gb_ai_workspace_append(conversation,expected,'Follow-up','Saved follow-up');
  update public.ai_conversations set user_id=other_user where id=conversation;
  rejected:=false;
  begin perform public.gb_ai_workspace_append(conversation,expected,'cross owner','must fail');
  exception when others then rejected:=true; end;
  if not rejected then raise exception 'Cross-owner conversation accepted'; end if;
  update public.ai_conversations set user_id=founder,expires_at=now()-interval '1 minute' where id=conversation;
  rejected:=false;
  begin perform public.gb_ai_workspace_append(conversation,expected,'expired','must fail');
  exception when others then rejected:=true; end;
  if not rejected then raise exception 'Expired conversation accepted'; end if;
  if has_function_privilege('authenticated','public.gb_ai_cloud_reference_tick()','execute') then
    raise exception 'Authenticated clients can directly run the cloud reference worker';
  end if;
  if has_function_privilege('authenticated','public.gb_ai_workspace_append_for_actor(uuid,uuid,bigint,text,text)','execute') or
     has_function_privilege('anon','public.gb_ai_workspace_append_for_actor(uuid,uuid,bigint,text,text)','execute') then
    raise exception 'Clients can impersonate another Founder through the shared interface RPC';
  end if;
  rejected:=false;
  begin perform public.gb_ai_workspace_append_for_actor(other_user,null,0,'non-Founder','must fail');
  exception when others then rejected:=true; end;
  if not rejected then raise exception 'Linked non-Founder appended to shared Founder history'; end if;
  insert into public.ai_scheduled_tasks(task_key,name,schedule,action)
    values('acceptance-'||gen_random_uuid(),'Rollback-only scheduler acceptance','daily','website_check') returning id into task;
  select run_id into run from public.gb_ai_scheduler_claim_due(50) where task_id=task;
  if run is null then raise exception 'Due task was not claimed'; end if;
  if exists(select 1 from public.gb_ai_scheduler_claim_due(50) where task_id=task) then
    raise exception 'Active task was claimed twice';
  end if;
  perform public.gb_ai_scheduler_complete(run,'done','{"verified":true}'::jsonb);
  rejected:=false;
  begin perform public.gb_ai_scheduler_complete(run,'failed',null,'must fail');
  exception when others then rejected:=true; end;
  if not rejected or (select status from public.ai_scheduled_runs where id=run)<>'done' then
    raise exception 'Terminal task was overwritten';
  end if;
  update public.ai_scheduled_tasks set next_run_at=now() where id=task;
  select run_id into run from public.gb_ai_scheduler_claim_due(50) where task_id=task;
  update public.ai_scheduled_runs set created_at=now()-interval '16 minutes' where id=run;
  rejected:=false;
  begin perform public.gb_ai_scheduler_complete(run,'done');
  exception when others then rejected:=true; end;
  if not rejected then raise exception 'Stale execution completed'; end if;
  perform public.gb_ai_scheduler_claim_due(50);
  if (select status from public.ai_scheduled_runs where id=run)<>'failed' then
    raise exception 'Expired execution was not recovered';
  end if;
  update public.ai_scheduled_tasks set next_run_at=now() where id=task;
  select run_id into run from public.gb_ai_scheduler_claim_due(50) where task_id=task;
  update public.ai_scheduled_tasks set status='cancelled' where id=task;
  perform public.gb_ai_scheduler_complete(run,'done');
  if (select status from public.ai_scheduled_runs where id=run)<>'cancelled' then
    raise exception 'Cancelled task was resurrected';
  end if;
end;
$$;
select 'PASS: Founder authorization, atomic history, revisions, isolation, expiry, scheduler claiming, terminal fencing, recovery and cancellation' as result;
rollback;
