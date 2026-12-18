import { createRateLimiter } from "./create-rate-limiter";

describe("createRateLimiter", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("spaces call starts by the interval, however many are queued at once", async () => {
    const limit = createRateLimiter(30); // one every 2s
    const starts: number[] = [];
    const t0 = Date.now();
    const calls = [1, 2, 3].map(() => limit(() => Promise.resolve(starts.push(Date.now() - t0))));

    await jest.advanceTimersByTimeAsync(4000);
    await Promise.all(calls);

    expect(starts).toEqual([0, 2000, 4000]);
  });

  it("does not delay a call after a quiet period", async () => {
    const limit = createRateLimiter(30);

    await limit(() => Promise.resolve());
    await jest.advanceTimersByTimeAsync(10_000);

    const before = Date.now();
    let startedAt = 0;

    await limit(() => {
      startedAt = Date.now();

      return Promise.resolve();
    });

    expect(startedAt).toBe(before);
  });
});
