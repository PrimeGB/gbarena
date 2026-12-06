-- Founder Email Notification System (Merged)
-- Centralized email notifications for all requests requiring Founder/staff attention
-- Combines: 20261204000000_founder_email_notifications.sql + 20261205230300_founder_notification_preferences.sql

-- Create preferences table (cleaner than adding columns to profiles)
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

-- Get the Founder's user ID (username='prime', role='owner')
create or replace function public.gb_founder_user_id()
returns uuid
language sql
security definer
set search_path = public, auth, pg_temp
as $$
  select id from public.profiles
  where lower(username) = 'prime' and role = 'owner'
  limit 1;
$$;

revoke all on function public.gb_founder_user_id() from public, anon, authenticated;
grant execute on function public.gb_founder_user_id() to service_role;

-- Get the Founder's email address
create or replace function public.gb_founder_email()
returns text
language sql
security definer
set search_path = public, auth, pg_temp
as $$
  select u.email from public.profiles p
  join auth.users u on u.id = p.id
  where lower(p.username) = 'prime' and p.role = 'owner'
  limit 1;
$$;

revoke all on function public.gb_founder_email() from public, anon, authenticated;
grant execute on function public.gb_founder_email() to service_role;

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

-- Check if Founder notifications are enabled for a category (reads from preferences table)
create or replace function public.gb_founder_notify_enabled(p_category text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_founder uuid;
  v_enabled boolean;
  v_notify_all boolean;
  v_notify_requests boolean;
  v_notify_reports boolean;
  v_notify_staff_actions boolean;
  v_notify_community boolean;
begin
  v_founder := public.gb_founder_user_id();
  if v_founder is null then
    return false;
  end if;

  select notify_all, notify_requests, notify_reports, notify_staff_actions, notify_community
  into v_notify_all, v_notify_requests, v_notify_reports, v_notify_staff_actions, v_notify_community
  from public.founder_notification_preferences
  where owner_id = v_founder;

  if not found then
    return true; -- defaults to enabled
  end if;

  if p_category = 'all' then
    v_enabled := v_notify_all;
  elsif p_category = 'requests' then
    v_enabled := v_notify_requests;
  elsif p_category = 'reports' then
    v_enabled := v_notify_reports;
  elsif p_category = 'staff_actions' then
    v_enabled := v_notify_staff_actions;
  elsif p_category = 'community' then
    v_enabled := v_notify_community;
  else
    v_enabled := true;
  end if;

  return coalesce(v_enabled, true);
end;
$$;

revoke all on function public.gb_founder_notify_enabled(text) from public, anon, authenticated;
grant execute on function public.gb_founder_notify_enabled(text) to service_role;

-- Centralized Founder notification function
create or replace function public.gb_notify_founder(
  p_category text,
  p_title text,
  p_body text,
  p_submitter_id uuid default null,
  p_related_type text default null,
  p_related_id uuid default null,
  p_priority text default 'normal'
)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_founder uuid;
  v_email text;
  v_url text;
  v_secret text;
  v_subject text;
  v_full_body text;
  v_submitter_name text;
begin
  -- Check if Founder notifications are enabled for this category
  if not public.gb_founder_notify_enabled(p_category) then
    return;
  end if;

  -- Get Founder user ID
  v_founder := public.gb_founder_user_id();
  if v_founder is null then
    return;
  end if;

  -- Get submitter username if provided
  if p_submitter_id is not null then
    select username into v_submitter_name from public.profiles where id = p_submitter_id;
    v_submitter_name := coalesce(v_submitter_name, 'Unknown user');
  else
    v_submitter_name := 'System';
  end if;

  -- Build subject and body
  v_subject := '[' || initcap(p_category) || '] ' || p_title;
  v_full_body := 'Category: ' || initcap(p_category) || chr(10)
    || 'Priority: ' || initcap(p_priority) || chr(10)
    || 'Submitted by: ' || v_submitter_name
    || case when p_submitter_id is not null then ' (' || p_submitter_id::text || ')' else '' end
    || chr(10)
    || 'Timestamp: ' || now()::text || chr(10)
    || 'Related: ' || coalesce(p_related_type, 'N/A') || ' ' || coalesce(p_related_id::text, 'N/A') || chr(10)
    || chr(10)
    || p_body;

  -- Insert in-site message (triggers email via gb_email_on_message trigger)
  insert into public.messages (sender_id, recipient_id, sender_type, subject, body, message_type, related_type, related_id, is_read, is_archived)
  values (null, v_founder, 'system', v_subject, v_full_body, 'system', p_related_type, p_related_id, false, false);

  -- Also send direct email via webhook for immediate delivery
  select value into v_url from public.app_settings where key = 'email_webhook_url';
  select value into v_secret from public.app_settings where key = 'email_webhook_secret';

  if coalesce(v_url, '') <> '' and coalesce(v_secret, '') <> '' then
    select u.email into v_email from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = v_founder;

    if v_email is not null then
      perform net.http_post(
        url := v_url,
        body := jsonb_build_object(
          'type', 'founder_notification',
          'to', v_email,
          'subject', v_subject,
          'body', v_full_body,
          'related_type', p_related_type,
          'related_id', p_related_id::text
        ),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_secret)
      );
    end if;
  end if;

