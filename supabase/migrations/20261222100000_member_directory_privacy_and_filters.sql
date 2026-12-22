begin;

create or replace function public.gb_member_directory(
  p_search text default null,
  p_game text default null,
  p_platform text default null,
  p_team text default null,
  p_rank text default null,
  p_active text default null,
  p_sort text default 'active',
  p_page integer default 1,
  p_page_size integer default 12
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_page integer;
  v_page_size integer;
  v_total jsonb;
  v_rank_low integer := 0;
  v_rank_high integer := 2147483647;
  v_tier integer;
  v_n_low integer;
  v_n_high integer;
begin
  v_page := greatest(coalesce(p_page, 1), 1);
  v_page_size := least(greatest(coalesce(p_page_size, 12), 1), 24);

  if p_team is not null and p_team not in ('any', 'with', 'without') then
    raise exception 'Invalid team filter';
  end if;
  if p_active is not null and p_active not in ('any', '7', '30', '90') then
    raise exception 'Invalid activity filter';
  end if;
  if p_sort is not null and p_sort not in ('active', 'newest', 'rank', 'username') then
    raise exception 'Invalid directory sort';
  end if;

  v_tier := case lower(coalesce(p_rank, ''))
    when 'rookie' then 0
    when 'contender' then 1
    when 'challenger' then 2
    when 'striker' then 3
    when 'veteran' then 4
    when 'ace' then 5
    when 'commander' then 6
    when 'phantom' then 7
    when 'titan' then 8
    when 'legend' then 9
    else null
  end;

  if nullif(trim(coalesce(p_rank, '')), '') is not null and p_rank <> 'any' and v_tier is null then
    raise exception 'Invalid rank filter';
  end if;

  if v_tier is not null then
    v_n_low := v_tier * 5;
    v_n_high := least((v_tier + 1) * 5, 50);
    v_rank_low := 100 * v_n_low + 40 * v_n_low * greatest(v_n_low - 1, 0);
    v_rank_high := case
      when v_tier = 9 then 2147483647
      else 100 * v_n_high + 40 * v_n_high * greatest(v_n_high - 1, 0)
    end;
  end if;

  with match_players as (
    select m.id, m.completed_at, player.user_id, true as won
    from public.matches m
    cross join lateral unnest(coalesce(m.winning_user_ids, '{}'::uuid[])) player(user_id)
    where m.completed_at is not null and m.finalized = true
      and m.winning_team_id is not null and lower(m.status) = 'completed'
    union
    select m.id, m.completed_at, player.user_id, false as won
    from public.matches m
    cross join lateral unnest(coalesce(m.losing_user_ids, '{}'::uuid[])) player(user_id)
    where m.completed_at is not null and m.finalized = true
      and m.winning_team_id is not null and lower(m.status) = 'completed'
  ),
  player_activity as (
    select user_id, count(*) filter (where won)::integer as wins,
      count(*) filter (where not won)::integer as losses, max(completed_at) as last_active
    from match_players
    group by user_id
  ),
  eligible as (
    select
      p.id,
      p.username,
      p.country,
      p.location,
      p.avatar_url,
      p.created_at,
      case when coalesce(p.stats_public, true)
        then coalesce(activity.wins, 0)
        else 0
      end as wins,
      case when coalesce(p.stats_public, true)
        then coalesce(activity.losses, 0)
        else 0
      end as losses,
      case when coalesce(p.stats_public, true)
        then (coalesce(activity.wins, 0) * 25 + coalesce(activity.losses, 0) * 5)
        else null
      end as xp,
      case when coalesce(p.stats_public, true)
        then activity.last_active
        else null
      end as last_active,
      case when coalesce(p.stats_public, true)
        and activity.last_active >= now() - interval '30 days'
        then true
        else false
      end as recently_active,
      case when coalesce(visibility.teams, true) then exists (
        select 1
        from public.team_members tm
        where tm.user_id = p.id
      ) or exists (
        select 1
        from public.teams t
        where t.owner_id = p.id
      ) else null end as has_team
    from public.profiles p
    left join player_activity activity on activity.user_id = p.id
    left join public.profile_list_visibility visibility on visibility.user_id = p.id
    where coalesce(p.username, '') <> ''
      and not coalesce(p.suspended, false)
      and not coalesce(p.is_qa_account, false)
      and (
        nullif(trim(coalesce(p_search, '')), '') is null
        or strpos(lower(p.username), lower(trim(p_search))) > 0
      )
      and (
        (nullif(trim(coalesce(p_game, '')), '') is null
          and nullif(trim(coalesce(p_platform, '')), '') is null)
        or exists (
          select 1
          from public.gaming_accounts ga
          join lateral public.gb_public_profile_identity(p.id) identity
            on identity.is_gamertag and identity.platform = ga.platform
            and identity.display_name = trim(ga.account_id)
          where ga.user_id = p.id
            and (nullif(trim(coalesce(p_game, '')), '') is null or ga.game = p_game)
            and (nullif(trim(coalesce(p_platform, '')), '') is null or ga.platform = p_platform)
        )
      )
      and (
        coalesce(p_team, 'any') = 'any'
        or (
          coalesce(visibility.teams, true)
          and (
            (p_team = 'with' and (
              exists (select 1 from public.team_members tm where tm.user_id = p.id)
              or exists (select 1 from public.teams t where t.owner_id = p.id)
            ))
            or (p_team = 'without'
              and not exists (select 1 from public.team_members tm where tm.user_id = p.id)
              and not exists (select 1 from public.teams t where t.owner_id = p.id))
          )
        )
      )
      and (
        v_tier is null
        or (
          coalesce(p.stats_public, true)
          and (coalesce(activity.wins, 0) * 25 + coalesce(activity.losses, 0) * 5) >= v_rank_low
          and (coalesce(activity.wins, 0) * 25 + coalesce(activity.losses, 0) * 5) < v_rank_high
        )
      )
      and (
        coalesce(p_active, 'any') = 'any'
        or (
          coalesce(p.stats_public, true)
          and activity.last_active is not null
          and activity.last_active >= now() - (
            case p_active
              when '7' then interval '7 days'
              when '30' then interval '30 days'
              when '90' then interval '90 days'
              else interval '0 days'
            end
          )
        )
      )
  ),
  counted as (
    select count(*)::integer as total
    from eligible
  )
  select jsonb_build_object(
    'players', coalesce((
      select jsonb_agg(row_to_json(page_row))
      from (
        select
          e.id,
          e.username,
          e.country,
          e.location,
          e.avatar_url,
          e.created_at,
          e.wins,
          e.losses,
          e.xp,
          e.recently_active,
          e.has_team
        from eligible e
        order by
          case when coalesce(p_sort, 'active') = 'active' then e.last_active end desc nulls last,
          case when coalesce(p_sort, 'active') = 'newest' then e.created_at end desc nulls last,
          case when coalesce(p_sort, 'active') = 'rank' then e.xp end desc nulls last,
          case when coalesce(p_sort, 'active') = 'username' then lower(e.username) end asc,
          lower(e.username) asc,
          e.id asc
        offset ((least(v_page, greatest(ceil((select counted.total from counted)::numeric / v_page_size)::integer, 1)) - 1)::bigint * v_page_size)
        limit v_page_size
      ) page_row
    ), '[]'::jsonb),
    'total', (select counted.total from counted),
    'page', least(v_page, greatest(ceil((select counted.total from counted)::numeric / v_page_size)::integer, 1)),
    'pageSize', v_page_size,
    'totalPages', greatest(ceil((select counted.total from counted)::numeric / v_page_size)::integer, 1)
  )
  into v_total;

  return v_total;
end;
$$;

revoke all on function public.gb_member_directory(text, text, text, text, text, text, text, integer, integer) from public;
grant execute on function public.gb_member_directory(text, text, text, text, text, text, text, integer, integer) to public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
