const cooldownSeconds = 60;

// A fixed set of counters bounds storage even when every email is new.
// The secret keeps callers from choosing another account's counter.
async function counter(secret: string, email: string) {
  const key = new TextEncoder().encode(`${secret}\0${email.toLowerCase()}`);
  return new DataView(await crypto.subtle.digest("SHA-256", key)).getUint16(0);
}

export async function clearAttempts(db: D1Database, secret: string, email: string) {
  await db
    .prepare("DELETE FROM staff_attempt WHERE bucket = ?")
    .bind(await counter(secret, email))
    .run();
}

export async function checkPassword<T>(
  db: D1Database,
  secret: string,
  email: string,
  authenticate: () => Promise<T | null>,
) {
  const bucket = await counter(secret, email);
  const now = Date.now();
  const expires = now + cooldownSeconds * 1000;
  const reserved = await db
    .prepare(`INSERT INTO staff_attempt (bucket, attempts, expires_at)
      VALUES (?, 1, ?)
      ON CONFLICT(bucket) DO UPDATE SET
        attempts = CASE WHEN expires_at <= ? THEN 1 ELSE attempts + 1 END,
        expires_at = excluded.expires_at
      WHERE attempts < 5 OR expires_at <= ?`)
    .bind(bucket, expires, now, now)
    .run();
  if (!reserved.meta.changes) {
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": String(cooldownSeconds) },
    });
  }
  const login = await authenticate();
  if (!login) return new Response(null, { status: 401 });
  await db
    .prepare("DELETE FROM staff_attempt WHERE bucket = ? AND expires_at = ?")
    .bind(bucket, expires)
    .run();
  return login;
}