exception when others then
  -- Silently fail to not block the original action
  null;
end;
$$;

revoke all on function public.gb_notify_founder(text, text, text, uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.gb_notify_founder(text, text, text, uuid, text, uuid, text) to service_role;

-- Notify Founder for community suggestions (Suggestions)
create or replace function public.gb_notify_founder_suggestion(p_suggestion_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_suggestion public.community_suggestions%rowtype;
  v_submitter uuid;
begin
  select * into v_suggestion from public.community_suggestions where id = p_suggestion_id;
  if not found then return; end if;

  v_submitter := v_suggestion.submitter_id;

  perform public.gb_notify_founder(
    'community',
    'New Suggestion: ' || v_suggestion.title,
    'Details: ' || v_suggestion.details,
    v_submitter,
    'community_suggestion',
    p_suggestion_id::uuid,
    'normal'
  );
end;
$$;

revoke all on function public.gb_notify_founder_suggestion(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_suggestion(bigint) to service_role;

-- Notify Founder for bug reports
create or replace function public.gb_notify_founder_bug_report(p_report_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_report public.community_bug_reports%rowtype;
  v_submitter uuid;
begin
  select * into v_report from public.community_bug_reports where id = p_report_id;
  if not found then return; end if;

  v_submitter := v_report.reporter_id;

  perform public.gb_notify_founder(
    'bug_report',
    'New Bug Report: ' || v_report.title,
    'Details: ' || v_report.details,
    v_submitter,
    'community_bug_report',
    p_report_id::uuid,
    'high'
  );
end;
$$;

revoke all on function public.gb_notify_founder_bug_report(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_bug_report(bigint) to service_role;

-- Notify Founder for forum reports
create or replace function public.gb_notify_founder_forum_report(p_report_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_report public.forum_reports%rowtype;
  v_submitter uuid;
  v_target_info text;
begin
  select * into v_report from public.forum_reports where id = p_report_id;
  if not found then return; end if;

  v_submitter := v_report.reporter_id;
  v_target_info := v_report.target_type || ' #' || v_report.target_id;

  perform public.gb_notify_founder(
    'report',
    'New Forum Report: ' || v_target_info,
    'Reason: ' || v_report.reason,
    v_submitter,
    'forum_report',
    p_report_id::uuid,
    'high'
  );
end;
$$;

revoke all on function public.gb_notify_founder_forum_report(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_forum_report(bigint) to service_role;

-- Notify Founder for staff cases (moderation reports)
create or replace function public.gb_notify_founder_staff_case(p_case_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_case public.staff_cases%rowtype;
  v_submitter uuid;
begin
  select * into v_case from public.staff_cases where id = p_case_id;
  if not found then return; end if;

  v_submitter := v_case.reported_by;

  perform public.gb_notify_founder(
    'staff_action',
    'New Staff Case: ' || v_case.type,
    'Reason: ' || v_case.reason || chr(10) || 'Target: ' || v_case.target_type || ' #' || v_case.target_id,
    v_submitter,
    'staff_case',
    p_case_id::uuid,
    'high'
  );
end;
$$;

revoke all on function public.gb_notify_founder_staff_case(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_staff_case(bigint) to service_role;

-- Notify Founder for match decision review requests
create or replace function public.gb_notify_founder_match_review(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.match_decision_review_requests%rowtype;
  v_team_name text;
begin
  select r.*, t.name as team_name into v_request
  from public.match_decision_review_requests r
  join public.teams t on t.id = r.team_id
  where r.id = p_request_id;
  if not found then return; end if;

  perform public.gb_notify_founder(
    'staff_action',
    'Match Decision Review Requested: ' || v_request.team_name,
    'Reason: ' || v_request.reason,
    v_request.submitted_by,
    'match_decision_review',
    p_request_id::uuid,
    'high'
  );
end;
$$;

revoke all on function public.gb_notify_founder_match_review(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_match_review(bigint) to service_role;

-- Notify Founder for credit requests
create or replace function public.gb_notify_founder_credit_request(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.credit_requests%rowtype;
  v_submitter uuid;
begin
  select * into v_request from public.credit_requests where id = p_request_id;
  if not found then return; end if;

  v_submitter := v_request.user_id;

  perform public.gb_notify_founder(
    'request',
    'New Credit Request: ' || v_request.amount || ' credits',
    'Reason: ' || v_request.reason,
    v_submitter,
    'credit_request',
    p_request_id::uuid,
    'normal'
  );
end;
$$;

revoke all on function public.gb_notify_founder_credit_request(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_credit_request(bigint) to service_role;

-- Notify Founder for ambassador applications
create or replace function public.gb_notify_founder_ambassador_app(p_app_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_app public.ambassador_applications%rowtype;
  v_submitter uuid;
begin
  select * into v_app from public.ambassador_applications where id = p_app_id;
  if not found then return; end if;

  v_submitter := v_app.user_id;

  perform public.gb_notify_founder(
    'request',
    'New Ambassador Application',
    'User: ' || (select username from public.profiles where id = v_submitter) || chr(10) || 'Details: ' || v_app.details,
    v_submitter,
    'ambassador_application',
    p_app_id::uuid,
    'normal'
  );
end;
$$;

revoke all on function public.gb_notify_founder_ambassador_app(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_ambassador_app(bigint) to service_role;

-- Notify Founder for team name change requests
create or replace function public.gb_notify_founder_team_name_change(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.team_name_change_requests%rowtype;
  v_submitter uuid;
  v_team_name text;
begin
  select r.*, t.name as team_name into v_request
  from public.team_name_change_requests r
  join public.teams t on t.id = r.team_id
  where r.id = p_request_id;
  if not found then return; end if;

  v_submitter := v_request.requested_by;

  perform public.gb_notify_founder(
    'request',
    'Team Name Change Request: ' || v_team_name,
    'Current name: ' || v_team_name || chr(10) || 'Requested name: ' || v_request.new_name || chr(10) || 'Reason: ' || v_request.reason,
    v_submitter,
    'team_name_change_request',
    p_request_id::uuid,
    'normal'
  );
end;
$$;

revoke all on function public.gb_notify_founder_team_name_change(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_team_name_change(bigint) to service_role;

-- Notify Founder for creator profile requests
create or replace function public.gb_notify_founder_creator_request(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.creator_profile_requests%rowtype;
  v_submitter uuid;
begin
  select * into v_request from public.creator_profile_requests where id = p_request_id;
  if not found then return; end if;

  v_submitter := v_request.user_id;

  perform public.gb_notify_founder(
    'request',
    'New Creator Profile Request',
    'User: ' || (select username from public.profiles where id = v_submitter) || chr(10) || 'Details: ' || v_request.details,
    v_submitter,
    'creator_profile_request',
    p_request_id::uuid,
    'normal'
  );
end;
$$;

revoke all on function public.gb_notify_founder_creator_request(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_creator_request(bigint) to service_role;

-- Notify Founder for staff site change requests
create or replace function public.gb_notify_founder_site_change(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.staff_site_change_requests%rowtype;
  v_submitter uuid;
begin
  select * into v_request from public.staff_site_change_requests where id = p_request_id;
  if not found then return; end if;

  v_submitter := v_request.requested_by;

  perform public.gb_notify_founder(
    'staff_action',
    'Staff Site Change Request: ' || v_request.title,
    'Details: ' || v_request.details || chr(10) || 'Impact: ' || v_request.impact,
    v_submitter,
    'staff_site_change_request',
    p_request_id::uuid,
    'high'
  );
end;
$$;

revoke all on function public.gb_notify_founder_site_change(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_site_change(bigint) to service_role;

-- Notify Founder for tournament disputes
create or replace function public.gb_notify_founder_tournament_dispute(p_dispute_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_dispute public.tournament_player_disputes%rowtype;
  v_submitter uuid;
  v_tournament_name text;
begin
  select d.*, t.name as tournament_name into v_dispute
  from public.tournament_player_disputes d
  join public.tournaments t on t.id = d.tournament_id
  where d.id = p_dispute_id;
  if not found then return; end if;

  v_submitter := v_dispute.reported_by;

  perform public.gb_notify_founder(
    'report',
    'Tournament Dispute: ' || v_tournament_name,
    'Match: ' || v_dispute.match_id::text || chr(10) || 'Reason: ' || v_dispute.reason,
    v_submitter,
    'tournament_dispute',
    p_dispute_id,
    'high'
  );
end;
$$;

revoke all on function public.gb_notify_founder_tournament_dispute(uuid) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_tournament_dispute(uuid) to service_role;

-- Notify Founder for match cancellation requests
create or replace function public.gb_notify_founder_match_cancellation(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.match_cancellation_requests%rowtype;
  v_submitter uuid;
  v_match_info text;
begin
  select r.*, m.id as match_id into v_request
  from public.match_cancellation_requests r
  join public.matches m on m.id = r.match_id
  where r.id = p_request_id;
  if not found then return; end if;

  v_submitter := v_request.requested_by;
  v_match_info := 'Match #' || v_request.match_id::text;

  perform public.gb_notify_founder(
    'request',
    'Match Cancellation Request: ' || v_match_info,
    'Reason: ' || v_request.reason,
    v_submitter,
    'match_cancellation_request',
    p_request_id::uuid,
    'normal'
  );
end;
$$;

revoke all on function public.gb_notify_founder_match_cancellation(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_match_cancellation(bigint) to service_role;

-- Notify Founder for staff award requests
create or replace function public.gb_notify_founder_award_request(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.staff_award_requests%rowtype;
  v_submitter uuid;
  v_award_name text;
  v_recipient_name text;
begin
  select r.*, a.name as award_name, coalesce(p.username, 'Unknown') as recipient_name into v_request
  from public.staff_award_requests r
  join public.staff_award_catalog a on a.id = r.award_id
  left join public.profiles p on p.id = r.recipient_id
  where r.id = p_request_id;
  if not found then return; end if;

  v_submitter := v_request.requested_by;

  perform public.gb_notify_founder(
    'request',
    'Award Request: ' || v_award_name || ' for ' || v_recipient_name,
    'Reason: ' || v_request.reason,
    v_submitter,
    'staff_award_request',
    p_request_id::uuid,
    'normal'
  );
end;
$$;

revoke all on function public.gb_notify_founder_award_request(bigint) from public, anon, authenticated;
grant execute on function public.gb_notify_founder_award_request(bigint) to service_role;

-- Triggers for automatic Founder notifications

-- Community suggestions trigger
drop trigger if exists community_suggestions_founder_notify on public.community_suggestions;
create trigger community_suggestions_founder_notify
after insert on public.community_suggestions
for each row execute function public.gb_notify_founder_suggestion(new.id);

-- Bug reports trigger
drop trigger if exists community_bug_reports_founder_notify on public.community_bug_reports;
create trigger community_bug_reports_founder_notify
after insert on public.community_bug_reports
for each row execute function public.gb_notify_founder_bug_report(new.id);

-- Forum reports trigger
drop trigger if exists forum_reports_founder_notify on public.forum_reports;
create trigger forum_reports_founder_notify
after insert on public.forum_reports
for each row execute function public.gb_notify_founder_forum_report(new.id);

-- Staff cases trigger
drop trigger if exists staff_cases_founder_notify on public.staff_cases;
create trigger staff_cases_founder_notify
after insert on public.staff_cases
for each row execute function public.gb_notify_founder_staff_case(new.id);

-- Match decision review requests trigger
drop trigger if exists match_decision_reviews_founder_notify on public.match_decision_review_requests;
create trigger match_decision_reviews_founder_notify
after insert on public.match_decision_review_requests
for each row execute function public.gb_notify_founder_match_review(new.id);

-- Credit requests trigger
drop trigger if exists credit_requests_founder_notify on public.credit_requests;
create trigger credit_requests_founder_notify
after insert on public.credit_requests
for each row execute function public.gb_notify_founder_credit_request(new.id);

-- Ambassador applications trigger
drop trigger if exists ambassador_applications_founder_notify on public.ambassador_applications;
create trigger ambassador_applications_founder_notify
after insert on public.ambassador_applications
for each row execute function public.gb_notify_founder_ambassador_app(new.id);

-- Team name change requests trigger
drop trigger if exists team_name_change_requests_founder_notify on public.team_name_change_requests;
create trigger team_name_change_requests_founder_notify
after insert on public.team_name_change_requests
for each row execute function public.gb_notify_founder_team_name_change(new.id);

-- Creator profile requests trigger
drop trigger if exists creator_profile_requests_founder_notify on public.creator_profile_requests;
create trigger creator_profile_requests_founder_notify
after insert on public.creator_profile_requests
for each row execute function public.gb_notify_founder_creator_request(new.id);

-- Staff site change requests trigger
drop trigger if exists staff_site_change_requests_founder_notify on public.staff_site_change_requests;
create trigger staff_site_change_requests_founder_notify
after insert on public.staff_site_change_requests
for each row execute function public.gb_notify_founder_site_change(new.id);

-- Tournament disputes trigger
drop trigger if exists tournament_disputes_founder_notify on public.tournament_player_disputes;
create trigger tournament_disputes_founder_notify
after insert on public.tournament_player_disputes
for each row execute function public.gb_notify_founder_tournament_dispute(new.id);

-- Match cancellation requests trigger
drop trigger if exists match_cancellation_requests_founder_notify on public.match_cancellation_requests;
create trigger match_cancellation_requests_founder_notify
after insert on public.match_cancellation_requests
for each row execute function public.gb_notify_founder_match_cancellation(new.id);

-- Staff award requests trigger
drop trigger if exists staff_award_requests_founder_notify on public.staff_award_requests;
create trigger staff_award_requests_founder_notify
after insert on public.staff_award_requests
for each row execute function public.gb_notify_founder_award_request(new.id);

-- API for Founder to manage notification preferences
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