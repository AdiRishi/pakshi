import type { D1Database } from "@cloudflare/workers-types";
import type {
  Access,
  MembershipGrants,
  Purchase,
  PurchaseBundle,
  PurchaseGrants,
} from "@pakshi/access-service";
import type { Customers } from "@pakshi/customer-service";
import { initializeWithConstraintChange } from "@repo/d1";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

interface AccessOptions {
  db: D1Database;
  customers: Pick<Customers, "lookup">;
}

const grants = `WITH incoming AS (
    SELECT DISTINCT ?2 AS customer_id, value AS resource FROM json_each(?3)
  ), previous AS MATERIALIZED (
    SELECT customer_id, resource FROM access_purchases WHERE checkout_id = ?1
  )`;
const compatible = `NOT EXISTS (SELECT 1 FROM previous) OR (
    NOT EXISTS (SELECT * FROM previous EXCEPT SELECT * FROM incoming) AND
    NOT EXISTS (SELECT * FROM incoming EXCEPT SELECT * FROM previous)
  )`;

export function makeAccess({ db, customers }: AccessOptions) {
  const initialize = () =>
    Effect.promise(() =>
      initializeWithConstraintChange(db, {
        table: "access_purchases",
        previousConstraint: "checkout_id TEXT PRIMARY KEY",
        nextConstraint: "checkout_id TEXT NOT NULL",
        statements: [
          `CREATE TABLE IF NOT EXISTS access_purchases (
            checkout_id TEXT NOT NULL,
            customer_id TEXT NOT NULL,
            resource TEXT NOT NULL,
            refunded_at INTEGER
          ) STRICT`,
          `CREATE UNIQUE INDEX IF NOT EXISTS access_purchase_source
            ON access_purchases(checkout_id, resource)`,
          `CREATE INDEX IF NOT EXISTS access_owned
            ON access_purchases(customer_id, resource) WHERE refunded_at IS NULL`,
          `CREATE TABLE IF NOT EXISTS access_memberships (
            checkout_id TEXT NOT NULL,
            agreement_id TEXT NOT NULL,
            customer_id TEXT NOT NULL,
            resource TEXT NOT NULL,
            starts_at INTEGER NOT NULL,
            ends_at INTEGER NOT NULL,
            revoked_at INTEGER,
            PRIMARY KEY (checkout_id, resource)
          ) STRICT`,
          `CREATE INDEX IF NOT EXISTS access_periods
            ON access_memberships(customer_id, resource, ends_at) WHERE revoked_at IS NULL`,
          `CREATE INDEX IF NOT EXISTS access_agreement
            ON access_memberships(agreement_id) WHERE revoked_at IS NULL`,
        ],
      }),
    );

  const resources = Effect.fnUntraced(function* (userId: string, requested?: readonly string[]) {
    if (requested?.length === 0) return new Set<string>();
    const customerId = yield* customers.lookup(userId);
    if (customerId === null) return new Set<string>();
    const now = yield* Clock.currentTimeMillis;
    const filter = requested ? "WHERE resource IN (SELECT value FROM json_each(?3))" : "";
    const rows = yield* Effect.promise(() =>
      db
        .prepare(`SELECT DISTINCT resource FROM (
          SELECT resource FROM access_purchases WHERE customer_id = ?1 AND refunded_at IS NULL
          UNION ALL
          SELECT resource FROM access_memberships
          WHERE customer_id = ?1 AND revoked_at IS NULL AND starts_at <= ?2 AND ends_at > ?2
        ) ${filter}`)
        .bind(customerId, now, ...(requested ? [JSON.stringify(requested)] : []))
        .all<{ resource: string }>(),
    );
    return new Set(rows.results.map((row) => row.resource));
  });

  const read: Access = {
    has: (userId, resource) =>
      Effect.map(resources(userId, [resource]), (result) => result.has(resource)),
    hasMany: resources,
    resources,
  };

  const canFulfil = Effect.fnUntraced(function* (
    checkoutId: string,
    expected: Omit<PurchaseBundle, "checkoutId"> | null,
  ) {
    const match = yield* Effect.promise(() =>
      db
        .prepare(`${grants} SELECT 1 WHERE ${compatible}`)
        .bind(checkoutId, expected?.customerId ?? null, JSON.stringify(expected?.resources ?? []))
        .first(),
    );
    return match !== null;
  });

  const record = Effect.fnUntraced(function* (
    input: Purchase | PurchaseBundle,
    refundedAt: number | null,
  ) {
    const resources = "resources" in input ? input.resources : [input.resource];
    const saved = yield* Effect.promise(() =>
      db
        .prepare(`${grants}
          INSERT INTO access_purchases (checkout_id, customer_id, resource, refunded_at)
          SELECT ?1, customer_id, resource, ?4 FROM incoming
          WHERE ${compatible}
          ON CONFLICT(checkout_id, resource) DO UPDATE
          SET refunded_at = coalesce(access_purchases.refunded_at, excluded.refunded_at)
          RETURNING checkout_id`)
        .bind(input.checkoutId, input.customerId, JSON.stringify(resources), refundedAt)
        .first(),
    );
    if (!saved) return yield* Effect.fail("The purchase does not match this checkout.");
  });

  const purchases: PurchaseGrants = {
    fulfil: (purchase) => record(purchase, null),
    refund: (purchase) => Effect.flatMap(Clock.currentTimeMillis, (now) => record(purchase, now)),
  };

  const memberships: MembershipGrants = {
    grant: ({ checkoutId, agreementId, customerId, startsAt, endsAt }, included) =>
      db
        .prepare(`INSERT INTO access_memberships
          (checkout_id, agreement_id, customer_id, starts_at, ends_at, resource)
          SELECT ?, ?, ?, ?, ?, value FROM json_each(?) WHERE changes() = 1
          ON CONFLICT(checkout_id, resource) DO NOTHING`)
        .bind(checkoutId, agreementId, customerId, startsAt, endsAt, JSON.stringify(included)),
    refund: ({ checkoutId, agreementId, customerId }, refundedAt) =>
      db
        .prepare(`UPDATE access_memberships SET revoked_at = ?
          WHERE checkout_id = ? AND agreement_id = ? AND customer_id = ?
            AND revoked_at IS NULL AND changes() = 1`)
        .bind(refundedAt, checkoutId, agreementId, customerId),
    cancel: (agreementId, cancelledAt) =>
      db
        .prepare(`UPDATE access_memberships SET revoked_at = ?
          WHERE agreement_id = ? AND revoked_at IS NULL AND changes() = 1`)
        .bind(cancelledAt, agreementId),
  };

  return { initialize, read, canFulfil, purchases, memberships };
}
