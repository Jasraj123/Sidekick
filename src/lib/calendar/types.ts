export interface CalendarEventInput {
  title: string;
  description?: string;
  /** Absolute instants, already resolved from relative language. */
  startIso: string;
  endIso: string;
  timeZone: string;
  location?: string;
  attendees?: string[];
}

export interface CalendarEvent {
  id: string;
  title: string;
  startIso: string;
  endIso: string;
  htmlLink?: string;
}

export type CalendarKind = "mcp" | "google-rest" | "mock";

export interface CalendarAdapter {
  readonly kind: CalendarKind;
  /** Phrase the model can use when telling the user where the event landed. */
  readonly label: string;
  createEvent(input: CalendarEventInput): Promise<CalendarEvent>;
  listEvents(range: {
    fromIso: string;
    toIso: string;
    limit?: number;
  }): Promise<CalendarEvent[]>;
  /** Releases transport resources (MCP sockets). Safe to call more than once. */
  close(): Promise<void>;
}

export class CalendarUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarUnavailableError";
  }
}
