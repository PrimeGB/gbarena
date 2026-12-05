create function public.gb_guard_profile_suspension()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if not public.gb_is_db_role() then
    if tg_op = 'INSERT' and
      (new.suspended is distinct from false or new.suspended_at is not null or new.suspension_reason is not null) then
      raise exception 'Suspension details can only be changed through staff management.';
    elsif tg_op = 'UPDATE' and
      (new.suspended, new.suspended_at, new.suspension_reason)
        is distinct from (old.suspended, old.suspended_at, old.suspension_reason) then
      raise exception 'Suspension details can only be changed through staff management.';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.gb_guard_profile_suspension() from public, anon, authenticated;

create trigger profiles_guard_suspension
  before insert or update on public.profiles
  for each row execute function public.gb_guard_profile_suspension();

notify pgrst, 'reload schema';
