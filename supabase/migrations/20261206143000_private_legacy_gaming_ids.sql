begin;

-- A table-level grant would override column revocations. Abort instead of
-- silently leaving private columns exposed through an unexpected role.
do $$
declare
  v_column text;
  v_anon_columns text;
  v_auth_columns text;
begin
  if has_table_privilege('anon', 'public.profiles', 'select')
     or has_table_privilege('authenticated', 'public.profiles', 'select') then
    raise exception 'Unexpected profile table SELECT grant.';
  end if;
  select string_agg(format('%I', a.attname), ', ' order by a.attnum)
    filter (where has_column_privilege('anon', 'public.profiles', a.attname, 'select')),
    string_agg(format('%I', a.attname), ', ' order by a.attnum)
    filter (where has_column_privilege('authenticated', 'public.profiles', a.attname, 'select'))
  into v_anon_columns, v_auth_columns
  from pg_attribute a
  where a.attrelid = 'public.profiles'::regclass and a.attnum > 0 and not a.attisdropped
    and a.attname not in ('xbox_gt','psn_gt','nintendo_gt','pc_gt',
      'gt_xbox','gt_playstation','gt_nintendo','gt_pc');
  revoke select on public.profiles from public, anon, authenticated;
  revoke select (xbox_gt, psn_gt, nintendo_gt, pc_gt, gt_xbox, gt_playstation, gt_nintendo, gt_pc)
    on public.profiles from public, anon, authenticated;
  if v_anon_columns is not null then
    execute 'grant select (' || v_anon_columns || ') on public.profiles to anon';
  end if;
  if v_auth_columns is not null then
    execute 'grant select (' || v_auth_columns || ') on public.profiles to authenticated';
  end if;
  foreach v_column in array array['xbox_gt','psn_gt','nintendo_gt','pc_gt',
    'gt_xbox','gt_playstation','gt_nintendo','gt_pc'] loop
    if has_column_privilege('anon', 'public.profiles', v_column, 'select')
       or has_column_privilege('authenticated', 'public.profiles', v_column, 'select') then
      raise exception 'Unexpected inherited access to private profile IDs.';
    end if;
  end loop;
end;
$$;

create function public.gb_my_legacy_profile_ids()
returns table(xbox_gt text, psn_gt text, nintendo_gt text, pc_gt text,
  gt_xbox text, gt_playstation text, gt_nintendo text, gt_pc text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.xbox_gt, p.psn_gt, p.nintendo_gt, p.pc_gt,
         p.gt_xbox, p.gt_playstation, p.gt_nintendo, p.gt_pc
  from public.profiles p where p.id = auth.uid();
$$;
revoke all on function public.gb_my_legacy_profile_ids() from public, anon, authenticated;
grant execute on function public.gb_my_legacy_profile_ids() to authenticated;

drop policy if exists gaming_accounts_public_read on public.gaming_accounts;
revoke select on public.gaming_accounts from public, anon;
drop policy if exists "Linked profile IDs are public" on public.profile_linked_ids;
revoke select on public.profile_linked_ids from public, anon;
do $$
begin
  if has_any_column_privilege('anon', 'public.gaming_accounts', 'select')
     or has_any_column_privilege('anon', 'public.profile_linked_ids', 'select')
     or exists (
       select 1 from pg_policies
       where schemaname = 'public'
         and ((tablename = 'gaming_accounts' and policyname <> 'gaming_accounts_manage_own')
           or (tablename = 'profile_linked_ids' and policyname <> 'Players manage their linked profile IDs'))
         and cmd in ('SELECT', 'ALL')
     ) then
    raise exception 'Unexpected legacy gaming ID read access or policy.';
  end if;
end;
$$;

-- The duplicate checks must see other owners' now-private IDs. Trigger-only
-- security-definer functions avoid exposing a callable cross-user lookup.
create function public.gb_guard_private_gaming_account_duplicate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and (new.account_id, new.platform, new.category, new.game)
    is not distinct from (old.account_id, old.platform, old.category, old.game) then
    return new;
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Gaming ID changes require read committed isolation.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    'legacy-gaming-account:' || new.platform || ':' || lower(trim(new.account_id)), 0));
  if exists (
    select 1 from public.gaming_accounts g
    where g.user_id <> new.user_id and g.platform = new.platform
      and lower(trim(g.account_id)) = lower(trim(new.account_id))
  ) then raise exception 'This gaming ID is already linked to another account.'; end if;
  return new;
end;
$$;
revoke all on function public.gb_guard_private_gaming_account_duplicate() from public, anon, authenticated;
create trigger gaming_accounts_guard_private_duplicate before insert or update on public.gaming_accounts
  for each row execute function public.gb_guard_private_gaming_account_duplicate();

create function public.gb_guard_private_profile_gamertag_duplicate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_role text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_field text;
  v_provider text;
  v_old text;
  v_new text;
  v_lock_key text;
