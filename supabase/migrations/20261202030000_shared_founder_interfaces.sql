begin;

create function public.gb_ai_workspace_append_for_actor(
  p_actor uuid, p_conversation uuid, p_expected bigint, p_question text, p_answer text
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare conversation uuid := p_conversation; last_id bigint;
begin
  if p_actor is null or not exists(select 1 from public.profiles where id=p_actor and role='owner') then
    raise exception 'Founder identity required';
  end if;
  if p_question is null or p_answer is null or
    length(btrim(p_question)) not between 1 and 4000 or
    length(btrim(p_answer)) not between 1 and 8000 then
    raise exception 'Invalid conversation turn';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('gb-ai-founder:'||p_actor::text,0));
  if conversation is null then
    if p_expected is distinct from 0 then raise exception 'Invalid new conversation revision'; end if;
    select id into conversation from public.ai_conversations
      where user_id=p_actor and channel_id='founder-workspace' and expires_at>now()
      order by created_at desc limit 1 for update;
    if conversation is null then
      insert into public.ai_conversations(user_id,source,channel_id,title)
        values(p_actor,'web','founder-workspace',left(p_question,80)) returning id into conversation;
    end if;
  else
    perform 1 from public.ai_conversations
      where id=conversation and user_id=p_actor and expires_at>now() for update;
    if not found then raise exception 'Conversation unavailable'; end if;
  end if;
  select coalesce(max(id),0) into last_id from public.ai_messages where conversation_id=conversation;
  if last_id is distinct from p_expected then raise exception 'Conversation changed; retry with current history'; end if;
  insert into public.ai_messages(conversation_id,role,content)
    values(conversation,'user',p_question),(conversation,'assistant',p_answer);
  select max(id) into last_id from public.ai_messages where conversation_id=conversation;
  return jsonb_build_object('conversationId',conversation,'lastMessageId',last_id);
end;
$$;
revoke all on function public.gb_ai_workspace_append_for_actor(uuid,uuid,bigint,text,text)
  from public,anon,authenticated;
grant execute on function public.gb_ai_workspace_append_for_actor(uuid,uuid,bigint,text,text) to service_role;

create or replace function public.gb_ai_workspace_append(
  p_conversation uuid, p_expected bigint, p_question text, p_answer text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if auth.uid() is null or not public.staff_has_portal_access() then
    raise exception 'Founder access required';
  end if;
  return public.gb_ai_workspace_append_for_actor(auth.uid(),p_conversation,p_expected,p_question,p_answer);
end;
$$;
notify pgrst,'reload schema';
commit;
