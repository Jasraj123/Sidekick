/**
 * Kept in its own module so the client-side login form can request these scopes
 * without pulling in `google-tokens.ts`, which imports the service-role client.
 */
export const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
].join(" ");
