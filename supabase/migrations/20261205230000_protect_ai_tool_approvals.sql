drop policy if exists "Staff decide AI tool requests" on public.ai_tool_requests;

revoke update on public.ai_tool_requests from public, anon, authenticated;

do $$
declare
  column_name text;
begin
  for column_name in
    select attname
    from pg_attribute
    where attrelid = 'public.ai_tool_requests'::regclass
      and attnum > 0 and not attisdropped
  loop
    execute format(
      'revoke update (%I) on public.ai_tool_requests from public, anon, authenticated',
      column_name
    );
  end loop;
end;
$$;

notify pgrst, 'reload schema';
