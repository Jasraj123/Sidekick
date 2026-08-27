import { CalendarCard } from "@/components/hud/cards/CalendarCard";
import { ResponseSnippet } from "@/components/hud/cards/ResponseSnippet";
import { ScheduleCard } from "@/components/hud/cards/ScheduleCard";
import { TaskCard } from "@/components/hud/cards/TaskCard";
import { VectorMemoryCard } from "@/components/hud/cards/VectorMemoryCard";
import { EmptyState } from "@/components/hud/EmptyState";
import type { FeedEvent } from "@/lib/feed/types";

export function CommandFeed({
  events,
  pending,
  error,
  firstName,
  onToggleTask,
}: {
  events: FeedEvent[];
  pending?: boolean;
  error?: string | null;
  firstName?: string | null;
  onToggleTask: (id: string) => void;
}) {
  if (events.length === 0 && !pending && !error) {
    return <EmptyState firstName={firstName} />;
  }

  return (
    <ol className="flex flex-col gap-2.5" aria-live="polite" aria-relevant="additions">
      {events.map((event) => (
        <li key={event.id}>
          <FeedItem event={event} onToggleTask={onToggleTask} />
        </li>
      ))}
      {pending ? (
        <li className="feed-enter px-1 py-1 font-mono text-[12px] tracking-tight text-muted">
          Working…
        </li>
      ) : null}
      {error ? (
        <li className="feed-enter px-1 py-1 text-[13px] leading-relaxed text-accent">
          {error}
        </li>
      ) : null}
    </ol>
  );
}

function FeedItem({
  event,
  onToggleTask,
}: {
  event: FeedEvent;
  onToggleTask: (id: string) => void;
}) {
  switch (event.type) {
    case "calendar":
      return <CalendarCard event={event} />;
    case "schedule":
      return <ScheduleCard event={event} />;
    case "vector":
      return <VectorMemoryCard event={event} />;
    case "task":
      return <TaskCard event={event} onToggle={() => onToggleTask(event.id)} />;
    case "text":
      return <ResponseSnippet event={event} />;
    case "user":
      return (
        <div className="flex justify-end">
          <p className="feed-enter max-w-[80%] rounded-lg rounded-br-sm border border-border bg-surface px-3.5 py-2 text-[13px] leading-relaxed text-foreground">
            {event.body}
          </p>
        </div>
      );
  }
}
