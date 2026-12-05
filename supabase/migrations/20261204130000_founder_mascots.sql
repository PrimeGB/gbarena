begin;

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.profiles
  where lower(username) = 'prime' and role = 'owner';
  if v_count <> 1 then
    raise exception 'Exactly one Prime founder profile is required for the mascot avatar.';
  end if;
  update public.profiles set avatar_url = '/mascot-founder-hd.webp'
  where lower(username) = 'prime' and role = 'owner';
end;
$$;

notify pgrst, 'reload schema';
commit;