begin
  if v_role in ('postgres', 'supabase_admin', 'service_role')
     or (auth.uid() is not null and public.has_staff_permission('team_enforcement')) then
    return new;
  end if;
  for v_lock_key in
    select distinct 'legacy-profile-id:' || f.provider || ':' || lower(trim(to_jsonb(new) ->> f.field))
    from (values ('xbox_gt','xbox'), ('gt_xbox','xbox'),
      ('psn_gt','playstation'), ('gt_playstation','playstation'),
      ('nintendo_gt','nintendo'), ('gt_nintendo','nintendo'),
      ('pc_gt','pc'), ('gt_pc','pc')) as f(field, provider)
    where nullif(trim(coalesce(to_jsonb(new) ->> f.field, '')), '') is not null
      and (tg_op = 'INSERT' or nullif(trim(coalesce(to_jsonb(old) ->> f.field, '')), '')
        is distinct from nullif(trim(coalesce(to_jsonb(new) ->> f.field, '')), ''))
    order by 1
  loop
    if current_setting('transaction_isolation') <> 'read committed' then
      raise exception 'Gaming ID changes require read committed isolation.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
  end loop;
  for v_field, v_provider in
    select f.field, f.provider from (values
      ('xbox_gt','xbox'), ('gt_xbox','xbox'),
      ('psn_gt','playstation'), ('gt_playstation','playstation'),
      ('nintendo_gt','nintendo'), ('gt_nintendo','nintendo'),
      ('pc_gt','pc'), ('gt_pc','pc')) as f(field, provider)
  loop
    v_old := nullif(trim(coalesce(to_jsonb(old) ->> v_field, '')), '');
    v_new := nullif(trim(coalesce(to_jsonb(new) ->> v_field, '')), '');
    if v_new is distinct from v_old and v_new is not null and exists (
      select 1 from public.profiles p where p.id is distinct from new.id
        and (case v_provider
          when 'xbox' then lower(trim(coalesce(p.xbox_gt, ''))) = lower(v_new)
            or lower(trim(coalesce(p.gt_xbox, ''))) = lower(v_new)
          when 'playstation' then lower(trim(coalesce(p.psn_gt, ''))) = lower(v_new)
            or lower(trim(coalesce(p.gt_playstation, ''))) = lower(v_new)
          when 'nintendo' then lower(trim(coalesce(p.nintendo_gt, ''))) = lower(v_new)
            or lower(trim(coalesce(p.gt_nintendo, ''))) = lower(v_new)
          when 'pc' then lower(trim(coalesce(p.pc_gt, ''))) = lower(v_new)
            or lower(trim(coalesce(p.gt_pc, ''))) = lower(v_new)
          else false end)
    ) then raise exception 'This gamertag is already linked to another account.'; end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.gb_guard_private_profile_gamertag_duplicate() from public, anon, authenticated;
create trigger profiles_guard_private_gamertag_duplicate before insert or update on public.profiles
  for each row execute function public.gb_guard_private_profile_gamertag_duplicate();

create or replace function public.gb_guard_gaming_account()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  v_override boolean := public.gb_is_db_role()
    or (auth.uid() is not null and public.has_staff_permission('team_enforcement'));
begin
  if tg_op = 'INSERT' then
    new.account_id := trim(new.account_id);
    if not v_override and new.verified then
      raise exception 'Gaming IDs cannot be self-verified.';
    end if;
    new.locked_until := now() + interval '30 days';
    return new;
  end if;
  if tg_op = 'DELETE' then
    if public.gb_gaming_id_cooldown_enabled()
       and old.locked_until > now() and pg_trigger_depth() = 1 and not v_override then
      raise exception 'This gaming ID is locked to your account until %. It cannot be removed or changed before then.',
        to_char(old.locked_until, 'Mon DD, YYYY');
    end if;
    return old;
  end if;
  if new.user_id is distinct from old.user_id and not v_override then
    raise exception 'A gaming ID cannot be moved to another account.';
  end if;
  if (new.account_id, new.platform, new.category, new.game)
     is distinct from (old.account_id, old.platform, old.category, old.game) then
    if public.gb_gaming_id_cooldown_enabled() and old.locked_until > now() and not v_override then
      raise exception 'This gaming ID is locked to your account until %. It cannot be removed or changed before then.',
        to_char(old.locked_until, 'Mon DD, YYYY');
    end if;
    new.account_id := trim(new.account_id);
    new.locked_until := now() + interval '30 days';
  else
    new.locked_until := old.locked_until;
  end if;
  if new.verified is distinct from old.verified and not v_override then
    raise exception 'Manual gaming ID verification is disabled.';
  end if;
  return new;
end;
$$;
revoke all on function public.gb_guard_gaming_account() from public, anon, authenticated;

create or replace function public.gb_guard_profile_columns()
returns trigger language plpgsql set search_path = public, pg_temp as $$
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
      if public.gb_gaming_id_cooldown_enabled() and v_o is not null
         and coalesce((v_locks ->> v_field)::timestamptz, 'epoch'::timestamptz) > now()
         and not v_override then
        raise exception 'This gamertag is locked to your account until %. It cannot be changed or removed before then.',
          to_char((v_locks ->> v_field)::timestamptz, 'Mon DD, YYYY');
      end if;
      v_locks := case when v_n is null then v_locks - v_field
        else jsonb_set(v_locks, array[v_field], to_jsonb((now() + interval '30 days')::text)) end;
    end if;
  end loop;
  new.gamertag_locks := v_locks;
  return new;
end;
$$;
revoke all on function public.gb_guard_profile_columns() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
