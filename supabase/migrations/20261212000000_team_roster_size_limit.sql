-- Team roster size limit.
-- Product rule: a team roster holds at most 8 players, except where the
-- team's ladder itself requires a larger match roster (e.g. Battlefield 6
-- shared Team Ladder formats up to 32v32). Previously nothing enforced any
-- cap: the invite-accept path inserted members without a size check.
-- Existing rosters are untouched; the trigger only blocks inserts that
-- would exceed the cap.

create or replace function public.gb_enforce_team_roster_size_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_team public.teams%rowtype;
  v_cap integer := 8;
  v_count integer;
begin
  if tg_op <> 'INSERT' then
    return new;
  end if;

  select * into v_team
  from public.teams
  where id = new.team_id
  for update;
  if not found then
    return new;
  end if;

  if v_team.category = 'battlefield' and v_team.game = 'battlefield-6' and v_team.ladder = 'team' then
    v_cap := 32;
  else
    v_cap := greatest(8, coalesce(
      nullif((regexp_match(lower(coalesce(v_team.ladder, '')), '([0-9]+)v'))[1], '')::integer,
      8
    ));
  end if;

  select count(*) into v_count
  from public.team_members
  where team_id = new.team_id;

  if v_count >= v_cap then
    raise exception 'Team roster is full (maximum % players).', v_cap;
  end if;

  return new;
end;
$$;

drop trigger if exists team_members_roster_size_limit on public.team_members;
create trigger team_members_roster_size_limit
before insert on public.team_members
for each row execute function public.gb_enforce_team_roster_size_limit();
