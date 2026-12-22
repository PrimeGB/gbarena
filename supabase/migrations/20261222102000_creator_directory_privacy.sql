begin;

create function public.gb_creator_directory_rows(p_own boolean)
returns table (
  user_id uuid, username text, tier text, slug text, tagline text, blurb text,
  twitch text, youtube text, tiktok text, kick text, instagram text, discord text,
  featured boolean, live boolean, recruits integer, qualified integer, since timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select amb.user_id, prof.username, amb.tier, amb.slug, amb.tagline, amb.blurb,
    coalesce(nullif(ps.twitch, ''), amb.twitch),
    coalesce(nullif(ps.youtube, ''), amb.youtube),
    coalesce(nullif(ps.tiktok, ''), amb.tiktok),
    coalesce(nullif(ps.kick, ''), amb.kick),
    amb.instagram, amb.discord, amb.featured, amb.live,
    count(refs.invited_user_id)::integer,
    count(refs.invited_user_id) filter (
      where public.gb_is_qualified_referral(refs.invited_user_id)
    )::integer,
    amb.created_at
  from public.ambassadors amb
  join public.profiles prof on prof.id = amb.user_id
  left join public.player_streams ps on ps.user_id = amb.user_id
  left join public.community_referrals refs on refs.referrer_id = amb.user_id
  where amb.active and (
    (p_own and amb.user_id = auth.uid())
    or (not p_own and not coalesce(prof.is_qa_account, false) and not coalesce(prof.suspended, false))
  )
  group by amb.user_id, prof.username, amb.tier, amb.slug, amb.tagline, amb.blurb,
    ps.twitch, ps.youtube, ps.tiktok, ps.kick,
    amb.twitch, amb.youtube, amb.tiktok, amb.kick, amb.instagram, amb.discord,
    amb.featured, amb.live, amb.created_at
  order by amb.live desc,
    case amb.tier when 'icon' then 0 when 'ambassador' then 1 else 2 end,
    count(refs.invited_user_id) filter (where public.gb_is_qualified_referral(refs.invited_user_id)) desc,
    count(refs.invited_user_id) desc, prof.username;
$$;
revoke all on function public.gb_creator_directory_rows(boolean) from public, anon, authenticated;

create or replace function public.gb_ambassador_directory()
returns table (
  user_id uuid, username text, tier text, slug text, tagline text, blurb text,
  twitch text, youtube text, tiktok text, kick text, instagram text, discord text,
  featured boolean, live boolean, recruits integer, qualified integer, since timestamptz
)
language sql stable security definer set search_path = public, pg_temp
as $$ select * from public.gb_creator_directory_rows(false); $$;

create function public.gb_my_creator_membership()
returns table (
  user_id uuid, username text, tier text, slug text, tagline text, blurb text,
  twitch text, youtube text, tiktok text, kick text, instagram text, discord text,
  featured boolean, live boolean, recruits integer, qualified integer, since timestamptz
)
language sql stable security definer set search_path = public, pg_temp
as $$ select * from public.gb_creator_directory_rows(true); $$;
revoke all on function public.gb_my_creator_membership() from public, anon;
grant execute on function public.gb_my_creator_membership() to authenticated;

notify pgrst, 'reload schema';
commit;
