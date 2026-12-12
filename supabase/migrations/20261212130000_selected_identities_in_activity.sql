create or replace function public.gb_is_qa_activity(
  p_id text,
  p_kind text,
  p_team_id uuid,
  p_user_id uuid,
  p_user_ids uuid[]
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where (p.id = p_user_id or p.id = any(p_user_ids))
      and public.gb_is_qa_account(p.username, p.email)
  ) or exists (
    select 1
    from public.teams t
    join public.profiles p on p.id = t.owner_id
    where t.id = p_team_id
      and public.gb_is_qa_account(p.username, p.email)
  ) or exists (
    select 1
    from public.matches m
    where m.id = case
      when p_kind in ('match', 'rival') then split_part(p_id, ':', 2)::uuid
      when p_kind = 'rank' then split_part(p_id, ':', 3)::uuid
      else null
    end
      and (
        exists (
          select 1
          from public.profiles p
          where (p.id = any(m.winning_user_ids) or p.id = any(m.losing_user_ids))
            and public.gb_is_qa_account(p.username, p.email)
        )
        or exists (
          select 1
          from public.teams t
          join public.profiles p on p.id = t.owner_id
          where t.id in (m.winning_team_id, m.losing_team_id)
            and public.gb_is_qa_account(p.username, p.email)
        )
      )
  );
$$;
revoke all on function public.gb_is_qa_activity(text, text, uuid, uuid, uuid[]) from public, anon, authenticated;

create or replace function public.gb_recent_activity(
  p_limit integer default 12,
  p_following_only boolean default false
)
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', a.id,
    'kind', a.kind,
    'text', public.gb_public_activity_text(a.kind, a.txt, a.user_ids),
    'href', a.href,
    'at', a.at,
    'team_id', a.team_id,
    'user_id', a.user_id,
    'user_ids', a.user_ids,
    'favorited', exists (
      select 1
      from public.community_activity_favorites f
      where f.user_id = auth.uid() and f.activity_id = a.id
    )
  )
  from public.gb_community_moments a
  where a.at >= now() - interval '48 hours'
    and (
      not coalesce(p_following_only, false)
      or exists (
        select 1
        from public.community_follows f
        where f.follower_id = auth.uid()
          and (
            (f.target_type = 'team' and f.target_id = a.team_id::text)
            or (f.target_type = 'player' and f.target_id::uuid = any(a.user_ids))
          )
      )
    )
    and not public.gb_is_qa_activity(a.id, a.kind, a.team_id, a.user_id, a.user_ids)
  order by a.at desc, a.id
  limit greatest(1, least(coalesce(p_limit, 12), 50));
$$;
revoke all on function public.gb_recent_activity(integer, boolean) from public;
grant execute on function public.gb_recent_activity(integer, boolean) to anon, authenticated;

create or replace function public.gb_user_activity_favorites()
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_set(
    f.activity_snapshot,
    '{text}',
    to_jsonb(public.gb_public_activity_text(
      f.activity_snapshot->>'kind',
      f.activity_snapshot->>'text',
      coalesce(
        array(
          select value::uuid
          from jsonb_array_elements_text(f.activity_snapshot->'user_ids') as ids(value)
        ),
        '{}'::uuid[]
      )
    )),
    true
  )
  from public.community_activity_favorites f
  where f.user_id = auth.uid()
    and not public.gb_is_qa_activity(
      f.activity_snapshot->>'id',
      f.activity_snapshot->>'kind',
      nullif(f.activity_snapshot->>'team_id', '')::uuid,
      nullif(f.activity_snapshot->>'user_id', '')::uuid,
      coalesce(
        array(
          select value::uuid
          from jsonb_array_elements_text(f.activity_snapshot->'user_ids') as ids(value)
        ),
        '{}'::uuid[]
      )
    )
  order by f.created_at desc;
$$;
revoke all on function public.gb_user_activity_favorites() from public;
grant execute on function public.gb_user_activity_favorites() to authenticated;

create or replace function public.gb_profile_following_activity(p_limit integer default 8)
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select activity || jsonb_build_object(
    'follow_type', follows.target_type,
    'follow_id', follows.target_id,
    'follow_name', case
      when follows.target_type = 'team' then coalesce(team.name, 'Team')
      else coalesce((
        select identity.display_name
        from public.gb_public_profile_identity(follows.target_id::uuid) identity
      ), 'Player')
    end,
    'follow_href', case
      when follows.target_type = 'team' then '/teams/' || follows.target_id
      else '/profile?userId=' || follows.target_id
    end
  )
  from public.gb_recent_activity(50, true) as activity
  join public.community_follows follows
    on follows.follower_id = auth.uid()
    and (
      (follows.target_type = 'team' and follows.target_id = activity->>'team_id')
      or (follows.target_type = 'player' and (activity->'user_ids') ? follows.target_id)
    )
  left join public.teams team
    on follows.target_type = 'team' and team.id::text = follows.target_id
  order by (activity->>'at')::timestamptz desc, activity->>'id', follows.target_type, follows.target_id
  limit greatest(1, least(coalesce(p_limit, 8), 50));
$$;
revoke all on function public.gb_profile_following_activity(integer) from public, anon;
grant execute on function public.gb_profile_following_activity(integer) to authenticated;

notify pgrst, 'reload schema';
