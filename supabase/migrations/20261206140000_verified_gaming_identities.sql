begin;

-- These links are populated only by a trusted server after provider verification.
-- Existing gaming_accounts flags and profile IDs are deliberately not imported.
create table public.gaming_identity_links (
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('steam', 'xbox', 'playstation')),
  status text not null check (status in ('pending', 'verified', 'failed', 'expired')),
  verified_account_id text,
  verified_at timestamptz,
  verification_method text,
  verification_expires_at timestamptz,
  primary key (user_id, provider),
  check (status <> 'pending' or verification_expires_at is not null),
  check (
    (status <> 'verified' and verified_account_id is null and verified_at is null)
    or
    (status = 'verified' and verified_account_id is not null
      and verified_account_id = btrim(verified_account_id)
      and length(verified_account_id) between 1 and 255
      and verified_at is not null
      and case provider
        when 'steam' then verification_method = 'steam_openid' and verified_account_id ~ '^[0-9]{17}$'
        when 'xbox' then verification_method = 'xbox_oauth'
        when 'playstation' then verification_method = 'playstation_oauth'
        else false
      end is true)
  )
);
create unique index gaming_identity_links_verified_identity_key
  on public.gaming_identity_links (provider, lower(verified_account_id))
  where status = 'verified';
create index gaming_identity_links_pending_expiry_idx
  on public.gaming_identity_links (verification_expires_at) where status = 'pending';

alter table public.gaming_identity_links enable row level security;
revoke all on public.gaming_identity_links from public, anon, authenticated;
grant select on public.gaming_identity_links to authenticated;
grant select, insert, update, delete on public.gaming_identity_links to service_role;
create policy gaming_identity_links_owner_read on public.gaming_identity_links
  for select to authenticated using (user_id = (select auth.uid()));

create function public.gb_guard_verified_identity_time()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    perform pg_advisory_xact_lock(hashtextextended(old.user_id::text, 0));
    return old;
  end if;
  if tg_op = 'UPDATE' and old.user_id is distinct from new.user_id then
    raise exception 'An identity link cannot be moved between users.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  if new.status = 'verified' and new.verified_at > now() then
    raise exception 'Verification time cannot be in the future.';
  end if;
  return new;
end;
$$;
create trigger gaming_identity_links_guard_time before insert or update or delete on public.gaming_identity_links
  for each row execute function public.gb_guard_verified_identity_time();
revoke all on function public.gb_guard_verified_identity_time() from public, anon, authenticated;

create function public.gb_expire_gaming_identity_links()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_count integer;
begin
  update public.gaming_identity_links
    set status = 'expired', verified_account_id = null, verified_at = null
    where status in ('pending', 'verified') and verification_expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.gb_expire_gaming_identity_links() from public, anon, authenticated;
grant execute on function public.gb_expire_gaming_identity_links() to service_role;
select cron.schedule('gb-expire-gaming-identity-links', '* * * * *',
  'select public.gb_expire_gaming_identity_links()');

alter table public.profiles add column identity_display_preference text not null default 'username'
  check (identity_display_preference in ('username', 'gamertag'));
grant select (identity_display_preference) on public.profiles to anon, authenticated;

-- Preserve old flags as historical data but make manual verification impossible,
-- including through a security-definer wrapper.
create or replace function public.staff_set_gaming_account_verified(p_account uuid, p_verified boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  raise exception 'Manual gaming ID verification is disabled.';
end;
$$;
revoke all on function public.staff_set_gaming_account_verified(uuid, boolean)
  from public, anon, authenticated, service_role;

create function public.gb_prevent_manual_gaming_verification()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.verified, false) or new.verified_by is not null or new.verified_at is not null then
      raise exception 'Manual gaming ID verification is disabled.';
    end if;
  elsif (new.verified, new.verified_by, new.verified_at)
    is distinct from (old.verified, old.verified_by, old.verified_at) then
    raise exception 'Manual gaming ID verification is disabled.';
  end if;
  return new;
end;
$$;
create trigger gaming_accounts_prevent_manual_verification before insert or update on public.gaming_accounts
  for each row execute function public.gb_prevent_manual_gaming_verification();
revoke all on function public.gb_prevent_manual_gaming_verification() from public, anon, authenticated;

-- Unknown games and platforms remain unavailable until their identity and
-- invitation requirements have been independently established.
create function public.gb_game_identity_capabilities(p_platform text, p_category text, p_game text)
returns table(verification_method text, ownership_available boolean, match_identity_kind text,
  invite_handle_provider boolean, automatic_invitations boolean)
