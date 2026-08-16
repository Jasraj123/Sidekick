import type { TextFeedEvent } from "@/lib/feed/types";

export function ResponseSnippet({ event }: { event: TextFeedEvent }) {
  return (
    <p className="feed-enter px-1 py-1 text-[15px] leading-relaxed tracking-tight text-foreground">
      {event.body}
    </p>
  );
}
