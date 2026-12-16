begin;

alter table public.special_profile_looks
  drop constraint special_profile_looks_kind_check,
  add constraint special_profile_looks_kind_check check (kind in ('background', 'banner', 'full_profile')),
  add column banner_image_path text,
  add column theme text,
  add constraint special_profile_looks_full_profile_check check (
    (kind = 'full_profile' and banner_image_path is not null and theme is not null and theme in
      ('gold', 'ice', 'inferno', 'legacy', 'viper', 'eclipse', 'champion', 'sovereign', 'aftershock', 'rival', 'spotlight'))
    or (kind <> 'full_profile' and banner_image_path is null and theme is null)
  );
alter table public.special_profile_look_selections
  drop constraint special_profile_look_selections_kind_check,
  add constraint special_profile_look_selections_kind_check check (kind in ('background', 'banner', 'full_profile'));

create function public.gb_founder_create_full_profile_look(
  p_name text, p_background_path text, p_banner_path text, p_theme text
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_founder uuid; v_id uuid;
begin
  v_founder := public.gb_require_founder();
  if length(trim(coalesce(p_name, ''))) not between 1 and 80
    or p_theme is null or p_theme not in ('gold', 'ice', 'inferno', 'legacy', 'viper', 'eclipse', 'champion', 'sovereign', 'aftershock', 'rival', 'spotlight')
    or not exists (select 1 from storage.objects where bucket_id = 'special-profile-looks' and name = p_background_path)
    or not exists (select 1 from storage.objects where bucket_id = 'special-profile-looks' and name = p_banner_path)
  then raise exception 'Choose a name, theme, background and banner'; end if;
  insert into public.special_profile_looks(name, kind, image_path, banner_image_path, theme, created_by)
  values (trim(p_name), 'full_profile', p_background_path, p_banner_path, p_theme, v_founder)
  returning id into v_id;
  return v_id;
end;
$$;

drop function public.gb_founder_profile_looks();
create function public.gb_founder_profile_looks()
returns table(id uuid, name text, kind text, image_path text, banner_image_path text, theme text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_require_founder();
  return query select l.id, l.name, l.kind, l.image_path, l.banner_image_path, l.theme
    from public.special_profile_looks l order by l.created_at desc;
end;
$$;

drop function public.gb_my_profile_looks();
create function public.gb_my_profile_looks()
returns table(id uuid, name text, kind text, image_path text, banner_image_path text, theme text, selected boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.gb_my_special_profile_access() then raise exception 'Special profile studio is locked'; end if;
  return query select l.id, l.name, l.kind, l.image_path, l.banner_image_path, l.theme, s.look_id is not null
    from public.special_profile_look_awards a
    join public.special_profile_looks l on l.id = a.look_id
    left join public.special_profile_look_selections s on s.user_id = a.user_id and s.look_id = a.look_id
    where a.user_id = auth.uid() order by l.kind, l.name;
end;
$$;

create or replace function public.gb_select_profile_look(p_kind text, p_look_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.gb_my_special_profile_access() then raise exception 'Special profile studio is locked'; end if;
  if p_kind is null or p_kind not in ('background', 'banner', 'full_profile') then raise exception 'Invalid look type'; end if;
  if p_look_id is null then
    delete from public.special_profile_look_selections where user_id = auth.uid() and kind = p_kind;
  else
    if not exists (
      select 1 from public.special_profile_look_awards a join public.special_profile_looks l on l.id = a.look_id
      where a.user_id = auth.uid() and a.look_id = p_look_id and l.kind = p_kind
    ) then raise exception 'This look has not been awarded to you'; end if;
    if p_kind = 'full_profile' then
      delete from public.special_profile_look_selections where user_id = auth.uid() and kind in ('background', 'banner');
    else
      delete from public.special_profile_look_selections where user_id = auth.uid() and kind = 'full_profile';
    end if;
    insert into public.special_profile_look_selections(user_id, kind, look_id)
    values (auth.uid(), p_kind, p_look_id)
    on conflict (user_id, kind) do update set look_id = excluded.look_id;
  end if;
end;
$$;

create or replace function public.gb_profile_selected_looks(p_user uuid)
returns table(kind text, image_path text)
language sql stable security definer set search_path = public, pg_temp as $$
  with selected as (
    select l.kind, l.image_path, l.banner_image_path, l.theme
    from public.special_profile_look_selections s
    join public.special_profile_looks l on l.id = s.look_id and l.kind = s.kind
    join public.profiles p on p.id = s.user_id
    where s.user_id = p_user and (p.role = 'owner' or exists (
      select 1 from public.special_profile_access a where a.user_id = p_user
    ))
  )
  select case when s.kind = 'full_profile' then 'background' else s.kind end, s.image_path from selected s
  union all select 'banner', s.banner_image_path from selected s where s.kind = 'full_profile'
  union all select 'theme', s.theme from selected s where s.kind = 'full_profile';
$$;

revoke all on function public.gb_founder_create_full_profile_look(text, text, text, text),
  public.gb_founder_profile_looks(), public.gb_my_profile_looks() from public, anon, authenticated;
grant execute on function public.gb_founder_create_full_profile_look(text, text, text, text),
  public.gb_founder_profile_looks(), public.gb_my_profile_looks() to authenticated;

notify pgrst, 'reload schema';
commit;
