"use client";

import Link from "next/link";
import { useState } from "react";

import { GOOGLE_CALENDAR_SCOPES } from "@/lib/calendar/scopes";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type Status = { kind: "idle" | "sending" | "sent" | "error"; message?: string };

export function LoginForm({ initialError }: { initialError?: string }) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>(
    initialError ? { kind: "error", message: initialError } : { kind: "idle" },
  );

  const redirectTo = () =>
    typeof window === "undefined" ? undefined : `${window.location.origin}/auth/callback`;

  async function signInWithGoogle() {
    setStatus({ kind: "sending" });
    const supabase = createSupabaseBrowserClient();

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: redirectTo(),
        scopes: GOOGLE_CALENDAR_SCOPES,
        queryParams: { access_type: "offline", prompt: "consent" },
      },
    });

    if (error) setStatus({ kind: "error", message: error.message });
  }

  async function sendMagicLink(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim()) return;

    setStatus({ kind: "sending" });
    const supabase = createSupabaseBrowserClient();

    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: redirectTo() },
    });

    setStatus(
      error
        ? { kind: "error", message: error.message }
        : { kind: "sent", message: `Link sent to ${email.trim()}. Check your inbox.` },
    );
  }

  const busy = status.kind === "sending";

  return (
    <div className="w-full max-w-sm space-y-6">
      <div className="space-y-2">
        <p className="font-mono text-[11px] font-medium tracking-[0.22em] text-muted uppercase">
          Sidekick
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Sign in
        </h1>
        <p className="text-[14px] leading-relaxed text-muted">
          Private memory, reminders, and a real Google Calendar when you connect
          Google.
        </p>
      </div>

      <button
        type="button"
        onClick={() => void signInWithGoogle()}
        disabled={busy}
        className="flex w-full items-center justify-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-[14px] font-medium text-foreground transition-[border-color] duration-[180ms] ease-hud hover:border-border-hover disabled:opacity-60"
      >
        <svg viewBox="0 0 18 18" aria-hidden className="size-4">
          <path
            fill="#4285F4"
            d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62Z"
          />
          <path
            fill="#34A853"
            d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.98v2.34A9 9 0 0 0 9 18Z"
          />
          <path
            fill="#FBBC05"
            d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.94H.98a9 9 0 0 0 0 8.12l2.99-2.34Z"
          />
          <path
            fill="#EA4335"
            d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.58-2.58A9 9 0 0 0 .98 4.94l2.99 2.34C4.68 5.16 6.66 3.58 9 3.58Z"
          />
        </svg>
        Continue with Google
      </button>

      <p className="text-center font-mono text-[11px] tracking-tight text-muted">
        Google sign-in also grants calendar access.
      </p>

      <div className="flex items-center gap-3 font-mono text-[11px] tracking-tight text-muted">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>

      <form onSubmit={sendMagicLink} className="space-y-3">
        <input
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          className="w-full rounded-lg border border-border bg-surface px-4 py-3 text-[14px] text-foreground outline-none placeholder:text-muted transition-[border-color] duration-[180ms] ease-hud focus:border-border-hover"
        />
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-accent px-4 py-3 text-[14px] font-medium text-on-accent transition-opacity duration-[180ms] ease-hud hover:opacity-90 disabled:opacity-60"
        >
          {busy ? "Sending…" : "Email me a magic link"}
        </button>
        <p className="font-mono text-[11px] leading-relaxed tracking-tight text-muted">
          Email sign-in keeps memory and reminders private. Connect Google later
          for calendar sync.
        </p>
      </form>

      {status.message ? (
        <p
          className={`text-[13px] ${
            status.kind === "error" ? "text-accent" : "text-forest"
          }`}
        >
          {status.message}
        </p>
      ) : null}

      <Link
        href="/"
        className="block text-center font-mono text-[11px] tracking-tight text-muted transition-colors duration-[180ms] ease-hud hover:text-foreground"
      >
        Stay in the guest sandbox
      </Link>
    </div>
  );
}