language sql immutable set search_path = public, pg_temp as $$
  select case when p_platform = 'pc' and p_category = 'tactical-shooters' and p_game = 'counter-strike-2'
           then 'steam_openid' else null end,
    coalesce(p_platform = 'pc' and p_category = 'tactical-shooters' and p_game = 'counter-strike-2', false),
    case when p_platform = 'pc' and p_category = 'tactical-shooters' and p_game = 'counter-strike-2'
           then 'steamid64' else null end,
    false, false;
$$;
revoke all on function public.gb_game_identity_capabilities(text, text, text) from public, anon, authenticated;
grant execute on function public.gb_game_identity_capabilities(text, text, text) to anon, authenticated;

create function public.gb_verified_platform_account(
  p_user_id uuid, p_platform text, p_category text, p_game text
)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select link.verified_account_id
  from public.gb_game_identity_capabilities(p_platform, p_category, p_game) capability
  join public.gaming_identity_links link
    on capability.ownership_available and capability.verification_method = link.verification_method
    and capability.verification_method = 'steam_openid' and link.provider = 'steam'
  where link.user_id = p_user_id and link.status = 'verified'
    and (link.verification_expires_at is null or link.verification_expires_at > now());
$$;
revoke all on function public.gb_verified_platform_account(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.gb_gaming_account_id(
  p_user_id uuid, p_platform text, p_category text, p_game text
)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when capability.match_identity_kind = 'steamid64'
    then public.gb_verified_platform_account(p_user_id, p_platform, p_category, p_game)
    else null end
  from public.gb_game_identity_capabilities(p_platform, p_category, p_game) capability;
$$;
revoke all on function public.gb_gaming_account_id(uuid, text, text, text) from public, anon, authenticated;

-- A SteamID64 identifies an account, but is not a verified display gamertag.
create function public.gb_verified_roster_gamertag(uuid, text, text, text)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select null::text;
$$;
revoke all on function public.gb_verified_roster_gamertag(uuid, text, text, text) from public, anon, authenticated;

create function public.gb_my_verified_roster_gamertag_available()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.team_members m
    join public.teams t on t.id = m.team_id
    where m.user_id = auth.uid()
      and public.gb_verified_roster_gamertag(m.user_id, t.platform, t.category, t.game) is not null
  );
$$;
revoke all on function public.gb_my_verified_roster_gamertag_available() from public, anon, authenticated;
grant execute on function public.gb_my_verified_roster_gamertag_available() to authenticated;

create function public.gb_guard_gamertag_display_preference()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.identity_display_preference = 'gamertag'
     and (tg_op = 'INSERT' or old.identity_display_preference is distinct from new.identity_display_preference)
     and not exists (
       select 1 from public.team_members m join public.teams t on t.id = m.team_id
       where m.user_id = new.id
         and public.gb_verified_roster_gamertag(m.user_id, t.platform, t.category, t.game) is not null
     ) then
    raise exception 'A verified gamertag is required to display it on a team roster.';
  end if;
  return new;
end;
$$;
create trigger profiles_guard_gamertag_display_preference before insert or update of identity_display_preference
  on public.profiles for each row execute function public.gb_guard_gamertag_display_preference();
revoke all on function public.gb_guard_gamertag_display_preference() from public, anon, authenticated;

