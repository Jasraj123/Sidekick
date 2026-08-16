-- Sidekick core schema: hybrid relational + pgvector storage.
--
-- Two parallel worlds live in here:
--   * `document_embeddings` / `reminders`      -> authenticated users, scoped by auth.uid()
--   * `demo_document_embeddings` / `demo_reminders` -> unauthenticated sandbox, scoped by guest_id
--
-- Embedding dimension is 768 to match gemini-embedding-001 with
-- outputDimensionality=768 (see src/lib/ai/embeddings.ts). Changing one without
-- the other will make every insert fail.
--
-- pgvector goes in `extensions`, not `public`: that is Supabase's convention and
-- it keeps the Data API surface clean. The consequence is that the vector type
-- and its operators must be schema-qualified everywhere (see 0003).

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Authenticated: unstructured memory
-- ---------------------------------------------------------------------------

create table if not exists public.document_embeddings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  content text not null,
  embedding extensions.vector(768) not null,
  metadata jsonb not null default '{}'::jsonb,
  source_type text not null default 'text'
    check (source_type in ('text', 'note', 'image', 'pdf', 'code', 'file')),
  chunk_index integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists document_embeddings_user_idx
  on public.document_embeddings (user_id, created_at desc);

-- HNSW on cosine distance: the recall path always orders by `embedding <=> query`.
create index if not exists document_embeddings_embedding_idx
  on public.document_embeddings using hnsw (embedding extensions.vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- Authenticated: structured, time-bound tasks
-- ---------------------------------------------------------------------------

create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  topic text not null,
  person text,
  scheduled_for timestamptz not null,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 1440),
  status text not null default 'pending'
    check (status in ('pending', 'notified', 'completed', 'cancelled')),
  notes text,
  calendar_event_id text,
  calendar_html_link text,
  calendar_provider text,
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The cron poller's only query: pending rows whose time has arrived.
create index if not exists reminders_due_idx
  on public.reminders (scheduled_for)
  where status = 'pending';

create index if not exists reminders_user_idx
  on public.reminders (user_id, scheduled_for desc);

-- ---------------------------------------------------------------------------
-- Authenticated: Google OAuth material for calendar writes
--
-- Deliberately has RLS enabled with *no* policies: tokens are only ever touched
-- by the service-role client on the server. Nothing client-side can read them.
-- ---------------------------------------------------------------------------

create table if not exists public.user_integrations (
  user_id uuid primary key references auth.users (id) on delete cascade,
  provider text not null default 'google',
  access_token text,
  refresh_token text,
  token_expires_at timestamptz,
  scope text,
  calendar_id text not null default 'primary',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Guest sandbox mirrors. Scoped by an opaque cookie id, never by auth.uid().
-- Rows are disposable; the cron job prunes anything older than a day.
-- ---------------------------------------------------------------------------

create table if not exists public.demo_document_embeddings (
  id uuid primary key default gen_random_uuid(),
  guest_id text not null,
  content text not null,
  embedding extensions.vector(768) not null,
  metadata jsonb not null default '{}'::jsonb,
  source_type text not null default 'text'
    check (source_type in ('text', 'note', 'image', 'pdf', 'code', 'file')),
  chunk_index integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists demo_document_embeddings_guest_idx
  on public.demo_document_embeddings (guest_id, created_at desc);

create index if not exists demo_document_embeddings_embedding_idx
  on public.demo_document_embeddings using hnsw (embedding extensions.vector_cosine_ops);

create table if not exists public.demo_reminders (
  id uuid primary key default gen_random_uuid(),
  guest_id text not null,
  topic text not null,
  person text,
  scheduled_for timestamptz not null,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 1440),
  status text not null default 'pending'
    check (status in ('pending', 'notified', 'completed', 'cancelled')),
  notes text,
  calendar_event_id text,
  calendar_html_link text,
  calendar_provider text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists demo_reminders_guest_idx
  on public.demo_reminders (guest_id, scheduled_for desc);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists reminders_touch_updated_at on public.reminders;
create trigger reminders_touch_updated_at
  before update on public.reminders
  for each row execute function public.touch_updated_at();

drop trigger if exists demo_reminders_touch_updated_at on public.demo_reminders;
create trigger demo_reminders_touch_updated_at
  before update on public.demo_reminders
  for each row execute function public.touch_updated_at();

drop trigger if exists user_integrations_touch_updated_at on public.user_integrations;
create trigger user_integrations_touch_updated_at
  before update on public.user_integrations
  for each row execute function public.touch_updated_at();
