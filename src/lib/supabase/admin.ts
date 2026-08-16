import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";

let cached: SupabaseClient | null = null;

/**
 * Service-role client. Bypasses RLS, so it is only used for work that has no
 * authenticated user to act as:
 *
 *   - guest sandbox reads/writes, always filtered by `guest_id`
 *   - the cron poller scanning due reminders across all users
 *   - reading/writing Google OAuth tokens in `user_integrations`
 *
 * Must never be imported into client code.
 */
export function supabaseAdmin(): SupabaseClient {
  if (cached) return cached;

  cached = createClient(env.supabaseUrl(), env.supabaseServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return cached;
}
