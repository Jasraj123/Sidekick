"use client";

import { FeedCard } from "@/components/hud/cards/FeedCard";
import type { TaskFeedEvent } from "@/lib/feed/types";
import { formatForHuman } from "@/lib/time";

export function TaskCard({
  event,
  onToggle,
}: {
  event: TaskFeedEvent;
  onToggle: () => void;
}) {
  return (
    <FeedCard>
      <div className="flex items-start gap-3">
        <button
          type="button"
          role="checkbox"
          aria-checked={event.completed}
          aria-label={
            event.completed ? `Mark “${event.topic}” incomplete` : `Complete “${event.topic}”`
          }
          onClick={onToggle}
          className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-[background-color,border-color] duration-[180ms] ease-hud ${
            event.completed
              ? "border-accent bg-accent text-on-accent"
              : "border-border-hover bg-surface hover:border-accent"
          }`}
        >
          {event.completed ? (
            <svg
              viewBox="0 0 12 12"
              className="size-2.5"
              fill="none"
              aria-hidden
            >
              <path
                d="M2.5 6.2 5 8.5 9.5 3.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : null}
        </button>
        <div className="min-w-0 flex-1">
          <p
            className={`text-[15px] leading-snug font-medium tracking-tight ${
              event.completed ? "text-muted line-through" : "text-foreground"
            }`}
          >
            {event.topic}
          </p>
          <p className="mt-1 font-mono text-[12px] tracking-tight text-muted">
            {event.person ? `${event.person} · ` : null}
            {formatForHuman(event.scheduledFor, event.timeZone)}
          </p>
        </div>
      </div>
    </FeedCard>
  );
}
