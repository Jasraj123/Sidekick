import Link from "next/link";

import type { ConnectionStatus } from "@/lib/feed/types";

const statusCopy: Record<ConnectionStatus, string> = {
  connected: "Connected",
  listening: "Listening",
  offline: "Offline",
};

export function TopBar({
  status,
  sessionMode,
  email,
}: {
  status: ConnectionStatus;
  sessionMode: "guest" | "user";
  email: string | null;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <p className="text-[13px] font-medium tracking-tight text-foreground">
          Sidekick
        </p>
        <span className="hidden text-border-hover sm:inline" aria-hidden>
          ·
        </span>
        <p className="hidden items-center gap-1.5 sm:flex">
          <span
            className={`size-1.5 rounded-full ${
              status === "offline" ? "bg-muted" : "bg-accent"
            }`}
            aria-hidden
          />
          <span className="font-mono text-[11px] tracking-tight text-muted">
            {statusCopy[status]}
          </span>
        </p>
      </div>
      {sessionMode === "user" ? (
        <div className="flex min-w-0 items-center gap-3">
          {email ? (
            <p className="hidden max-w-[12rem] truncate font-mono text-[11px] tracking-tight text-muted sm:block">
              {email}
            </p>
          ) : null}
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="text-[13px] tracking-tight text-muted transition-colors duration-[180ms] ease-hud hover:text-foreground"
            >
              Sign out
            </button>
          </form>
        </div>
      ) : (
        <Link
          href="/login"
          className="text-[13px] tracking-tight text-muted transition-colors duration-[180ms] ease-hud hover:text-foreground"
        >
          Sign in
        </Link>
      )}
    </header>
  );
}
