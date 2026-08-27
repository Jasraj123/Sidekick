# Sidekick — architecture briefing

Keep this file open while you show the code. If you only remember one sentence:

> Gemini is not the database. It picks a **tool**. Postgres holds **facts**. Calendar is a **side effect**. The HUD is a `.map()` over tool JSON.

This is a **personal, single-user** build (`SIDEKICK_SOLO_OWNER=true`). Login UI is gone. The multi-tenant bones (RLS, `user_id` tables) still exist in the schema.

---

## 0. How to use this in the room

| If he asks… | Jump to | Open in the IDE |
|---|---|---|
| “Walk me through a request” | §2, §3 | `src/app/api/chat/route.ts` |
| “Where does a PDF go?” | §4, §5 | `src/lib/store.ts`, `src/lib/ai/embeddings.ts` |
| “What are vectors?” | §5 | `supabase/migrations/0003_functions.sql` |
| “What database?” | §4 | `supabase/migrations/0001_init.sql` |
| “How do you scale to 1M?” | §9, §10 | this file’s diagrams |
| “Where’s the cache / LB?” | §10 | this file’s diagrams |
| “What do you hate?” | §7 | be honest, then point at `store.ts` |
| “Show me the UI” | §1, §6 | `src/components/hud/HudShell.tsx` |

Five files if you freeze:

1. `src/app/page.tsx` — server page, mounts the HUD
2. `src/components/hud/HudShell.tsx` — the screen
3. `src/app/api/chat/route.ts` — the product
4. `src/lib/ai/tools.ts` — the verbs
5. `src/lib/store.ts` — the database

---

## 1. What this system is

Sidekick is an **external brain** with three write paths:

| Kind of input | System decision | Store |
|---|---|---|
| Notes, PDFs, screenshots, “remember this” | Unstructured / fuzzy | `pgvector` in Postgres |
| “Remind me Tuesday 7pm” | Structured / exact time | `reminders` row **and** Google Calendar event |
| “What’s on Monday?” | Read-only | Google Calendar API (nothing new stored) |

It is **not** a ChatGPT clone. Closing the tab currently wipes the *feed UI*, but rows and vectors stay in Postgres (once saved). Calendar events stay in Google.

---

## 2. Current architecture (as built)

```
                         ┌─────────────────────────────────────┐
                         │           YOUR LAPTOP               │
                         │  Browser: HUD (Next.js React)       │
                         │  HudShell + CommandFeed + cards     │
                         │  Web Speech API · file attach       │
                         └──────────────┬──────────────────────┘
                                        │ HTTPS
                                        │ POST /api/chat
                                        │ { messages, timeZone, files as data URLs }
                                        ▼
                         ┌─────────────────────────────────────┐
                         │     Next.js (local now; Vercel later)│
                         │                                     │
                         │  proxy.ts  → cookies / session      │
                         │  api/chat  → streamText(Gemini)     │
                         │              tools (max 10 steps)   │
                         │              timeout 60s            │
                         └──────┬──────────────┬───────────────┘
                                │              │
              ┌─────────────────┘              └──────────────────┐
              ▼                                                   ▼
   ┌─────────────────────┐                          ┌─────────────────────┐
   │ Google Gemini       │                          │ Tool executions     │
   │ gemini-3.5-flash    │  tool calls               │ src/lib/ai/tools.ts │
   │ + embedding-001     │ ──────────────►           └──────────┬──────────┘
   │ 768-d vectors       │                                      │
   └─────────────────────┘                          ┌───────────┼───────────┐
                                                    ▼           ▼           ▼
                                           remember_    create_     check_
                                           context      reminder    calendar
                                                    │           │           │
                                                    ▼           ▼           ▼
                                           ┌────────────┐ ┌──────────┐ ┌──────────┐
                                           │ Supabase   │ │ Supabase │ │ Google   │
                                           │ Postgres 17│ │ reminders│ │ Calendar │
                                           │ + pgvector │ │   rows   │ │ REST API │
                                           │ eu-west-3  │ │          │ │ (service │
                                           │            │ │          │ │ account) │
                                           └────────────┘ └────┬─────┘ └──────────┘
                                                               │
                                                               │ every 5 min
                                                               ▼
                                                      ┌─────────────────┐
                                                      │ /api/cron/      │
                                                      │ reminders       │
                                                      │ (vercel.json)   │
                                                      └─────────────────┘
```

