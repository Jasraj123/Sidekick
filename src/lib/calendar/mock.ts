import type { CalendarAdapter, CalendarEvent, CalendarEventInput } from "./types";

/**
 * Guest-mode calendar.
 *
 * Process-local and intentionally throwaway: a demo visitor gets a calendar
 * that behaves correctly within a conversation without any OAuth grant, and no
 * anonymous request can ever reach a real Google account. Events vanish when
 * the serverless instance recycles.
 */
const store = new Map<string, CalendarEvent[]>();
const MAX_EVENTS_PER_GUEST = 50;

export function createMockCalendar(guestId: string): CalendarAdapter {
  return {
    kind: "mock",
    label: "the demo calendar (in-memory, not a real Google Calendar)",

    async createEvent(input: CalendarEventInput): Promise<CalendarEvent> {
      const event: CalendarEvent = {
        id: `demo_${crypto.randomUUID()}`,
        title: input.title,
        startIso: input.startIso,
        endIso: input.endIso,
      };

      const events = store.get(guestId) ?? [];
      events.push(event);
      events.sort((a, b) => a.startIso.localeCompare(b.startIso));
      store.set(guestId, events.slice(-MAX_EVENTS_PER_GUEST));

      return event;
    },

    async listEvents({ fromIso, toIso, limit = 20 }) {
      return (store.get(guestId) ?? [])
        .filter((event) => event.startIso >= fromIso && event.startIso <= toIso)
        .slice(0, limit);
    },

    async close() {},
  };
}
