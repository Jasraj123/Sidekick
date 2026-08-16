import { env } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/admin";

const EXPIRY_SKEW_MS = 60_000;

interface StoredTokens {
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
  calendar_id: string;
}

export async function saveGoogleTokens(input: {
  userId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  expiresInSeconds?: number | null;
  scope?: string | null;
}): Promise<void> {
  const expiresAt = input.expiresInSeconds
    ? new Date(Date.now() + input.expiresInSeconds * 1000).toISOString()
    : null;

  const payload: Record<string, unknown> = {
    user_id: input.userId,
    provider: "google",
    updated_at: new Date().toISOString(),
  };

  if (input.accessToken) payload.access_token = input.accessToken;
  // Google only returns a refresh token on first consent, so never overwrite a
  // stored one with null — that would permanently break background refresh.
  if (input.refreshToken) payload.refresh_token = input.refreshToken;
  if (expiresAt) payload.token_expires_at = expiresAt;
  if (input.scope) payload.scope = input.scope;

  const { error } = await supabaseAdmin()
    .from("user_integrations")
    .upsert(payload, { onConflict: "user_id" });

  if (error) {
    throw new Error(`Could not persist Google tokens: ${error.message}`);
  }
}

async function refreshAccessToken(
  userId: string,
  refreshToken: string,
): Promise<string | null> {
  const clientId = env.googleOAuthClientId();
  const clientSecret = env.googleOAuthClientSecret();

  if (!clientId || !clientSecret) {
    console.warn(
      "[calendar] access token expired but GOOGLE_OAUTH_CLIENT_ID/SECRET are unset; cannot refresh.",
    );
    return null;
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    console.error("[calendar] token refresh failed", await response.text());
    return null;
  }

  const payload = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
  };

  if (!payload.access_token) return null;

  await saveGoogleTokens({
    userId,
    accessToken: payload.access_token,
    expiresInSeconds: payload.expires_in ?? null,
    scope: payload.scope ?? null,
  });

  return payload.access_token;
}

/**
 * Returns a usable Google access token for the user, refreshing it first if it
 * is expired or about to be. `null` means the user has not connected Google (or
 * the grant is no longer valid) and the caller should degrade gracefully.
 */
export async function getGoogleAccessToken(
  userId: string,
): Promise<{ accessToken: string; calendarId: string } | null> {
  // Reading tokens needs the service-role key. Treat a missing key (or any
  // lookup failure) as "no grant" rather than letting it crash a page render —
  // the caller always has a mock fallback.
  let data: StoredTokens | null = null;
  try {
    const result = await supabaseAdmin()
      .from("user_integrations")
      .select("access_token, refresh_token, token_expires_at, calendar_id")
      .eq("user_id", userId)
      .maybeSingle<StoredTokens>();

    if (result.error) return null;
    data = result.data;
  } catch (error) {
    console.warn("[calendar] could not read stored Google tokens", error);
    return null;
  }

  if (!data) return null;

  const calendarId = data.calendar_id || "primary";
  const expiresAt = data.token_expires_at ? Date.parse(data.token_expires_at) : 0;
  const stillFresh = expiresAt > Date.now() + EXPIRY_SKEW_MS;

  if (data.access_token && stillFresh) {
    return { accessToken: data.access_token, calendarId };
  }

  if (data.refresh_token) {
    const refreshed = await refreshAccessToken(userId, data.refresh_token);
    if (refreshed) return { accessToken: refreshed, calendarId };
  }

  // No refresh token (or refresh failed). An unexpired-looking access token is
  // still worth one attempt.
  return data.access_token ? { accessToken: data.access_token, calendarId } : null;
}
