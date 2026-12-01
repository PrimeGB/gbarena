-- GB-AI project index and persistent scheduler.
-- Additive only: no drops, no data deletion, no changes to existing tables.
-- Apply with the existing authorized migration workflow.

create table if not exists public.ai_project_index (
  id uuid primary key default gen_random_uuid(),
  path text not null unique,
  kind text not null,
  summary text not null default '',
  content_hash text not null,
  size_bytes integer not null default 0,
  git_commit text,
  indexed_at timestamptz not null default now()
);

create index if not exists ai_project_index_kind on public.ai_project_index (kind);
create index if not exists ai_project_index_time on public.ai_project_index (indexed_at desc);

alter table public.ai_project_index enable row level security;
create policy "Staff read AI project index" on public.ai_project_index
  for select using (has_staff_permission('staff_access'));
grant select on public.ai_project_index to authenticated;

create table if not exists public.ai_scheduled_tasks (
  id uuid primary key default gen_random_uuid(),
  task_key text not null unique,
  name text not null,
  schedule text not null,
  timezone text not null default 'UTC',
  action text not null check (action in ('web_search','web_fetch','project_index_refresh','local_create_task','website_check')),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active','paused','cancelled')),
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_scheduled_tasks_due on public.ai_scheduled_tasks (status, next_run_at);
create index if not exists ai_scheduled_tasks_creator on public.ai_scheduled_tasks (created_by, created_at desc);

alter table public.ai_scheduled_tasks enable row level security;
create policy "Staff read AI scheduled tasks" on public.ai_scheduled_tasks
  for select using (has_staff_permission('staff_access'));
grant select on public.ai_scheduled_tasks to authenticated;

create table if not exists public.ai_scheduled_runs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.ai_scheduled_tasks(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','running','done','failed','cancelled')),
  result jsonb,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

create index if not exists ai_scheduled_runs_task on public.ai_scheduled_runs (task_id, created_at desc);
create index if not exists ai_scheduled_runs_status on public.ai_scheduled_runs (status, created_at);

alter table public.ai_scheduled_runs enable row level security;
create policy "Staff read AI scheduled runs" on public.ai_scheduled_runs
  for select using (has_staff_permission('staff_access'));
grant select on public.ai_scheduled_runs to authenticated;

-- Service-role only. Claims due tasks and returns one run row per task.
create or replace function public.gb_ai_scheduler_claim_due(p_limit integer default 10)
returns table (run_id uuid, task_id uuid, action text, payload jsonb)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 10), 50));
begin
  return query
  with due as (
    select t.id as task_id, t.action, t.payload
    from public.ai_scheduled_tasks t
    where t.status = 'active' and t.next_run_at <= now()
    order by t.next_run_at
    limit v_limit
    for update of t skip locked
  ), ins as (
    insert into public.ai_scheduled_runs (task_id, status)
    select d.task_id, 'pending' from due d
    returning id, task_id
  )
  select i.id, d.task_id, d.action, d.payload
  from ins i join due d on d.task_id = i.task_id;
end;
$$;
revoke all on function public.gb_ai_scheduler_claim_due(integer) from public, anon, authenticated;
grant execute on function public.gb_ai_scheduler_claim_due(integer) to service_role;

create or replace function public.gb_ai_scheduler_complete(
  p_run uuid,
  p_status text,
  p_result jsonb default null,
  p_error text default null,
  p_next_run timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.ai_scheduled_runs
    set status = p_status,
        result = p_result,
        error = nullif(left(coalesce(p_error, ''), 4000), ''),
        finished_at = now()
    where id = p_run and status in ('pending','running');

  update public.ai_scheduled_tasks t
    set last_run_at = now(),
        attempts = t.attempts + 1,
        next_run_at = coalesce(p_next_run, now() + interval '1 day'),
        updated_at = now()
    where t.id = (select r.task_id from public.ai_scheduled_runs r where r.id = p_run);
end;
$$;
revoke all on function public.gb_ai_scheduler_complete(uuid, text, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.gb_ai_scheduler_complete(uuid, text, jsonb, text, timestamptz) to service_role;

notify pgrst, 'reload schema';