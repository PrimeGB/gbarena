begin;

grant select (xbox_gt, psn_gt, nintendo_gt, pc_gt, gt_xbox, gt_playstation, gt_nintendo, gt_pc)
  on public.profiles to anon, authenticated;

grant select (id, user_id, platform, category, game, account_id)
  on public.gaming_accounts to anon, authenticated;
create policy gaming_accounts_public_read on public.gaming_accounts
  for select to anon, authenticated using (true);

grant select (id, user_id, service, account_id, created_at)
  on public.profile_linked_ids to anon, authenticated;
create policy "Linked profile IDs are public" on public.profile_linked_ids
  for select to anon, authenticated using (true);

notify pgrst, 'reload schema';
commit;
