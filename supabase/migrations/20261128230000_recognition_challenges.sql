-- Recognition challenges: streaks, rivalries, comebacks, team participation, milestones.
-- These complement the existing daily/weekly/monthly challenges without making everything a grind.

-- 1) New recognition awards (auto-granted milestones).
insert into public.staff_award_catalog (name, award_group, purpose, exclusive, auto_award) values
  ('Win Streak Trophy', 'Recognition', 'Win 3 ladder matches in a row.', false, true),
  ('Unstoppable Trophy', 'Recognition', 'Win 5 ladder matches in a row.', false, true),
  ('Dominant Force Trophy', 'Recognition', 'Win 10 ladder matches in a row.', false, true),
  ('Rival Slayer Trophy', 'Recognition', 'Beat the same opponent 3 times.', false, true),
  ('Nemesis Trophy', 'Recognition', 'Beat the same opponent 5 times.', false, true),
  ('Comeback Kid Trophy', 'Recognition', 'Win straight after a loss 3 times.', false, true),
  ('Resilient Trophy', 'Recognition', 'Win straight after a loss 5 times.', false, true),
  ('Team Player Trophy', 'Recognition', 'Play 10 ladder matches as part of a team.', false, true),
  ('Squad Leader Trophy', 'Recognition', 'Play 25 ladder matches as part of a team.', false, true),
  ('Ladder Climber Trophy', 'Recognition', 'Win 10 ladder matches in a calendar month.', false, true),
  ('Ladder Ascent Trophy', 'Recognition', 'Win 25 ladder matches in a calendar month.', false, true),
  ('Season Regular Trophy', 'Recognition', 'Play 15 ladder matches in a calendar month.', false, true)
on conflict (name) do update set
  award_group = excluded.award_group,
  purpose = excluded.purpose,
  exclusive = excluded.exclusive,
  auto_award = excluded.auto_award;

