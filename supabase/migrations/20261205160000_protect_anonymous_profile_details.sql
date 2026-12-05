-- These fields are private account details, not public profile information.
do $$
begin
  if has_table_privilege('anon', 'public.profiles', 'SELECT') then
    raise exception 'Anonymous profile table-level SELECT must be reviewed before protecting private columns';
  end if;
end;
$$;

revoke select (secondary_email, date_of_birth, full_name) on public.profiles from public, anon;

do $$
begin
  if has_column_privilege('anon', 'public.profiles', 'secondary_email', 'SELECT')
    or has_column_privilege('anon', 'public.profiles', 'date_of_birth', 'SELECT')
    or has_column_privilege('anon', 'public.profiles', 'full_name', 'SELECT')
  then
    raise exception 'Anonymous access to private profile details still exists';
  end if;
end;
$$;

notify pgrst, 'reload schema';
