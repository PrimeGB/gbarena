begin;

do $$
begin
  if not has_column_privilege('anon', 'public.profiles', 'username', 'SELECT') then
    raise exception 'Anonymous public profile access is missing';
  end if;
  if has_column_privilege('anon', 'public.profiles', 'email', 'SELECT')
    or has_column_privilege('anon', 'public.profiles', 'secondary_email', 'SELECT')
    or has_column_privilege('anon', 'public.profiles', 'date_of_birth', 'SELECT')
    or has_column_privilege('anon', 'public.profiles', 'full_name', 'SELECT')
  then
    raise exception 'Anonymous users can read private profile details';
  end if;
end;
$$;

rollback;
