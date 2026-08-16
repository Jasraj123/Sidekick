"use client";

import { useState } from "react";
import { parseISO } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";

import { CardHeader, FeedCard } from "@/components/hud/cards/FeedCard";
import { StatusBadge } from "@/components/hud/cards/StatusBadge";
import type { ScheduleFeedEvent } from "@/lib/feed/types";

/** Beyond this a day reads as a wall of text, so the rest collapse. */
const VISIBLE_LIMIT = 5;

export function ScheduleCard({ event }: { event: ScheduleFeedEvent }) {
  const [expanded, setExpanded] = useState(false);

  const hidden = Math.max(event.items.length - VISIBLE_LIMIT, 0);
  const visible = expanded ? event.items : event.items.slice(0, VISIBLE_LIMIT);

  return (
    <FeedCard>
      <CardHeader
        label={
          event.rangeLabel ? `Schedule · ${event.rangeLabel}` : "Schedule"
        }
        badge={
          <StatusBadge tone={event.sync === "mcp" ? "accent" : "muted"}>
            {event.items.length === 1 ? "1 event" : `${event.items.length} events`}
          </StatusBadge>
        }
      />
      <ol className="flex flex-col">
        {visible.map((item) => (
          <li
            key={item.id}
            className="flex items-baseline gap-3 border-b border-border/50 py-1.5 last:border-b-0"
          >
            <span className="w-[104px] shrink-0 font-mono text-[12px] tracking-tight text-muted">
              {timeRange(item.startIso, item.endIso, event.timeZone)}
            </span>
            <span className="min-w-0 flex-1 text-[13px] leading-snug tracking-tight text-foreground">
              {item.title}
            </span>
          </li>
        ))}
      </ol>
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-2 font-mono text-[11px] tracking-tight text-muted transition-colors duration-[180ms] ease-hud hover:text-foreground"
        >
          {expanded ? "Show less" : `+${hidden} more`}
        </button>
      ) : null}
    </FeedCard>
  );
}

function timeRange(startIso: string, endIso: string, timeZone: string): string {
  try {
    const start = formatInTimeZone(parseISO(startIso), timeZone, "HH:mm");
    const end = formatInTimeZone(parseISO(endIso), timeZone, "HH:mm");
    return `${start} – ${end}`;
  } catch {
    return "—";
  }
}
