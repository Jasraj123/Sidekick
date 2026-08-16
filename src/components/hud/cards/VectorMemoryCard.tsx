"use client";

import { useId, useState } from "react";

import { CardHeader, FeedCard } from "@/components/hud/cards/FeedCard";
import { StatusBadge } from "@/components/hud/cards/StatusBadge";
import type { VectorFeedEvent } from "@/lib/feed/types";

export function VectorMemoryCard({ event }: { event: VectorFeedEvent }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <FeedCard>
      <CardHeader
        label={event.heading ?? "Memory ingested"}
        badge={<StatusBadge tone="forest">pgvector</StatusBadge>}
      />
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-baseline justify-between gap-3 text-left"
      >
        <span className="min-w-0 truncate text-[15px] leading-snug font-medium tracking-tight text-foreground">
          {event.fileName}
          <span className="font-sans font-normal text-muted">
            {" "}
            · {event.chunkCount} chunks indexed
          </span>
        </span>
        <span className="shrink-0 font-mono text-[10px] tracking-[0.12em] text-muted uppercase">
          {open ? "Hide" : "Expand"}
        </span>
      </button>
      {event.tags.length > 0 ? (
        <p className="mt-1.5 font-mono text-[11px] text-muted">
          {event.tags.map((tag) => `#${tag}`).join("  ")}
        </p>
      ) : null}
      <div
        id={panelId}
        className="grid transition-[grid-template-rows] duration-[180ms] ease-hud"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        <div className="overflow-hidden">
          <ul className="mt-3 space-y-2 border-t border-border pt-3">
            {event.snippets.map((snippet, index) => (
              <li
                key={`${event.id}-${index}`}
                className="text-[13px] leading-relaxed text-muted"
              >
                {snippet}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </FeedCard>
  );
}
