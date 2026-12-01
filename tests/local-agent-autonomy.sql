-- Run only against an inactive scheduler with no existing autonomous tasks.
-- All fixtures, lease expiry and schedule adjustments are rolled back.
begin;
do $$
declare
  worker uuid := '33333333-3333-4333-8333-333333333333';
  first_session uuid := '44444444-4444-4444-8444-444444444444';
  replacement uuid := '55555555-5555-4555-8555-555555555555';
  result jsonb;
  task_name text;
  fixtures text[] := array[]::text[];
begin
  if exists(select 1 from public.ai_dev_tasks where task_id like 'auto-research-%') then
    raise exception 'Refusing to alter an existing autonomous schedule';
  end if;
  result := public.gb_local_agent_pulse(worker, first_session, 'blocked');
  if result->>'queued_task' is not null then raise exception 'Blocked worker scheduled work'; end if;
  result := public.gb_local_agent_pulse(worker, first_session, 'idle');
  task_name := result->>'queued_task';
  if task_name is null then raise exception 'Idle worker did not schedule'; end if;
  fixtures := array_append(fixtures, task_name);
  if not exists(select 1 from public.ai_dev_tasks where task_id = task_name and scope = 'read'
                and approval = 'manual' and status = 'pending') then
    raise exception 'Scheduled task permissions are unsafe';
  end if;
  result := public.gb_local_agent_pulse(worker, first_session, 'idle');
  if result->>'queued_task' is not null then raise exception 'Duplicate pulse created work'; end if;
  result := public.gb_local_agent_pulse(worker, replacement, 'idle');
  if result->>'conflict' is distinct from 'true' then raise exception 'Live session was displaced'; end if;
  update public.ai_local_agent_workers set heartbeat_at = now() - interval '121 seconds' where worker_id = worker;
  result := public.gb_local_agent_pulse(worker, replacement, 'idle');
  if result->>'ok' is distinct from 'true' then raise exception 'Expired session did not recover'; end if;
  update public.ai_dev_tasks set status = 'done' where task_id = any(fixtures);
  result := public.gb_local_agent_pulse(worker, replacement, 'idle');
  if result->>'queued_task' is not null then raise exception 'Eight-hour interval was bypassed'; end if;

  for i in 2..3 loop
    update public.ai_dev_tasks set status = 'done', created_at = now() - interval '9 hours' where task_id = any(fixtures);
    result := public.gb_local_agent_pulse(worker, replacement, 'idle');
    task_name := result->>'queued_task';
    if task_name is null then raise exception 'Eligible slot % was not scheduled', i; end if;
    fixtures := array_append(fixtures, task_name);
  end loop;
  update public.ai_dev_tasks set status = 'done', created_at = now() - interval '9 hours' where task_id = any(fixtures);
  result := public.gb_local_agent_pulse(worker, replacement, 'idle');
  if result->>'queued_task' is not null or cardinality(fixtures) <> 3 then
    raise exception 'Daily schedule exceeded three investigations';
  end if;
  if has_function_privilege('anon', 'public.gb_local_agent_pulse(uuid,uuid,text)', 'execute')
     or has_function_privilege('authenticated', 'public.gb_local_agent_pulse(uuid,uuid,text)', 'execute')
     or has_table_privilege('anon', 'public.ai_local_agent_workers', 'select')
     or has_table_privilege('authenticated', 'public.ai_local_agent_workers', 'select') then
    raise exception 'Worker control is accessible to a public role';
  end if;
end;
$$;
rollback;
