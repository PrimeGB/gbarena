begin;

insert into public.staff_award_catalog (name, award_group, purpose, exclusive, auto_award)
values ('OG-GB', 'Legacy', 'For players who were part of the original GameBattles. Submit your story for staff verification.', false, false)
on conflict (name) do update set award_group = excluded.award_group, purpose = excluded.purpose,
  exclusive = false, auto_award = false;

create or replace function public.staff_public_award_catalog()
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'name', catalog.name,
    'award_group', catalog.award_group,
    'purpose', catalog.purpose,
    'auto', catalog.auto_award,
    'cadences', coalesce((
      select jsonb_agg(distinct challenge.cadence)
      from public.player_challenges challenge
      where challenge.award_name = catalog.name
    ), '[]'::jsonb)
  )
  from public.staff_award_catalog catalog
  order by catalog.award_group, catalog.name;
$$;

create or replace function public.gb_submit_og_gb_claim(
  old_username text, old_rank text, claim_details text, proof text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  claimant uuid := auth.uid();
  award_id_value bigint;
  claim_reason text;
  claim_evidence text;
begin
  if claimant is null or not exists (select 1 from public.profiles where id = claimant) then
    raise exception 'Sign in with a GameBattles account to submit a claim';
  end if;
  if length(trim(coalesce(old_username, ''))) not between 2 and 100
    or length(trim(coalesce(old_rank, ''))) not between 1 and 100
    or length(trim(coalesce(claim_details, ''))) not between 20 and 700
    or length(trim(coalesce(proof, ''))) > 4000 then
    raise exception 'Enter your old username, rank and at least 20 characters about your original GameBattles history';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('og-gb:' || claimant::text, 0));
  select id into award_id_value from public.staff_award_catalog where name = 'OG-GB';
  if award_id_value is null then raise exception 'The OG-GB award is not available'; end if;
  if exists (select 1 from public.staff_user_awards where award_id = award_id_value
    and recipient_id = claimant and revoked_at is null) then
    raise exception 'Your account already has the OG-GB award';
  end if;
  if exists (select 1 from public.staff_award_requests where award_id = award_id_value
    and recipient_id = claimant and status = 'pending') then
    raise exception 'Your OG-GB claim is already awaiting review';
  end if;
  claim_reason := 'Original username: ' || trim(old_username) || E'\nOriginal rank: ' || trim(old_rank)
    || E'\nHistory: ' || trim(claim_details);
  claim_evidence := trim(coalesce(proof, ''));
  insert into public.staff_award_requests (award_id, requested_by, recipient_id, reason, evidence)
  values (award_id_value, claimant, claimant, claim_reason, claim_evidence);
end;
$$;
revoke all on function public.gb_submit_og_gb_claim(text, text, text, text) from public, anon;
grant execute on function public.gb_submit_og_gb_claim(text, text, text, text) to authenticated;

commit;
