begin;

create or replace function public.staff_public_award_catalog()
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with visible_profiles as (
    select id
    from public.profiles
    where coalesce(username, '') <> ''
      and not coalesce(suspended, false)
      and not lower(username) like 'qa.%'
      and not lower(coalesce(email, '')) like '%@mailinator.com'
  ),
  totals as (
    select count(*)::integer as profile_count
    from visible_profiles
  ),
  ownership as (
    select
      catalog.id as award_id,
      count(distinct award.recipient_id) filter (
        where award.recipient_id in (select id from visible_profiles)
          and award.revoked_at is null
      )::integer as ownership_count,
      count(*) filter (
        where award.recipient_id in (select id from visible_profiles)
          and award.revoked_at is null
          and award.granted_at >= now() - interval '30 days'
      )::integer as recent_count,
      max(award.granted_at) filter (
        where award.recipient_id in (select id from visible_profiles)
          and award.revoked_at is null
      ) as latest_granted_at
    from public.staff_award_catalog catalog
    left join public.staff_user_awards award on award.award_id = catalog.id
    group by catalog.id
  )
  select jsonb_build_object(
    'name', catalog.name,
    'award_group', catalog.award_group,
    'purpose', catalog.purpose,
    'auto', catalog.auto_award,
    'cadences', coalesce((
      select jsonb_agg(distinct challenge.cadence)
      from public.player_challenges challenge
      where challenge.award_name = catalog.name
    ), '[]'::jsonb),
    'ownership_count', ownership.ownership_count,
    'recent_count', ownership.recent_count,
    'recently_earned', ownership.recent_count > 0,
    'latest_granted_at', ownership.latest_granted_at,
    'rarity', case
      when ownership.ownership_count = 0 then 'Unclaimed'
      when totals.profile_count = 0 then 'Common'
      when ownership.ownership_count::numeric / totals.profile_count::numeric <= 0.01 then 'Legendary'
      when ownership.ownership_count::numeric / totals.profile_count::numeric <= 0.05 then 'Rare'
      when ownership.ownership_count::numeric / totals.profile_count::numeric <= 0.15 then 'Uncommon'
      else 'Common'
    end
  )
  from public.staff_award_catalog catalog
  join ownership on ownership.award_id = catalog.id
  cross join totals
  order by catalog.award_group, catalog.name;
$$;

revoke all on function public.staff_public_award_catalog() from public;
grant execute on function public.staff_public_award_catalog() to public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
