/**
 * Hand-written row types for the tables Sidekick touches.
 *
 * Regenerate a full `Database` type with:
 *   npx supabase gen types typescript --project-id <ref> > src/lib/supabase/database.types.ts
 * These narrower shapes are what the tool layer actually needs.
 */

export type ReminderStatus = "pending" | "notified" | "completed" | "cancelled";

export type SourceType = "text" | "note" | "image" | "pdf" | "code" | "file";

export interface ReminderRow {
  id: string;
  topic: string;
  person: string | null;
  scheduled_for: string;
  duration_minutes: number;
  status: ReminderStatus;
  notes: string | null;
  calendar_event_id: string | null;
  calendar_html_link: string | null;
  calendar_provider: string | null;
  created_at: string;
  updated_at: string;
}

export interface DueReminderRow extends ReminderRow {
  user_id: string;
}

export interface MatchedDocument {
  id: string;
  content: string;
  metadata: Record<string, unknown>;
  source_type: SourceType;
  created_at: string;
  similarity: number;
}

/** Column list shared by reminder reads so tool output stays predictable. */
export const REMINDER_COLUMNS =
  "id, topic, person, scheduled_for, duration_minutes, status, notes, calendar_event_id, calendar_html_link, calendar_provider, created_at, updated_at";
