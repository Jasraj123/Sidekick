import type { SupabaseClient } from "@supabase/supabase-js";

import { chunkText, embedDocuments, embedQuery } from "@/lib/ai/embeddings";
import type { SidekickSession } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  REMINDER_COLUMNS,
  type MatchedDocument,
  type ReminderRow,
  type ReminderStatus,
  type SourceType,
} from "@/lib/supabase/types";

/**
 * One interface over two physically separate sets of tables.
 *
 * Authenticated traffic goes through the cookie-bound client so Postgres RLS
 * does the isolation. Guest traffic goes through the service-role client, which
 * bypasses RLS — so every guest query here must filter on `guest_id`, and that
 * filter is applied in this module rather than by callers.
 */

export interface SaveDocumentInput {
  content: string;
  title?: string;
  tags?: string[];
  sourceType?: SourceType;
  extraMetadata?: Record<string, unknown>;
}

export interface CreateReminderInput {
  topic: string;
  person?: string;
  scheduledForIso: string;
  durationMinutes: number;
  notes?: string;
}

export interface ReminderCalendarLink {
  eventId: string;
  htmlLink?: string;
  provider: string;
}

export interface TenantStore {
  readonly documentsTable: string;
  readonly remindersTable: string;

  saveDocument(input: SaveDocumentInput): Promise<{ chunks: number; documentId: string }>;
  searchDocuments(input: {
    query: string;
    limit?: number;
    threshold?: number;
  }): Promise<MatchedDocument[]>;

  createReminder(input: CreateReminderInput): Promise<ReminderRow>;
  attachCalendarEvent(id: string, link: ReminderCalendarLink): Promise<ReminderRow | null>;
  listReminders(input: {
    status?: ReminderStatus;
    fromIso?: string;
    toIso?: string;
    limit?: number;
  }): Promise<ReminderRow[]>;
  updateReminder(input: {
    id: string;
    status?: ReminderStatus;
    scheduledForIso?: string;
    topic?: string;
    notes?: string;
  }): Promise<ReminderRow | null>;
}

function fail(action: string, message: string): never {
  throw new Error(`${action} failed: ${message}`);
}

/**
 * pgvector's text form, e.g. `[0.12,-0.03,...]`.
 *
 * Sent as a string rather than a raw number[]: PostgREST would otherwise encode
 * the array in a form Postgres cannot cast to `vector`. This also matches the
 * generated `embedding: string` column type.
 */
function toVectorLiteral(embedding: number[]): string {
  return JSON.stringify(embedding);
}

export async function getTenantStore(session: SidekickSession): Promise<TenantStore> {
  return session.mode === "user"
    ? userStore(await createSupabaseServerClient(), session.userId)
    : guestStore(supabaseAdmin(), session.guestId);
}

