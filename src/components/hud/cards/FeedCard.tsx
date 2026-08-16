import type { ReactNode } from "react";

export function FeedCard({ children }: { children: ReactNode }) {
  return (
    <article className="feed-enter rounded-lg border border-border bg-surface px-4 py-3.5 transition-[border-color] duration-[180ms] ease-hud hover:border-border-hover">
      {children}
    </article>
  );
}

export function CardHeader({
  label,
  badge,
}: {
  label: string;
  badge: ReactNode;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <p className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted uppercase">
        {label}
      </p>
      {badge}
    </div>
  );
}
