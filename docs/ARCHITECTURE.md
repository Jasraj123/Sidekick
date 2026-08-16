# Sidekick — Architecture Walkthrough

A file-by-file explanation of what the code does, why each decision was made, and
where the interesting problems are. Read alongside `docs/INTERVIEW.md`, which
turns this into talking points.

---

## 1. What it is, in one paragraph

Sidekick is an "external brain": you talk to it, and it decides — per message —
whether what you said belongs in **semantic memory**, in a **structured task
table**, on your **calendar**, or several of those at once. It is a tool-calling
agent over Gemini, with Postgres + pgvector as memory and the Google Calendar API
as the side effect. Roughly 5,500 lines of TypeScript and SQL.

The interesting engineering isn't the chat UI. It's three things:

1. **Routing** unstructured natural language into the right storage shape.
2. **Multi-tenancy** enforced by the database rather than by application code.
3. **Time**, which is where assistants quietly fail.

---

## 2. Stack, and why each piece

| Layer | Choice | Why this and not the alternative |
| --- | --- | --- |
| Framework | Next.js 16 App Router | One deployable for UI + API; streaming responses are first-class |
| AI plumbing | Vercel AI SDK v7 | Provider-agnostic `streamText` + typed `tool()` definitions; swapping Gemini for GPT is a one-line change |
| Model | Gemini 3.5 Flash | Text, images and PDFs in one context window, so a single upload path serves all three. Cheap enough to allow a public demo |
| Embeddings | `gemini-embedding-001` @ 768 dims | Same provider (one API key), and it supports asymmetric task types |
| Database | Supabase Postgres + pgvector | Relational rows and vectors in **one** database — no separate vector store to keep in sync |
| Auth | Supabase Auth | Issues the JWT that Postgres RLS reads via `auth.uid()` |
| Scheduling | Vercel Cron | Reminders need a heartbeat; serverless has no long-lived process |

**The load-bearing decision is pgvector over a dedicated vector DB** (Pinecone,
Weaviate). A reminder row and its embedding live in the same transactional store,
so there is no dual-write consistency problem between two systems, and one
`auth.uid()` policy covers both. At my scale the recall quality difference is
noise; the operational simplicity is not.

---

## 3. The request lifecycle

This is the story to tell end-to-end. Follow one message: *"Remind me to call
Arshdeep about the contract at 7pm Tuesday."*

```
Browser (HudShell.tsx)
  └─ useChat() POSTs { messages, timeZone } ──▶ src/proxy.ts
                                                  ├─ refreshes Supabase auth cookies
                                                  └─ issues guest cookie if anonymous
                                                        │
                                              src/app/api/chat/route.ts
                                                        ├─ resolveSession()      → who is this?
                                                        ├─ checkGuestRateLimit() → budget
                                                        ├─ getTenantStore()      → which tables?
                                                        ├─ getCalendarAdapter()  → which calendar?
                                                        ├─ buildSystemPrompt()   → identity + now + boundary
                                                        └─ streamText({ tools })
                                                              │
                                          ┌───────────────────┴───────────────────┐
                                     Gemini decides                          tool loop
                                                                                  │
                                                          create_reminder ────────┤
                                                            ├─ resolveTimestamp()  (7pm → exact UTC instant)
                                                            ├─ store.createReminder()   → Postgres row
                                                            ├─ calendar.createEvent()   → Google Calendar
                                                            └─ store.attachCalendarEvent() → links the two
                                                                                  │
                                              streams text + tool parts back ─────┘
                                                        │
                                        feedFromMessages() maps tool output → typed cards
```

Two details in that flow that are easy to miss:

- **`timeZone` is sent by the client on every request.** The server has no idea
  where you are; a serverless function in Frankfurt or Virginia has no business
  guessing. `HudShell` reads `Intl.DateTimeFormat().resolvedOptions().timeZone`
  and includes it in the request body.
- **The tool loop can run up to 10 steps** (`stopWhen: stepCountIs(10)`). That's
  what allows "check the calendar, then book around what's there" to happen in a
  single user turn.

---

## 4. Supabase integration in detail

This is the part interviewers dig into, so it's worth knowing precisely.

### 4.1 Three clients, three privilege levels

| File | Key | Runs as | Used for |
| --- | --- | --- | --- |
| `lib/supabase/client.ts` | publishable | `anon` | Browser. Login form only |
| `lib/supabase/server.ts` | publishable + user cookies | `authenticated` | All signed-in reads/writes. **RLS applies** |
| `lib/supabase/admin.ts` | secret | `service_role` | Guest sandbox, cron, OAuth tokens. **RLS bypassed** |

The server client is created per request and carries the user's cookies, so
Postgres resolves `auth.uid()` to the real user. It is never cached:

