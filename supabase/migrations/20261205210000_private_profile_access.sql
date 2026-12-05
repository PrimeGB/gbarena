create or replace function public.gb_private_profile(p_user_id uuid default null)
returns table (email text, secondary_email text, date_of_birth date, full_name text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_caller);
begin
  if v_caller is null then
    raise exception 'Not authorized to view private profile details' using errcode = '42501';
  end if;
  if v_target is distinct from v_caller then
    perform public.owner_require_access();
  end if;

  return query
    select p.email, p.secondary_email, p.date_of_birth, p.full_name
    from public.profiles p where p.id = v_target;
end;
$$;

revoke all on function public.gb_private_profile(uuid) from public, anon, authenticated;
grant execute on function public.gb_private_profile(uuid) to authenticated;

create or replace function public.gb_guard_profile_columns()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_db boolean := public.gb_is_db_role();
  v_override boolean;
  v_old jsonb;
  v_new jsonb;
  v_locks jsonb;
  v_field text;
  v_o text;
  v_n text;
begin
  if tg_op = 'INSERT' then
    if not v_db then
      new.xp := 0; new.wins := 0; new.losses := 0;
      new.rating_points := 0; new.rank_points := 0;
      new.gb_wins := 0; new.gb_losses := 0; new.gb_rank_points := 0;
      new.overall_wins := 0; new.overall_losses := 0;
      new.gamertag_locks := '{}'::jsonb;
    end if;
    return new;
  end if;

  if not v_db and (
    new.xp, new.wins, new.losses, new.rating_points, new.rank_points,
    new.gb_wins, new.gb_losses, new.gb_rank_points, new.overall_wins, new.overall_losses
  ) is distinct from (
    old.xp, old.wins, old.losses, old.rating_points, old.rank_points,
    old.gb_wins, old.gb_losses, old.gb_rank_points, old.overall_wins, old.overall_losses
  ) then
    raise exception 'Player XP, rank and records can only be changed by verified match results.';
  end if;

  v_override := v_db or (auth.uid() is not null and public.has_staff_permission('team_enforcement'));
  if new.email is distinct from old.email and coalesce(old.email, '') <> '' and not v_override then
    raise exception 'Your email is locked to this account.';
  end if;

  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  v_locks := coalesce(old.gamertag_locks, '{}'::jsonb);
  foreach v_field in array array[
    'xbox_gt', 'psn_gt', 'nintendo_gt', 'pc_gt',
    'gt_xbox', 'gt_playstation', 'gt_nintendo', 'gt_pc'
  ] loop
    v_o := nullif(trim(coalesce(v_old ->> v_field, '')), '');
    v_n := nullif(trim(coalesce(v_new ->> v_field, '')), '');
    if v_o is distinct from v_n then
      if v_n is not null and not v_override and exists (
        select 1 from public.profiles p
        where p.id is distinct from new.id
          and lower(trim(coalesce(case v_field
            when 'xbox_gt' then p.xbox_gt
            when 'psn_gt' then p.psn_gt
            when 'nintendo_gt' then p.nintendo_gt
            when 'pc_gt' then p.pc_gt
            when 'gt_xbox' then p.gt_xbox
            when 'gt_playstation' then p.gt_playstation
            when 'gt_nintendo' then p.gt_nintendo
            when 'gt_pc' then p.gt_pc
          end, ''))) = lower(v_n)
      ) then
        raise exception 'This gamertag is already linked to another account.';
      end if;
      if public.gb_gaming_id_cooldown_enabled()
         and v_o is not null
         and coalesce((v_locks ->> v_field)::timestamptz, 'epoch'::timestamptz) > now()
         and not v_override then
        raise exception 'This gamertag is locked to your account until %. It cannot be changed or removed before then.',
          to_char((v_locks ->> v_field)::timestamptz, 'Mon DD, YYYY');
      end if;
      v_locks := case
        when v_n is null then v_locks - v_field
        else jsonb_set(v_locks, array[v_field], to_jsonb((now() + interval '30 days')::text))
      end;
    end if;
  end loop;
  new.gamertag_locks := v_locks;
  return new;
end;
$$;

notify pgrst, 'reload schema';
