begin;

-- Aggregate-only referral/source attribution events (directory campaigns).
-- Stores no user ids, emails, IPs, or user agents. Landing path has no
-- query string. Select is open to anon/authenticated because rows contain
-- only event type + campaign tokens + timestamps (source counts).

create table if not exists public.referral_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type in ('visit', 'discord_click', 'registration')),
  source text,
  medium text,
  campaign text,
  referrer_host text,
  landing_path text,
  created_at timestamptz not null default now()
);

alter table public.referral_events enable row level security;

drop policy if exists referral_events_insert on public.referral_events;
create policy referral_events_insert on public.referral_events
  for insert to anon, authenticated with check (true);

drop policy if exists referral_events_select on public.referral_events;
create policy referral_events_select on public.referral_events
  for select to anon, authenticated using (true);

grant insert, select on public.referral_events to anon, authenticated;

create index if not exists referral_events_type_created_idx
  on public.referral_events (event_type, created_at desc);
create index if not exists referral_events_source_created_idx
  on public.referral_events (source, created_at desc);

commit;
