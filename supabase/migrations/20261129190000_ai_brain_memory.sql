-- GameBattles AI Brain: persistent memory system.
-- Step 1: tables, RLS, RPCs, cron. No application code changes.
-- Safe to apply via Supabase SQL editor or Management API. Rollback: drop tables + cron job.

-- Enable pgvector for semantic search (available but not yet installed).
create extension if not exists vector;

-- ============================================================
-- TABLES
-- ============================================================

-- Permanent knowledge base (versioned, never hard-deleted).
create table public.ai_knowledge (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  title text not null,
  content text not null,
  source text,
  embedding vector(768),
  content_tsv tsvector generated always as (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(content,''))) stored,
  is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.ai_knowledge is 'Permanent AI knowledge base. Versioned; retire with is_active=false, never delete.';

-- Project history and decisions.
create table public.ai_project_decisions (
  id uuid primary key default gen_random_uuid(),
  area text not null,
  decision text not null,
  rationale text,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz not null default now(),
  supersedes uuid references public.ai_project_decisions(id) on delete set null,
  is_active boolean not null default true
);
comment on table public.ai_project_decisions is 'Project history and architectural decisions. Supersede, never delete.';

-- Conversation sessions (30-day TTL).
create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  source text not null check (source in ('web','discord')),
  channel_id text,
  title text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);
comment on table public.ai_conversations is 'AI chat sessions. Auto-expire after 30 days.';

-- Individual messages within a conversation.
create table public.ai_messages (
  id bigserial primary key,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('system','user','assistant','tool')),
  content text not null,
  tokens integer,
  created_at timestamptz not null default now()
);
comment on table public.ai_messages is 'Messages within an AI conversation.';

-- Audit log for every AI action (staff-readable).
create table public.ai_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  source text not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table public.ai_audit_log is 'AI audit log. Every call, memory write, and tool proposal.';

-- Tool approval queue (AI proposes, staff approves).
create table public.ai_tool_requests (
  id uuid primary key default gen_random_uuid(),
  requested_by_ai boolean not null default true,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  tool_name text not null,
  arguments jsonb not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','executed')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  decision_reason text
);
comment on table public.ai_tool_requests is 'AI-proposed actions awaiting human approval. Mirrors staff_site_change_requests.';

-- ============================================================
-- INDEXES
-- ============================================================

create index ai_knowledge_hnsw on public.ai_knowledge using hnsw (embedding vector_cosine_ops);
create index ai_knowledge_tsv on public.ai_knowledge using gin (content_tsv);
create index ai_knowledge_active on public.ai_knowledge (is_active, category);
create index ai_conversations_user on public.ai_conversations (user_id, created_at desc);
create index ai_conversations_expires on public.ai_conversations (expires_at);
create index ai_messages_conversation on public.ai_messages (conversation_id, id);
create index ai_audit_log_created on public.ai_audit_log (created_at desc);
create index ai_audit_log_actor on public.ai_audit_log (actor_id, created_at desc);
create index ai_tool_requests_status on public.ai_tool_requests (status, requested_at desc);

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================

alter table public.ai_knowledge enable row level security;
alter table public.ai_project_decisions enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_audit_log enable row level security;
alter table public.ai_tool_requests enable row level security;

-- ai_knowledge: staff with staff_access can read active + inactive; no public write.
create policy "Staff read AI knowledge" on public.ai_knowledge
  for select using (has_staff_permission('staff_access'));
create policy "Staff manage AI knowledge" on public.ai_knowledge
  for all using (has_staff_permission('staff_access'))
  with check (has_staff_permission('staff_access'));

-- ai_project_decisions: staff read; staff manage.
create policy "Staff read AI decisions" on public.ai_project_decisions
  for select using (has_staff_permission('staff_access'));
create policy "Staff manage AI decisions" on public.ai_project_decisions
  for all using (has_staff_permission('staff_access'))
  with check (has_staff_permission('staff_access'));

-- ai_conversations: users see and manage their own; staff see all.
create policy "Users read own conversations" on public.ai_conversations
  for select using (auth.uid() = user_id);
create policy "Users create own conversations" on public.ai_conversations
  for insert with check (auth.uid() = user_id and source = 'web');
create policy "Users delete own conversations" on public.ai_conversations
  for delete using (auth.uid() = user_id);
create policy "Staff read all conversations" on public.ai_conversations
  for select using (has_staff_permission('staff_access'));

-- ai_messages: users read/write messages in their own conversations; staff read all.
create policy "Users read own messages" on public.ai_messages
  for select using (exists (
    select 1 from public.ai_conversations c
    where c.id = conversation_id and c.user_id = auth.uid()
  ));
