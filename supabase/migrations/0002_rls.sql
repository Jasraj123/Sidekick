-- Row Level Security. This is the multi-tenant boundary described in the
-- Sidekick system prompt, enforced by the database rather than by application
-- code, so a bug in a tool handler cannot leak across tenants.

alter table public.document_embeddings enable row level security;
alter table public.reminders enable row level security;
alter table public.user_integrations enable row level security;
alter table public.demo_document_embeddings enable row level security;
alter table public.demo_reminders enable row level security;

-- ---------------------------------------------------------------------------
-- Authenticated tables: a row belongs to exactly one user.
-- `to authenticated` keeps the anon role out entirely.
-- ---------------------------------------------------------------------------

drop policy if exists "own embeddings: select" on public.document_embeddings;
create policy "own embeddings: select" on public.document_embeddings
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "own embeddings: insert" on public.document_embeddings;
create policy "own embeddings: insert" on public.document_embeddings
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "own embeddings: update" on public.document_embeddings;
create policy "own embeddings: update" on public.document_embeddings
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "own embeddings: delete" on public.document_embeddings;
create policy "own embeddings: delete" on public.document_embeddings
  for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "own reminders: select" on public.reminders;
create policy "own reminders: select" on public.reminders
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "own reminders: insert" on public.reminders;
create policy "own reminders: insert" on public.reminders
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "own reminders: update" on public.reminders;
create policy "own reminders: update" on public.reminders
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "own reminders: delete" on public.reminders;
create policy "own reminders: delete" on public.reminders
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- `user_integrations`, `demo_document_embeddings` and `demo_reminders`
-- intentionally get NO policies.
--
-- RLS with zero policies denies every request from `anon` and `authenticated`.
-- The service-role key bypasses RLS, so these tables are reachable only from
-- server code that always filters by guest_id (see src/lib/supabase/admin.ts).
-- ---------------------------------------------------------------------------
