begin;

alter table public.profiles add column identity_display_preference text not null default 'username'
  check (identity_display_preference in ('username', 'gamertag'));
grant select (identity_display_preference) on public.profiles to anon, authenticated;

create function public.gb_human_gaming_account_id(p_account_id text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when trim(coalesce(p_account_id, '')) ~ '^[0-9]{17}$'
              then null else nullif(trim(p_account_id), '') end;
$$;
revoke all on function public.gb_human_gaming_account_id(text) from public, anon, authenticated;

-- This resolves saved account information, not proof of platform ownership.
create or replace function public.gb_gaming_account_id(
  p_user_id uuid, p_platform text, p_category text, p_game text
)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select public.gb_human_gaming_account_id(a.account_id) from public.gaming_accounts a
     where a.user_id = p_user_id and a.platform = p_platform
       and a.category = p_category and a.game = p_game
     order by a.updated_at desc, a.created_at desc limit 1),
    public.gb_human_gaming_account_id(case lower(coalesce(p_platform, ''))
      when 'xbox' then coalesce(nullif(trim(p.gt_xbox), ''), nullif(trim(p.xbox_gt), ''))
      when 'playstation' then coalesce(nullif(trim(p.gt_playstation), ''), nullif(trim(p.psn_gt), ''))
      when 'nintendo' then coalesce(nullif(trim(p.gt_nintendo), ''), nullif(trim(p.nintendo_gt), ''))
      when 'pc' then coalesce(nullif(trim(p.gt_pc), ''), nullif(trim(p.pc_gt), ''))
      else null
    end)
  ) from public.profiles p where p.id = p_user_id;
$$;
revoke all on function public.gb_gaming_account_id(uuid, text, text, text) from public, anon, authenticated;

create function public.gb_team_roster_identities(p_team_id uuid)
returns table(user_id uuid, display_name text, has_gaming_id boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.user_id,
    case when p.identity_display_preference = 'gamertag'
      then coalesce(public.gb_gaming_account_id(m.user_id, t.platform, t.category, t.game), p.username)
      else p.username end,
    public.gb_gaming_account_id(m.user_id, t.platform, t.category, t.game) is not null
  from public.team_members m
  join public.teams t on t.id = m.team_id
  join public.profiles p on p.id = m.user_id
  where m.team_id = p_team_id and not public.gb_is_qa_account(p.username, null);
$$;
revoke all on function public.gb_team_roster_identities(uuid) from public, anon, authenticated;
grant execute on function public.gb_team_roster_identities(uuid) to anon, authenticated;

create function public.gb_team_rosters_identities(p_team_ids uuid[])
returns table(team_id uuid, user_id uuid, display_name text, has_gaming_id boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_team_ids is null or cardinality(p_team_ids) > 100 then
    raise exception 'Supply at most 100 team IDs.';
  end if;
  return query
    select ids.id, roster.user_id, roster.display_name, roster.has_gaming_id
    from (select distinct unnest(p_team_ids) as id) ids
    cross join lateral public.gb_team_roster_identities(ids.id) roster
    where ids.id is not null;
end;
$$;
revoke all on function public.gb_team_rosters_identities(uuid[]) from public, anon, authenticated;
grant execute on function public.gb_team_rosters_identities(uuid[]) to anon, authenticated;

create function public.gb_match_roster_identities(p_team_id uuid, p_platform text, p_category text, p_game text)
returns table(user_id uuid, username text, account_id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.user_id, p.username, public.gb_gaming_account_id(m.user_id, t.platform, t.category, t.game)
  from public.teams t
  join public.team_members m on m.team_id = t.id
  join public.profiles p on p.id = m.user_id
  where t.id = p_team_id and t.platform = p_platform and t.category = p_category and t.game = p_game
    and auth.uid() is not null
    and exists (select 1 from public.team_members caller where caller.team_id = t.id and caller.user_id = auth.uid());
$$;
revoke all on function public.gb_match_roster_identities(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.gb_match_roster_identities(uuid, text, text, text) to authenticated;

create function public.gb_match_post_roster_identities(p_post_id uuid, p_viewer_team_id uuid)
returns table(user_id uuid, account_id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select player.user_id, public.gb_gaming_account_id(player.user_id, post.platform, post.category, post.game)
  from public.match_posts post
  join public.teams viewer on viewer.id = p_viewer_team_id
  cross join lateral unnest(post.posting_roster) as player(user_id)
  where post.id = p_post_id and post.status = 'open' and auth.uid() is not null
    and exists (select 1 from public.team_members member
      where member.team_id = viewer.id and member.user_id = auth.uid())
    and viewer.category = post.category and viewer.game = post.game and viewer.ladder = post.ladder
    and (viewer.platform = post.platform or (
      post.crossplay and viewer.platform = any(public.gb_ladder_platforms(post.category, post.game, post.platform))
    ));
$$;
revoke all on function public.gb_match_post_roster_identities(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gb_match_post_roster_identities(uuid, uuid) to authenticated;

revoke select on public.match_participants from public, anon, authenticated;
revoke select (account_id_at_match) on public.match_participants from public, anon, authenticated;
grant select (id, match_id, team_id, team_name_at_match, user_id, username_at_match,
  platform, category, game, created_at) on public.match_participants to anon, authenticated;
do $$
begin
  if has_column_privilege('anon', 'public.match_participants', 'account_id_at_match', 'select')
     or has_column_privilege('authenticated', 'public.match_participants', 'account_id_at_match', 'select') then
    raise exception 'Unexpected inherited access to match participant account IDs.';
  end if;
end;
$$;

create function public.gb_match_participant_identities(p_match_id uuid)
returns table(user_id uuid, account_id_at_match text)
language sql stable security definer set search_path = public, pg_temp as $$
  select mp.user_id, public.gb_human_gaming_account_id(mp.account_id_at_match)
  from public.match_participants mp
  where mp.match_id = p_match_id and auth.uid() is not null and (
    exists (select 1 from public.match_participants own where own.match_id = p_match_id and own.user_id = auth.uid())
    or exists (
      select 1 from public.matches match_row
      join public.teams t on t.id in (match_row.posting_team_id, match_row.accepting_team_id)
      where match_row.id = p_match_id and (
        t.owner_id = auth.uid() or exists (select 1 from public.team_members m
          where m.team_id = t.id and m.user_id = auth.uid())
      )
    )
    or public.has_staff_permission('match_review')
  );
$$;
revoke all on function public.gb_match_participant_identities(uuid) from public, anon, authenticated;
grant execute on function public.gb_match_participant_identities(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
