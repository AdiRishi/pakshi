import { Memberships, type Purchase, type Purchases } from "@pakshi/access-service";
import type { Customers } from "@pakshi/customer-service";
import type { Database } from "@pakshi/runtime";
import { activeGrants } from "@repo/access-contract";
import { and, eq, isNull, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { memberships, purchases } from "./tables.js";

export function openPurchases({ db, run }: Database["Service"]): Purchases["Service"] {
  /** Accepts a checkout again only with the same customer and the same resources. */
  const record = Effect.fnUntraced(function* (
    { checkoutId, customerId, resources }: Purchase,
    refundedAt: number | null,
  ) {
    const [saved] = yield* run(
      db.all(sql`WITH incoming AS (
          SELECT DISTINCT ${customerId} AS customer_id, value AS resource
          FROM json_each(${JSON.stringify(resources)})
        ), previous AS MATERIALIZED (
          SELECT customer_id, resource FROM ${purchases} WHERE checkout_id = ${checkoutId}
        )
        INSERT INTO ${purchases} (checkout_id, customer_id, resource, refunded_at)
        SELECT ${checkoutId}, customer_id, resource, ${refundedAt} FROM incoming
        WHERE NOT EXISTS (SELECT 1 FROM previous) OR (
          NOT EXISTS (SELECT * FROM previous EXCEPT SELECT * FROM incoming) AND
          NOT EXISTS (SELECT * FROM incoming EXCEPT SELECT * FROM previous)
        )
        ON CONFLICT (checkout_id, resource) DO UPDATE
        SET refunded_at = coalesce(access_purchases.refunded_at, excluded.refunded_at)
        RETURNING checkout_id`),
    );
    if (!saved) return yield* Effect.fail(new Error("The purchase does not match this checkout."));
  });
  return {
    fulfil: (purchase) => record(purchase, null),
    refund: (purchase) => Effect.flatMap(Clock.currentTimeMillis, (now) => record(purchase, now)),
  };
}

export function openMemberships({ db }: Database["Service"]): Memberships["Service"] {
  return {
    grant: ({ checkoutId, agreementId, customerId, startsAt, endsAt }, resources, paid) =>
      db.run(sql`INSERT INTO ${memberships}
        (checkout_id, agreement_id, customer_id, starts_at, ends_at, resource)
        SELECT DISTINCT ${checkoutId}, ${agreementId}, ${customerId}, ${startsAt}, ${endsAt}, value
        FROM json_each(${JSON.stringify(resources)})
        -- A plan can change before the payment is confirmed again. The first grant stands.
        WHERE (${paid}) AND NOT EXISTS (
          SELECT 1 FROM ${memberships} WHERE checkout_id = ${checkoutId})`),
    refund: ({ checkoutId, agreementId, customerId }, refundedAt, refunded) =>
      db
        .update(memberships)
        .set({ revokedAt: refundedAt })
        .where(
          and(
            eq(memberships.checkoutId, checkoutId),
            eq(memberships.agreementId, agreementId),
            eq(memberships.customerId, customerId),
            isNull(memberships.revokedAt),
            sql`(${refunded})`,
          ),
        ),
    cancel: (agreementId, cancelledAt, cancelled) =>
      db
        .update(memberships)
        .set({ revokedAt: cancelledAt })
        .where(
          and(
            eq(memberships.agreementId, agreementId),
            isNull(memberships.revokedAt),
            sql`(${cancelled})`,
          ),
        ),
  };
}

export const openLibrary = ({ db, run }: Database["Service"], customers: Customers["Service"]) =>
  /** The resources this visitor can open now, out of `requested` or out of all there are. */
  Effect.fnUntraced(function* (userId: string, requested: readonly string[] | null) {
    if (requested?.length === 0) return [];
    const customerId = yield* customers.lookup(userId);
    if (customerId === null) return [];
    const now = yield* Clock.currentTimeMillis;
    const wanted = requested
      ? sql`AND resource IN (SELECT value FROM json_each(${JSON.stringify(requested)}))`
      : sql.empty();
    const rows = yield* run(
      db.all<{ resource: string }>(sql`WITH input AS (SELECT ${now} AS now)
        SELECT DISTINCT resource FROM (${sql.raw(activeGrants)})
        WHERE customer_id = ${customerId} ${wanted}`),
    );
    return rows.map(({ resource }) => resource);
  });