```ts
// lib/supabase/server.ts
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  return createServerClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    cookies: { getAll: ..., setAll: ... },
  });
}
```

The admin client *is* cached in a module-level singleton, because it has no
per-request state — it always runs as `service_role`.

### 4.2 Why `proxy.ts` exists at all

Supabase access tokens expire. Server Components can't set cookies, so a rotated
token has nowhere to land, and users get randomly logged out. The proxy
(Next 16's rename of middleware) runs before every matched request, calls
`supabase.auth.getUser()` to trigger a refresh, and writes the rotated cookies
onto the response. It also mints the `sidekick_guest_id` cookie — `httpOnly`,
`sameSite=lax`, 24h — which is the *entire* identity of a demo visitor.

Note the matcher deliberately excludes `/api/cron`: that route authenticates with
a bearer secret, not cookies, so running session logic on it is pointless.

### 4.3 The schema (`supabase/migrations/`)

Three migrations, applied in order:

**`0001_init.sql`** — two parallel worlds:

- `document_embeddings` + `reminders` → real users, FK to `auth.users`, `on delete cascade`
- `demo_document_embeddings` + `demo_reminders` → guests, keyed by opaque `guest_id` text
- `user_integrations` → Google OAuth tokens, PK is `user_id`

Two indexes worth pointing at:

```sql
-- Vector recall: HNSW on cosine distance, because the query always orders by <=>
create index document_embeddings_embedding_idx
  on public.document_embeddings using hnsw (embedding extensions.vector_cosine_ops);

-- The cron poller's ONLY query, so the index is partial
create index reminders_due_idx
  on public.reminders (scheduled_for) where status = 'pending';
```

The `where status = 'pending'` on that second index means it only covers rows the
poller actually looks for. Already-notified rows pile up forever and are never
queried, so there's no reason to index them.

`pgvector` is installed into an `extensions` schema, not `public`. That's the
Supabase convention and keeps the auto-generated Data API clean, but it has a
sharp consequence covered in 4.5.

**`0002_rls.sql`** — the security boundary:

```sql
create policy "own reminders: select" on public.reminders
  for select to authenticated
  using (user_id = (select auth.uid()));
```

Two details:

- `(select auth.uid())` rather than bare `auth.uid()` — the form Supabase
  recommends in their RLS docs, because it's evaluated once per query instead of
  once per row.
- `to authenticated` keeps the `anon` role out entirely, so an unauthenticated
  request can't even attempt the policy.

And the deliberate absence:

> `user_integrations`, `demo_document_embeddings` and `demo_reminders`
> intentionally get **no policies**.

RLS enabled with zero policies is **deny-all**. Those tables are unreachable from
any browser, by construction. Only the service-role client touches them. That's
how OAuth refresh tokens are protected: not by hoping the client doesn't ask, but
by making the answer always "no".

**`0003_functions.sql`** — vector search, as SQL functions rather than client-side
queries, because PostgREST can't express `ORDER BY embedding <=> query`:

```sql
create or replace function public.match_documents (
  query_embedding extensions.vector(768),
  match_count integer default 6,
  similarity_threshold double precision default 0.35
)
...
  where d.user_id = (select auth.uid())
    and 1 - (d.embedding OPERATOR(extensions.<=>) query_embedding) >= similarity_threshold
  order by d.embedding OPERATOR(extensions.<=>) query_embedding
  limit least(greatest(match_count, 1), 20);
```

Three things worth knowing about it:

1. **It runs as the caller, not as the function's owner** (Postgres's default),
   and it filters on `auth.uid()` explicitly. So the RLS rules still apply — the
   function can't be used as a way around them.
2. **`set search_path = ''`** pins how names inside the function resolve, so it
   can't be tricked into calling something else. The side effect is that
   pgvector's type and operator have to be spelled out in full
   (`extensions.vector`, `OPERATOR(extensions.<=>)`); a bare `<=>` fails with
   "operator does not exist". That cost me a debugging cycle.
3. **`limit least(greatest(match_count, 1), 20)`** clamps the row count in SQL, so
   a bad argument can't ask for a million rows.

`match_demo_documents` is the same query with `p_guest_id` as a parameter instead
of `auth.uid()`, and it's explicitly revoked from `anon` and `authenticated`.

### 4.4 One interface over two table sets (`lib/store.ts`)

The tool layer must never care whether it's serving a guest or a user. So
`getTenantStore()` returns the same `TenantStore` interface either way:

```ts
export async function getTenantStore(session: SidekickSession): Promise<TenantStore> {
  return session.mode === "user"
    ? userStore(await createSupabaseServerClient(), session.userId)
    : guestStore(supabaseAdmin(), session.guestId);
}
```

