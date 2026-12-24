import type { Database } from "@pakshi/runtime";
import { Pass } from "@repo/subscriptions-contract";
import { sql, type SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { agreements, periods } from "./tables.js";

const Membership = Schema.Struct({
  ...Pass.fields,
  customerId: Schema.String,
  renews: Schema.BooleanFromBit,
});
export type Membership = typeof Membership.Type;
const decodeMemberships = Schema.decodeUnknownSync(Schema.Array(Membership));

/** The current period of each agreement that matches, and how far it is paid. */
export const memberships = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  who: SQL,
): Effect.fn.Return<readonly Membership[], Error> {
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* run(
    db.all(sql`WITH periods AS (
        SELECT agreement_id AS agreementId, customer_id AS customerId, plan,
          starts_at AS startsAt, ends_at AS endsAt, non_renewing_at,
          CASE
            WHEN refunded_at IS NOT NULL THEN 'refunded'
            WHEN ends_at <= ${now} THEN 'expired'
            WHEN starts_at > ${now} THEN 'scheduled'
            ELSE 'active'
          END AS status
        FROM ${agreements} JOIN ${periods} USING (agreement_id)
        WHERE ${who}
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
