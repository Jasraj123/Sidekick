# Sidekick

An external brain. It absorbs notes, documents, screenshots and stray thoughts,
then keeps your schedule straight — semantic memory in `pgvector`, time-bound
tasks in Postgres, and a matching event on your Google Calendar.

Built on Next.js (App Router) + Vercel, Supabase, and Gemini via the Vercel AI SDK.

## How a message gets routed

The model decides, per message, which of three stores the content belongs in.
Any one message can hit several.

| Input | Destination | Tool |
| --- | --- | --- |
| Notes, code, PDFs, background, preferences | `document_embeddings` (pgvector) | `remember_context` |
| "What did we decide about pricing?" | vector search | `recall_context` |
| "Call Arshdeep at 7 PM Tuesday" | `reminders` **and** Google Calendar | `create_reminder` |
| "What's on my plate?" | `reminders` | `list_reminders` |
| Reschedule / complete / cancel | `reminders` | `update_reminder` |
| "Am I free Thursday morning?" | Google Calendar | `check_calendar` |

A time-bound item is always a dual write: the Postgres row is what the cron
poller watches, and the calendar event is what the user sees. A calendar failure
degrades to a saved reminder plus an explicit warning rather than losing the task.

## Two tenants, enforced by the database

| | Authenticated | Guest / demo |
| --- | --- | --- |
| Memory | `document_embeddings` | `demo_document_embeddings` |
| Tasks | `reminders` | `demo_reminders` |
| Isolation | RLS, `user_id = auth.uid()` | `guest_id` from an httpOnly cookie |
| Client | cookie-bound, publishable key | service-role, always filtered by `guest_id` |
| Calendar | real Google Calendar (owner only) | in-memory mock |
| Limits | none | 5/min, 20/hour |
| Retention | until deleted | pruned after 24h |

Isolation for signed-in users is a database guarantee, not an application one:
the request-scoped client runs as `authenticated`, and every policy checks
`auth.uid()`. A bug in a tool handler cannot cross tenants.

`demo_*` and `user_integrations` have RLS enabled with **no policies** — that
denies `anon` and `authenticated` outright, leaving them reachable only from
server code holding the secret key. Supabase's advisor reports these three as
`rls_enabled_no_policy` INFO lints; that is the intended design, not an oversight.

## Setup

### 1. Install

```bash
npm install
```

### 2. Database

Run the files in `supabase/migrations/` in order against your Supabase project:
`0001_init.sql`, `0002_rls.sql`, `0003_functions.sql`.

Two things to know before editing the schema:

- **Embedding width is 768** in both the `vector(768)` columns and
  `SIDEKICK_EMBEDDING_DIMENSIONS`. Change one without the other and every insert
  fails.
- **pgvector lives in the `extensions` schema.** The search functions pin
  `search_path = ''` so they can't be hijacked, which means the vector type and
  its operators must be fully qualified — `extensions.vector(768)` and
  `OPERATOR(extensions.<=>)`. A bare `<=>` in those functions fails with
  "operator does not exist".

### 3. Environment

