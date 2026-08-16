import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/lib/env";
import { GUEST_COOKIE_MAX_AGE, GUEST_COOKIE_NAME, newGuestId } from "@/lib/session";

/**
 * Next 16's `proxy` convention (formerly `middleware`). Two jobs per request:
 *
 *  1. Refresh the Supabase session and write rotated auth cookies onto the
 *     response. Route handlers and Server Components cannot reliably do this,
 *     so skipping it causes random logouts.
 *  2. Issue a guest id to anonymous visitors, which is what scopes the demo
 *     sandbox tables.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !request.cookies.get(GUEST_COOKIE_NAME)) {
    response.cookies.set(GUEST_COOKIE_NAME, newGuestId(), {
      httpOnly: true,
      sameSite: "lax",
      secure: env.isProduction(),
      path: "/",
      maxAge: GUEST_COOKIE_MAX_AGE,
    });
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except static assets and the cron endpoint, which
    // authenticates with a bearer secret rather than cookies.
    "/((?!_next/static|_next/image|favicon.ico|api/cron|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
