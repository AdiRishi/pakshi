import type { Access } from "@pakshi/access-service";
import type { AccessProblem } from "@repo/payments-contract/site";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

export const supportReference = /^pk_[a-f0-9]{16}$/u;
const lifetime = 24 * 60 * 60 * 1000;

export const initializeReports = (db: D1Database) =>
  Effect.promise(() =>
    db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS access_reports (
        reference TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        resource TEXT NOT NULL,
        checkout_id TEXT,
        granted INTEGER NOT NULL CHECK (granted IN (0, 1)),
        expires_at INTEGER NOT NULL
      ) STRICT`),
      db.prepare("CREATE INDEX IF NOT EXISTS access_expiry ON access_reports(expires_at)"),
    ]),
  );

export const reportAccess = Effect.fnUntraced(function* (
  db: D1Database,
  access: Pick<Access, "has">,
  userId: string,
  { resource, checkoutId }: AccessProblem,
) {
  const granted = yield* access.has(userId, resource);
  const reference = "pk_" + crypto.getRandomValues(new Uint8Array(8)).toHex();
  const expiresAt = (yield* Clock.currentTimeMillis) + lifetime;
  yield* Effect.promise(() =>
    db
      .prepare(`INSERT INTO access_reports
          (reference, user_id, resource, checkout_id, granted, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(
        reference,
        userId,
        resource,
        checkoutId?.toLowerCase() ?? null,
        Number(granted),
        expiresAt,
      )
      .run(),
  );
  return { status: "reported", reference, expiresAt } as const;
});

export const expireReports = Effect.fnUntraced(function* (db: D1Database) {
  const now = yield* Clock.currentTimeMillis;
  yield* Effect.promise(() =>
    db.prepare("DELETE FROM access_reports WHERE expires_at <= ?").bind(now).run(),
  );
});
