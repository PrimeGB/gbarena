-- Run against an isolated database after applying the mascot avatar migration
-- with a synthetic Prime founder profile.
do $$
begin
  if not exists (
    select 1 from public.profiles
    where lower(username) = 'prime'
      and role = 'owner'
      and avatar_url = '/mascot-founder-hd.webp'
  ) then
    raise exception 'Prime founder avatar was not updated';
  end if;
end;
$$;
