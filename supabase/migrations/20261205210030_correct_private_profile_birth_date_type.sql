drop function public.gb_private_profile(uuid);

create function public.gb_private_profile(p_user_id uuid default null)
returns table (email text, secondary_email text, date_of_birth text, full_name text)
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

notify pgrst, 'reload schema';