-- 2) Extend window stats with streak / rivalry / comeback / team participation.
create or replace function public.gb_challenge_window_stats(p_user uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ordered as (
    select
      m.completed_at,
      (m.winning_user_ids @> array[p_user]) as won,
      m.winning_user_ids,
      m.losing_user_ids,
      m.winning_team_id,
      m.losing_team_id,
      row_number() over (order by m.completed_at) as rn
    from public.matches m
    where m.result_processed and m.rankings_applied and m.completed_at >= p_from and m.completed_at < p_to
      and (m.winning_user_ids @> array[p_user] or m.losing_user_ids @> array[p_user])
  ),
  streaks as (
    select
      coalesce(max(case when won then run_len else 0 end), 0) as win_streak,
      coalesce(sum(case when not won and lag_won then 1 else 0 end), 0) as bounce_backs
    from (
      select won,
        count(*) over (partition by won, grp) as run_len,
        lag(won) over (order by rn) as lag_won
      from (
        select won, rn, rn - row_number() over (partition by won order by rn) as grp
        from ordered
      ) g
    ) s
  ),
  rivalries as (
    select coalesce(sum(wins), 0) as rival_wins
    from (
      select
        coalesce(
          (select array_agg(x order by x) from unnest(winning_user_ids || losing_user_ids) x where x <> p_user),
          '{}'
        ) as opponent_ids,
        count(*) as wins
      from ordered
      where won
      group by opponent_ids
    ) r
  ),
  team_matches as (
    select count(*) as team_matches
    from ordered
    where (winning_team_id is not null and losing_team_id is not null)
  )
  select jsonb_build_object(
    'matches', (select count(*) from ordered),
    'wins', (select count(*) from ordered where won),
    'win_streak', (select win_streak from streaks),
    'rival_wins', (select rival_wins from rivalries),
    'bounce_backs', (select bounce_backs from streaks),
    'team_matches', (select team_matches from team_matches),
    'forum_items',
      (select count(*) from public.forum_posts where user_id = p_user and not hidden and created_at >= p_from and created_at < p_to)
      + (select count(*) from public.forum_replies where user_id = p_user and not hidden and created_at >= p_from and created_at < p_to),
    'friends', (select count(*) from public.friend_requests f where f.status = 'accepted'
      and (f.requester_id = p_user or f.recipient_id = p_user)
      and coalesce(f.responded_at, f.created_at) >= p_from and coalesce(f.responded_at, f.created_at) < p_to),
    'active_days', (select count(*) from public.gb_player_active_dates(p_user) d
      where d >= (p_from at time zone 'UTC')::date and d < (p_to at time zone 'UTC')::date)
  );
$$;
revoke all on function public.gb_challenge_window_stats(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- 3) Extend totals with all-time recognition stats (for milestone trophies).
create or replace function public.gb_challenge_totals(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with active as (
    select d, d - (row_number() over (order by d))::int as island from public.gb_player_active_dates(p_user) d
  ),
  islands as (
    select count(*) as length, max(d) as last_day from active group by island
  ),
  daily as (
    select (m.completed_at at time zone 'UTC')::date from public.matches m
    where m.result_processed and m.rankings_applied and m.completed_at is not null
      and (m.winning_user_ids @> array[p_user] or m.losing_user_ids @> array[p_user])
    union
    select (p.created_at at time zone 'UTC')::date from public.forum_posts p where p.user_id = p_user and not p.hidden
    union
    select (r.created_at at time zone 'UTC')::date from public.forum_replies r where r.user_id = p_user and not r.hidden
  ),
  match_order as (
    select
      completed_at,
      (winning_user_ids @> array[p_user]) as won,
      winning_user_ids,
      losing_user_ids,
      winning_team_id,
      losing_team_id,
      row_number() over (order by completed_at) as rn
    from public.matches
    where result_processed and rankings_applied and completed_at is not null
      and (winning_user_ids @> array[p_user] or losing_user_ids @> array[p_user])
  ),
  best_streak as (
    select coalesce(max(case when won then run_len else 0 end), 0) as best_win_streak
    from (
      select won, count(*) over (partition by won, grp) as run_len
      from (
        select won, rn, rn - row_number() over (partition by won order by rn) as grp
        from match_order
      ) g
    ) s
  ),
  rival as (
    select coalesce(sum(wins), 0) as total_rival_wins
    from (
      select coalesce(
        (select array_agg(x order by x) from unnest(winning_user_ids || losing_user_ids) x where x <> p_user),
        '{}'
      ) as opponent_ids, count(*) as wins
      from match_order where won group by opponent_ids
    ) r
  ),
  comebacks as (
    select coalesce(sum(case when not won and lag_won then 1 else 0 end), 0) as total_bounce_backs
    from (select won, lag(won) over (order by rn) as lag_won from match_order) s
  ),
  team_count as (
    select count(*) as total_team_matches from match_order where winning_team_id is not null and losing_team_id is not null
  ),
  month_best as (
    select coalesce(max(wins), 0) as best_month_wins
    from (
      select (completed_at at time zone 'UTC')::date as d, count(*) filter (where won) as wins
      from match_order group by d
    ) m
  )
  select jsonb_build_object(
    'daily_completions', (select count(*) from daily),
    'active_days', (select count(*) from active),
    'longest_streak', coalesce((select max(length) from islands), 0),
    'current_streak', coalesce((select length from islands
      where last_day >= (now() at time zone 'UTC')::date - 1 order by last_day desc limit 1), 0),
    'weekly_completions', (select count(*) from public.player_challenge_completions c
      join public.player_challenges pc on pc.id = c.challenge_id where c.user_id = p_user and pc.cadence = 'weekly'),
    'monthly_completions', (select count(*) from public.player_challenge_completions c
      join public.player_challenges pc on pc.id = c.challenge_id where c.user_id = p_user and pc.cadence = 'monthly'),
    'forum_items', (select count(*) from public.forum_posts where user_id = p_user and not hidden)
      + (select count(*) from public.forum_replies where user_id = p_user and not hidden),
    'forum_threads', (select count(*) from public.forum_posts where user_id = p_user and not hidden),
    'friends', (select count(distinct case when f.requester_id = p_user then f.recipient_id else f.requester_id end)
      from public.friend_requests f where f.status = 'accepted' and (f.requester_id = p_user or f.recipient_id = p_user)),
    'suggestions', (select count(*) from public.community_suggestions where submitter_id = p_user),
    'best_win_streak', (select best_win_streak from best_streak),
    'total_rival_wins', (select total_rival_wins from rival),
    'total_bounce_backs', (select total_bounce_backs from comebacks),
    'total_team_matches', (select total_team_matches from team_count),
    'best_month_wins', (select best_month_wins from month_best)
  );
$$;
revoke all on function public.gb_challenge_totals(uuid) from public, anon, authenticated;

-- 4) Grant the new milestone trophies in the reconcile loop.
create or replace function public.gb_reconcile_challenge_trophies(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_challenge record;
  v_totals jsonb;
  v_award record;
begin
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':challenge_trophies', 0));

  for v_challenge in
    select pc.* from public.player_challenges pc
    where pc.starts_at <= now() and pc.ends_at > now() - interval '7 days'
      and not exists (select 1 from public.player_challenge_completions c where c.user_id = p_user and c.challenge_id = pc.id)
    order by pc.starts_at
  loop
    if public.gb_challenge_requirements_met(
      public.gb_challenge_window_stats(p_user, v_challenge.starts_at, v_challenge.ends_at), v_challenge.requirements
    ) then
      insert into public.player_challenge_completions (user_id, challenge_id) values (p_user, v_challenge.id)
      on conflict do nothing;
      perform public.gb_grant_auto_award(p_user, v_challenge.award_name);
    end if;
  end loop;

  v_totals := public.gb_challenge_totals(p_user);
  for v_award in
    select * from (values
      ('Daily Spark Trophy', 'daily_completions', 1), ('Daily Grind Trophy', 'daily_completions', 7),
      ('Daily Devotion Trophy', 'daily_completions', 30), ('Dawn Immortal Trophy', 'daily_completions', 100),
      ('Weekly Warrior Trophy', 'weekly_completions', 1), ('Weekly Vanguard Trophy', 'weekly_completions', 4),
      ('Weekly Warlord Trophy', 'weekly_completions', 8),
      ('Monthly Mainstay Trophy', 'monthly_completions', 1), ('Lunar Legend Trophy', 'monthly_completions', 3),
      ('Eclipse Eternal Trophy', 'monthly_completions', 6),
      ('Hot Streak Trophy', 'longest_streak', 3), ('On Fire Trophy', 'longest_streak', 7),
      ('Inferno Trophy', 'longest_streak', 30), ('Eternal Flame Trophy', 'longest_streak', 100),
      ('Familiar Face Trophy', 'active_days', 25), ('Loyal Legion Trophy', 'active_days', 100),
      ('Year of Battles Trophy', 'active_days', 365),
      ('First Word Trophy', 'forum_items', 1), ('Forum Voice Trophy', 'forum_items', 25),
      ('Forum Legend Trophy', 'forum_items', 100), ('Conversation Starter Trophy', 'forum_threads', 5),
      ('Squad Up Trophy', 'friends', 1), ('Social Butterfly Trophy', 'friends', 10),
      ('Bright Idea Trophy', 'suggestions', 1),
      ('Win Streak Trophy', 'best_win_streak', 3), ('Unstoppable Trophy', 'best_win_streak', 5),
      ('Dominant Force Trophy', 'best_win_streak', 10),
      ('Rival Slayer Trophy', 'total_rival_wins', 3), ('Nemesis Trophy', 'total_rival_wins', 5),
      ('Comeback Kid Trophy', 'total_bounce_backs', 3), ('Resilient Trophy', 'total_bounce_backs', 5),
      ('Team Player Trophy', 'total_team_matches', 10), ('Squad Leader Trophy', 'total_team_matches', 25),
      ('Ladder Climber Trophy', 'best_month_wins', 10), ('Ladder Ascent Trophy', 'best_month_wins', 25)
    ) as awards(name, stat, need)
    where coalesce((v_totals ->> awards.stat)::bigint, 0) >= awards.need
  loop
    perform public.gb_grant_auto_award(p_user, v_award.name);
  end loop;
