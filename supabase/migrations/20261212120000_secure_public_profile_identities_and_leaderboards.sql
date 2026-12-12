begin;

create or replace function public.gb_is_qa_account(p_username text, p_email text default null)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(
    p_username ilike 'qa.%'
    or trim(p_email) ilike '%@mailinator.com',
    false
  );
$$;
revoke all on function public.gb_is_qa_account(text, text) from public, anon, authenticated;
alter table public.profiles
  add column if not exists is_qa_account boolean
  generated always as (public.gb_is_qa_account(username, email)) stored;

do $$
declare
  v_column text;
  v_anon_columns text;
  v_auth_columns text;
begin
  if has_table_privilege('anon', 'public.profiles', 'select')
     or has_table_privilege('authenticated', 'public.profiles', 'select') then
    raise exception 'Unexpected profile table-level SELECT grant.';
  end if;

  select
    string_agg(format('%I', a.attname), ', ' order by a.attnum)
      filter (where has_column_privilege('anon', 'public.profiles', a.attname, 'select')),
    string_agg(format('%I', a.attname), ', ' order by a.attnum)
      filter (where has_column_privilege('authenticated', 'public.profiles', a.attname, 'select'))
  into v_anon_columns, v_auth_columns
  from pg_attribute a
  where a.attrelid = 'public.profiles'::regclass
    and a.attnum > 0
    and not a.attisdropped
    and a.attname not in (
      'xbox_gt', 'psn_gt', 'nintendo_gt', 'pc_gt',
      'gt_xbox', 'gt_playstation', 'gt_nintendo', 'gt_pc',
      'email', 'secondary_email', 'date_of_birth', 'full_name'
    );

  revoke select on public.profiles from public, anon, authenticated;
  revoke select (
    xbox_gt, psn_gt, nintendo_gt, pc_gt,
    gt_xbox, gt_playstation, gt_nintendo, gt_pc
  ) on public.profiles from public, anon, authenticated;

  if v_anon_columns is not null then
    execute 'grant select (' || v_anon_columns || ') on public.profiles to anon';
  end if;
  if v_auth_columns is not null then
    execute 'grant select (' || v_auth_columns || ') on public.profiles to authenticated';
  end if;
  grant select (is_qa_account) on public.profiles to anon, authenticated;

  foreach v_column in array array[
    'xbox_gt', 'psn_gt', 'nintendo_gt', 'pc_gt',
    'gt_xbox', 'gt_playstation', 'gt_nintendo', 'gt_pc'
  ] loop
    if has_column_privilege('anon', 'public.profiles', v_column, 'select')
       or has_column_privilege('authenticated', 'public.profiles', v_column, 'select') then
      raise exception 'Unexpected direct access to private profile gaming IDs.';
    end if;
  end loop;
end;
$$;

drop policy if exists gaming_accounts_public_read on public.gaming_accounts;
revoke select on public.gaming_accounts from public, anon;
revoke select (id, user_id, platform, category, game, account_id)
  on public.gaming_accounts from public, anon;
drop policy if exists "Linked profile IDs are public" on public.profile_linked_ids;
revoke select on public.profile_linked_ids from public, anon;
revoke select (id, user_id, service, account_id, created_at)
  on public.profile_linked_ids from public, anon;

do $$
begin
  if has_any_column_privilege('anon', 'public.gaming_accounts', 'select')
     or has_any_column_privilege('anon', 'public.profile_linked_ids', 'select')
     or exists (
       select 1
       from pg_policies
       where schemaname = 'public'
         and (
           (tablename = 'gaming_accounts' and policyname = 'gaming_accounts_public_read')
           or (tablename = 'profile_linked_ids' and policyname = 'Linked profile IDs are public')
         )
         and cmd in ('SELECT', 'ALL')
     ) then
    raise exception 'Anonymous gaming-account reads remain enabled.';
  end if;
end;
$$;

