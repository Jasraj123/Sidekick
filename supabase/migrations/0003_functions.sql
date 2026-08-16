-- Vector search entry points and sandbox housekeeping.
--
-- Note the verbose `OPERATOR(extensions.<=>)` and `extensions.vector` spellings.
-- These functions pin `search_path = ''` so they cannot be hijacked by a
-- caller-controlled search path, and the cost of that is that pgvector's type
-- and operators must be fully qualified. Writing a bare `<=>` here fails with
-- "operator does not exist".

-- Semantic recall for a logged-in user.
-- SECURITY INVOKER + the explicit auth.uid() filter means this cannot be
-- coerced into reading another tenant's rows even if called directly.
create or replace function public.match_documents (
  query_embedding extensions.vector(768),
  match_count integer default 6,
  similarity_threshold double precision default 0.35
)
returns table (
  id uuid,
  content text,
  metadata jsonb,
  source_type text,
  created_at timestamptz,
  similarity double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    d.id,
    d.content,
    d.metadata,
    d.source_type,
    d.created_at,
    1 - (d.embedding OPERATOR(extensions.<=>) query_embedding) as similarity
  from public.document_embeddings d
  where d.user_id = (select auth.uid())
    and 1 - (d.embedding OPERATOR(extensions.<=>) query_embedding) >= similarity_threshold
  order by d.embedding OPERATOR(extensions.<=>) query_embedding
  limit least(greatest(match_count, 1), 20);
$$;

-- Sandbox equivalent. Reached only through the service-role client, which
-- always supplies the caller's guest cookie id.
create or replace function public.match_demo_documents (
  query_embedding extensions.vector(768),
  p_guest_id text,
  match_count integer default 6,
  similarity_threshold double precision default 0.35
)
returns table (
  id uuid,
  content text,
  metadata jsonb,
  source_type text,
  created_at timestamptz,
  similarity double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    d.id,
    d.content,
    d.metadata,
    d.source_type,
    d.created_at,
    1 - (d.embedding OPERATOR(extensions.<=>) query_embedding) as similarity
  from public.demo_document_embeddings d
  where d.guest_id = p_guest_id
    and 1 - (d.embedding OPERATOR(extensions.<=>) query_embedding) >= similarity_threshold
  order by d.embedding OPERATOR(extensions.<=>) query_embedding
  limit least(greatest(match_count, 1), 20);
$$;

revoke all on function public.match_demo_documents (extensions.vector, text, integer, double precision) from anon, authenticated;

-- Called by the Vercel cron route so the demo sandbox never accumulates data.
create or replace function public.prune_demo_data (older_than interval default '24 hours')
returns table (embeddings_deleted bigint, reminders_deleted bigint)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  cutoff timestamptz := now() - older_than;
  e_count bigint;
  r_count bigint;
begin
  delete from public.demo_document_embeddings where created_at < cutoff;
  get diagnostics e_count = row_count;

  delete from public.demo_reminders where created_at < cutoff;
  get diagnostics r_count = row_count;

  return query select e_count, r_count;
end;
$$;

revoke all on function public.prune_demo_data (interval) from anon, authenticated;
