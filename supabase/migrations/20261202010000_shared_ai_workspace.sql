begin;

create table public.ai_runtime_config (
  singleton boolean primary key default true check (singleton),
  provider text check (provider in ('openai','openrouter','anthropic','cloudflare')),
  model text check (length(model) between 1 and 160 and model ~ '^[A-Za-z0-9_@./:-]+$'),
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  check ((provider is null) = (model is null))
);
insert into public.ai_runtime_config(singleton) values(true);
alter table public.ai_runtime_config enable row level security;
create policy "Staff read shared AI model" on public.ai_runtime_config
  for select to authenticated using(public.has_staff_permission('staff_access'));
create policy "Founder configures shared AI model" on public.ai_runtime_config
  for update to authenticated
  using(public.staff_has_portal_access() and exists(select 1 from public.profiles where id=auth.uid() and role='owner'))
  with check(public.staff_has_portal_access() and exists(select 1 from public.profiles where id=auth.uid() and role='owner'));
grant select, update on public.ai_runtime_config to authenticated;
grant all on public.ai_runtime_config to service_role;

create function public.gb_ai_workspace_append(
  p_conversation uuid, p_expected bigint, p_question text, p_answer text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  conversation uuid := p_conversation;
  last_id bigint;
begin
  if auth.uid() is null or not public.staff_has_portal_access() or
     not exists(select 1 from public.profiles where id=auth.uid() and role='owner') then
    raise exception 'Founder access required';
  end if;
  if length(btrim(p_question)) not between 1 and 2000 or
     length(btrim(p_answer)) not between 1 and 8000 or
     p_question is null or p_answer is null then
    raise exception 'Invalid conversation turn';
  end if;
  if conversation is null then
    if p_expected is distinct from 0 then raise exception 'Invalid new conversation revision'; end if;
    insert into public.ai_conversations(user_id,source,channel_id,title)
    values(auth.uid(),'web','founder-workspace',left(p_question,80)) returning id into conversation;
  else
    perform 1 from public.ai_conversations where id=conversation and user_id=auth.uid() and expires_at>now() for update;
    if not found then raise exception 'Conversation unavailable'; end if;
  end if;
  select coalesce(max(id),0) into last_id from public.ai_messages where conversation_id=conversation;
  if last_id is distinct from p_expected then raise exception 'Conversation changed; retry with current history'; end if;
  insert into public.ai_messages(conversation_id,role,content) values
    (conversation,'user',p_question),(conversation,'assistant',p_answer);
  select max(id) into last_id from public.ai_messages where conversation_id=conversation;
  return jsonb_build_object('conversationId',conversation,'lastMessageId',last_id);
end;
$$;
revoke all on function public.gb_ai_workspace_append(uuid,bigint,text,text) from public,anon;
grant execute on function public.gb_ai_workspace_append(uuid,bigint,text,text) to authenticated;

notify pgrst,'reload schema';
commit;
