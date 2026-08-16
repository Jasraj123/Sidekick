import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";

import { env } from "@/lib/env";

/**
 * Request-scoped client that carries the user's cookies, so every query runs as
 * `authenticated` and RLS resolves `auth.uid()` to the real user.
 *
 * Never cache or share this across requests.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot mutate cookies. The middleware refreshes
          // the session instead, so this is safe to swallow.
        }
      },
    },
  });
}
