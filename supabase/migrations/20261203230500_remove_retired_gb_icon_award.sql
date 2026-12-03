begin;

do $$
declare icon_id bigint;
begin
  select id into icon_id from public.staff_award_catalog where name = 'GB Icon' for update;
  if icon_id is null then return; end if;
  if exists (select 1 from public.staff_user_awards where award_id = icon_id)
    or exists (select 1 from public.staff_award_requests where award_id = icon_id) then
    raise exception 'GB Icon has award records and cannot be removed without review';
  end if;
  delete from public.staff_award_catalog where id = icon_id;
end;
$$;

commit;