create function public.gb_public_profile_identity(p_user_id uuid)
returns table(platform text, display_name text, is_gamertag boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with selected_platform as (
    select p.id, p.username, p.email, p.identity_display_preference,
      p.gt_xbox, p.xbox_gt, p.gt_playstation, p.psn_gt,
      p.gt_nintendo, p.nintendo_gt, p.gt_pc, p.pc_gt,
      case
        when p.favorite_system ilike 'xbox%' then 'xbox'
        when p.favorite_system ilike 'playstation%' then 'playstation'
        when p.favorite_system ilike 'nintendo%' then 'nintendo'
        when p.favorite_system ilike 'pc%' then 'pc'
        else null
      end as platform
    from public.profiles p
    where p.id = p_user_id
  ),
  selected_account as (
    select p.*,
      coalesce(
        (
          select nullif(trim(a.account_id), '')
          from public.gaming_accounts a
          where a.user_id = p.id and a.platform = p.platform
            and (p.platform <> 'pc' or trim(a.account_id) !~ '^[0-9]{17}$')
          order by a.updated_at desc, a.created_at desc
          limit 1
        ),
        case p.platform
          when 'xbox' then coalesce(nullif(trim(p.gt_xbox), ''), nullif(trim(p.xbox_gt), ''))
          when 'playstation' then coalesce(nullif(trim(p.gt_playstation), ''), nullif(trim(p.psn_gt), ''))
          when 'nintendo' then coalesce(nullif(trim(p.gt_nintendo), ''), nullif(trim(p.nintendo_gt), ''))
          when 'pc' then
            case
              when coalesce(nullif(trim(p.gt_pc), ''), nullif(trim(p.pc_gt), '')) ~ '^[0-9]{17}$' then null
              else coalesce(nullif(trim(p.gt_pc), ''), nullif(trim(p.pc_gt), ''))
            end
          else null
        end
      ) as account_id
    from selected_platform p
  )
  select
    case when p.identity_display_preference = 'gamertag' and p.account_id is not null
      then p.platform else null end,
    case when p.identity_display_preference = 'gamertag' and p.account_id is not null
      then p.account_id else coalesce(p.username, 'Player') end,
    coalesce(p.identity_display_preference = 'gamertag' and p.account_id is not null, false)
  from selected_account p
  where not public.gb_is_qa_account(p.username, p.email);
$$;
revoke all on function public.gb_public_profile_identity(uuid) from public, anon, authenticated;
grant execute on function public.gb_public_profile_identity(uuid) to anon, authenticated;

create function public.gb_public_activity_text(p_kind text, p_text text, p_user_ids uuid[])
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_names text[];
  v_display_name text;
begin
  if p_kind = 'award' and coalesce(cardinality(p_user_ids), 0) = 1 then
    select identity.display_name
    into v_display_name
    from public.gb_public_profile_identity(p_user_ids[1]) identity;

    if position(' earned ' in coalesce(p_text, '')) > 0 then
      return coalesce(v_display_name, 'A player') || substring(p_text from position(' earned ' in p_text));
    end if;
    return coalesce(v_display_name, 'A player') || ' earned an award';
  end if;

  if p_kind = 'friend' and coalesce(cardinality(p_user_ids), 0) = 2 then
    select array_agg(coalesce(identity.display_name, 'A player') order by player.ordinality)
    into v_names
    from unnest(p_user_ids) with ordinality as player(id, ordinality)
    left join lateral public.gb_public_profile_identity(player.id) identity on true;

    return v_names[1] || ' and ' || v_names[2] || ' are now friends';
  end if;

  return p_text;
end;
$$;
revoke all on function public.gb_public_activity_text(text, text, uuid[]) from public, anon, authenticated;

create function public.gb_player_xp_leaderboard(p_limit integer default 100, p_recent_days integer default null)
returns table(player_id uuid, username text, xp integer, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Leaderboard limit must be between 1 and 100.';
  end if;
  if p_recent_days is not null and (p_recent_days < 1 or p_recent_days > 3650) then
    raise exception 'Recent-player window must be between 1 and 3650 days.';
  end if;

  return query
    select p.id, p.username, p.xp::integer, p.created_at
    from public.profiles p
    where p.xp > 0
      and not public.gb_is_qa_account(p.username, p.email)
      and (p_recent_days is null or p.created_at >= now() - make_interval(days => p_recent_days))
    order by p.xp desc, p.created_at asc, p.id
    limit p_limit;
end;
$$;
revoke all on function public.gb_player_xp_leaderboard(integer, integer) from public, anon, authenticated;
grant execute on function public.gb_player_xp_leaderboard(integer, integer) to anon, authenticated;

create function public.gb_player_activity_leaderboard(p_limit integer default 50)
returns table(player_id uuid, username text, matches integer)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'Active-player limit must be between 1 and 50.';
  end if;

  return query
    select p.id, p.username, count(*)::integer
    from public.match_participants mp
    join public.profiles p on p.id = mp.user_id
    where not public.gb_is_qa_account(p.username, p.email)
    group by p.id, p.username
    order by count(*) desc, p.username, p.id
    limit p_limit;
end;
$$;
revoke all on function public.gb_player_activity_leaderboard(integer) from public, anon, authenticated;
grant execute on function public.gb_player_activity_leaderboard(integer) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