/** Shared logic; the two factories only differ in table names and tenant column. */
function baseStore(options: {
  client: SupabaseClient;
  documentsTable: string;
  remindersTable: string;
  matchFunction: string;
  tenantColumn: "user_id" | "guest_id";
  tenantValue: string;
  extraMatchArgs?: Record<string, unknown>;
}): TenantStore {
  const {
    client,
    documentsTable,
    remindersTable,
    matchFunction,
    tenantColumn,
    tenantValue,
    extraMatchArgs = {},
  } = options;

  return {
    documentsTable,
    remindersTable,

    async saveDocument(input) {
      const chunks = chunkText(input.content);
      if (chunks.length === 0) fail("Saving context", "the content was empty");

      const embeddings = await embedDocuments(chunks);
      const documentId = crypto.randomUUID();

      const metadata = {
        document_id: documentId,
        title: input.title ?? null,
        tags: input.tags ?? [],
        total_chunks: chunks.length,
        ...input.extraMetadata,
      };

      const rows = chunks.map((content, index) => ({
        [tenantColumn]: tenantValue,
        content,
        embedding: toVectorLiteral(embeddings[index]),
        chunk_index: index,
        source_type: input.sourceType ?? "text",
        metadata,
      }));

      const { error } = await client.from(documentsTable).insert(rows);
      if (error) fail("Saving context", error.message);

      return { chunks: chunks.length, documentId };
    },

    async searchDocuments({ query, limit = 6, threshold = 0.35 }) {
      const embedding = await embedQuery(query);

      const { data, error } = await client.rpc(matchFunction, {
        query_embedding: toVectorLiteral(embedding),
        match_count: limit,
        similarity_threshold: threshold,
        ...extraMatchArgs,
      });

      if (error) fail("Searching context", error.message);
      return (data ?? []) as MatchedDocument[];
    },

    async createReminder(input) {
      const { data, error } = await client
        .from(remindersTable)
        .insert({
          [tenantColumn]: tenantValue,
          topic: input.topic,
          person: input.person ?? null,
          scheduled_for: input.scheduledForIso,
          duration_minutes: input.durationMinutes,
          notes: input.notes ?? null,
          status: "pending",
        })
        .select(REMINDER_COLUMNS)
        .single<ReminderRow>();

      if (error || !data) fail("Creating reminder", error?.message ?? "no row returned");
      return data;
    },

    async attachCalendarEvent(id, link) {
      const { data, error } = await client
        .from(remindersTable)
        .update({
          calendar_event_id: link.eventId,
          calendar_html_link: link.htmlLink ?? null,
          calendar_provider: link.provider,
        })
        .eq("id", id)
        .eq(tenantColumn, tenantValue)
        .select(REMINDER_COLUMNS)
        .maybeSingle<ReminderRow>();

      if (error) fail("Linking calendar event", error.message);
      return data ?? null;
    },

    async listReminders({ status, fromIso, toIso, limit = 20 }) {
      let query = client
        .from(remindersTable)
        .select(REMINDER_COLUMNS)
        .eq(tenantColumn, tenantValue);

      if (status) query = query.eq("status", status);
      if (fromIso) query = query.gte("scheduled_for", fromIso);
      if (toIso) query = query.lte("scheduled_for", toIso);

      const { data, error } = await query
        .order("scheduled_for", { ascending: true })
        .limit(Math.min(limit, 50));

      if (error) fail("Listing reminders", error.message);
      return (data ?? []) as unknown as ReminderRow[];
    },

    async updateReminder({ id, status, scheduledForIso, topic, notes }) {
      const patch: Record<string, unknown> = {};
      if (status) patch.status = status;
      if (scheduledForIso) patch.scheduled_for = scheduledForIso;
      if (topic) patch.topic = topic;
      if (notes !== undefined) patch.notes = notes;

      if (Object.keys(patch).length === 0) {
        fail("Updating reminder", "nothing to change");
      }

      const { data, error } = await client
        .from(remindersTable)
        .update(patch)
        .eq("id", id)
        .eq(tenantColumn, tenantValue)
        .select(REMINDER_COLUMNS)
        .maybeSingle<ReminderRow>();

      if (error) fail("Updating reminder", error.message);
      return data ?? null;
    },
  };
}

function userStore(client: SupabaseClient, userId: string): TenantStore {
  return baseStore({
    client,
    documentsTable: "document_embeddings",
    remindersTable: "reminders",
    matchFunction: "match_documents",
    tenantColumn: "user_id",
    tenantValue: userId,
  });
}

function guestStore(client: SupabaseClient, guestId: string): TenantStore {
  return baseStore({
    client,
    documentsTable: "demo_document_embeddings",
    remindersTable: "demo_reminders",
    matchFunction: "match_demo_documents",
    tenantColumn: "guest_id",
    tenantValue: guestId,
    // The demo matcher has no auth.uid() to lean on, so the tenant is a parameter.
    extraMatchArgs: { p_guest_id: guestId },
  });
}
