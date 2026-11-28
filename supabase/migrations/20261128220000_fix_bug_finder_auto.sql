-- Bug Finder is reviewed and granted by staff when a reported issue is
-- confirmed and fixed, so it must not be labelled as an automatic award.
-- (Bug Reporter Trophy stays automatic: it is granted for reporting a bug.)
update public.staff_award_catalog set auto_award = false where name = 'Bug Finder';

notify pgrst, 'reload schema';