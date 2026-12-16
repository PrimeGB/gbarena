begin;

create function public.gb_require_ladder_gaming_id()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_team public.teams%rowtype;
begin
  if tg_op = 'UPDATE' and (new.team_id, new.user_id) is not distinct from (old.team_id, old.user_id) then
    return new;
  end if;
  select * into v_team from public.teams where id = new.team_id;
  if not found then raise exception 'Team not found.'; end if;
  if public.gb_gaming_account_id(new.user_id, v_team.platform, v_team.category, v_team.game) is null then
    raise exception 'A linked gaming ID for this team system and game is required. Add your gamertag in Account / Profile.';
  end if;
  return new;
end;
$$;
revoke all on function public.gb_require_ladder_gaming_id() from public, anon, authenticated;
create trigger team_members_require_ladder_gaming_id
  before insert or update of team_id, user_id on public.team_members
  for each row execute function public.gb_require_ladder_gaming_id();

create function public.gb_require_ladder_gaming_ids_on_team_change()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (new.owner_id, new.platform, new.category, new.game)
    is not distinct from (old.owner_id, old.platform, old.category, old.game) then return new; end if;
  if (new.owner_id is not null and public.gb_gaming_account_id(new.owner_id, new.platform, new.category, new.game) is null)
    or exists (
      select 1 from public.team_members m where m.team_id = old.id
        and public.gb_gaming_account_id(m.user_id, new.platform, new.category, new.game) is null
    ) then
    raise exception 'Every team member needs a linked gaming ID for the new team system and game.';
  end if;
  return new;
end;
$$;
revoke all on function public.gb_require_ladder_gaming_ids_on_team_change() from public, anon, authenticated;
create trigger teams_require_ladder_gaming_ids_on_change
  before update of owner_id, platform, category, game on public.teams
  for each row execute function public.gb_require_ladder_gaming_ids_on_team_change();

notify pgrst, 'reload schema';
commit;
