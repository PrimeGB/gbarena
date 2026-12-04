begin;

do $$
begin
  if exists (select 1 from public.staff_award_catalog where name = 'GB-OG')
    or not exists (select 1 from public.staff_award_catalog where name = 'OG-GB') then
    raise exception 'Cannot safely rename the original GameBattles award';
  end if;
end;
$$;

update public.staff_award_catalog
set name = 'GB-OG',
    purpose = 'For players who were part of the original GameBattles.'
where name = 'OG-GB';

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
  select id into award_id_value from public.staff_award_catalog where name = 'GB-OG';
  if award_id_value is null then raise exception 'The GB-OG award is not available'; end if;
  if exists (select 1 from public.staff_user_awards where award_id = award_id_value
    and recipient_id = claimant and revoked_at is null) then
    raise exception 'Your account already has the GB-OG award';
  end if;
  if exists (select 1 from public.staff_award_requests where award_id = award_id_value
    and recipient_id = claimant and status = 'pending') then
    raise exception 'Your GB-OG claim is already awaiting review';
  end if;
  claim_reason := 'Original username: ' || trim(old_username) || E'\nOriginal rank: ' || trim(old_rank)
    || E'\nHistory: ' || trim(claim_details);
  claim_evidence := trim(coalesce(proof, ''));
  insert into public.staff_award_requests (award_id, requested_by, recipient_id, reason, evidence)
  values (award_id_value, claimant, claimant, claim_reason, claim_evidence);
end;
$$;

create or replace function public.staff_player_award_history(target_username text)
returns setof jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', awards.id,
    'name', catalog.name,
    'award_group', catalog.award_group,
    'reason', case when catalog.name = 'GB-OG' then null else awards.reason end,
    'evidence', case when catalog.name = 'GB-OG' then null else awards.evidence end,
    'granted_at', awards.granted_at,
    'granted_by', grantor.username,
    'revoked_at', awards.revoked_at,
    'revoke_reason', awards.revoke_reason
  )
  from public.staff_user_awards awards
  join public.staff_award_catalog catalog on catalog.id = awards.award_id
  left join public.profiles grantor on grantor.id = awards.granted_by
  join public.profiles recipient on recipient.id = awards.recipient_id
  where lower(recipient.username) = lower(trim(target_username))
    and (awards.revoked_at is null or public.has_staff_permission('awards'))
  order by awards.granted_at desc;
$$;

commit;
