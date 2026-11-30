-- Hybrid AI: cloud<->local development task coordination.
-- The cloud brain never receives repository source; this table holds only narrow
-- task records (description, requirements, priority, scope, approval, status).
-- Not applied automatically. Apply only with explicit Founder approval.

create table if not exists public.ai_dev_tasks (
  id uuid primary key default gen_random_uuid(),
  task_id text not null unique,
  description text not null,
  requirements jsonb not null default '[]'::jsonb,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  scope text not null default 'read, edit, branch, checks, commit-to-dev',
  approval text not null default 'manual' check (approval in ('auto','commit','manual')),
  status text not null default 'pending' check (status in ('pending','claimed','running','done','failed')),
  result_summary text,
  error text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_dev_tasks_status on public.ai_dev_tasks (status, created_at);

alter table public.ai_dev_tasks enable row level security;

-- No public/anon/authenticated access: the local agent uses the service-role-only
-- endpoint (LOCAL_AGENT_TOKEN), and the cloud brain uses the service-role client.
revoke all on public.ai_dev_tasks from anon, authenticated;

notify pgrst, 'reload schema';