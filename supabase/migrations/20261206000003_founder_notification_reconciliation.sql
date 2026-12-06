-- Preserve the existing message and preference rows; only replace notification logic.
begin;

create or replace function public.gb_founder_notify_enabled(p_category text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_founder uuid;
  v_preferences public.founder_notification_preferences%rowtype;
begin
  if p_category not in ('all', 'requests', 'reports', 'staff_actions', 'community') or p_category is null then
    raise exception 'Unknown Founder notification category: %', p_category;
  end if;

  v_founder := public.gb_founder_user_id();
  if v_founder is null then
    raise warning 'Founder notification skipped: Founder account not found';
    return false;
  end if;

  select * into v_preferences
  from public.founder_notification_preferences
  where owner_id = v_founder;
  if not found then
    return true;
  end if;

  return v_preferences.notify_all and case p_category
    when 'all' then true
    when 'requests' then v_preferences.notify_requests
    when 'reports' then v_preferences.notify_reports
    when 'staff_actions' then v_preferences.notify_staff_actions
    when 'community' then v_preferences.notify_community
  end;
end;
$$;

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
set search_path = public, pg_temp
as $$
declare
  v_founder uuid;
  v_submitter_name text;
  v_subject text;
  v_full_body text;
begin
  if not public.gb_founder_notify_enabled(p_category) then
    return;
  end if;

  v_founder := public.gb_founder_user_id();
  if p_submitter_id is not null then
    select username into v_submitter_name from public.profiles where id = p_submitter_id;
    v_submitter_name := coalesce(v_submitter_name, 'Unknown user');
  else
    v_submitter_name := 'System';
  end if;

  v_subject := '[' || initcap(replace(p_category, '_', ' ')) || '] ' || p_title;
  v_full_body := 'Category: ' || initcap(replace(p_category, '_', ' ')) || chr(10)
    || 'Priority: ' || initcap(p_priority) || chr(10)
    || 'Submitted by: ' || v_submitter_name
    || case when p_submitter_id is not null then ' (' || p_submitter_id::text || ')' else '' end
    || chr(10) || 'Timestamp: ' || now()::text || chr(10)
    || 'Related: ' || coalesce(p_related_type, 'N/A') || ' ' || coalesce(p_related_id::text, 'N/A')
    || chr(10) || chr(10) || coalesce(p_body, '');

  -- The existing message-email trigger handles the pause and recipient preference.
  insert into public.messages (sender_id, recipient_id, sender_type, subject, body, message_type, related_type, related_id, is_read, is_archived)
  values (null, v_founder, 'system', v_subject, v_full_body, 'system', p_related_type, p_related_id, false, false);
exception when others then
  raise warning 'Founder notification failed (%): %', sqlstate, sqlerrm;
end;
$$;

create or replace function public.gb_notify_founder_suggestion()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('community', 'New Suggestion: ' || new.title,
    format('Suggestion #%s%sDetails: %s', new.id, chr(10), new.details),
    new.submitter_id, 'community_suggestion', null, 'normal');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_bug_report()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('reports', 'New Bug Report: ' || new.title,
    format('Bug report #%s%sDetails: %s', new.id, chr(10), new.details),
    new.reporter_id, 'community_bug_report', null, 'high');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_forum_report()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('reports', format('New Forum Report: %s #%s', new.target_type, new.target_id),
    format('Forum report #%s%sReason: %s', new.id, chr(10), new.reason),
    new.reporter_id, 'forum_report', null, 'high');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_staff_case()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('staff_actions', format('New Staff Case: %s', new.title),
    format('Case #%s (%s)%s%s', new.id, new.report_type, chr(10), new.description),
    new.reported_by, 'staff_case', null, 'high');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_match_review()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_team_name text;
begin
  select name into v_team_name from public.teams where id = new.team_id;
  perform public.gb_notify_founder('staff_actions', format('Match Decision Review Requested: %s', coalesce(v_team_name, 'Unknown team')),
    format('Review #%s%sReason: %s', new.id, chr(10), new.reason),
    new.submitted_by, 'match_decision_review', null, 'high');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_credit_request()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('requests', format('New Credit Request: %s credits', new.credits),
    format('Package: %s%sPrice: %s CAD', new.package_key, chr(10), new.price_cad),
    new.user_id, 'credit_request', new.id, 'normal');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_ambassador_app()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('requests', 'New Ambassador Application',
    format('Application #%s%sPitch: %s', new.id, chr(10), new.pitch),
    new.user_id, 'ambassador_application', null, 'normal');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_team_name_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('requests', format('Team Name Change Request: %s', new.old_name),
    format('Current name: %s%sRequested name: %s%sReason: %s',
      new.old_name, chr(10), new.requested_name, chr(10), new.reason),
    new.requested_by, 'team_name_change_request', new.id, 'normal');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_creator_request()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('requests', 'New Creator Profile Request',
    format('Request #%s%sTier: %s%sIdea: %s', new.id, chr(10), new.tier, chr(10), new.idea),
    new.user_id, 'creator_profile_request', null, 'normal');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_site_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('staff_actions', 'Staff Site Change Request',
    format('Request #%s%sDescription: %s', new.id, chr(10), new.description),
    new.requested_by, 'staff_site_change_request', null, 'high');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_tournament_dispute()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('reports', 'Tournament Dispute',
    format('Match: %s%sExplanation: %s', new.match_id, chr(10), new.explanation),
    new.raised_by, 'tournament_dispute', new.match_id, 'high');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_match_cancellation()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_notify_founder('requests', format('Match Cancellation Request: Match #%s', new.match_id),
    format('Requesting team: %s', new.requesting_team_id),
    null, 'match_cancellation_request', new.match_id, 'normal');
  return null;
end;
$$;

create or replace function public.gb_notify_founder_award_request()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_award_name text;
  v_recipient_name text;
begin
  select name into v_award_name from public.staff_award_catalog where id = new.award_id;
  select username into v_recipient_name from public.profiles where id = new.recipient_id;
  perform public.gb_notify_founder('requests',
    format('Award Request: %s for %s', coalesce(v_award_name, 'Award'),
      coalesce(v_recipient_name, case when new.recipient_team_id is not null then 'team ' || new.recipient_team_id::text else 'Unknown recipient' end)),
    format('Request #%s%sReason: %s', new.id, chr(10), new.reason),
    new.requested_by, 'staff_award_request', null, 'normal');
  return null;
end;
$$;

create or replace function public.gb_submit_community_feedback(p_type text, p_title text, p_details text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_title text := trim(p_title);
  v_details text := trim(p_details);
begin
  if v_user is null then raise exception 'Sign in to submit feedback.'; end if;
  if p_type is null or p_type not in ('Suggestion', 'Bug Report')
    or v_title is null or length(v_title) not between 4 and 160
    or v_details is null or length(v_details) not between 10 and 5000 then
    raise exception 'Enter a title and details within the allowed length.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':owner_feedback', 0));
  if (select count(*) from public.rate_limit_events
      where user_id = v_user and action = 'owner_feedback'
        and created_at > now() - interval '10 minutes') >= 3 then
    raise exception 'Too many submissions. Please wait before sending more feedback.';
  end if;
  if public.gb_founder_user_id() is null then
    raise exception 'The Founder inbox is unavailable.';
  end if;
  if not exists (select 1 from public.profiles where id = v_user and username is not null) then
    raise exception 'Complete your profile before submitting feedback.';
  end if;

  if p_type = 'Bug Report' then
    perform public.gb_submit_bug_finder_report(v_title, v_details);
  else
    insert into public.community_suggestions(submitter_id, title, details)
    values (v_user, v_title, v_details);
  end if;
  insert into public.rate_limit_events(user_id, action) values (v_user, 'owner_feedback');
end;
$$;

notify pgrst, 'reload schema';
commit;
