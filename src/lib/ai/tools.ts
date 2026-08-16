import { tool, type ToolSet } from "ai";
import { z } from "zod";

import { CalendarUnavailableError, type CalendarAdapter } from "@/lib/calendar";
import type { SidekickSession } from "@/lib/session";
import type { TenantStore } from "@/lib/store";
import type { ReminderRow } from "@/lib/supabase/types";
import { endOf, formatForHuman, resolveTimestamp } from "@/lib/time";

const ISO_HINT =
  "Exact ISO-8601 timestamp, e.g. 2026-08-18T19:00:00. Resolve relative phrases yourself against the current time in the system prompt. If you omit the UTC offset it is read as the user's local wall-clock time.";

const sourceType = z
  .enum(["text", "note", "image", "pdf", "code", "file"])
  .describe("Where this content came from. Use image/pdf for uploads.");

/**
 * Shapes a reminder row into the confirmation payload the model reads back.
 * Includes a preformatted local-time string so it doesn't re-derive the
 * timezone conversion and get it wrong.
 */
function presentReminder(row: ReminderRow, timeZone: string) {
  return {
    id: row.id,
    topic: row.topic,
    person: row.person,
    scheduled_for: row.scheduled_for,
    scheduled_for_local: formatForHuman(row.scheduled_for, timeZone),
    duration_minutes: row.duration_minutes,
    status: row.status,
    notes: row.notes,
    calendar_event_id: row.calendar_event_id,
    calendar_link: row.calendar_html_link,
  };
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface ToolDeps {
  session: SidekickSession;
  store: TenantStore;
  calendar: CalendarAdapter;
}

export function buildSidekickTools({ session, store, calendar }: ToolDeps): ToolSet {
  const { timeZone } = session;

  return {
    remember_context: tool({
      description:
        "Store text in long-term semantic memory (pgvector) so it can be recalled later. Use for notes, code, decisions, preferences, background info, and summaries of uploaded images or PDFs. Not for time-bound tasks — those go to create_reminder.",
      inputSchema: z.object({
        content: z
          .string()
          .min(1)
          .describe(
            "The full text to remember. For an upload, write a dense self-contained summary including any names, figures and dates, since the original file is not stored.",
          ),
        title: z.string().optional().describe("Short label, e.g. 'Q3 pricing meeting notes'."),
        tags: z.array(z.string()).optional().describe("A few lowercase topic tags."),
        source_type: sourceType.optional(),
      }),
      execute: async ({ content, title, tags, source_type }) => {
        try {
          const { chunks, documentId } = await store.saveDocument({
            content,
            title,
            tags,
            sourceType: source_type,
          });

          return {
            ok: true as const,
            document_id: documentId,
            chunks_stored: chunks,
            stored_in: store.documentsTable,
            title: title ?? null,
          };
        } catch (error) {
          return { ok: false as const, error: describeError(error) };
        }
      },
    }),

    recall_context: tool({
      description:
        "Semantic search over everything previously remembered. Call this before answering any question that depends on what the user told you earlier, even if you think you remember it.",
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .describe("Natural-language description of what you're looking for."),
        limit: z.number().int().min(1).max(20).optional().describe("Defaults to 6."),
        threshold: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe("Minimum cosine similarity, 0-1. Defaults to 0.35. Lower it to cast wider."),
      }),
      execute: async ({ query, limit, threshold }) => {
        try {
          const matches = await store.searchDocuments({ query, limit, threshold });

          return {
            ok: true as const,
            match_count: matches.length,
            matches: matches.map((match) => ({
              content: match.content,
              similarity: Number(match.similarity.toFixed(3)),
              title: (match.metadata?.title as string | null) ?? null,
              source_type: match.source_type,
              remembered_at: match.created_at,
              remembered_at_local: formatForHuman(match.created_at, timeZone),
            })),
            note:
              matches.length === 0
                ? "Nothing stored matches this. Say so plainly instead of inventing an answer."
                : undefined,
          };
        } catch (error) {
          return { ok: false as const, error: describeError(error) };
        }
      },
    }),

    create_reminder: tool({
      description:
        "Create a time-bound reminder. Writes the structured row to Postgres (which the cron poller watches) and books the matching calendar slot in one operation. Use for anything with a specific time or deadline.",
      inputSchema: z.object({
        topic: z
          .string()
          .min(1)
          .describe("The objective, phrased as an action: 'Call Arshdeep about the contract'."),
        person: z.string().optional().describe("Person or entity involved, if any."),
        scheduled_for: z.string().describe(ISO_HINT),
        duration_minutes: z
          .number()
          .int()
          .min(5)
          .max(1440)
          .optional()
          .describe("Calendar block length. Defaults to 30."),
        notes: z.string().optional().describe("Any extra detail worth keeping on the record."),
        add_to_calendar: z
          .boolean()
          .optional()
          .describe("Defaults to true. Set false only if the user explicitly declines a calendar entry."),
      }),
      execute: async ({
        topic,
        person,
        scheduled_for,
        duration_minutes,
        notes,
        add_to_calendar,
      }) => {
        const durationMinutes = duration_minutes ?? 30;

        let start: Date;
        let startIso: string;
        try {
          ({ date: start, iso: startIso } = resolveTimestamp(scheduled_for, timeZone));
        } catch (error) {
          return { ok: false as const, error: describeError(error) };
        }

        let reminder: ReminderRow;
        try {
          reminder = await store.createReminder({
            topic,
            person,
            scheduledForIso: startIso,
            durationMinutes,
            notes,
          });
        } catch (error) {
          return { ok: false as const, error: describeError(error) };
        }

        // The row is the source of truth for notifications, so a calendar
        // failure must not fail the whole tool call — it degrades to a saved
        // reminder with an explicit warning the model can relay.
        let calendarResult:
          | { synced: true; event_id: string; link?: string; target: string }
          | { synced: false; reason: string }
          | { synced: false; reason: "skipped by request" };

        if (add_to_calendar === false) {
          calendarResult = { synced: false, reason: "skipped by request" };
        } else {
          try {
            const event = await calendar.createEvent({
              title: person ? `${topic} (${person})` : topic,
              description: notes,
              startIso,
              endIso: endOf(start, durationMinutes).toISOString(),
              timeZone,
            });

            const updated = await store.attachCalendarEvent(reminder.id, {
              eventId: event.id,
              htmlLink: event.htmlLink,
              provider: calendar.kind,
            });
            if (updated) reminder = updated;

            calendarResult = {
              synced: true,
              event_id: event.id,
              link: event.htmlLink,
              target: calendar.label,
            };
          } catch (error) {
            const reason =
              error instanceof CalendarUnavailableError
                ? error.message
                : `calendar sync failed: ${describeError(error)}`;
            console.error("[tools/create_reminder] calendar sync failed", error);
            calendarResult = { synced: false, reason };
          }
        }

        return {
          ok: true as const,
          reminder: presentReminder(reminder, timeZone),
          calendar: calendarResult,
          saved_in: store.remindersTable,
        };
      },
    }),

    list_reminders: tool({
      description:
        "List saved reminders, optionally filtered by status and time window. Use before answering 'what's on my plate' or when the user wants to change something and you need its id.",
      inputSchema: z.object({
        status: z
          .enum(["pending", "notified", "completed", "cancelled"])
          .optional()
          .describe("Defaults to all statuses."),
        from: z.string().optional().describe(`Window start. ${ISO_HINT}`),
        to: z.string().optional().describe(`Window end. ${ISO_HINT}`),
        limit: z.number().int().min(1).max(50).optional().describe("Defaults to 20."),
      }),
      execute: async ({ status, from, to, limit }) => {
        try {
          const reminders = await store.listReminders({
            status,
            fromIso: from ? resolveTimestamp(from, timeZone).iso : undefined,
            toIso: to ? resolveTimestamp(to, timeZone).iso : undefined,
            limit,
          });

          return {
            ok: true as const,
            count: reminders.length,
            reminders: reminders.map((row) => presentReminder(row, timeZone)),
          };
        } catch (error) {
          return { ok: false as const, error: describeError(error) };
        }
      },
    }),

    update_reminder: tool({
      description:
        "Reschedule a reminder or change its status (complete it, cancel it). Get the id from list_reminders first.",
      inputSchema: z.object({
        id: z.string().describe("Reminder id."),
        status: z.enum(["pending", "notified", "completed", "cancelled"]).optional(),
        scheduled_for: z.string().optional().describe(`New time. ${ISO_HINT}`),
        topic: z.string().optional(),
        notes: z.string().optional(),
      }),
      execute: async ({ id, status, scheduled_for, topic, notes }) => {
        try {
          const updated = await store.updateReminder({
            id,
            status,
            scheduledForIso: scheduled_for
              ? resolveTimestamp(scheduled_for, timeZone).iso
              : undefined,
            topic,
            notes,
          });

          if (!updated) {
            return {
              ok: false as const,
              error: "No reminder with that id belongs to this session.",
            };
          }

          return { ok: true as const, reminder: presentReminder(updated, timeZone) };
        } catch (error) {
          return { ok: false as const, error: describeError(error) };
        }
      },
    }),

    check_calendar: tool({
      description:
        "Read the user's calendar events in a time window. This is the tool for " +
        "any question about what they have on, what a day looks like, whether " +
        "they are free, or what is coming up — as well as for spotting conflicts " +
        "before proposing a time. For a whole day, pass that day's 00:00 to 23:59.",
      inputSchema: z.object({
        from: z.string().describe(`Window start. ${ISO_HINT}`),
        to: z.string().describe(`Window end. ${ISO_HINT}`),
        limit: z.number().int().min(1).max(50).optional().describe("Defaults to 20."),
      }),
      execute: async ({ from, to, limit }) => {
        try {
          const events = await calendar.listEvents({
            fromIso: resolveTimestamp(from, timeZone).iso,
            toIso: resolveTimestamp(to, timeZone).iso,
            limit,
          });

          return {
            ok: true as const,
            source: calendar.label,
            count: events.length,
            events: events.map((event) => ({
              id: event.id,
              title: event.title,
              starts_at: event.startIso,
              starts_at_local: formatForHuman(event.startIso, timeZone),
              ends_at: event.endIso,
              link: event.htmlLink,
            })),
          };
        } catch (error) {
          return { ok: false as const, error: describeError(error) };
        }
      },
    }),
  };
}
