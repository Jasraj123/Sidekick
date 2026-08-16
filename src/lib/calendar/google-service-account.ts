import { createSign } from "node:crypto";

import { env } from "@/lib/env";

/**
 * Google service account auth for Calendar.
 *
 * Why this exists alongside the OAuth path: a service account is its own
 * identity, so once the owner shares a calendar with its address there is no
 * consent screen, no refresh-token expiry, and nothing per-user to store. That
 * suits a personal assistant, and it works well on serverless where there is no
 * durable place to keep a refresh token.
 *
 * The limit is the flip side of the same property: it can only reach calendars
 * explicitly shared with it. Arbitrary sign-ups still need per-user OAuth, which
 * is why `getCalendarAdapter` gates this on the owner's identity.
 */

interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

const SCOPE = "https://www.googleapis.com/auth/calendar";
const EXPIRY_SKEW_MS = 60_000;

let cachedToken: { value: string; expiresAt: number } | null = null;

function decodeCredentialBlob(raw: string): ServiceAccountCredentials | null {
  // Accept raw JSON or base64. Base64 is preferred in env vars, since the PEM
  // private key contains newlines that most env loaders mangle.
  const text = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");

  try {
    const parsed = JSON.parse(text) as {
      client_email?: string;
      private_key?: string;
      token_uri?: string;
    };

    if (!parsed.client_email || !parsed.private_key) return null;

    return {
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key,
      tokenUri: parsed.token_uri ?? "https://oauth2.googleapis.com/token",
    };
  } catch {
    console.error("[calendar/sa] GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON or base64 JSON.");
    return null;
  }
}

function credentials(): ServiceAccountCredentials | null {
  const blob = env.serviceAccountJson();
  if (blob) return decodeCredentialBlob(blob);

  const clientEmail = env.serviceAccountEmail();
  const privateKey = env.serviceAccountPrivateKey();
  if (!clientEmail || !privateKey) return null;

  return {
    clientEmail,
    // Single-line env vars carry literal "\n" sequences; restore real newlines.
    privateKey: privateKey.replace(/\\n/g, "\n"),
    tokenUri: "https://oauth2.googleapis.com/token",
  };
}

export function serviceAccountConfigured(): boolean {
  return credentials() !== null;
}

/** The address a calendar must be shared with. Useful for setup diagnostics. */
export function serviceAccountEmail(): string | null {
  return credentials()?.clientEmail ?? null;
}

function base64Url(input: string): string {
  return Buffer.from(input).toString("base64url");
}

/**
 * Mints an access token from a self-signed JWT assertion.
 * Cached until shortly before expiry, so a burst of tool calls costs one
 * round trip rather than one per call.
 */
export async function getServiceAccountAccessToken(): Promise<string | null> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + EXPIRY_SKEW_MS) {
    return cachedToken.value;
  }

  const creds = credentials();
  if (!creds) return null;

  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: SCOPE,
      aud: creds.tokenUri,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  );

  let assertion: string;
  try {
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${claims}`);
    assertion = `${header}.${claims}.${signer.sign(creds.privateKey, "base64url")}`;
  } catch (error) {
    console.error("[calendar/sa] could not sign JWT — check the private key format", error);
    return null;
  }

  try {
    const response = await fetch(creds.tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });

    if (!response.ok) {
      console.error("[calendar/sa] token exchange failed", await response.text());
      return null;
    }

    const payload = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
    };

    if (!payload.access_token) return null;

    cachedToken = {
      value: payload.access_token,
      expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
    };

    return cachedToken.value;
  } catch (error) {
    console.error("[calendar/sa] token request threw", error);
    return null;
  }
}
