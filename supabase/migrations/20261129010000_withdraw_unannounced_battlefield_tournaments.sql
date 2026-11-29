do $$
begin
  if exists (
    select 1
    from public.tournaments t
    where t.id in (
      '1f659b23-caf0-4275-b4a9-aa9e4faa6bb2',
      '40b9e75e-1c19-47cf-9e98-85aa24abc81c'
    )
      and t.status <> 'cancelled'
      and (
        t.status <> 'upcoming'
        or t.starts_at is not null
        or exists (select 1 from public.tournament_registrations r where r.tournament_id = t.id)
        or exists (select 1 from public.tournament_player_registrations r where r.tournament_id = t.id)
      )
  ) then
    raise exception 'An unannounced Battlefield tournament has changed or has registrations; review it before withdrawing.';
  end if;

  update public.tournaments
  set status = 'cancelled', registration_open = false
  where id in (
    '1f659b23-caf0-4275-b4a9-aa9e4faa6bb2',
    '40b9e75e-1c19-47cf-9e98-85aa24abc81c'
  ) and status = 'upcoming';
end
$$;