**What is *not* in the current picture (and he may assume it is):**

- No load balancer of our own (one Next process locally; Vercel’s edge would do this later)
- No Redis / cache
- No job queue (embeddings run *inside* the chat request)
- No object storage (S3 / Supabase Storage) for original files
- No persisted chat history table
- No Kubernetes, no extra app servers

---

## 3. One request, step by step

Example: *“Remind me to call Arshdeep about the contract at 7pm on Tuesday. Also here’s the PDF.”*

```
You
 │  BottomBar submits text + File
 ▼
HudShell.tsx
 │  useChat() → DefaultChatTransport → POST /api/chat
 ▼
api/chat/route.ts
 │  1. parse body
 │  2. resolveSession(timeZone)          → session.ts
 │  3. getTenantStore(session)           → store.ts  (solo → demo_* tables, guest_id="owner")
 │  4. getCalendarAdapter(session)       → calendar/index.ts (service account → live calendar)
 │  5. buildSystemPrompt(...)            → system-prompt.ts (today's date, zone, solo rules)
 │  6. streamText({ model, tools })      → Gemini
 │
 │  Gemini sees the PDF bytes (data URL). It does NOT upload them to Supabase.
 │
 │  Typical tool loop:
 │    remember_context({ content: "<summary of PDF>", source_type: "pdf" })
 │      → embeddings.chunkText
 │      → embeddings.embedDocuments          (Gemini embedding-001, 768 dims)
 │      → INSERT demo_document_embeddings
 │    create_reminder({ topic, person: "Arshdeep", scheduled_for: "2026-09-01T19:00:00" })
 │      → time.resolveTimestamp in Europe/Berlin (or whatever the browser sent)
 │      → INSERT demo_reminders
 │      → calendar.createEvent (Google)
 │      → UPDATE row with calendar_event_id
 │    then a short text confirmation
 ▼
stream back to the browser as UIMessage parts
 │
from-messages.ts maps:
 │  tool-remember_context  → VectorMemoryCard
 │  tool-create_reminder   → CalendarCard + TaskCard
 │  text                   → ResponseSnippet
 ▼
CommandFeed events.map()
```

**Timezone trap (he may ask “how do you not book the wrong hour?”):**
`src/lib/time.ts`. The model is told “now” in the system prompt. A timestamp without `Z` is treated as **wall clock in the user’s zone**, not UTC. That is a deliberate bug-fix, not a default.

**Dual-write trap:** reminder insert can succeed and Calendar can fail. The tool returns `{ reminder, calendar: { synced: false, reason } }`. The row is still the source of truth for cron. Say this out loud — it is a real distributed-systems moment.

---

## 4. Data stores (exact)

**Database:** Supabase-hosted **PostgreSQL 17**, region `eu-west-3`, project id `bgwpfyygiipvawttcrde`.

Not Mongo. Not Pinecone. Not Firebase. Postgres with the `vector` extension (`pgvector`).

### Tables (from `supabase/migrations/0001_init.sql`)

| Table | Purpose | Tenant column | Used in solo mode? |
|---|---|---|---|
| `document_embeddings` | Authenticated memory (768-d vectors) | `user_id → auth.users` | No (needs login) |
| `reminders` | Authenticated timed tasks | `user_id` | No |
| `user_integrations` | OAuth tokens for Calendar | `user_id`, **no RLS policies** (service-role only) | No |
| `demo_document_embeddings` | Unauthenticated / solo memory | `guest_id text` | **Yes** (`guest_id = "owner"`) |
| `demo_reminders` | Unauthenticated / solo tasks | `guest_id` | **Yes** |

### Indexes that matter

- HNSW on `embedding` using **cosine** distance (`vector_cosine_ops`)
- `reminders_due_idx` partial index: `scheduled_for` where `status = 'pending'` — this is what cron wants

### RLS (`0002_rls.sql`)

- Authenticated tables: `user_id = auth.uid()` for select/insert/update/delete
- `user_integrations` and demo tables: RLS **on**, **zero policies** → anon/authenticated get nothing; only the **service-role** key (server) can touch them
- Solo mode uses `src/lib/supabase/admin.ts` (service-role) + `guest_id = "owner"`

If he asks “is isolation in the app or the database?”: **the database**, for the logged-in design. Solo mode is a shortcut that bypasses RLS on purpose.

### What is *not* stored

- Original PDF / image bytes
- Full chat transcripts
- Gemini’s internal “thinking” (`sendReasoning: false`)

