export type CalendarSync = "mcp" | "mock";

export type CalendarFeedEvent = {
  id: string;
  type: "calendar";
  title: string;
  location?: string;
  attendees?: string[];
  startIso: string;
  endIso: string;
  timeZone: string;
  sync: CalendarSync;
};

export type VectorFeedEvent = {
  id: string;
  type: "vector";
  fileName: string;
  chunkCount: number;
  tags: string[];
  snippets: string[];
  heading?: string;
};

export type TaskFeedEvent = {
  id: string;
  type: "task";
  topic: string;
  person: string | null;
  scheduledFor: string;
  timeZone: string;
  completed: boolean;
};

export type TextFeedEvent = {
  id: string;
  type: "text";
  body: string;
};

export type UserFeedEvent = {
  id: string;
  type: "user";
  body: string;
};

/**
 * The result of reading the calendar, as one card rather than one per event.
 * A nine-meeting day rendered as nine "event created" cards is both wrong and
 * unreadable; an agenda is what the user actually asked for.
 */
export type ScheduleFeedEvent = {
  id: string;
  type: "schedule";
  /** Human label for the window queried, e.g. "Mon, Aug 17". */
  rangeLabel: string | null;
  items: {
    id: string;
    title: string;
    startIso: string;
    endIso: string;
  }[];
  timeZone: string;
  sync: CalendarSync;
};

export type FeedEvent =
  | CalendarFeedEvent
  | VectorFeedEvent
  | TaskFeedEvent
  | TextFeedEvent
  | UserFeedEvent
  | ScheduleFeedEvent;

export type ConnectionStatus = "connected" | "listening" | "offline";
