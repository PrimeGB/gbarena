-- Allow anonymous visitors to read public forum and recruitment content.
-- The RLS read policies call has_staff_permission('basic_moderation'); without
-- EXECUTE for anon the predicate raises 42501 and the whole read returns 401,
-- leaving the public forums/recruiting boards blank for logged-out visitors.
-- The function returns false for anon, so granting EXECUTE only lets the
-- policy evaluate normally; it exposes no staff-only data.
grant execute on function public.has_staff_permission(text) to anon;

notify pgrst, 'reload schema';