---

## 5. Vectors, in enough detail to survive follow-ups

### What a vector is

An embedding is an array of **768 floats**. Nearby points ≈ nearby *meaning*.

```
"Call Arshdeep about the contract"
"Follow up with Arshdeep on the legal review"
        → two points close in 768-d space

"What's the weather in Berlin"
        → far away
```

SQL `WHERE content ILIKE '%contract%'` cannot do this.

### Write path (`src/lib/ai/embeddings.ts` + `store.ts`)

1. Split on paragraphs. Target chunk ≈ **1,400 characters**, overlap **180**, hard cap **40 chunks** per document.
2. `embedMany` with Gemini `RETRIEVAL_DOCUMENT` and `outputDimensionality: 768`.
3. Insert one row per chunk: `{ content, embedding, chunk_index, metadata: { document_id, title, tags } }`.
4. Embedding is sent as a **string** `'[0.12,-0.03,...]'` because PostgREST would otherwise mangle a JS array and Postgres could not cast it to `vector`.

### Read path (`match_demo_documents` / `match_documents`)

1. Embed the question with `RETRIEVAL_QUERY` (asymmetric on purpose — better recall than using one task type for both).
2. Order by cosine distance: `embedding <=> query`
3. Convert to similarity: `1 - distance`
4. Keep rows with similarity **≥ 0.35** (default), limit 6 (max 20)

HNSW is an approximate nearest-neighbor index. It is fast. It can **miss** a true neighbor. At one user’s data volume this almost never matters. At huge corpora you talk about `ef_search`, partitioning, or a dedicated vector service.

### Why not a “vector database”?

Until you have a recall SLA you are missing, **Postgres is the vector database**. One system of record, one backup, one transaction with the reminder row. Splitting to Pinecone too early is fashion, not architecture.

### What breaks embeddings

| Change | Effect |
|---|---|
| Swap embedding model | Old vectors are in a different space. Recall dies until you **re-embed everything**. |
| Change dimensions (768 → 1536) | Column type is `vector(768)`. Inserts fail. Migration required. |
| Raise similarity threshold | Fewer hits, more “I don’t have that” |
| Lower threshold | Garbage snippets, model hallucinates “from your notes” |
| PDF > 40 chunks | Tail of the document is dropped. Silent. |

---

## 6. File map (the whole repo that matters)

```
Sidekick/
├── src/app/
│   ├── layout.tsx                 # fonts (Geist), metadata
│   ├── page.tsx                   # server: session + isCalendarConnected → <HudShell>
│   ├── globals.css                # palette, not architecture
│   ├── login/page.tsx             # redirects to /  (login removed)
│   ├── auth/callback/route.ts     # leftover Google OAuth exchange
│   ├── auth/signout/route.ts      # leftover sign-out
│   └── api/
│       ├── chat/route.ts          # THE product (stream + tools)
│       └── cron/reminders/route.ts# poll due rows every 5 min
│
├── src/proxy.ts                   # Next 16 “middleware”: cookies, guest id
│
├── src/components/hud/
│   ├── HudShell.tsx               # client: useChat, voice, files, feed state
│   ├── CommandFeed.tsx            # events.map() → Calendar|Vector|Task|Text
│   ├── BottomBar.tsx              # input + mic + attach
│   ├── TopBar.tsx                 # “Sidekick” + connected/listening
│   ├── EmptyState.tsx             # greeting only
│   ├── Waveform.tsx
│   └── cards/
│       ├── CalendarCard.tsx
│       ├── VectorMemoryCard.tsx
│       ├── TaskCard.tsx
│       ├── ResponseSnippet.tsx
│       ├── ScheduleCard.tsx
│       ├── FeedCard.tsx           # shared chrome
│       └── StatusBadge.tsx
│
├── src/lib/
│   ├── env.ts                     # all secrets / flags (solo owner, models, keys)
│   ├── session.ts                 # user | guest | solo owner (guestId="owner")
│   ├── store.ts                   # ALL db access; userStore vs guestStore
│   ├── time.ts                    # relative time → ISO in user zone
│   ├── rate-limit.ts              # in-memory Map (broken across serverless instances)
│   ├── feed/
│   │   ├── types.ts               # FeedEvent union
│   │   └── from-messages.ts       # UIMessage tool parts → FeedEvent[]
│   ├── ai/
│   │   ├── provider.ts            # Gemini SDK wrapper
│   │   ├── system-prompt.ts       # identity + routing rules + “now”
│   │   ├── tools.ts               # remember/recall/remind/list/update/check_calendar
│   │   └── embeddings.ts          # chunk + embed
│   ├── calendar/
│   │   ├── index.ts               # picks adapter
│   │   ├── types.ts
│   │   ├── google-rest.ts         # Calendar API
│   │   ├── google-service-account.ts
│   │   ├── google-tokens.ts       # stored OAuth tokens (logged-in path)
│   │   ├── mcp.ts                 # optional MCP calendar server
│   │   ├── mock.ts                # in-memory fake calendar
│   │   └── scopes.ts
│   └── supabase/
│       ├── admin.ts               # service-role (bypasses RLS)
│       ├── server.ts              # cookie client (RLS as user)
│       ├── client.ts              # browser client (unused in HUD now)
│       ├── types.ts               # ReminderRow, MatchedDocument
│       └── database.types.ts      # generated-ish table types
│
├── supabase/migrations/
│   ├── 0001_init.sql              # tables, pgvector, indexes
│   ├── 0002_rls.sql               # policies
│   └── 0003_functions.sql         # match_documents, match_demo_documents, prune
│
└── vercel.json                    # cron: */5 * * * * → /api/cron/reminders
```

