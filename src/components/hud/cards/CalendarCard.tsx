import { CardHeader, FeedCard } from "@/components/hud/cards/FeedCard";
import { StatusBadge } from "@/components/hud/cards/StatusBadge";
import type { CalendarFeedEvent } from "@/lib/feed/types";
import { formatEventRange } from "@/lib/time";

export function CalendarCard({ event }: { event: CalendarFeedEvent }) {
  const meta = [
    event.location,
    event.attendees?.length ? event.attendees.join(", ") : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <FeedCard>
      <CardHeader
        label="Calendar event created"
        badge={
          <StatusBadge tone={event.sync === "mcp" ? "accent" : "muted"}>
            {/* "mcp" means a live calendar, which may be reached over MCP or
                the REST adapter, so the badge stays transport-agnostic. */}
            {event.sync === "mcp" ? "Synced" : "Mock Preview"}
          </StatusBadge>
        }
      />
      <h2 className="text-[15px] leading-snug font-medium tracking-tight text-foreground">
        {event.title}
      </h2>
      {meta ? (
        <p className="mt-1 text-[13px] text-muted">{meta}</p>
      ) : null}
      <p className="mt-2 font-mono text-[12px] tracking-tight text-muted">
        {formatEventRange(event.startIso, event.endIso, event.timeZone)}
      </p>
    </FeedCard>
  );
}
