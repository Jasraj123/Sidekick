import type { ConnectionStatus } from "@/lib/feed/types";

const statusCopy: Record<ConnectionStatus, string> = {
  connected: "Connected",
  listening: "Listening",
  offline: "Offline",
};

export function TopBar({ status }: { status: ConnectionStatus }) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border px-4 sm:px-6">
      <p className="text-[13px] font-medium tracking-tight text-foreground">
        Sidekick
      </p>
      <p className="flex items-center gap-1.5">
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
    </header>
  );
}