**Ignore in the demo unless he asks:** `login-form.tsx`, auth routes, `rate-limit.ts` (solo mode skips it), `calendar/mock.ts` (solo uses the real calendar).

---

## 7. Like vs hate (say this like an engineer)

**Like**

- Hybrid store is a real decision: fuzzy vs exact.
- Tools run on the **server** with Zod schemas. The model cannot claim “saved” unless `execute` returned `ok: true`.
- Reminder **row** is source of truth. Cron does not scrape Google. Calendar is what a human sees.
- RLS for the authenticated design is already in SQL, not in a comment.
- HUD is a typed `.map()`, so the UI does not grow a second brain.

**Hate**

- Solo mode still writes **`demo_*` tables** with a fake `guest_id`. Two schemas for one human. I would collapse to `document_embeddings` / `reminders` with a fixed owner uuid, or turn login on.
- Original files are discarded. Cannot re-embed, cannot audit, cannot show the PDF later.
- Ingest + embed + chat share **one 60s serverless function**. First fat deck will time out.
- Feed is **not persisted**. Refresh = empty HUD, data still in DB but you cannot see history.
- In-memory rate limiter. Comment in `rate-limit.ts` already admits it.
- Cron is a **poll**. Fine for one user. Wrong at scale.

---

## 8. What can go wrong / right (short)

**Wrong:** timezone; partial dual-write; embedding model swap; threshold too low/high; 40-chunk cap; 60s timeout; service-role used on the wrong path; HNSW miss; Gemini puts a reminder into memory instead of `create_reminder`.

**Right:** one turn stores a PDF and books Tuesday; recall survives paraphrasing; cron fires with the tab closed; Postgres does both jobs until you actually outgrow it.

---

## 9. Target architecture at ~1 million users

This is what you draw if he says “now make it real.” **Do not claim we have this today.**

Gemini is **not** under Postgres. An earlier sketch stacked S3 / Gemini / Calendar *under* the database because the diagram ran out of width. That reads as “DB owns the model.” Wrong. The app (or a worker) **calls** Gemini, Postgres, S3, and Calendar as peers.

```
                    Browser
                       │ HTTPS  POST /api/chat
                       ▼
                    CDN (static HUD)
                       │
                       ▼
                 Load balancer
                       │
          ┌────────────┼────────────┐
          ▼            ▼            ▼
       App/API      App/API      App/API     ← Next.js (stateless)
          │            │            │
          ├────────────┼─ Redis (rate limit, short calendar cache)
          │            │
          └────────────┴─ Queue (fat PDFs, re-embed, notify)
                           │
                           ▼
                        Workers
                           │
          App or worker calls these. Same level. Nothing stacked:

          ├──► Gemini / LLM gateway      think + embed
          ├──► Postgres + pgvector       remember (rows + vectors)
          ├──► Object store (S3)         keep the original PDF
          └──► Google Calendar (OAuth)   human schedule
```

**What you say:** “We keep the same *logical* architecture — tools, hybrid store, reminder as source of truth. We change *where work runs* so the chat request is short and everything heavy is async and isolated per tenant.”


## 10. Specific sketches he can bait you with