`baseStore()` holds all the logic; the two factories differ only in table names,
the tenant column (`user_id` vs `guest_id`), and the match function.

The important safety property: **guest queries run through the service-role
client, which bypasses RLS**, so the `guest_id` filter is the only thing
preventing cross-guest leakage. That filter is applied inside this module —
`.eq(tenantColumn, tenantValue)` on every read, update, and insert — rather than
being left to callers. One file to audit instead of six tool handlers.

### 4.5 The pgvector serialisation gotcha

```ts
function toVectorLiteral(embedding: number[]): string {
  return JSON.stringify(embedding);
}
```

A `number[]` sent through PostgREST arrives in a form Postgres won't cast to
`vector`. It has to go as the text literal `[0.12,-0.03,...]`. This also matches
the generated column type, which is `embedding: string`. Small detail, total
blocker until you find it.

---

## 5. The agent layer

### 5.1 Tools (`lib/ai/tools.ts`, 341 lines)

Six tools, each a Zod schema plus an `execute`. The schema is the contract: the
SDK converts it to a JSON Schema the model must satisfy, so malformed arguments
are rejected before my code runs.

| Tool | Writes to | Notes |
| --- | --- | --- |
| `remember_context` | pgvector | Chunks, embeds, inserts |
| `recall_context` | — | Cosine search via RPC |
| `create_reminder` | Postgres **+ Calendar** | Dual write |
| `list_reminders` | — | Filter by status/window |
| `update_reminder` | Postgres | Reschedule, complete, cancel |
| `check_calendar` | — | Read a window |

Descriptions are load-bearing. They are prompt engineering, not documentation —
the model routes on them. When "what do I have Monday?" was searching my notes
instead of my calendar, the fix wasn't code, it was rewriting `check_calendar`'s
description from "spot conflicts before proposing a time" to explicitly cover
"any question about what they have on."

**Every `execute` returns a discriminated result rather than throwing:**

```ts
try { ... return { ok: true, ... }; }
catch (error) { return { ok: false, error: describeError(error) }; }
```

A thrown error aborts the stream and the user sees nothing. A returned
`{ ok: false }` goes back into the model's context, so it can tell the user what
failed and what still worked. That distinction is the difference between a dead
UI and a graceful degradation.

### 5.2 The dual write, and how it degrades

`create_reminder` writes two systems that can fail independently. The Postgres row
is the source of truth (the cron poller reads it); the calendar event is what the
user actually sees. So:

1. Insert the row. If this fails, the whole tool fails — nothing to salvage.
2. Try the calendar. On failure, **catch it**, and return
   `calendar: { synced: false, reason }` alongside `ok: true`.
3. On success, write the event id back onto the row with `attachCalendarEvent`.

A Google outage therefore produces "saved the reminder, but couldn't reach your
calendar" instead of losing the task. There's no distributed transaction here —
just an explicit decision about which system wins and what the user is told.

### 5.3 The system prompt (`lib/ai/system-prompt.ts`)

Assembled per request from three parts:

1. **`BASE_SYSTEM_PROMPT`** — identity, routing rules, execution rules, tone.
2. **A session boundary** — one of `GUEST_BOUNDARY` (sandbox, don't imply
   otherwise), `SOLO_BOUNDARY` (real calendar, no login), `USER_BOUNDARY` (real
   everything).
3. **Runtime context** — `describeNow()`, session mode, and which calendar is
   attached, so the model never has to guess whether its writes are real.

The tone section is what makes it feel like an assistant instead of a query
console. The rule that matters: *the UI already renders every row as a card, so
don't repeat the data — say what it means.* Plus a hard cap: never enumerate more
than three items unless asked. That single instruction turned a nine-bullet dump
into "Tomorrow's packed — nine meetings, 8:30 with Simon through 9pm with Fehmi,
and noon to 2:30 is back-to-back."

---

## 6. Time (`lib/time.ts`)

The most under-appreciated file. An assistant that books things at the wrong hour
is worse than useless, and there are two distinct traps.

**Trap 1: the model has no clock.** Ask it about "tomorrow" and it will anchor to
its training cutoff. So every request injects:

```ts
export function describeNow(timeZone: string, now = new Date()): string {
  return [
    `Current instant (UTC, ISO-8601): ${now.toISOString()}`,
    `User's local time: ${local}`,
    `User's IANA time zone: ${timeZone} (UTC offset ${offset})`,
  ].join("\n");
}
```

**Trap 2: bare timestamps.** The model is told to emit ISO-8601, and it usually
emits `2026-08-18T19:00:00` — no offset. `new Date()` on that string treats it as
UTC in some runtimes, which silently turns 7pm Berlin into 9pm. So:

```ts
const date = OFFSET_PATTERN.test(trimmed)
  ? parseISO(trimmed)                    // explicit offset: trust it
  : fromZonedTime(trimmed, timeZone);    // bare: it's wall-clock time where the user is
