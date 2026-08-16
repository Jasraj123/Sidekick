import {
  CalendarUnavailableError,
  type CalendarAdapter,
  type CalendarEvent,
  type CalendarEventInput,
} from "./types";

const API_BASE = "https://www.googleapis.com/calendar/v3";

interface GoogleEvent {
  id?: string;
  summary?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

/**
 * Direct Calendar REST adapter, used when no MCP endpoint is configured.
 *
 * Same contract as the MCP adapter so the tool layer never branches on which
 * one it got.
 */
export function createGoogleRestCalendar(options: {
  accessToken: string;
  calendarId?: string;
}): CalendarAdapter {
  const rawCalendarId = options.calendarId ?? "primary";
  const calendarId = encodeURIComponent(rawCalendarId);

  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${options.accessToken}`,
        "Content-Type": "application/json",
        ...init?.headers,
      },
    });

    if (!response.ok) {
      const body = await response.text();
      if (response.status === 401 || response.status === 403) {
        throw new CalendarUnavailableError(
          "Google Calendar rejected the credentials. Either the Google connection " +
            "needs reconnecting, or access to this calendar was revoked.",
        );
      }
      if (response.status === 404) {
        throw new CalendarUnavailableError(
          `Google Calendar "${rawCalendarId}" is not reachable. It may not be shared with Sidekick.`,
        );
      }
      throw new CalendarUnavailableError(
        `Google Calendar API error ${response.status}: ${body.slice(0, 300)}`,
      );
    }

    return (await response.json()) as T;
  }

  const toEvent = (
    event: GoogleEvent,
    fallback: { startIso: string; endIso: string; title: string },
  ): CalendarEvent => ({
    id: event.id ?? "unknown",
    title: event.summary ?? fallback.title,
    startIso: event.start?.dateTime ?? event.start?.date ?? fallback.startIso,
    endIso: event.end?.dateTime ?? event.end?.date ?? fallback.endIso,
    htmlLink: event.htmlLink,
  });

  return {
    kind: "google-rest",
    label:
      rawCalendarId === "primary"
        ? "your primary Google Calendar"
        : `your Google Calendar (${rawCalendarId})`,

    async createEvent(input: CalendarEventInput): Promise<CalendarEvent> {
      const created = await call<GoogleEvent>(`/calendars/${calendarId}/events`, {
        method: "POST",
        body: JSON.stringify({
          summary: input.title,
          description: input.description,
          location: input.location,
          start: { dateTime: input.startIso, timeZone: input.timeZone },
          end: { dateTime: input.endIso, timeZone: input.timeZone },
          attendees: input.attendees?.map((email) => ({ email })),
          reminders: { useDefault: true },
        }),
      });

      return toEvent(created, {
        startIso: input.startIso,
        endIso: input.endIso,
        title: input.title,
      });
    },

    async listEvents({ fromIso, toIso, limit = 20 }) {
      const params = new URLSearchParams({
        timeMin: fromIso,
        timeMax: toIso,
        maxResults: String(limit),
        singleEvents: "true",
        orderBy: "startTime",
      });

      const result = await call<{ items?: GoogleEvent[] }>(
        `/calendars/${calendarId}/events?${params.toString()}`,
      );

      return (result.items ?? []).map((event) =>
        toEvent(event, { startIso: fromIso, endIso: toIso, title: "(untitled)" }),
      );
    },

    async close() {},
  };
}
