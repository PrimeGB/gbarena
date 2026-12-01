-- Hybrid AI: cloud<->local development task coordination.
-- The cloud brain never receives repository source; this table holds only narrow
-- task records plus durable plan/checkpoint metadata (no source, diffs or secrets).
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
  plan jsonb,
  specialist_findings jsonb,
  completed_steps jsonb not null default '[]'::jsonb,
  outstanding_steps jsonb not null default '[]'::jsonb,
  checkpoints jsonb not null default '[]'::jsonb,
  failure_reason text,
  recovery_count integer not null default 0,
  checkpoint_count integer not null default 0,
  version integer not null default 0,
  last_checkpoint_at timestamptz,
  lease_owner text,
  lease_expires_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Idempotent upgrades for databases where an older ai_dev_tasks table exists.
alter table public.ai_dev_tasks add column if not exists plan jsonb;
alter table public.ai_dev_tasks add column if not exists specialist_findings jsonb;
alter table public.ai_dev_tasks add column if not exists completed_steps jsonb not null default '[]'::jsonb;
alter table public.ai_dev_tasks add column if not exists outstanding_steps jsonb not null default '[]'::jsonb;
alter table public.ai_dev_tasks add column if not exists checkpoints jsonb not null default '[]'::jsonb;
alter table public.ai_dev_tasks add column if not exists failure_reason text;
alter table public.ai_dev_tasks add column if not exists recovery_count integer not null default 0;
alter table public.ai_dev_tasks add column if not exists checkpoint_count integer not null default 0;
alter table public.ai_dev_tasks add column if not exists version integer not null default 0;
alter table public.ai_dev_tasks add column if not exists last_checkpoint_at timestamptz;
alter table public.ai_dev_tasks add column if not exists lease_owner text;
alter table public.ai_dev_tasks add column if not exists lease_expires_at timestamptz;

create index if not exists ai_dev_tasks_status on public.ai_dev_tasks (status, created_at);

alter table public.ai_dev_tasks enable row level security;

-- No public/anon/authenticated access: the local agent uses the service-role-only
-- endpoint (LOCAL_AGENT_TOKEN), and the cloud brain uses the service-role client.
revoke all on public.ai_dev_tasks from anon, authenticated;

notify pgrst, 'reload schema';