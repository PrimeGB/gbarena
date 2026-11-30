-- GameBattles AI Agent: control-plane schema (approvals, runs, tool metadata).
-- NOT applied automatically. Apply only to the test project, then production with
-- explicit Founder approval. Rollback: drop the added columns/tables/RPCs.
-- Depends on 20261129190000_ai_brain_memory.sql (ai_tool_requests exists).

-- Enrich the existing approval queue with full binding context.
alter table public.ai_tool_requests add column if not exists actor_id uuid references public.profiles(id) on delete set null;
alter table public.ai_tool_requests add column if not exists run_id text;
alter table public.ai_tool_requests add column if not exists risk text;
alter table public.ai_tool_requests add column if not exists summary text;
alter table public.ai_tool_requests add column if not exists executed_at timestamptz;

create index if not exists ai_tool_requests_actor on public.ai_tool_requests (actor_id, requested_at desc);
create index if not exists ai_tool_requests_run on public.ai_tool_requests (run_id);

-- Agent run ledger (one row per model/tool loop), for audit and cancellation review.
create table if not exists public.ai_agent_runs (
  id text primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  source text not null check (source in ('web','discord')),
  status text not null default 'running' check (status in ('running','completed','failed','cancelled')),
  tool_trace jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists ai_agent_runs_actor on public.ai_agent_runs (actor_id, started_at desc);

alter table public.ai_agent_runs enable row level security;
create policy "Staff read AI agent runs" on public.ai_agent_runs
  for select using (has_staff_permission('staff_access'));

grant select on public.ai_agent_runs to authenticated;

-- All approval RPCs are service-role only (the Discord surface has no auth.uid()).
-- Each re-verifies the actor is a Founder server-side and transitions status
-- atomically: pending -> approved -> executed. This prevents replay, cross-account
-- approval and concurrent duplicate execution.

create or replace function public.gb_ai_approve_tool(p_request uuid, p_actor uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_updated int;
begin
  select role into v_role from public.profiles where id = p_actor;
  if v_role is distinct from 'owner' then
    raise exception 'Founder confirmation required.';
  end if;
  update public.ai_tool_requests
    set status = 'approved', reviewed_by = p_actor, reviewed_at = now()
    where id = p_request and status = 'pending' and actor_id = p_actor;
  get diagnostics v_updated = row_count;
  perform public.gb_ai_log(p_actor, 'web', 'tool_approved', jsonb_build_object('request_id', p_request));
  return v_updated > 0;
end;
$$;
revoke all on function public.gb_ai_approve_tool(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gb_ai_approve_tool(uuid, uuid) to service_role;

create or replace function public.gb_ai_reject_tool(p_request uuid, p_actor uuid, p_reason text default null)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_updated int;
begin
  select role into v_role from public.profiles where id = p_actor;
  if v_role is distinct from 'owner' then
    raise exception 'Founder confirmation required.';
  end if;
  update public.ai_tool_requests
    set status = 'rejected', reviewed_by = p_actor, reviewed_at = now(),
        decision_reason = nullif(left(coalesce(p_reason,''), 1000), '')
    where id = p_request and status = 'pending';
  get diagnostics v_updated = row_count;
  perform public.gb_ai_log(p_actor, 'web', 'tool_rejected', jsonb_build_object('request_id', p_request));
  return v_updated > 0;
end;
$$;
revoke all on function public.gb_ai_reject_tool(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.gb_ai_reject_tool(uuid, uuid, text) to service_role;

-- Atomic claim: only one caller can transition approved -> executed.
create or replace function public.gb_ai_claim_tool(p_request uuid, p_actor uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_updated int;
begin
  select role into v_role from public.profiles where id = p_actor;
  if v_role is distinct from 'owner' then
    raise exception 'Founder confirmation required.';
  end if;
  update public.ai_tool_requests
    set status = 'executed', executed_at = now()
    where id = p_request and status = 'approved'
      and (reviewed_by = p_actor or actor_id = p_actor);
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;
revoke all on function public.gb_ai_claim_tool(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gb_ai_claim_tool(uuid, uuid) to service_role;

notify pgrst, 'reload schema';