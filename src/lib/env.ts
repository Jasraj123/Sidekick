/**
 * Centralised environment access.
 *
 * Required values throw on first use rather than at import time, so a missing
 * calendar or AI variable can't take down the whole app — only the feature
 * that needs it. Supabase itself is optional so the frontend can render
 * without a backend configured.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env.local and fill it in.`,
    );
  }
  return value;
}

function optional(name: string): string | undefined {
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

export type SupabasePublicConfig = { url: string; anonKey: string };

function supabasePublicConfig(): SupabasePublicConfig | null {
  const url = optional("NEXT_PUBLIC_SUPABASE_URL");
  // Prefer the modern `sb_publishable_...` key; the legacy anon JWT is only a
  // fallback for older projects. Both are browser-safe and bound by RLS.
  const anonKey =
    optional("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") ??
    optional("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

function intFromEnv(name: string, fallback: number): number {
  const raw = optional(name);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const env = {
  supabasePublic: () => supabasePublicConfig(),
  supabaseUrl: () =>
    supabasePublicConfig()?.url ?? required("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () =>
    supabasePublicConfig()?.anonKey ??
    required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
  /** Secret key (`sb_secret_...`) or legacy service-role JWT. Bypasses RLS. */
  supabaseServiceRoleKey: () =>
    optional("SUPABASE_SECRET_KEY") ?? required("SUPABASE_SERVICE_ROLE_KEY"),

  googleApiKey: () => required("GOOGLE_GENERATIVE_AI_API_KEY"),
  chatModel: () => optional("SIDEKICK_CHAT_MODEL") ?? "gemini-3.5-flash",
  embeddingModel: () =>
    optional("SIDEKICK_EMBEDDING_MODEL") ?? "gemini-embedding-001",

  /** Must stay in sync with the vector(768) columns in the migrations. */
  embeddingDimensions: () => intFromEnv("SIDEKICK_EMBEDDING_DIMENSIONS", 768),

  siteUrl: () =>
    optional("NEXT_PUBLIC_SITE_URL") ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000"),

  cronSecret: () => optional("CRON_SECRET"),
  notifyWebhookUrl: () => optional("SIDEKICK_NOTIFY_WEBHOOK_URL"),

  // Google Calendar MCP server (HTTP/SSE transport). Optional: without it,
  // authenticated users fall back to the Calendar REST API and guests always
  // use the in-memory mock.
  calendarMcpUrl: () => optional("GOOGLE_CALENDAR_MCP_URL"),
  calendarMcpTransport: () =>
    (optional("GOOGLE_CALENDAR_MCP_TRANSPORT") ?? "http") as "http" | "sse",
  calendarMcpToken: () => optional("GOOGLE_CALENDAR_MCP_TOKEN"),
  calendarMcpCreateTool: () =>
    optional("GOOGLE_CALENDAR_MCP_CREATE_TOOL") ?? "create_event",
  calendarMcpListTool: () =>
    optional("GOOGLE_CALENDAR_MCP_LIST_TOOL") ?? "list_events",

  googleOAuthClientId: () => optional("GOOGLE_OAUTH_CLIENT_ID"),
  googleOAuthClientSecret: () => optional("GOOGLE_OAUTH_CLIENT_SECRET"),

  // Service-account calendar access. Works once the target calendar has been
  // shared with the service account's address.
  serviceAccountJson: () => optional("GOOGLE_SERVICE_ACCOUNT_JSON"),
  serviceAccountEmail: () => optional("GOOGLE_SERVICE_ACCOUNT_EMAIL"),
  serviceAccountPrivateKey: () => optional("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY"),

  /** Calendar the service account acts on, e.g. "you@gmail.com". */
  calendarId: () => optional("GOOGLE_CALENDAR_ID"),

  /**
   * Single-user mode: give the service-account calendar to anonymous sessions
   * too, so a personal deployment works without setting up auth.
   *
   * Off unless explicitly enabled, because on a public URL it would hand every
   * visitor the owner's calendar.
   */
  soloOwner: () => optional("SIDEKICK_SOLO_OWNER") === "true",

  /**
   * Whose calendar it is. Only this signed-in user gets the service-account
   * calendar; anyone else falls back to their own OAuth grant or the mock.
   * Defaults to GOOGLE_CALENDAR_ID, since a personal calendar's id is its
   * owner's address.
   */
  calendarOwnerEmail: () =>
    optional("SIDEKICK_OWNER_EMAIL") ?? optional("GOOGLE_CALENDAR_ID"),

  // Guest budget. Protects the shared Gemini key from anonymous traffic.
  guestRequestsPerHour: () => intFromEnv("GUEST_REQUESTS_PER_HOUR", 20),
  guestRequestsPerMinute: () => intFromEnv("GUEST_REQUESTS_PER_MINUTE", 5),

  isProduction: () => process.env.NODE_ENV === "production",
} as const;

export const DEFAULT_TIME_ZONE = "UTC";
