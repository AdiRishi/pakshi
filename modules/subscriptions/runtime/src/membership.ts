import type { Database } from "@pakshi/runtime";
import { Membership } from "@repo/subscriptions-contract";
import { sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export type { Membership } from "@repo/subscriptions-contract";

const decodeMemberships = Schema.decodeUnknownSync(Schema.Array(Membership));

export const memberships = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  column: "customer_id" | "agreement_id",
  id: string,
): Effect.fn.Return<readonly Membership[], Error> {
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* run(
    db.all(sql`WITH periods AS (
        SELECT agreement_id AS agreementId, customer_id AS customerId, plan,
          starts_at AS startsAt, ends_at AS endsAt, non_renewing_at,
          CASE
            WHEN cancelled_at IS NOT NULL THEN 'cancelled'
            WHEN refunded_at IS NOT NULL THEN 'refunded'
            WHEN ends_at <= ${now} THEN 'expired'
            WHEN starts_at > ${now} THEN 'scheduled'
            ELSE 'active'
          END AS status
        FROM subscription_agreements JOIN subscription_periods USING (agreement_id)
        WHERE ${sql.identifier(column)} = ${id}
      ), ranked AS (
        SELECT *, row_number() OVER (
          PARTITION BY agreementId
          ORDER BY status = 'active' DESC, status = 'scheduled' DESC,
            CASE WHEN status = 'scheduled' THEN startsAt END, endsAt DESC, startsAt DESC
        ) AS priority,
        max(endsAt) FILTER (WHERE status IN ('active','scheduled')) OVER (
          PARTITION BY agreementId
        ) AS paidThrough
        FROM periods
      )
      SELECT agreementId, customerId, plan, status, startsAt, endsAt, paidThrough,
        non_renewing_at IS NULL AND paidThrough IS NOT NULL AS renews
      FROM ranked WHERE priority = 1 ORDER BY agreementId`),
  );
  return decodeMemberships(rows);
});