```

Then everything downstream stores UTC and formats back to the user's zone at the
edges. Tool results also include a **pre-formatted** local string
(`scheduled_for_local`) so the model never re-derives a timezone conversion and
gets it wrong in its confirmation message.

---

## 7. Calendar adapters (`lib/calendar/`)

One interface, four implementations, selected per session:

```ts
if (usesServiceAccountCalendar(session)) → google-rest with a service-account token
if (session.mode === "guest")            → mock (in-memory)
if (env.calendarMcpUrl())                → MCP
if (user has an OAuth grant)             → google-rest with their token
otherwise                                → mock, labelled "not connected"
```

Guests can *never* reach a real calendar — that check comes before everything
except the owner check, and the demo adapter is pure in-memory state.

**Why a service account.** It's its own identity; you share a calendar with its
`client_email` and it has access forever. No consent screen, no refresh token to
store — which matters on serverless, where there's nowhere durable to keep one.

**The trap:** a shared calendar does **not** appear in the service account's
`calendarList`. It has no UI to subscribe with, so that list stays empty even when
access works perfectly. I lost time to this — the list said zero calendars while
a direct request to `calendars/{id}` returned everything. Address the calendar by
id; never enumerate. `scripts/check-calendar.mjs` now tests the thing that
matters, including a create-then-delete write probe.

**The security consequence:** a service account is one identity, so *any* signed-in
user would otherwise be handed the owner's calendar. Hence `isCalendarOwner()`,
which compares the session email to `GOOGLE_CALENDAR_ID`. And
`SIDEKICK_SOLO_OWNER=true` — a single-user escape hatch that skips auth entirely —
is opt-in precisely because on a public URL it would hand every visitor my
calendar.

The MCP adapter exists because the reference Google Calendar MCP server is
**stdio**, and Vercel can't spawn a child process per invocation. So it speaks
HTTP/SSE to a hosted endpoint instead.

---

## 8. Reminder delivery (`app/api/cron/reminders/route.ts`)

Runs every 5 minutes via `vercel.json`. Four steps: find `pending` rows at or
before `now + lookahead`, POST them to a webhook, mark them `notified`, prune demo
data older than 24h.

- Authenticated with `Authorization: Bearer $CRON_SECRET`. **In production the
  secret is mandatory** — without it, anyone could mark every user's reminders as
  delivered.
- This is the only place in the app that reads across all tenants, and the only
  reason this route needs the service-role key.
- `BATCH_SIZE = 100` bounds the work per invocation.
- Sub-daily crons need Vercel **Pro**; on Hobby this becomes daily or an external
  trigger.

---

## 9. Frontend (`components/hud/`)

A "command feed" rather than a chat log: user turns don't render, tool outputs do.

`lib/feed/from-messages.ts` is the adapter. It walks assistant messages, picks out
`tool-*` parts in `output-available` state, and maps each to a typed card
(`calendar`, `schedule`, `task`, `vector`, `text`). The parsing is defensively
written (`isRecord`, `asString`, `asNumber`) because tool output crosses a
serialisation boundary and arrives as `unknown`.

`check_calendar` originally emitted one card *per event*, each headed "Calendar
event created" — so asking about a nine-meeting day rendered nine cards claiming
you'd created nine events. Now it emits a single `schedule` card: an agenda of
time + title rows, collapsing past five with "+N more".

Attachments (paperclip or drag-and-drop) accept images, PDFs and text up to 12 MB,
five at a time. They ride to the server as file parts and land directly in
Gemini's context — there is no OCR step, because the model reads them natively.
Note that an attachment with no text is a valid message on its own.

Voice input uses the Web Speech API. Three bugs found by actually using it:

1. No send button existed at all — only Enter submitted. After dictation, focus
   sits on the mic button, where Enter re-toggles the mic. The transcript was
   effectively unsendable. Fixed with an explicit submit button.
2. Recognition often ends on a pause without ever flagging a final result,
   stranding the transcript. Now `onend` returns focus to the input.
3. In a browser without Web Speech, it set `listening = true` anyway — an
   animating waveform recording nothing. Now it falls back to the keyboard.

---

## 10. Environment (`lib/env.ts`)

Every variable is read through one module, and required values throw **on first
use** rather than at import time:

```ts
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}
```

Deliberate: a missing calendar variable takes down the calendar feature, not the
whole app. Import-time validation would mean one unset variable = a blank page.
