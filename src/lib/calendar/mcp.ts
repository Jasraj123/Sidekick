import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";

import { env } from "@/lib/env";

import {
  CalendarUnavailableError,
  type CalendarAdapter,
  type CalendarEvent,
  type CalendarEventInput,
} from "./types";

/**
 * Google Calendar over MCP.
 *
 * Note on transports: `@modelcontextprotocol/server-google-calendar` ships as a
 * stdio server, and Vercel's serverless runtime cannot spawn a child process
 * per invocation. So this adapter speaks HTTP/SSE to an MCP endpoint you host
 * (or a local `mcp-proxy` during development) via GOOGLE_CALENDAR_MCP_URL.
 * Without that variable, `getCalendarAdapter` falls back to the REST adapter.
 */

type UnknownRecord = Record<string, unknown>;

async function connect(accessToken?: string): Promise<MCPClient> {
  const url = env.calendarMcpUrl();
  if (!url) {
    throw new CalendarUnavailableError("GOOGLE_CALENDAR_MCP_URL is not configured.");
  }

  const headers: Record<string, string> = {};
  const staticToken = env.calendarMcpToken();
  if (staticToken) headers.Authorization = `Bearer ${staticToken}`;
  // Per-user OAuth token wins: the MCP server acts on that user's calendar.
  if (accessToken) headers["X-Google-Access-Token"] = accessToken;

  return createMCPClient({
    transport: { type: env.calendarMcpTransport(), url, headers },
    clientName: "sidekick",
    maxRetries: 1,
    onUncaughtError: (error) => {
      console.error("[calendar/mcp] uncaught transport error", error);
    },
  });
}

/** MCP servers answer with free-form content parts; dig out anything JSON-shaped. */
function extractPayload(result: unknown): { text: string; json: UnknownRecord | null } {
  const record = (result ?? {}) as UnknownRecord;

  if (record.structuredContent && typeof record.structuredContent === "object") {
    return {
      text: JSON.stringify(record.structuredContent),
      json: record.structuredContent as UnknownRecord,
    };
  }

  const parts = Array.isArray(record.content) ? record.content : [];
  const text = parts
    .map((part) => {
      const p = part as UnknownRecord;
      return p?.type === "text" && typeof p.text === "string" ? p.text : "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();

  try {
    const parsed = JSON.parse(text);
    return { text, json: typeof parsed === "object" && parsed ? (parsed as UnknownRecord) : null };
  } catch {
    return { text, json: null };
  }
}

function firstString(source: UnknownRecord | null, ...keys: string[]): string | undefined {
  if (!source) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function assertNotError(result: unknown, action: string) {
  const record = (result ?? {}) as UnknownRecord;
  if (record.isError) {
    const { text } = extractPayload(result);
    throw new CalendarUnavailableError(
      `Calendar MCP server rejected ${action}: ${text || "unknown error"}`,
    );
  }
}

export function createMcpCalendar(options: { accessToken?: string }): CalendarAdapter {
  let clientPromise: Promise<MCPClient> | null = null;

  const client = () => {
    clientPromise ??= connect(options.accessToken);
    return clientPromise;
  };

  return {
    kind: "mcp",
    label: "your primary Google Calendar (via MCP)",

    async createEvent(input: CalendarEventInput): Promise<CalendarEvent> {
      const mcp = await client();
      const result = await mcp.callTool({
        name: env.calendarMcpCreateTool(),
        arguments: {
          calendarId: "primary",
          summary: input.title,
          description: input.description,
          start: { dateTime: input.startIso, timeZone: input.timeZone },
          end: { dateTime: input.endIso, timeZone: input.timeZone },
          location: input.location,
          attendees: input.attendees?.map((email) => ({ email })),
          timeZone: input.timeZone,
        },
      });

      assertNotError(result, "create_event");
      const { json } = extractPayload(result);
      const event = (json?.event as UnknownRecord | undefined) ?? json;

      return {
        id: firstString(event ?? null, "id", "eventId", "event_id") ?? "unknown",
        title: firstString(event ?? null, "summary", "title") ?? input.title,
        startIso: input.startIso,
        endIso: input.endIso,
        htmlLink: firstString(event ?? null, "htmlLink", "html_link", "url"),
      };
    },

    async listEvents({ fromIso, toIso, limit = 20 }) {
      const mcp = await client();
      const result = await mcp.callTool({
        name: env.calendarMcpListTool(),
        arguments: {
          calendarId: "primary",
          timeMin: fromIso,
          timeMax: toIso,
          maxResults: limit,
          singleEvents: true,
          orderBy: "startTime",
        },
      });

      assertNotError(result, "list_events");
      const { json } = extractPayload(result);

      const rawItems =
        (Array.isArray(json?.items) && json.items) ||
        (Array.isArray(json?.events) && json.events) ||
        [];

      return (rawItems as UnknownRecord[]).slice(0, limit).map((item) => {
        const start = (item.start ?? {}) as UnknownRecord;
        const end = (item.end ?? {}) as UnknownRecord;
        return {
          id: firstString(item, "id") ?? "unknown",
          title: firstString(item, "summary", "title") ?? "(untitled)",
          startIso: firstString(start, "dateTime", "date") ?? fromIso,
          endIso: firstString(end, "dateTime", "date") ?? toIso,
          htmlLink: firstString(item, "htmlLink", "html_link"),
        };
      });
    },

    async close() {
      if (!clientPromise) return;
      const pending = clientPromise;
      clientPromise = null;
      try {
        await (await pending).close();
      } catch (error) {
        console.error("[calendar/mcp] failed to close client", error);
      }
    },
  };
}
