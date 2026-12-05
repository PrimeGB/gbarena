do $$
declare
  v_columns text;
begin
  if has_table_privilege('anon', 'public.profiles', 'SELECT') then
    raise exception 'Unexpected public profile table SELECT grant';
  end if;

  select string_agg(format('%I', a.attname), ', ' order by a.attnum) into v_columns
  from pg_attribute a
  where a.attrelid = 'public.profiles'::regclass
    and a.attnum > 0 and not a.attisdropped
    and a.attname not in ('email', 'secondary_email', 'date_of_birth', 'full_name');
  if v_columns is null then
    raise exception 'No public profile columns found';
  end if;

  revoke select on public.profiles from authenticated;
  revoke select (email, secondary_email, date_of_birth, full_name)
    on public.profiles from public, anon, authenticated;
  execute 'grant select (' || v_columns || ') on public.profiles to authenticated';

  if has_column_privilege('authenticated', 'public.profiles', 'email', 'SELECT')
    or has_column_privilege('authenticated', 'public.profiles', 'secondary_email', 'SELECT')
    or has_column_privilege('authenticated', 'public.profiles', 'date_of_birth', 'SELECT')
    or has_column_privilege('authenticated', 'public.profiles', 'full_name', 'SELECT')
  then
    raise exception 'Authenticated access to private profile columns still exists';
  end if;
end;
$$;

notify pgrst, 'reload schema';