Copy `.env.example` to `.env.local` and fill it in. The minimum to boot:

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
SUPABASE_SECRET_KEY            # guest mode, cron, OAuth token storage
GOOGLE_GENERATIVE_AI_API_KEY   # https://aistudio.google.com/apikey
CRON_SECRET
```

### 4. Google sign-in and calendar

1. In Supabase: **Authentication → Providers → Google**, using an OAuth client
   whose redirect URI is `<your-origin>/auth/callback`.
2. Set `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` to that same
   client. Without them, calendar writes stop working once the first access
   token expires, because nothing can refresh it.

The login flow requests calendar scopes with `access_type=offline` and
`prompt=consent`, because Google only returns a refresh token on first consent.
`/auth/callback` is the only place that token is visible, so it is captured
there into `user_integrations`.

### 5. Verify and run

```bash
node --env-file=.env.local scripts/check-ai.mts   # models, tool calling, embedding width
npm run dev
```

`check-ai.mts` is worth running after any model or dimension change: it confirms
the chat model exists, that tool calling resolves a relative time correctly, and
that embeddings come back at exactly the width the `vector(768)` columns expect.

## Calendar: four adapters, one interface

`getCalendarAdapter()` picks an implementation per session, in this order:

1. **Mock** for guests — always, and before anything else. A demo visitor can
   never reach a real calendar.
2. **Service account** when the signed-in address matches the calendar owner.
3. **MCP** when `GOOGLE_CALENDAR_MCP_URL` is set.
4. **Calendar REST** with the user's own stored OAuth token.
5. **Mock** otherwise, so the conversation still works and the model can tell
   the user Google isn't connected.

### The service-account path

Share a calendar with a service account's `client_email` at *Make changes to
events* and it can read and write that calendar with no consent screen and no
refresh token to store — which suits both a personal assistant and serverless,
where there's nowhere durable to keep a refresh token.

Two things to know:

- A shared calendar **does not appear in the service account's `calendarList`**.
  It has no UI to subscribe with, so that list stays empty even when access
  works. Address the calendar directly by id (`GOOGLE_CALENDAR_ID`) instead of
  enumerating. `scripts/check-calendar.mjs` tests exactly this, including a
  create-then-delete write probe.
- Access is scoped to one identity, so `SIDEKICK_OWNER_EMAIL` (defaulting to
  `GOOGLE_CALENDAR_ID`) gates it. Without that check every signed-in user would
  be handed the owner's calendar. Real multi-user needs per-user OAuth.

### Solo mode

`SIDEKICK_SOLO_OWNER=true` treats every session as the owner, so the real
calendar works with no login at all. It also exempts the session from the demo
rate limit. Two consequences worth being deliberate about:

- **Never set it on a public URL.** It hands your calendar to every visitor.
- Notes and reminders still land in the `demo_*` tables, which
  `prune_demo_data` clears after 24 hours. The calendar event survives; the
  reminder row does not. Sign in properly if you want durable reminders.

One deployment constraint worth stating plainly:
`@modelcontextprotocol/server-google-calendar` is a **stdio** server, and Vercel's
serverless runtime cannot spawn a child process per invocation. So the MCP
adapter speaks HTTP/SSE to an endpoint you host — a small proxy in front of the
stdio server, or any MCP-compatible calendar service. Locally, `mcp-proxy` in
front of the stdio server works. Tool names are configurable
(`GOOGLE_CALENDAR_MCP_CREATE_TOOL`, `..._LIST_TOOL`) since servers disagree on
naming.

## Reminder delivery

`vercel.json` schedules `/api/cron/reminders` every 5 minutes. It scans for
`pending` rows that are due, POSTs them to `SIDEKICK_NOTIFY_WEBHOOK_URL` if set,
marks them `notified`, and prunes demo data older than 24 hours. Vercel sends
`Authorization: Bearer $CRON_SECRET`; in production the route refuses to run
without the secret, since otherwise anyone could mark every user's reminders as
delivered.

Two caveats:

- Sub-daily crons need a Vercel **Pro** plan. On Hobby, change the schedule to
  daily or trigger the endpoint externally.
- Guest rate limiting is in-memory, so the ceiling is per warm instance rather
  than global. Swap `src/lib/rate-limit.ts` for Upstash Redis if you need an
  exact budget.

## Time handling

The model resolves "tomorrow" or "next Tuesday" itself, anchored to a live
timestamp injected into the system prompt along with the user's IANA zone (the
browser sends it on every request). It commonly returns a timestamp with no UTC
offset, so `resolveTimestamp()` treats an offset-less value as wall-clock time in
the user's zone. Reading it as UTC is exactly how "7 PM" silently becomes the
wrong hour.

## Layout

```
src/
  app/
    api/chat/route.ts             streaming chat, multimodal, tool loop
    api/cron/reminders/route.ts   Vercel cron poller
    auth/callback/route.ts        session exchange + Google token capture
  lib/
    ai/system-prompt.ts           identity + per-session runtime context
    ai/tools.ts                   the six agent tools
    ai/embeddings.ts              chunking + asymmetric embeddings
    calendar/                     MCP / REST / mock adapters
    store.ts                      one interface over both tenants' tables
    session.ts                    guest vs authenticated resolution
    time.ts                       ISO-8601 resolution and formatting
  proxy.ts                        session refresh + guest cookie
supabase/migrations/              schema, RLS, vector search functions
```

Embeddings are asymmetric on purpose: stored text uses
`RETRIEVAL_DOCUMENT` and queries use `RETRIEVAL_QUERY`, which measurably beats
using one task type for both.