end;
$$;
revoke all on function public.gb_reconcile_challenge_trophies(uuid) from public, anon, authenticated;

-- 5) Seed new recognition challenges (weekly/monthly, recognition-focused).
insert into public.player_challenges (id, cadence, title, description, starts_at, ends_at, requirements, award_name) values
  ('2026-w48-win-streak', 'weekly', 'Win Streak', 'Win 3 ladder matches in a row this week.', '2026-11-23 00:00+00', '2026-11-30 00:00+00', '{"win_streak":3}', 'Win Streak Trophy'),
  ('2026-w48-rivalry', 'weekly', 'Rivalry', 'Beat the same opponent twice this week.', '2026-11-23 00:00+00', '2026-11-30 00:00+00', '{"rival_wins":2}', 'Rival Slayer Trophy'),
  ('2026-11-team-player', 'monthly', 'Team Player', 'Play 10 ladder matches as part of a team in November.', '2026-11-01 00:00+00', '2026-12-01 00:00+00', '{"team_matches":10}', 'Team Player Trophy'),
  ('2026-11-ladder-climber', 'monthly', 'Ladder Climber', 'Win 10 ladder matches in November.', '2026-11-01 00:00+00', '2026-12-01 00:00+00', '{"wins":10}', 'Ladder Climber Trophy'),
  ('2026-12-comeback', 'monthly', 'Comeback', 'Win straight after a loss 3 times in December.', '2026-12-01 00:00+00', '2027-01-01 00:00+00', '{"bounce_backs":3}', 'Comeback Kid Trophy'),
  ('2026-12-rivalry', 'monthly', 'Rivalry', 'Beat the same opponent 3 times in December.', '2026-12-01 00:00+00', '2027-01-01 00:00+00', '{"rival_wins":3}', 'Rival Slayer Trophy')
on conflict (id) do update set
  cadence = excluded.cadence,
  title = excluded.title,
  description = excluded.description,
  starts_at = excluded.starts_at,
  ends_at = excluded.ends_at,
  requirements = excluded.requirements,
  award_name = excluded.award_name;

notify pgrst, 'reload schema';