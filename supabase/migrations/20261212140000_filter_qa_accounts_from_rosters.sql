create or replace function public.gb_team_roster_identities(p_team_id uuid)
returns table(user_id uuid, display_name text, has_gaming_id boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    member.user_id,
    case
      when profile.identity_display_preference = 'gamertag'
        then coalesce(
          public.gb_gaming_account_id(member.user_id, team.platform, team.category, team.game),
          profile.username
        )
      else profile.username
    end,
    public.gb_gaming_account_id(member.user_id, team.platform, team.category, team.game) is not null
  from public.team_members member
  join public.teams team on team.id = member.team_id
  join public.profiles profile on profile.id = member.user_id
  where member.team_id = p_team_id
    and not profile.is_qa_account;
$$;
revoke all on function public.gb_team_roster_identities(uuid) from public, anon, authenticated;
grant execute on function public.gb_team_roster_identities(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