### 10.1 Where would you put a load balancer?

**Today:** nowhere of our own. One process. On Vercel, **the platform is the load balancer** (Anycast edge → serverless instances).

**If we ran our own VMs/K8s:**

```
Internet → TLS LB (L7, HTTPS) → N copies of Next.js
                 │
                 ├── /api/chat     (longer timeout, more CPU/RAM)
                 ├── /api/cron     (NOT behind public LB; IP allowlist or signed)
                 └── static HUD    (can sit on CDN in front of the LB)
```

Put the LB **in front of stateless app instances**, **behind** the CDN. Do **not** put a LB in front of Postgres — use a **connection pooler** (Supavisor / PgBouncer) instead. Databases don’t load-balance like web servers; you have a primary for writes and replicas for reads.

Cron must **not** be publicly load-balanced. It stays a signed internal route (`CRON_SECRET`).

Sticky sessions: **not needed** if auth is a JWT/cookie that any instance can verify. We do not store session in process memory (except the broken rate-limit Map).

### 10.2 Where would you add cache?

Never “add Redis somewhere.” Name the **key** and the **invalidation**.

```
┌─────────────┐     1. calendar reads          ┌─────────────────┐
│ /api/chat   │ ─────────────────────────────► │ Google Calendar │
│             │ ◄── cache 30–120s by user+day  │                 │
│             │                                └─────────────────┘
│             │     2. recall_context
│             │ ── embedding(query) ──► Redis: hash(query) → vector
│             │     (embedding the same question twice is pure waste)
│             │
│             │     3. rate limit / session
│             │ ── INCR user:id ──► Redis (replaces in-memory Map)
│             │
│             │     4. do NOT cache
│             │        • reminder inserts
│             │        • “what’s on my plate” if user just booked something
│             │          (invalidate calendar cache on create_reminder)
└─────────────┘
```

| Cache | Key | TTL | Invalidate when |
|---|---|---|---|
| Rate limit | `rl:{userId}` | 1h sliding | n/a |
| Query embedding | `emb:q:{hash}` | 24h | embedding model version changes |
| Calendar day | `cal:{userId}:{YYYY-MM-DD}` | 60s | `create_reminder` / user says “refresh” |
| Recalled snippets | usually **don’t** | — | writes to that user’s vectors |
| LLM answers | **don’t** for this product | — | stale advice is worse than latency |

If he says “cache the vectors themselves”: the HNSW index **is** the cache-like structure. Putting 768-d arrays in Redis for every chunk is expensive and duplicates Postgres. Cache **query embeddings** and **hot calendar reads**, not the whole corpus.

### 10.3 How do you scale the chat API?

`/api/chat` is **synchronous and long**. That is the bottleneck.

```
TODAY (bad at scale)
  request ──► embed PDF ──► 10 Gemini steps ──► Calendar ──► response
              (all in 60s)

TOMORROW
  request ──► Gemini routes (“ingest this PDF”) ──► enqueue job_id ──► 202 + job_id
  worker  ──► store file in S3 ──► chunk ──► embed ──► INSERT
  HUD polls or websockets ──► VectorMemoryCard appears when job completes

  Short questions (“what’s Tuesday?”) stay on the synchronous path.
```

Horizontal scale: more app instances behind the LB. They are stateless. Gemini becomes the **cost** bottleneck, not CPU — so a **gateway with per-tenant quotas**, retries, and model fallback.

### 10.4 How do you scale Postgres / pgvector?

```
Writes ──► Primary (eu-west-3)
              │ streaming replica
Reads  ──► Replica(s)     recall_context, list_reminders, check not due

Partition embeddings by user_id (hash or range)
  so one user’s 10M chunks don’t sit in one giant HNSW

Connection pooler in front of both
  serverless × N must not open N×100 connections
```

If recall latency dies at huge corpus: **then** consider a dedicated vector store. Lead with “measure first.”

### 10.5 How do you scale reminders / cron?

```
TODAY
  every 5 min: SELECT * FROM reminders WHERE status='pending' AND scheduled_for <= now()
  (fine for hundreds of due rows; bad for millions of pending rows even with the index)

TOMORROW
  on INSERT: enqueue a delayed job { run_at: scheduled_for, reminder_id }
  worker wakes at that time, marks notified, hits webhook
  fallback sweeper cron still exists for missed jobs
```

This is the standard “don’t poll the world” answer.

### 10.6 How do you scale Calendar?

