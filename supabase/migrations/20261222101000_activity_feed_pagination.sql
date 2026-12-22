begin;

create function public.gb_recent_activity_page(
  p_before_at timestamptz,
  p_before_id text,
  p_limit integer default 50
)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_before_at is null or nullif(p_before_id, '') is null then
    raise exception 'An activity cursor is required';
  end if;

  return query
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
      select 1 from public.community_activity_favorites f
      where f.user_id = auth.uid() and f.activity_id = a.id
    )
  )
  from public.gb_community_moments a
  where a.at >= now() - interval '48 hours'
    and (a.at < p_before_at or (a.at = p_before_at and a.id > p_before_id))
    and not public.gb_is_qa_activity(a.id, a.kind, a.team_id, a.user_id, a.user_ids)
  order by a.at desc, a.id
  limit greatest(1, least(coalesce(p_limit, 50), 50));
end;
$$;

revoke all on function public.gb_recent_activity_page(timestamptz, text, integer) from public;
grant execute on function public.gb_recent_activity_page(timestamptz, text, integer) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
