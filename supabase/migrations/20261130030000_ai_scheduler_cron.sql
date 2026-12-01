-- Scheduler retry handling: stop claiming tasks that exhausted attempts,
-- and reset attempts after a successful run.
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
    where t.status = 'active' and t.next_run_at <= now() and t.attempts < t.max_attempts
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
        attempts = case when p_status = 'done' then 0 else t.attempts + 1 end,
        next_run_at = coalesce(p_next_run, now() + interval '1 day'),
        updated_at = now()
    where t.id = (select r.task_id from public.ai_scheduled_runs r where r.id = p_run);
end;
$$;
revoke all on function public.gb_ai_scheduler_complete(uuid, text, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.gb_ai_scheduler_complete(uuid, text, jsonb, text, timestamptz) to service_role;

notify pgrst, 'reload schema';