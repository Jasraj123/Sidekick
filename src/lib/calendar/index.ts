import { env } from "@/lib/env";
import type { SidekickSession } from "@/lib/session";

import { createGoogleRestCalendar } from "./google-rest";
import {
  getServiceAccountAccessToken,
  serviceAccountConfigured,
} from "./google-service-account";
import { getGoogleAccessToken } from "./google-tokens";
import { createMcpCalendar } from "./mcp";
import { createMockCalendar } from "./mock";
import type { CalendarAdapter } from "./types";

export type { CalendarAdapter, CalendarEvent, CalendarEventInput } from "./types";
export { CalendarUnavailableError } from "./types";
export { serviceAccountEmail } from "./google-service-account";

/**
 * True when this session belongs to the person who owns the shared calendar.
 *
 * This is the guard that keeps a single-owner service account from becoming a
 * multi-tenant leak: without it, every signed-in user would be handed the
 * owner's calendar.
 */
function isCalendarOwner(session: SidekickSession): boolean {
  // Single-user deployment: there is no one else, so the anonymous session is
  // the owner. Opt-in only.
  if (env.soloOwner()) return true;

  if (session.mode !== "user" || !session.email) return false;

  const owner = env.calendarOwnerEmail();
  if (!owner) return false;

  return session.email.trim().toLowerCase() === owner.trim().toLowerCase();
}

/** True when this session should reach the real shared calendar. */
export function usesServiceAccountCalendar(session: SidekickSession): boolean {
  return isCalendarOwner(session) && serviceAccountConfigured() && Boolean(env.calendarId());
}

/**
 * Pick the calendar Sidekick is allowed to touch for this session, in priority
 * order:
 *
 *   guest                  -> in-memory mock, always. A demo visitor can never
 *                             reach a real calendar.
 *   owner + service account-> the shared Google Calendar, no OAuth needed
 *   MCP url configured     -> Google Calendar MCP server
 *   user's own OAuth grant -> Calendar REST with their stored token
 *   otherwise              -> mock, so the conversation still works and the
 *                             model can tell the user to connect Google
 */
export async function getCalendarAdapter(
  session: SidekickSession,
): Promise<CalendarAdapter> {
  if (usesServiceAccountCalendar(session)) {
    const token = await getServiceAccountAccessToken();

    if (token) {
      return createGoogleRestCalendar({
        accessToken: token,
        calendarId: env.calendarId(),
      });
    }

    console.error(
      "[calendar] service account is configured but could not mint a token; falling back.",
    );
  }

  if (session.mode === "guest") {
    return createMockCalendar(session.guestId);
  }

  if (env.calendarMcpUrl()) {
    const google = await getGoogleAccessToken(session.userId);
    return createMcpCalendar({ accessToken: google?.accessToken });
  }

  const google = await getGoogleAccessToken(session.userId);
  if (google) {
    return createGoogleRestCalendar({
      accessToken: google.accessToken,
      calendarId: google.calendarId,
    });
  }

  return {
    ...createMockCalendar(session.userId),
    label:
      "a local placeholder calendar — Google is not connected yet, so tell the user to connect it for real scheduling",
  };
}

/**
 * Whether this session has a real calendar behind it. Used by the UI, so it must
 * not throw when Supabase or Google is unconfigured.
 */
export async function isCalendarConnected(session: SidekickSession): Promise<boolean> {
  if (usesServiceAccountCalendar(session)) return true;
  if (session.mode !== "user") return false;
  if (env.calendarMcpUrl()) return true;

  return Boolean(await getGoogleAccessToken(session.userId));
}
