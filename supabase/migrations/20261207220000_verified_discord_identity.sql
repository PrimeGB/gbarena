begin;

create function public.gb_discord_linked_user(p_discord_id text)
returns uuid
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
begin
  if p_discord_id is null or p_discord_id !~ '^[0-9]{17,20}$' then
    raise exception 'Invalid Discord user ID';
  end if;

  select i.user_id into v_user_id
  from auth.identities i
  where i.provider = 'discord' and i.provider_id = p_discord_id;
  return v_user_id;
end;
$$;

revoke all on function public.gb_discord_linked_user(text) from public, anon, authenticated;
grant execute on function public.gb_discord_linked_user(text) to service_role;

notify pgrst, 'reload schema';
commit;
