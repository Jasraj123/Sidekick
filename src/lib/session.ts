import { cookies } from "next/headers";

import { env } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { normalizeTimeZone } from "@/lib/time";

export const GUEST_COOKIE_NAME = "sidekick_guest_id";
export const GUEST_COOKIE_MAX_AGE = 60 * 60 * 24; // one day, matching prune_demo_data
export const SOLO_OWNER_GUEST_ID = "owner";

export type SidekickSession =
  | {
      mode: "user";
      userId: string;
      email: string | null;
      firstName: string | null;
      /** Short label for UI and logs. */
      label: string;
      timeZone: string;
    }
  | {
      mode: "guest";
      guestId: string;
      label: string;
      timeZone: string;
    };

export function newGuestId(): string {
  return `guest_${crypto.randomUUID()}`;
}

/**
 * Decide which tenant we are acting for.
 *
 * An authenticated Supabase user always wins. Otherwise we fall back to the
 * opaque guest id issued by the middleware, which scopes the demo sandbox.
 */
export async function resolveSession(
  requestedTimeZone?: string,
): Promise<SidekickSession> {
  const timeZone = normalizeTimeZone(requestedTimeZone);

  if (env.supabasePublic()) {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      return {
        mode: "user",
        userId: user.id,
        email: user.email ?? null,
        firstName: firstNameFromProfile(
          user.user_metadata as Record<string, unknown> | undefined,
          user.email ?? null,
        ),
        label: user.email ?? user.id,
        timeZone,
      };
    }
  }

  // Personal deployment: one stable tenant id so notes survive cookie rotation
  // and the 24-hour demo prune does not wipe the owner's memory.
  if (env.soloOwner()) {
    return { mode: "guest", guestId: SOLO_OWNER_GUEST_ID, label: "owner", timeZone };
  }

  const cookieStore = await cookies();
  // Middleware normally plants this cookie. The fallback keeps a first-ever
  // request working; it just won't persist beyond that response.
  const guestId = cookieStore.get(GUEST_COOKIE_NAME)?.value ?? newGuestId();

  return { mode: "guest", guestId, label: "guest", timeZone };
}

export function isGuest(
  session: SidekickSession,
): session is Extract<SidekickSession, { mode: "guest" }> {
  return session.mode === "guest";
}

/** Stable per-tenant key for rate limiting and logging. */
export function tenantKey(session: SidekickSession): string {
  return session.mode === "user" ? `user:${session.userId}` : `guest:${session.guestId}`;
}

function firstNameFromProfile(
  metadata: Record<string, unknown> | undefined,
  email: string | null,
): string | null {
  const candidates = [metadata?.given_name, metadata?.full_name, metadata?.name];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) {
      const word = value.trim().split(/\s+/)[0];
      return word ? titleCaseWord(word) : null;
    }
  }

  const local = email?.split("@")[0];
  if (!local) return null;
  const token = local.split(/[._+\-]/)[0];
  if (!token || token.length < 2) return null;
  return titleCaseWord(token);
}

function titleCaseWord(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}
