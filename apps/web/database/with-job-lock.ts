import { randomUUID } from "node:crypto";
import { initORM } from "./db";

/**
 * Runs `fn` while holding a named, expiring database lock.
 * Returns `{ acquired: false }` when another live holder owns the lock.
 * The lock expires after `ttlSeconds`, so a killed invocation cannot wedge the job.
 */
export async function withJobLock<T>(
  name: string,
  ttlSeconds: number,
  fn: () => Promise<T>,
): Promise<{ acquired: false } | { acquired: true; result: T }> {
  const em = (await initORM()).em.fork();
  const token = randomUUID();

  const rows = await em.execute<{ token: string }[]>(
    `insert into job_lock (name, token, expires_at) values (?, ?, now() + make_interval(secs => ?)) on conflict (name) do update set token = excluded.token, expires_at = excluded.expires_at where job_lock.expires_at < now() returning token`,
    [name, token, ttlSeconds],
  );

  if (rows.length === 0) {
    return { acquired: false };
  }

  try {
    return { acquired: true, result: await fn() };
  } finally {
    await em.execute(`delete from job_lock where name = ? and token = ?`, [name, token]);
  }
}
