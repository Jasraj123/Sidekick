import { NextResponse } from "next/server";

import { saveGoogleTokens } from "@/lib/calendar/google-tokens";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * OAuth / magic-link landing point.
 *
 * Besides exchanging the code for a session, this is the *only* moment we get
 * Google's `provider_refresh_token`. If it isn't captured here, calendar writes
 * stop working the first time the access token expires.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") ?? "/";
  const oauthError = url.searchParams.get("error_description") ?? url.searchParams.get("error");

  if (oauthError) {
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(oauthError)}`, url.origin),
    );
  }

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=missing_code", url.origin));
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(error.message)}`, url.origin),
    );
  }

  const session = data.session;
  if (session?.provider_token || session?.provider_refresh_token) {
    try {
      await saveGoogleTokens({
        userId: session.user.id,
        accessToken: session.provider_token,
        refreshToken: session.provider_refresh_token,
        expiresInSeconds: session.expires_in,
      });
    } catch (tokenError) {
      // A failed token save shouldn't block sign-in; the user just won't have
      // calendar sync until they reconnect.
      console.error("[auth/callback] could not store Google tokens", tokenError);
    }
  }

  return NextResponse.redirect(new URL(next, url.origin));
}
