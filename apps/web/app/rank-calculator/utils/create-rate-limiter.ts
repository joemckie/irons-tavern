/**
 * Spaces out calls so that no more than `requestsPerMinute` start in any minute,
 * however many callers are waiting at once.
 */
export function createRateLimiter(requestsPerMinute: number) {
  const intervalMs = 60_000 / requestsPerMinute;
  let nextStart = 0;

  return async function limit<T>(fn: () => Promise<T>): Promise<T> {
    const start = Math.max(Date.now(), nextStart);

    nextStart = start + intervalMs;

    const delayMs = start - Date.now();

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    return fn();
  };
}
