create function public.gb_private_suspension(p_user_id uuid default null)
returns table (suspended_at timestamptz, suspension_reason text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform 1 from public.gb_private_profile(p_user_id);

  return query
    select p.suspended_at, p.suspension_reason
    from public.profiles p where p.id = coalesce(p_user_id, auth.uid());
end;
$$;

revoke all on function public.gb_private_suspension(uuid) from public, anon, authenticated;
grant execute on function public.gb_private_suspension(uuid) to authenticated;

do $$
begin
  if has_table_privilege('anon', 'public.profiles', 'SELECT')
    or has_table_privilege('authenticated', 'public.profiles', 'SELECT') then
    raise exception 'Unexpected profile table SELECT grant';
  end if;

  revoke select (suspended_at, suspension_reason)
    on public.profiles from public, anon, authenticated;

  if has_column_privilege('anon', 'public.profiles', 'suspended_at', 'SELECT')
    or has_column_privilege('anon', 'public.profiles', 'suspension_reason', 'SELECT')
    or has_column_privilege('authenticated', 'public.profiles', 'suspended_at', 'SELECT')
    or has_column_privilege('authenticated', 'public.profiles', 'suspension_reason', 'SELECT') then
    raise exception 'Access to private suspension details still exists';
  end if;
end;
$$;

notify pgrst, 'reload schema';
