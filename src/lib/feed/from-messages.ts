import type { UIMessage } from "ai";

import type { CalendarSync, FeedEvent } from "@/lib/feed/types";
import { endOf } from "@/lib/time";
import { parseISO } from "date-fns";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function clip(value: string, max = 280): string {
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max).trimEnd()}…` : trimmed;
}

function toolName(type: string): string | null {
  return type.startsWith("tool-") ? type.slice("tool-".length) : null;
}

/**
 * Flatten assistant UI messages into the typed command-feed array.
 * User turns stay off the HUD — this is a tool-output stream, not a chat log.
 */
export function feedFromMessages(
  messages: UIMessage[],
  options: { timeZone: string; calendarSync: CalendarSync },
): FeedEvent[] {
  const events: FeedEvent[] = [];

  for (const message of messages) {
    // Show the user's own turn as a bubble so the feed reads as a conversation,
    // not just a stream of tool outputs with no visible prompt.
    if (message.role === "user") {
      const said = message.parts
        .map((part) => (part.type === "text" ? part.text : ""))
        .join(" ")
        .trim();
      if (said) {
        events.push({ id: `${message.id}-user`, type: "user", body: said });
      }
      continue;
    }

    if (message.role !== "assistant") continue;

    for (const part of message.parts) {
      if (part.type === "text") {
        const body = part.text.trim();
        if (!body) continue;
        events.push({
          id: `${message.id}-text-${events.length}`,
          type: "text",
          body,
        });
        continue;
      }

      const name = toolName(part.type);
      if (!name) continue;
      if (!("state" in part) || part.state !== "output-available") continue;

      const id = "toolCallId" in part ? String(part.toolCallId) : `${message.id}-${name}`;
      const input = "input" in part ? part.input : undefined;
      const output = part.output;

      events.push(
        ...cardsFromTool({
          id,
          name,
          input,
          output,
          timeZone: options.timeZone,
          calendarSync: options.calendarSync,
        }),
      );
    }
  }

  return events;
}

function cardsFromTool(args: {
  id: string;
  name: string;
  input: unknown;
  output: unknown;
  timeZone: string;
  calendarSync: CalendarSync;
}): FeedEvent[] {
  const { id, name, input, output, timeZone, calendarSync } = args;
  if (!isRecord(output) || output.ok !== true) return [];

  switch (name) {
    case "create_reminder":
      return reminderCards(id, output, timeZone, calendarSync);
    case "update_reminder":
      return reminderRowCards(id, output.reminder, timeZone);
    case "list_reminders":
      return reminderListCards(id, output.reminders, timeZone);
    case "remember_context":
      return [memoryCard(id, input, output)];
    case "recall_context":
      return recallCard(id, input, output);
    case "check_calendar":
      return scheduleCards(id, input, output.events, timeZone, calendarSync);
    default:
      return [];
  }
}

function reminderCards(
  id: string,
  output: Record<string, unknown>,
  timeZone: string,
  calendarSync: CalendarSync,
): FeedEvent[] {
  const reminder = isRecord(output.reminder) ? output.reminder : null;
  if (!reminder) return [];

  const topic = asString(reminder.topic) ?? "Reminder";
  const person = asString(reminder.person) ?? null;
  const startIso = asString(reminder.scheduled_for);
  if (!startIso) return reminderRowCards(id, reminder, timeZone);

  const duration = asNumber(reminder.duration_minutes) ?? 30;
  const calendar = isRecord(output.calendar) ? output.calendar : null;
  const synced = calendar?.synced === true;

  const cards: FeedEvent[] = [];

  if (synced) {
    cards.push({
      id: `${id}-calendar`,
      type: "calendar",
      title: person ? `${topic} (${person})` : topic,
      attendees: person ? [person] : undefined,
      startIso,
      endIso: endOf(parseISO(startIso), duration).toISOString(),
      timeZone,
      sync: calendarSync,
    });
  }

  cards.push({
    id: asString(reminder.id) ?? `${id}-task`,
    type: "task",
    topic,
    person,
    scheduledFor: startIso,
    timeZone,
    completed: asString(reminder.status) === "completed",
  });

  return cards;
}

function reminderRowCards(
  id: string,
  reminder: unknown,
  timeZone: string,
): FeedEvent[] {
  if (!isRecord(reminder)) return [];
  const topic = asString(reminder.topic);
  const scheduledFor = asString(reminder.scheduled_for);
  if (!topic || !scheduledFor) return [];

  return [
    {
      id: asString(reminder.id) ?? `${id}-task`,
      type: "task",
      topic,
      person: asString(reminder.person) ?? null,
      scheduledFor,
      timeZone,
      completed: asString(reminder.status) === "completed",
    },
  ];
}

function reminderListCards(
  id: string,
  reminders: unknown,
  timeZone: string,
): FeedEvent[] {
  if (!Array.isArray(reminders)) return [];
  return reminders.flatMap((row, index) =>
    reminderRowCards(`${id}-${index}`, row, timeZone),
  );
}

function memoryCard(
  id: string,
  input: unknown,
  output: Record<string, unknown>,
): FeedEvent {
  const fields = isRecord(input) ? input : {};
  const title = asString(output.title) ?? asString(fields.title) ?? "Note";
  const sourceType = asString(fields.source_type);
  const tags = asStringArray(fields.tags);
  if (sourceType && !tags.includes(sourceType)) tags.unshift(sourceType);

  const snippets = asString(fields.content) ? [clip(String(fields.content))] : [];

  return {
    id,
    type: "vector",
    fileName: title,
    chunkCount: asNumber(output.chunks_stored) ?? snippets.length,
    tags,
    snippets,
  };
}

function recallCard(
  id: string,
  input: unknown,
  output: Record<string, unknown>,
): FeedEvent[] {
  const matches = Array.isArray(output.matches) ? output.matches : [];
  const snippets = matches
    .map((match) => (isRecord(match) ? asString(match.content) : undefined))
    .filter((value): value is string => Boolean(value))
    .map((value) => clip(value));

  if (snippets.length === 0) return [];

  const query = isRecord(input) ? asString(input.query) : undefined;
  const firstTitle =
    isRecord(matches[0]) && asString(matches[0].title)
      ? asString(matches[0].title)
      : undefined;

  return [
    {
      id,
      type: "vector",
      fileName: firstTitle ?? query ?? "Memory recall",
      chunkCount: asNumber(output.match_count) ?? snippets.length,
      tags: ["recall"],
      snippets,
      heading: "Memory recalled",
    },
  ];
}

function scheduleCards(
  id: string,
  input: unknown,
  events: unknown,
  timeZone: string,
  calendarSync: CalendarSync,
): FeedEvent[] {
  if (!Array.isArray(events)) return [];

  const items = events.flatMap((event, index) => {
    if (!isRecord(event)) return [];
    const title = asString(event.title);
    const startIso = asString(event.starts_at);
    const endIso = asString(event.ends_at) ?? startIso;
    if (!title || !startIso || !endIso) return [];

    return [
      {
        id: asString(event.id) ?? `${id}-${index}`,
        title,
        startIso,
        endIso,
      },
    ];
  });

  // An empty window is not worth a card; the assistant's "you're free" reply
  // already says it better.
  if (items.length === 0) return [];

  const from = isRecord(input) ? asString(input.from) : undefined;

  return [
    {
      id: `${id}-schedule`,
      type: "schedule",
      rangeLabel: from ? formatDayLabel(from, timeZone) : null,
      items,
      timeZone,
      sync: calendarSync,
    },
  ];
}

function formatDayLabel(iso: string, timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone,
    }).format(parseISO(iso));
  } catch {
    return null;
  }
}
