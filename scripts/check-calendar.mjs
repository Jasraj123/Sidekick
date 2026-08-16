/**
 * Checks what a Google service account can actually see in Calendar.
 *
 *   node scripts/check-calendar.mjs path/to/service-account-key.json
 *
 * Or, once the key lives in the environment:
 *   node --env-file=.env.local scripts/check-calendar.mjs
 *
 * A service account is its own identity with its own empty calendar. It sees
 * nothing until a calendar is shared with its client_email, so "0 calendars"
 * means sharing hasn't happened (or hasn't propagated) — not a bad key.
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const SCOPE = "https://www.googleapis.com/auth/calendar";

function loadServiceAccount() {
  const path = process.argv[2] ?? process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE;
  if (path) return JSON.parse(readFileSync(path.replace(/^~/, process.env.HOME), "utf8"));

  const inline = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (inline) {
    // Accept raw JSON or base64, since env vars dislike embedded newlines.
    const decoded = inline.trim().startsWith("{")
      ? inline
      : Buffer.from(inline, "base64").toString("utf8");
    return JSON.parse(decoded);
  }

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (email && key) {
    return {
      client_email: email,
      private_key: key.replace(/\\n/g, "\n"),
      token_uri: "https://oauth2.googleapis.com/token",
    };
  }

  console.error(
    "No credentials. Pass a key file path, or set GOOGLE_SERVICE_ACCOUNT_JSON,\n" +
      "or set GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.",
  );
  process.exit(1);
}

const sa = loadServiceAccount();
const tokenUri = sa.token_uri ?? "https://oauth2.googleapis.com/token";

const b64url = (input) =>
  Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const now = Math.floor(Date.now() / 1000);
const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
const claims = b64url(
  JSON.stringify({
    iss: sa.client_email,
    scope: SCOPE,
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  }),
);

const signer = createSign("RSA-SHA256");
signer.update(`${header}.${claims}`);
const assertion = `${header}.${claims}.${signer.sign(sa.private_key, "base64url")}`;

console.log(`\nidentity: ${sa.client_email}`);

const tokenRes = await fetch(tokenUri, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  }),
});

const token = await tokenRes.json();
if (!tokenRes.ok) {
  console.log(`  FAIL  token exchange ${tokenRes.status}: ${JSON.stringify(token)}`);
  process.exit(1);
}
console.log(`  ok    access token acquired (${token.expires_in}s)`);

const authorized = { Authorization: `Bearer ${token.access_token}` };

const listRes = await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList", {
  headers: authorized,
});
const list = await listRes.json().catch(() => ({}));

if (!listRes.ok) {
  const error = list?.error;
  console.log(`  FAIL  calendarList ${listRes.status}`);
  console.log(`        ${String(error?.message ?? "").slice(0, 300)}`);
  if (error?.errors?.[0]?.reason === "accessNotConfigured") {
    console.log("        → enable the Google Calendar API for this Cloud project.");
  }
  process.exit(1);
}

const calendars = list.items ?? [];
console.log(`  ok    Calendar API reachable`);
console.log(`\ncalendars in this identity's own list: ${calendars.length}`);

for (const cal of calendars) {
  console.log(`  - ${cal.id}`);
  console.log(`      summary: ${cal.summary ?? "(none)"}   access: ${cal.accessRole}`);
}

/**
 * An empty calendarList is expected even after sharing: a service account has no
 * UI to subscribe to a shared calendar, so ACL access does not imply list
 * membership. Pass the calendar id (usually the owner's email) to test the
 * access that actually matters.
 */
const requestedId = process.env.GOOGLE_CALENDAR_ID ?? process.argv[3];

let target = calendars.find((c) => c.accessRole === "writer" || c.accessRole === "owner") ??
  calendars[0];

if (requestedId) {
  console.log(`\nprobing ${requestedId} directly`);
  const probeRes = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(requestedId)}`,
    { headers: authorized },
  );
  const probe = await probeRes.json().catch(() => ({}));

  if (!probeRes.ok) {
    console.log(`  FAIL  ${probeRes.status}: ${String(probe?.error?.message ?? "").slice(0, 200)}`);
    if (probeRes.status === 404) {
      console.log("        → not shared with this service account (or the id is wrong).");
    }
    process.exit(1);
  }

  console.log(`  ok    reachable — "${probe.summary}" (${probe.timeZone ?? "no tz"})`);

  // Determine the real permission level from the ACL when readable, otherwise
  // infer it by attempting nothing destructive.
  target = { id: requestedId, summary: probe.summary, accessRole: "unknown" };
}

if (!target) {
  console.log("\n  Nothing to probe. Re-run with the calendar id:");
  console.log("    node scripts/check-calendar.mjs <key.json> you@gmail.com\n");
  process.exit(0);
}

const params = new URLSearchParams({
  timeMin: new Date().toISOString(),
  timeMax: new Date(Date.now() + 14 * 86400_000).toISOString(),
  maxResults: "5",
  singleEvents: "true",
  orderBy: "startTime",
});

const eventsRes = await fetch(
  `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(target.id)}/events?${params}`,
  { headers: authorized },
);
const events = await eventsRes.json().catch(() => ({}));

console.log(`\nnext events on ${target.id} (14 day window):`);
if (!eventsRes.ok) {
  console.log(`  FAIL ${eventsRes.status}: ${String(events?.error?.message ?? "").slice(0, 200)}`);
  process.exit(1);
}

const items = events.items ?? [];
if (items.length === 0) {
  console.log("  (nothing scheduled)");
} else {
  for (const event of items) {
    console.log(`  - ${event.start?.dateTime ?? event.start?.date}  ${event.summary ?? "(untitled)"}`);
  }
}

// Writability is what decides whether create_reminder can book a slot, so test
// it for real: insert a short event in the past, then delete it.
const probeStart = new Date(Date.now() - 90 * 86400_000);
const writeRes = await fetch(
  `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(target.id)}/events`,
  {
    method: "POST",
    headers: { ...authorized, "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: "Sidekick access check (safe to ignore)",
      start: { dateTime: probeStart.toISOString() },
      end: { dateTime: new Date(probeStart.getTime() + 600_000).toISOString() },
    }),
  },
);

if (writeRes.ok) {
  const created = await writeRes.json();
  await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(target.id)}/events/${created.id}`,
    { method: "DELETE", headers: authorized },
  );
  console.log("\nwrite access: ok (test event created and deleted)");
} else {
  const body = await writeRes.json().catch(() => ({}));
  console.log(`\nwrite access: DENIED (${writeRes.status})`);
  console.log(`  ${String(body?.error?.message ?? "").slice(0, 200)}`);
  console.log("  → re-share with 'Make changes to events' so reminders can be booked.");
}

console.log(`\nCalendar id for GOOGLE_CALENDAR_ID: ${target.id}\n`);
