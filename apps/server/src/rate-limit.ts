/**
 * A small fixed-window rate limiter, in memory. Enough for one always-on server (CLAUDE.md:
 * one web service); with several instances each would count separately.
 */
export function createRateLimiter({ limit, windowMs }: { limit: number; windowMs: number }) {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    /** Counts a request for `key`; false once it's over the limit for the current window. */
    allow(key: string, now = Date.now()): boolean {
      // Forget finished windows now and then, so the map can't grow without bound.
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (now - w.start >= windowMs) windows.delete(k);
      }
      const w = windows.get(key);
      if (!w || now - w.start >= windowMs) {
        windows.set(key, { start: now, count: 1 });
        return true;
      }
      w.count++;
      return w.count <= limit;
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;
