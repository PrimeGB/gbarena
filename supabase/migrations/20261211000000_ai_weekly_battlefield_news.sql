begin;

alter table public.ai_scheduled_tasks
  drop constraint if exists ai_scheduled_tasks_action_check;

alter table public.ai_scheduled_tasks
  add constraint ai_scheduled_tasks_action_check
  check (action in (
    'web_search',
    'web_fetch',
    'project_index_refresh',
    'local_create_task',
    'website_check',
    'battlefield_weekly_news_draft'
  ));

create or replace function public.gb_ai_scheduler_claim_weekly_bf6_news(
  p_limit integer default 1
)
returns table (run_id uuid, task_id uuid, action text, payload jsonb)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  expired_task uuid;
begin
  for expired_task in
    select t.id
    from public.ai_scheduled_tasks t
    where t.task_key = 'weekly-bf6-news-draft'
      and exists (
        select 1
        from public.ai_scheduled_runs r
        where r.task_id = t.id
          and r.status in ('pending', 'running')
          and r.created_at < now() - interval '15 minutes'
      )
    for update of t skip locked
  loop
    update public.ai_scheduled_runs
    set status = 'failed',
        finished_at = now(),
        error = 'Execution lease expired'
    where task_id = expired_task
      and status in ('pending', 'running')
      and created_at < now() - interval '15 minutes';

    update public.ai_scheduled_tasks
    set attempts = attempts + 1,
        next_run_at = now() + interval '5 minutes',
        updated_at = now()
    where id = expired_task and status = 'active';
  end loop;

  return query
  with due as (
    select t.id, t.action, t.payload
    from public.ai_scheduled_tasks t
    where t.task_key = 'weekly-bf6-news-draft'
      and t.status = 'active'
      and t.next_run_at <= now()
      and t.attempts < t.max_attempts
      and not exists (
        select 1
        from public.ai_scheduled_runs r
        where r.task_id = t.id and r.status in ('pending', 'running')
      )
    order by t.next_run_at
    limit greatest(1, least(coalesce(p_limit, 1), 1))
    for update of t skip locked
  ), claimed as (
    insert into public.ai_scheduled_runs (task_id, status, started_at)
    select due.id, 'running', now() from due
    returning id, ai_scheduled_runs.task_id
  )
  select claimed.id, due.id, due.action, due.payload
  from claimed join due on due.id = claimed.task_id;
end;
$$;

revoke all on function public.gb_ai_scheduler_claim_weekly_bf6_news(integer) from public, anon, authenticated;
grant execute on function public.gb_ai_scheduler_claim_weekly_bf6_news(integer) to service_role;

create table if not exists public.ai_weekly_news_drafts (
  id uuid primary key default gen_random_uuid(),
  game text not null check (game = 'battlefield-6'),
  week_start date not null,
  status text not null default 'draft' check (status in ('draft', 'publishing', 'published')),
  title text not null,
  summary text not null,
  announcement_text text not null,
  source_urls jsonb not null default '[]'::jsonb,
  slide_svg text not null,
  scheduled_run_id uuid references public.ai_scheduled_runs(id) on delete set null,
  published_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  unique (game, week_start),
  check (published_message_id is null or published_message_id ~ '^[0-9]{17,20}$')
);

create index if not exists ai_weekly_news_drafts_status
  on public.ai_weekly_news_drafts (status, week_start desc);

alter table public.ai_weekly_news_drafts enable row level security;
create policy "Staff read weekly AI news drafts" on public.ai_weekly_news_drafts
  for select using (has_staff_permission('staff_access'));
grant select on public.ai_weekly_news_drafts to authenticated;

create or replace function public.gb_ai_news_draft_claim_publish(
  p_draft uuid,
  p_actor uuid
)
returns setof public.ai_weekly_news_drafts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = p_actor and role = 'owner'
  ) then
    raise exception 'Founder authority required';
  end if;

  return query
  update public.ai_weekly_news_drafts
  set status = 'publishing', updated_at = now()
  where id = p_draft and status = 'draft'
  returning *;
end;
$$;
revoke all on function public.gb_ai_news_draft_claim_publish(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gb_ai_news_draft_claim_publish(uuid, uuid) to service_role;

create or replace function public.gb_ai_news_draft_mark_published(
  p_draft uuid,
  p_message_id text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_message_id is null or p_message_id !~ '^[0-9]{17,20}$' then
    raise exception 'Invalid Discord message ID';
  end if;

  update public.ai_weekly_news_drafts
  set status = 'published',
      published_message_id = p_message_id,
      published_at = now(),
      updated_at = now()
  where id = p_draft and status = 'publishing';

  if not found then
    raise exception 'News draft is not awaiting publication';
  end if;
end;
$$;
revoke all on function public.gb_ai_news_draft_mark_published(uuid, text) from public, anon, authenticated;
grant execute on function public.gb_ai_news_draft_mark_published(uuid, text) to service_role;

create or replace function public.gb_ai_news_draft_release_publish(
  p_draft uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.ai_weekly_news_drafts
  set status = 'draft', updated_at = now()
  where id = p_draft and status = 'publishing';

  if not found then
    raise exception 'News draft is not awaiting publication';
  end if;
end;
$$;
revoke all on function public.gb_ai_news_draft_release_publish(uuid) from public, anon, authenticated;
grant execute on function public.gb_ai_news_draft_release_publish(uuid) to service_role;

insert into public.ai_scheduled_tasks (
  task_key, name, schedule, timezone, action, payload, status, next_run_at, max_attempts
)
values (
  'weekly-bf6-news-draft',
  'Weekly Battlefield 6 news draft',
  '0 16 * * 1',
  'UTC',
  'battlefield_weekly_news_draft',
  '{}'::jsonb,
  'active',
  now(),
  3
)
on conflict (task_key) do nothing;

notify pgrst, 'reload schema';
commit;