create policy "Users insert own messages" on public.ai_messages
  for insert with check (
    role = 'user'
    and exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id and c.user_id = auth.uid()
    )
  );
create policy "Staff read all messages" on public.ai_messages
  for select using (has_staff_permission('staff_access'));

-- ai_audit_log: staff read only (same as staff_audit_log). No public access.
create policy "Staff read AI audit log" on public.ai_audit_log
  for select using (has_staff_permission('staff_access'));

-- Explicit grants so RLS policies apply (Supabase default privileges may not cover new tables).
grant select on public.ai_knowledge, public.ai_project_decisions, public.ai_audit_log to authenticated;
grant select on public.ai_conversations, public.ai_messages to authenticated;
grant select, update on public.ai_tool_requests to authenticated;
grant insert, delete on public.ai_conversations to authenticated;
grant insert on public.ai_messages to authenticated;
grant insert, update, delete on public.ai_knowledge, public.ai_project_decisions to authenticated;

-- ai_tool_requests: staff read + decide; no public access.
-- Advisory: Step 2 approval RPC must enforce reviewed_by <> requester (no self-approval).
create policy "Staff read AI tool requests" on public.ai_tool_requests
  for select using (has_staff_permission('staff_access'));
create policy "Staff decide AI tool requests" on public.ai_tool_requests
  for update using (has_staff_permission('staff_access'))
  with check (has_staff_permission('staff_access'));

-- ============================================================
-- RPCs (SECURITY DEFINER, anon excluded)
-- ============================================================

-- Insert knowledge (staff only).
create function public.gb_ai_remember(
  p_category text,
  p_title text,
  p_content text,
  p_source text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if not has_staff_permission('staff_access') then
    raise exception 'Staff access required.';
  end if;
  insert into public.ai_knowledge (category, title, content, source, created_by)
  values (p_category, p_title, p_content, p_source, auth.uid())
  returning id into v_id;
  perform public.gb_ai_log(auth.uid(), 'web', 'memory_write', jsonb_build_object('knowledge_id', v_id, 'category', p_category));
  return v_id;
end;
$$;
revoke all on function public.gb_ai_remember(text, text, text, text) from public, anon;
grant execute on function public.gb_ai_remember(text, text, text, text) to authenticated;

-- Hybrid recall: tsvector keyword search over active knowledge only.
-- pgvector branch deferred to Step 2 (when embeddings are populated via lib/aiEmbed.ts).
create function public.gb_ai_recall(
  p_query text,
  p_limit integer default 8
)
returns table (id uuid, category text, title text, content text, score double precision)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not has_staff_permission('staff_access') then
    raise exception 'Staff access required.';
  end if;
  return query
  select k.id, k.category, k.title, k.content,
    ts_rank(k.content_tsv, plainto_tsquery('english', p_query))::double precision as score
  from public.ai_knowledge k
  where k.is_active
    and k.content_tsv @@ plainto_tsquery('english', p_query)
  order by score desc
  limit greatest(1, least(coalesce(p_limit, 8), 50));
end;
$$;
revoke all on function public.gb_ai_recall(text, integer) from public, anon;
grant execute on function public.gb_ai_recall(text, integer) to authenticated;

-- Conversation context: last N messages for a user's conversation.
create function public.gb_ai_conversation_context(
  p_conversation uuid,
  p_limit integer default 20
)
returns table (role text, content text, created_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select m.role, m.content, m.created_at
  from public.ai_messages m
  join public.ai_conversations c on c.id = m.conversation_id
  where m.conversation_id = p_conversation
    and c.user_id = auth.uid()
  order by m.id desc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;
revoke all on function public.gb_ai_conversation_context(uuid, integer) from public, anon;
grant execute on function public.gb_ai_conversation_context(uuid, integer) to authenticated;

-- Audit log insert (internal only; called by SECURITY DEFINER functions such as gb_ai_remember).
create function public.gb_ai_log(
  p_actor uuid,
  p_source text,
  p_action text,
  p_detail jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.ai_audit_log (actor_id, source, action, detail)
  values (p_actor, p_source, p_action, coalesce(p_detail, '{}'::jsonb));
$$;
revoke all on function public.gb_ai_log(uuid, text, text, jsonb) from public, anon, authenticated;

-- Expire old conversations (called by cron).
create function public.gb_ai_expire_conversations()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  delete from public.ai_conversations where expires_at < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.gb_ai_expire_conversations() from public, anon, authenticated;

-- ============================================================
-- SCHEDULED CLEANUP
-- ============================================================

select cron.schedule(
  'gb-ai-expire-conversations',
  '13 * * * *',
  $$select public.gb_ai_expire_conversations()$$
);

-- ============================================================
-- NOTIFY
-- ============================================================

notify pgrst, 'reload schema';