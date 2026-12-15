import type { RequestHandler } from "express";

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
let lastSweep = 0;

export function userRateLimit(
  scope: string,
  limit: number,
  windowMs: number,
): RequestHandler {
  return (req, res, next) => {
    const user = res.locals.ucanUser as { clerkId?: string } | undefined;
    const key = `${scope}:${user?.clerkId ?? req.ip}`;
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    if (bucket.count >= limit) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      res.status(429).json({ error: "Rate limit exceeded. Please try again later." });
      return;
    }
    bucket.count += 1;
    if (now - lastSweep > 60_000) {
      for (const [bucketKey, value] of buckets) {
        if (value.resetAt <= now) buckets.delete(bucketKey);
      }
      lastSweep = now;
    }
    next();
  };
}
