-- Fix incomplete column-level grants on public.profiles for the `authenticated` role.
--
-- Symptoms this resolves (verified against the live project):
--   * PATCH/upsert of profile gamertags failed with 42501 "permission denied for
--     table profiles" because UPDATE was not granted on:
--       gt_xbox, gt_playstation, gt_nintendo, gt_pc,
--       xbox_gt, psn_gt, nintendo_gt, pc_gt
--     -> the app's "Save Profile" (which always writes the gt_* columns) failed
--        for every logged-in user.
--   * SELECT * on profiles failed with 42501 because SELECT was not granted on
--     the suspension columns added later: suspended, suspended_at, suspension_reason.
--
-- The role had explicit column grants rather than a table grant, so newly added
-- columns were not covered. Grant table-level DML so all current and future
-- columns are included. Row-level security still limits which rows a user may
-- read or modify; this does not weaken row isolation.

grant select, insert, update on public.profiles to authenticated;

notify pgrst, 'reload schema';