**Today’s service account is disallowed at n>1.** It is one person’s calendar.

```
Each user ── OAuth ── refresh token in user_integrations (already designed)
                   ── Calendar REST as that user

Never: one Google account that sees everyone’s meetings.
```

Rate limits: Google will 429 you. Queue calendar writes; backoff; cache reads (see 10.2).

### 10.7 How do you scale files?

```
Browser ──► presigned S3 PUT (direct, not through Next)
       ──► chat message contains storage key, not the bytes
Worker ──► fetch object ──► Gemini multimodal or text extract ──► embed
```

Keeps the 60s function small. Lets you re-embed later.

### 10.8 Auth at 1M

Turn login back on. `document_embeddings.user_id = auth.uid()`. RLS already written. Solo `demo_*` + `guest_id='owner'` goes away.

JWT on the cookie, verified on every `/api/chat`. Any instance can verify → no sticky LB.

---

## 11. Anticipated questions — answers you can say

**“Why not put everything in the vector store?”**  
Because “Tuesday 19:00” is not a similarity problem. Cron cannot wake a vector. You need a `timestamptz` and a status machine (`pending → notified`).

**“Why not put everything in SQL?”**  
Because “what did we decide about pricing?” is not `WHERE topic =`. Users do not remember their own keywords.

**“Why Postgres + pgvector instead of Pinecone?”**  
One backup, one transaction, one region, enough until recall SLA fails. Operational simplicity is an architecture choice.

**“Where is the load balancer?”**  
Today: the host (localhost, later Vercel edge). If we owned VMs: L7 HTTPS LB in front of stateless Next instances, pooler in front of Postgres, CDN in front of static assets. Not in front of the database.

**“Where is the cache?”**  
Today: nowhere (except the browser). First Redis: rate limits + query-embedding cache + short-TTL calendar reads. Not reminder writes. Not whole vector tables.

**“How do you not leak user A’s notes to user B?”**  
Logged-in design: RLS `user_id = auth.uid()`. Service-role is only for cron and the current solo shortcut. At 1M you do not use service-role for user traffic.

**“What if Gemini is down?”**  
Chat fails closed. Data already in Postgres is fine. Cron still notifies. You add a fallback model at the gateway. You do not invent a second brain in the UI.

**“CAP theorem?”**  
We are CP-ish on writes: we would rather fail a calendar sync than silently pretend it booked. Reminder row can exist without the Google event (partial). We surface that. We are not an AP chat toy that always answers.

**“Single point of failure?”**  
Today: Gemini key, this Next process, this one Supabase project, this one Google calendar. At scale: replicas, queues, multi-AZ Postgres, LLM gateway. The remaining SPOF you accept is “Google Calendar for that user” — that is their system of record for meetings.

**“Why a HUD not a chat log?”**  
Chat logs hide side effects. Cards *are* the side effects. Easier to see what the system actually did. File: `from-messages.ts`.

**“What’s the biggest risk in production tomorrow?”**  
A long PDF on the synchronous path, or a timezone miss on a real calendar. Not “Kubernetes.”

**“What would you build next if this were funded?”**  
(1) Persist threads. (2) Object storage + async ingest. (3) Collapse solo `demo_*` into real user tables. (4) Redis rate limit. (5) Delayed jobs instead of 5-minute poll. In that order.

---

## 12. Cheatsheet — current vs funded

| Piece | Now | After “real product” |
|---|---|---|
| Users | 1, no login | Auth + RLS |
| App | 1 Next process | CDN + LB + N stateless instances |
| Chat | Sync, 60s, 10 tools | Sync for small; queue for ingest |
| Embeddings | In-request | Workers + re-embed jobs |
| Files | Data URL into Gemini, discarded | S3, then summarize |
| Memory DB | `demo_document_embeddings` | `document_embeddings` per `user_id` |
| Tasks DB | `demo_reminders` | `reminders` + delayed queue |
| Calendar | 1 service account | Per-user OAuth |
| Cache | none | Redis: RL, query emb, calendar TTL |
| Cron | poll 5 min | delayed job + sweeper |
| History | browser RAM | `conversations` table |

---

## 13. The sentence to close on

We used one model, one Postgres, and three kinds of writes. That is enough to prove the idea. Scaling to a million users is not “add Kubernetes.” It is: **make the app stateless, make ingest async, isolate tenants in the database we already designed, and stop sharing one calendar and one API key.**
