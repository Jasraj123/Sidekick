import { env } from "@/lib/env";

type Bucket = { timestamps: number[] };

const buckets = new Map<string, Bucket>();
const MAX_TRACKED_KEYS = 5_000;

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the caller may retry. Only meaningful when blocked. */
  retryAfterSeconds: number;
  reason?: "per-minute" | "per-hour";
  remainingThisHour: number;
}

function prune(bucket: Bucket, now: number, windowMs: number) {
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
}

/**
 * Sliding-window limiter for anonymous traffic.
 *
 * Deliberately in-memory: it costs nothing and needs no extra service. The
 * tradeoff is that each serverless instance keeps its own counters, so the
 * effective ceiling is `limit × warm instances`. Swap the body for Upstash
 * Redis (or Vercel KV) if you need an exact global budget.
 */
export function checkGuestRateLimit(key: string): RateLimitResult {
  const now = Date.now();
  const hourMs = 60 * 60 * 1000;
  const minuteMs = 60 * 1000;

  const perHour = env.guestRequestsPerHour();
  const perMinute = env.guestRequestsPerMinute();

  if (buckets.size > MAX_TRACKED_KEYS) buckets.clear();

  const bucket = buckets.get(key) ?? { timestamps: [] };
  prune(bucket, now, hourMs);
  buckets.set(key, bucket);

  const inLastMinute = bucket.timestamps.filter((t) => now - t < minuteMs);

  if (inLastMinute.length >= perMinute) {
    const oldest = Math.min(...inLastMinute);
    return {
      allowed: false,
      reason: "per-minute",
      retryAfterSeconds: Math.max(1, Math.ceil((minuteMs - (now - oldest)) / 1000)),
      remainingThisHour: Math.max(0, perHour - bucket.timestamps.length),
    };
  }

  if (bucket.timestamps.length >= perHour) {
    const oldest = Math.min(...bucket.timestamps);
    return {
      allowed: false,
      reason: "per-hour",
      retryAfterSeconds: Math.max(1, Math.ceil((hourMs - (now - oldest)) / 1000)),
      remainingThisHour: 0,
    };
  }

  bucket.timestamps.push(now);

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remainingThisHour: Math.max(0, perHour - bucket.timestamps.length),
  };
}