create function public.gb_require_verified_team_identity()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_team public.teams%rowtype;
begin
  if tg_op = 'UPDATE' and (new.team_id, new.user_id) is not distinct from (old.team_id, old.user_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  select * into v_team from public.teams where id = new.team_id;
  if tg_op = 'INSERT' and pg_trigger_depth() = 2 and new.role = 'leader'
     and v_team.owner_id = new.user_id and exists (
       select 1 from public.teams t where t.id = new.team_id
         and t.xmin::text::bigint = mod(txid_current(), 4294967296)
     ) then
    return new;
  end if;
  if public.gb_verified_platform_account(new.user_id, v_team.platform, v_team.category, v_team.game) is null then
    raise exception 'A verified linked gaming account for the team platform is required.';
  end if;
  return new;
end;
$$;
create trigger team_members_require_verified_identity before insert or update of team_id, user_id
  on public.team_members for each row execute function public.gb_require_verified_team_identity();
revoke all on function public.gb_require_verified_team_identity() from public, anon, authenticated;

create function public.gb_guard_verified_team_platform()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (new.platform, new.category, new.game) is distinct from (old.platform, old.category, old.game) and exists (
    select 1 from public.team_members m
    where m.team_id = old.id
      and m.user_id is distinct from old.owner_id
      and public.gb_verified_platform_account(m.user_id, new.platform, new.category, new.game) is null
  ) then
    raise exception 'Every team member needs a verified linked gaming account for the new team context.';
  end if;
  return new;
end;
$$;
create trigger teams_guard_verified_platform before update of platform, category, game on public.teams
  for each row execute function public.gb_guard_verified_team_platform();
revoke all on function public.gb_guard_verified_team_platform() from public, anon, authenticated;

create function public.gb_team_roster_identities(p_team_id uuid)
returns table(user_id uuid, display_name text, has_verified_identity boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.user_id,
    case when p.identity_display_preference = 'gamertag'
      then coalesce(public.gb_verified_roster_gamertag(m.user_id, t.platform, t.category, t.game), p.username)
      else p.username end,
    public.gb_verified_platform_account(m.user_id, t.platform, t.category, t.game) is not null
  from public.team_members m
  join public.teams t on t.id = m.team_id
  join public.profiles p on p.id = m.user_id
  where m.team_id = p_team_id and not public.gb_is_qa_account(p.username, null);
$$;
revoke all on function public.gb_team_roster_identities(uuid) from public, anon, authenticated;
grant execute on function public.gb_team_roster_identities(uuid) to anon, authenticated;

create function public.gb_team_rosters_identities(p_team_ids uuid[])
returns table(team_id uuid, user_id uuid, display_name text, has_verified_identity boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_team_ids is null or cardinality(p_team_ids) > 100 then
    raise exception 'Supply at most 100 team IDs.';
  end if;
  return query
    select ids.id, roster.user_id, roster.display_name, roster.has_verified_identity
    from (select distinct unnest(p_team_ids) as id) ids
    cross join lateral public.gb_team_roster_identities(ids.id) roster
    where ids.id is not null;
end;
$$;
revoke all on function public.gb_team_rosters_identities(uuid[]) from public, anon, authenticated;
grant execute on function public.gb_team_rosters_identities(uuid[]) to anon, authenticated;

create function public.gb_match_roster_identities(p_team_id uuid, p_platform text, p_category text, p_game text)
returns table(user_id uuid, username text, is_verified boolean, verified_account_id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.user_id, p.username,
    public.gb_gaming_account_id(m.user_id, t.platform, t.category, t.game) is not null,
    public.gb_gaming_account_id(m.user_id, t.platform, t.category, t.game)
  from public.teams t
  join public.team_members m on m.team_id = t.id
  join public.profiles p on p.id = m.user_id
  where t.id = p_team_id and t.platform = p_platform and t.category = p_category and t.game = p_game
    and auth.uid() is not null
    and exists (
      select 1 from public.team_members caller where caller.team_id = t.id and caller.user_id = auth.uid()
    );
$$;
revoke all on function public.gb_match_roster_identities(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.gb_match_roster_identities(uuid, text, text, text) to authenticated;

-- Match snapshots remain unchanged, but their IDs must not be publicly readable.
-- Historical IDs were not ownership-verified and must not be presented as verified.
alter table public.match_participants add column identity_verified_at_match boolean not null default false;

create or replace function public.capture_match_participants()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.match_participants (
    match_id, team_id, team_name_at_match, user_id, username_at_match,
    platform, category, game, account_id_at_match, identity_verified_at_match
  )
  select new.id, team.id, coalesce(team.name, 'Team'), roster.user_id, coalesce(profile.username, 'Player'),
         team.platform, new.category, new.game, identity.account_id, identity.account_id is not null
  from (
    select new.posting_team_id as team_id, unnest(new.locked_posting_roster) as user_id
    union all
    select new.accepting_team_id, unnest(new.locked_accepting_roster)
  ) roster
  join public.teams team on team.id = roster.team_id
  join public.profiles profile on profile.id = roster.user_id
  cross join lateral (select public.gb_gaming_account_id(roster.user_id, team.platform, new.category, new.game) as account_id) identity;
  return new;
end;
$$;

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
  if has_table_privilege('anon', 'public.gaming_identity_links', 'select,insert,update,delete,truncate')
     or has_table_privilege('authenticated', 'public.gaming_identity_links', 'insert,update,delete,truncate') then
    raise exception 'Unexpected inherited access to verified identity links.';
  end if;
end;
$$;

create function public.gb_match_participant_identities(p_match_id uuid)
returns table(user_id uuid, account_id_at_match text)
language sql stable security definer set search_path = public, pg_temp as $$
  select mp.user_id, case when mp.identity_verified_at_match then mp.account_id_at_match else null end
  from public.match_participants mp
  where mp.match_id = p_match_id and auth.uid() is not null and (
    exists (select 1 from public.match_participants own
      where own.match_id = p_match_id and own.user_id = auth.uid())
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
