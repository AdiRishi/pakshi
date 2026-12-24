import type { D1Database } from "@cloudflare/workers-types";

interface Limit {
  /** Seconds. */
  readonly window: number;
  readonly max: number;
}

export function initializeLimits(db: D1Database) {
  return db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS site_rate_limit (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
    ) STRICT`),
    db.prepare("CREATE INDEX IF NOT EXISTS site_rate_limit_expiry ON site_rate_limit(expires)"),
  ]);
}

/** Counts requests in D1, so every location and Runtime instance shares one exact limit. */
export async function consume(db: D1Database, key: string, { window, max }: Limit) {
  const now = Date.now();
  const [, reserved, current] = await db.batch<{ expires: number }>([
    db.prepare("DELETE FROM site_rate_limit WHERE expires <= ?").bind(now),
    db
      .prepare(`INSERT INTO site_rate_limit VALUES (?1, 1, ?2)
        ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE count < ?3`)
      .bind(key, now + window * 1000, max),
    db.prepare("SELECT expires FROM site_rate_limit WHERE key = ?").bind(key),
  ]);
  const expires = current?.results[0]?.expires ?? now;
  return {
    allowed: reserved?.meta.changes === 1,
    retryAfter: Math.ceil((expires - now) / 1000),
  };
}
