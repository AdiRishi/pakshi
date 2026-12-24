interface Limit {
  readonly attempts: number;
  /** How long after the last attempt the count starts again. */
  readonly seconds: number;
}

const passwords: Limit = { attempts: 5, seconds: 60 };
const links: Limit = { attempts: 3, seconds: 30 * 60 };

// A fixed set of counters bounds storage even when every email is new.
// The secret keeps callers from choosing another account's counter.
async function counter(secret: string, email: string) {
  const key = new TextEncoder().encode(`${secret}\0${email.toLowerCase()}`);
  return new DataView(await crypto.subtle.digest("SHA-256", key)).getUint16(0);
}

/** Counts one attempt. Gives the answer that refuses it, or when this count ends. */
async function spend(db: D1Database, bucket: number, { attempts, seconds }: Limit) {
  const now = Date.now();
  const expires = now + seconds * 1000;
  const reserved = await db
    .prepare(`INSERT INTO staff_attempt (bucket, attempts, expires_at)
      VALUES (?1, 1, ?2)
      ON CONFLICT(bucket) DO UPDATE SET
        attempts = CASE WHEN expires_at <= ?3 THEN 1 ELSE attempts + 1 END,
        expires_at = excluded.expires_at
      WHERE attempts < ?4 OR expires_at <= ?3`)
    .bind(bucket, expires, now, attempts)
    .run();
  if (reserved.meta.changes) return expires;
  return new Response(null, { status: 429, headers: { "Retry-After": String(seconds) } });
}

export async function clearAttempts(db: D1Database, secret: string, email: string) {
  await db
    .prepare("DELETE FROM staff_attempt WHERE bucket = ?")
    .bind(await counter(secret, email))
    .run();
}

/** Counts a request for a reset link, whether or not the address has an account. */
export async function limitLinks(db: D1Database, secret: string, email: string) {
  const spent = await spend(db, await counter(secret, "link " + email), links);
  return spent instanceof Response ? spent : null;
}

export async function checkPassword<T>(
  db: D1Database,
  secret: string,
  email: string,
  authenticate: () => Promise<T | null>,
) {
  const bucket = await counter(secret, email);
  const expires = await spend(db, bucket, passwords);
  if (expires instanceof Response) return expires;
  const login = await authenticate();
  if (!login) return new Response(null, { status: 401 });
  await db
    .prepare("DELETE FROM staff_attempt WHERE bucket = ? AND expires_at = ?")
    .bind(bucket, expires)
    .run();
  return login;
}
