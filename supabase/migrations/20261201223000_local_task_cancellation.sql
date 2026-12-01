-- Cancellation is terminal and invalidates the worker's versioned lease.
begin;
alter table public.ai_dev_tasks drop constraint if exists ai_dev_tasks_status_check;
alter table public.ai_dev_tasks add constraint ai_dev_tasks_status_check
  check (status in ('pending', 'claimed', 'running', 'done', 'failed', 'cancelled'));
commit;
notify pgrst, 'reload schema';
