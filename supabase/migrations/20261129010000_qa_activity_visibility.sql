-- Limit test-account filtering to confirmed qa.* usernames.
create or replace function public.gb_is_qa_account(p_username text, p_email text default null)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(p_username ilike 'qa.%', false);
$$;
revoke all on function public.gb_is_qa_account(text, text) from public, anon, authenticated;

create or replace function public.gb_is_qa_activity(p_id text, p_kind text, p_team_id uuid, p_user_id uuid, p_user_ids uuid[])
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where (p.id = p_user_id or p.id = any(p_user_ids))
      and public.gb_is_qa_account(p.username, null)
  ) or exists (
    select 1 from public.teams t
    join public.profiles p on p.id = t.owner_id
    where t.id = p_team_id and public.gb_is_qa_account(p.username, null)
  ) or exists (
    select 1 from public.matches m
    where m.id = case
      when p_kind in ('match', 'rival') then split_part(p_id, ':', 2)::uuid
      when p_kind = 'rank' then split_part(p_id, ':', 3)::uuid
      else null
    end
    and (
      exists (
        select 1 from public.profiles p
        where (p.id = any(m.winning_user_ids) or p.id = any(m.losing_user_ids))
          and public.gb_is_qa_account(p.username, null)
      )
      or exists (
        select 1 from public.teams t
        join public.profiles p on p.id = t.owner_id
        where t.id in (m.winning_team_id, m.losing_team_id)
          and public.gb_is_qa_account(p.username, null)
      )
    )
  );
$$;
revoke all on function public.gb_is_qa_activity(text, text, uuid, uuid, uuid[]) from public, anon, authenticated;

create or replace function public.gb_recent_activity(p_limit integer default 12, p_following_only boolean default false)
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id',a.id,'kind',a.kind,'text',a.txt,'href',a.href,'at',a.at,
    'team_id',a.team_id,'user_id',a.user_id,'user_ids',a.user_ids,
    'favorited',exists(select 1 from public.community_activity_favorites f where f.user_id=auth.uid() and f.activity_id=a.id))
  from public.gb_community_moments a
  where a.at>=now()-interval '48 hours'
    and (not coalesce(p_following_only,false) or exists (
      select 1 from public.community_follows f where f.follower_id=auth.uid()
        and ((f.target_type='team' and f.target_id=a.team_id::text)
          or (f.target_type='player' and f.target_id::uuid=any(a.user_ids)))
    ))
    and not public.gb_is_qa_activity(a.id, a.kind, a.team_id, a.user_id, a.user_ids)
  order by a.at desc,a.id limit greatest(1,least(coalesce(p_limit,12),50));
$$;

create or replace function public.gb_user_activity_favorites()
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id',a.id,'kind',a.kind,'text',a.txt,'href',a.href,'at',a.at,
    'team_id',a.team_id,'user_id',a.user_id,'user_ids',a.user_ids,'favorited',true)
  from public.community_activity_favorites f join public.gb_community_moments a on a.id=f.activity_id
  where f.user_id=auth.uid()
    and not public.gb_is_qa_activity(a.id, a.kind, a.team_id, a.user_id, a.user_ids)
  order by f.created_at desc;
$$;

notify pgrst, 'reload schema';
