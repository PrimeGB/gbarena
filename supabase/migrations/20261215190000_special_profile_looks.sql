begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('special-profile-looks', 'special-profile-looks', true, 5242880,
  array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = excluded.public,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "Founders upload special profile looks" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'special-profile-looks'
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'owner')
  );
create policy "Founders remove special profile uploads" on storage.objects
  for delete to authenticated using (
    bucket_id = 'special-profile-looks'
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'owner')
  );

create table public.special_profile_looks (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  kind text not null check (kind in ('background', 'banner')),
  image_path text not null unique,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create table public.special_profile_look_awards (
  user_id uuid not null references public.profiles(id) on delete cascade,
  look_id uuid not null references public.special_profile_looks(id) on delete cascade,
  granted_by uuid not null references public.profiles(id),
  granted_at timestamptz not null default now(),
  primary key (user_id, look_id)
);
create table public.special_profile_look_selections (
  user_id uuid not null,
  kind text not null check (kind in ('background', 'banner')),
  look_id uuid not null,
  primary key (user_id, kind),
  foreign key (user_id, look_id) references public.special_profile_look_awards(user_id, look_id) on delete cascade
);
alter table public.special_profile_looks enable row level security;
alter table public.special_profile_look_awards enable row level security;
alter table public.special_profile_look_selections enable row level security;
revoke all on public.special_profile_looks, public.special_profile_look_awards,
  public.special_profile_look_selections from public, anon, authenticated;

create function public.gb_founder_create_profile_look(p_name text, p_kind text, p_image_path text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_founder uuid; v_id uuid;
begin
  v_founder := public.gb_require_founder();
  if length(trim(coalesce(p_name, ''))) not between 1 and 80
    or p_kind is null or p_kind not in ('background', 'banner')
    or not exists (select 1 from storage.objects where bucket_id = 'special-profile-looks' and name = p_image_path)
  then raise exception 'Choose a name, look type and uploaded image'; end if;
  insert into public.special_profile_looks(name, kind, image_path, created_by)
  values (trim(p_name), p_kind, p_image_path, v_founder) returning id into v_id;
  return v_id;
end;
$$;

create function public.gb_founder_profile_looks()
returns table(id uuid, name text, kind text, image_path text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.gb_require_founder();
  return query select l.id, l.name, l.kind, l.image_path from public.special_profile_looks l order by l.created_at desc;
end;
$$;

create function public.gb_founder_set_profile_look_award(p_username text, p_look_id uuid, p_awarded boolean)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_founder uuid; v_user uuid; v_username text;
begin
  v_founder := public.gb_require_founder();
  if p_awarded is null or not exists (select 1 from public.special_profile_looks where id = p_look_id)
  then raise exception 'Choose a valid look and award status'; end if;
  select id, username into v_user, v_username from public.profiles where lower(username) = lower(trim(p_username));
  if v_user is null then raise exception 'Player not found'; end if;
  if p_awarded then
    insert into public.special_profile_look_awards(user_id, look_id, granted_by)
    values (v_user, p_look_id, v_founder) on conflict (user_id, look_id) do nothing;
  else
    delete from public.special_profile_look_awards where user_id = v_user and look_id = p_look_id;
  end if;
  return v_username;
end;
$$;

create function public.gb_my_profile_looks()
returns table(id uuid, name text, kind text, image_path text, selected boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.gb_my_special_profile_access() then raise exception 'Special profile studio is locked'; end if;
  return query select l.id, l.name, l.kind, l.image_path, s.look_id is not null
    from public.special_profile_look_awards a
    join public.special_profile_looks l on l.id = a.look_id
    left join public.special_profile_look_selections s on s.user_id = a.user_id and s.look_id = a.look_id
    where a.user_id = auth.uid() order by l.kind, l.name;
end;
$$;

create function public.gb_select_profile_look(p_kind text, p_look_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.gb_my_special_profile_access() then raise exception 'Special profile studio is locked'; end if;
  if p_kind is null or p_kind not in ('background', 'banner') then raise exception 'Invalid look type'; end if;
  if p_look_id is null then
    delete from public.special_profile_look_selections where user_id = auth.uid() and kind = p_kind;
  else
    if not exists (
      select 1 from public.special_profile_look_awards a join public.special_profile_looks l on l.id = a.look_id
      where a.user_id = auth.uid() and a.look_id = p_look_id and l.kind = p_kind
    ) then raise exception 'This look has not been awarded to you'; end if;
    insert into public.special_profile_look_selections(user_id, kind, look_id)
    values (auth.uid(), p_kind, p_look_id)
    on conflict (user_id, kind) do update set look_id = excluded.look_id;
  end if;
end;
$$;

create function public.gb_profile_selected_looks(p_user uuid)
returns table(kind text, image_path text)
language sql stable security definer set search_path = public, pg_temp as $$
  select l.kind, l.image_path from public.special_profile_look_selections s
  join public.special_profile_looks l on l.id = s.look_id and l.kind = s.kind
  join public.profiles p on p.id = s.user_id
  where s.user_id = p_user and (p.role = 'owner' or exists (
    select 1 from public.special_profile_access a where a.user_id = p_user
  ));
$$;

revoke all on function public.gb_founder_create_profile_look(text, text, text),
  public.gb_founder_profile_looks(), public.gb_founder_set_profile_look_award(text, uuid, boolean),
  public.gb_my_profile_looks(), public.gb_select_profile_look(text, uuid),
  public.gb_profile_selected_looks(uuid) from public, anon, authenticated;
grant execute on function public.gb_founder_create_profile_look(text, text, text),
  public.gb_founder_profile_looks(), public.gb_founder_set_profile_look_award(text, uuid, boolean),
  public.gb_my_profile_looks(), public.gb_select_profile_look(text, uuid) to authenticated;
grant execute on function public.gb_profile_selected_looks(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
