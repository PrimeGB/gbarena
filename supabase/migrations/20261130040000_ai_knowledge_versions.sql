-- Preserve historical knowledge versions before updates.
-- Additive only; no existing rows are modified or deleted.
create table if not exists public.ai_knowledge_versions (
  id uuid primary key default gen_random_uuid(),
  knowledge_id uuid not null references public.ai_knowledge(id) on delete cascade,
  version integer not null,
  content text not null,
  source text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (knowledge_id, version)
);

create index if not exists ai_knowledge_versions_knowledge on public.ai_knowledge_versions (knowledge_id, created_at desc);

alter table public.ai_knowledge_versions enable row level security;
create policy "Staff read AI knowledge versions" on public.ai_knowledge_versions
  for select using (has_staff_permission('staff_access'));
grant select on public.ai_knowledge_versions to authenticated;

notify pgrst, 'reload schema';