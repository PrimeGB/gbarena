-- Founder Notification Preferences (Test Version)
-- Simplified for PGlite compatibility - excludes PostgreSQL extensions

-- Create preferences table
create table if not exists public.founder_notification_preferences (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  notify_all boolean not null default true,
  notify_requests boolean not null default true,
  notify_reports boolean not null default true,
  notify_staff_actions boolean not null default true,
  notify_community boolean not null default true
);

alter table public.founder_notification_preferences enable row level security;
revoke all on table public.founder_notification_preferences from public, anon, authenticated;
grant select, insert, update, delete on table public.founder_notification_preferences to service_role;

-- Verify caller is the Founder
create or replace function public.gb_founder_notification_caller()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
begin
  select id into v_owner
  from public.profiles
  where id = auth.uid() and lower(username) = 'prime' and role = 'owner';

  if v_owner is null then
    raise exception 'Only the Founder can access these settings' using errcode = '42501';
  end if;
  return v_owner;
end;
$$;

revoke all on function public.gb_founder_notification_caller() from public, anon, authenticated;

-- Get Founder notification settings
create or replace function public.gb_get_founder_notifications()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid := public.gb_founder_notification_caller();
  v_settings jsonb;
begin
  select jsonb_build_object(
    'notify_all', coalesce(p.notify_all, true),
    'notify_requests', coalesce(p.notify_requests, true),
    'notify_reports', coalesce(p.notify_reports, true),
    'notify_staff_actions', coalesce(p.notify_staff_actions, true),
    'notify_community', coalesce(p.notify_community, true)
  ) into v_settings
  from (select v_owner as id) owner
  left join public.founder_notification_preferences p on p.owner_id = owner.id;

  return v_settings;
end;
$$;

revoke all on function public.gb_get_founder_notifications() from public, anon, authenticated;
grant execute on function public.gb_get_founder_notifications() to authenticated;

-- Update Founder notification settings
create or replace function public.gb_update_founder_notifications(
  p_notify_all boolean default null,
  p_notify_requests boolean default null,
  p_notify_reports boolean default null,
  p_notify_staff_actions boolean default null,
  p_notify_community boolean default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid := public.gb_founder_notification_caller();
begin
  insert into public.founder_notification_preferences (
    owner_id, notify_all, notify_requests, notify_reports, notify_staff_actions, notify_community
  ) values (
    v_owner, coalesce(p_notify_all, true), coalesce(p_notify_requests, true),
    coalesce(p_notify_reports, true), coalesce(p_notify_staff_actions, true),
    coalesce(p_notify_community, true)
  )
  on conflict (owner_id) do update set
    notify_all = coalesce(p_notify_all, founder_notification_preferences.notify_all),
    notify_requests = coalesce(p_notify_requests, founder_notification_preferences.notify_requests),
    notify_reports = coalesce(p_notify_reports, founder_notification_preferences.notify_reports),
    notify_staff_actions = coalesce(p_notify_staff_actions, founder_notification_preferences.notify_staff_actions),
    notify_community = coalesce(p_notify_community, founder_notification_preferences.notify_community);
end;
$$;

revoke all on function public.gb_update_founder_notifications(boolean, boolean, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.gb_update_founder_notifications(boolean, boolean, boolean, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';