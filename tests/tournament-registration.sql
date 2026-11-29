begin;

create temporary table team_registration_probe (tournament_id uuid);
create temporary table player_registration_probe (tournament_id uuid);
create trigger registration_guard before insert on team_registration_probe
  for each row execute function public.gb_guard_tournament_registration();
create trigger registration_guard before insert on player_registration_probe
  for each row execute function public.gb_guard_tournament_registration();

do $$
declare
  event_id uuid := gen_random_uuid();
  rejected boolean;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  insert into public.tournaments (id, title, starts_at, status)
  values (event_id, 'Rollback-only registration test', null, 'upcoming');

  if (select registration_open from public.tournaments where id = event_id) then
    raise exception 'New tournaments must start closed';
  end if;
  rejected := false;
  begin
    update public.tournaments set registration_open = true where id = event_id;
  exception when raise_exception then
    if sqlerrm not like '%future tournament date%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'An undated tournament was opened'; end if;

  update public.tournaments set starts_at = now() + interval '1 day' where id = event_id;
  for i in 1..2 loop
    rejected := false;
    begin
      if i = 1 then
        insert into team_registration_probe values (event_id);
      else
        insert into player_registration_probe values (event_id);
      end if;
    exception when raise_exception then
      if sqlerrm not like '%Registration is closed%' then raise; end if;
      rejected := true;
    end;
    if not rejected then raise exception 'Setting a date automatically opened registration'; end if;
  end loop;

  update public.tournaments set registration_open = true where id = event_id;
  insert into team_registration_probe values (event_id);
  insert into player_registration_probe values (event_id);
  update public.tournaments set registration_open = false where id = event_id;
  rejected := false;
  begin
    insert into player_registration_probe values (event_id);
  exception when raise_exception then
    if sqlerrm not like '%Registration is closed%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'Closed registration accepted an entrant'; end if;
end;
$$;

rollback;
