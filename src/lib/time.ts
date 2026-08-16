import { addMinutes, isValid, parseISO } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { DEFAULT_TIME_ZONE } from "@/lib/env";

const OFFSET_PATTERN = /(?:Z|[+-]\d{2}:?\d{2})$/i;

export function isValidTimeZone(timeZone: string | undefined | null): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(timeZone: string | undefined | null): string {
  return isValidTimeZone(timeZone) ? (timeZone as string) : DEFAULT_TIME_ZONE;
}

/**
 * Turn a model-supplied timestamp into a real instant.
 *
 * The model is instructed to emit ISO-8601, but it often omits the offset
 * ("2026-08-18T19:00:00"). A bare timestamp is wall-clock time in the user's
 * zone — treating it as UTC is how "7 PM" silently becomes the wrong hour, so
 * anything without an explicit offset is interpreted in `timeZone`.
 */
export function resolveTimestamp(
  value: string,
  timeZone: string,
): { date: Date; iso: string } {
  const trimmed = value.trim();
  const date = OFFSET_PATTERN.test(trimmed)
    ? parseISO(trimmed)
    : fromZonedTime(trimmed, timeZone);

  if (!isValid(date)) {
    throw new Error(
      `Could not parse "${value}" as a timestamp. Use ISO-8601, e.g. 2026-08-18T19:00:00.`,
    );
  }

  return { date, iso: date.toISOString() };
}

/** Human-readable rendering used in confirmations, e.g. "Tue, Aug 18 at 7:00 PM IST". */
export function formatForHuman(date: Date | string, timeZone: string): string {
  const value = typeof date === "string" ? parseISO(date) : date;
  return formatInTimeZone(value, timeZone, "EEE, MMM d 'at' h:mm a zzz");
}

/** Range used on calendar cards, e.g. "Tue, Aug 18 · 7:00 PM – 7:30 PM CEST". */
export function formatEventRange(
  startIso: string,
  endIso: string,
  timeZone: string,
): string {
  const start = parseISO(startIso);
  const end = parseISO(endIso);
  const day = formatInTimeZone(start, timeZone, "EEE, MMM d");
  const endDay = formatInTimeZone(end, timeZone, "EEE, MMM d");
  const startTime = formatInTimeZone(start, timeZone, "h:mm a");
  const endTime = formatInTimeZone(end, timeZone, "h:mm a");
  const zone = formatInTimeZone(start, timeZone, "zzz");

  if (day === endDay) {
    return `${day} · ${startTime} – ${endTime} ${zone}`;
  }

  return `${day} ${startTime} – ${endDay} ${endTime} ${zone}`;
}

export function endOf(start: Date, durationMinutes: number): Date {
  return addMinutes(start, durationMinutes);
}

/**
 * The "now" block injected into the system prompt.
 *
 * Without this the model has no anchor for "tomorrow" or "next Tuesday" and
 * will guess, usually landing on its training cutoff.
 */
export function describeNow(timeZone: string, now: Date = new Date()): string {
  const local = formatInTimeZone(now, timeZone, "EEEE, MMMM d, yyyy 'at' HH:mm:ss zzz");
  const offset = formatInTimeZone(now, timeZone, "XXX");

  return [
    `Current instant (UTC, ISO-8601): ${now.toISOString()}`,
    `User's local time: ${local}`,
    `User's IANA time zone: ${timeZone} (UTC offset ${offset})`,
  ].join("\n");
}
