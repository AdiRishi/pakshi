import type { D1Database } from "@cloudflare/workers-types";

interface Limit {
  /** Seconds. */
  readonly window: number;
  readonly max: number;
}

/** Counts requests in D1, so every location and Runtime instance shares one exact limit. */
export async function consume(db: D1Database, key: string, { window, max }: Limit) {
  const now = Date.now();
  const [, reserved, current] = await db.batch<{ expires: number }>([
    db.prepare("DELETE FROM auth_private_rate_limit WHERE expires <= ?").bind(now),
    db
      .prepare(`INSERT INTO auth_private_rate_limit VALUES (?1, 1, ?2)
        ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE count < ?3`)
      .bind(key, now + window * 1000, max),
    db.prepare("SELECT expires FROM auth_private_rate_limit WHERE key = ?").bind(key),
  ]);
  const expires = current?.results[0]?.expires ?? now;
  return {
    allowed: reserved?.meta.changes === 1,
    retryAfter: Math.ceil((expires - now) / 1000),
  };
}
