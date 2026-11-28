-- Exclude QA/test accounts from public-facing listings.
-- Marks accounts with qa.* usernames or @mailinator.com emails as test accounts.

-- 1) Helper function to identify QA accounts.
create or replace function public.gb_is_qa_account(p_username text, p_email text default null)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_username ilike 'qa.%'
    or (p_email is not null and p_email ilike '%@mailinator.com');
$$;
revoke all on function public.gb_is_qa_account(text, text) from public, anon, authenticated;

-- 2) Update gb_recent_activity to exclude QA accounts from the activity feed.
-- gb_profile_following_activity calls gb_recent_activity(50, true), so it inherits the fix.
drop function if exists public.gb_recent_activity(integer, boolean);
create function public.gb_recent_activity(p_limit integer default 12, p_following_only boolean default false)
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
    and not exists (
      select 1 from public.profiles p
      where p.id = any(a.user_ids)
        and public.gb_is_qa_account(p.username, p.email)
    )
  order by a.at desc,a.id limit greatest(1,least(coalesce(p_limit,12),50));
$$;
revoke all on function public.gb_recent_activity(integer, boolean) from public;
grant execute on function public.gb_recent_activity(integer, boolean) to anon, authenticated;

notify pgrst, 'reload schema';