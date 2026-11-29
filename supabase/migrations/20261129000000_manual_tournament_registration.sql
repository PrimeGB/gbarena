alter table public.tournaments
  add column registration_open boolean not null default false;

alter table public.tournaments
  add constraint tournament_registration_requires_date
  check (not registration_open or starts_at is not null);

create function public.gb_guard_tournament_registration_setting()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.registration_open and (tg_op = 'INSERT' or not old.registration_open) then
    if new.status <> 'upcoming' or new.starts_at is null or new.starts_at <= now() then
      raise exception 'Set a future tournament date before opening registration.';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.gb_guard_tournament_registration_setting() from public, anon, authenticated;
create trigger guard_tournament_registration_setting
  before insert or update on public.tournaments
  for each row execute function public.gb_guard_tournament_registration_setting();

create function public.gb_guard_tournament_registration()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t public.tournaments%rowtype;
begin
  select * into t from public.tournaments where id = new.tournament_id for update;
  if not found or not t.registration_open or t.status <> 'upcoming'
    or t.starts_at is null or t.starts_at <= now() then
    raise exception 'Registration is closed for this tournament.';
  end if;
  return new;
end;
$$;

revoke all on function public.gb_guard_tournament_registration() from public, anon, authenticated;
create trigger guard_tournament_team_registration
  before insert on public.tournament_registrations
  for each row execute function public.gb_guard_tournament_registration();
create trigger guard_tournament_player_registration
  before insert on public.tournament_player_registrations
  for each row execute function public.gb_guard_tournament_registration();

notify pgrst, 'reload schema';
