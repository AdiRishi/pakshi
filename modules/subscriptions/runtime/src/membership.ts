import type { D1Database } from "@cloudflare/workers-types";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Membership = Schema.Struct({
  agreementId: Schema.String,
  customerId: Schema.String,
  plan: Schema.String,
  status: Schema.Literals(["scheduled", "active", "expired", "cancelled", "refunded"]),
  renews: Schema.BooleanFromBit,
  startsAt: Schema.Natural,
  endsAt: Schema.Natural,
});

export type Membership = typeof Membership.Type;

const decodeMemberships = Schema.decodeUnknownSync(Schema.Array(Membership));

export const memberships = Effect.fnUntraced(function* (
  db: D1Database,
  column: "customer_id" | "agreement_id",
  id: string,
): Effect.fn.Return<readonly Membership[]> {
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* Effect.promise(() =>
    db
      .prepare(`WITH periods AS (
        SELECT agreement_id AS agreementId, customer_id AS customerId, plan,
          starts_at AS startsAt, ends_at AS endsAt, non_renewing_at,
          CASE
            WHEN cancelled_at IS NOT NULL THEN 'cancelled'
            WHEN refunded_at IS NOT NULL THEN 'refunded'
            WHEN ends_at <= ?1 THEN 'expired'
            WHEN starts_at > ?1 THEN 'scheduled'
            ELSE 'active'
          END AS status
        FROM subscription_agreements JOIN subscription_periods USING (agreement_id)
        WHERE ${column} = ?2
      ), ranked AS (
        SELECT *, row_number() OVER (
          PARTITION BY agreementId
          ORDER BY status = 'active' DESC, status = 'scheduled' DESC,
            CASE WHEN status = 'scheduled' THEN startsAt END, endsAt DESC, startsAt DESC
        ) AS priority
        FROM periods
      )
      SELECT agreementId, customerId, plan, status, startsAt, endsAt,
        non_renewing_at IS NULL AND status IN ('active', 'scheduled') AS renews
      FROM ranked WHERE priority = 1 ORDER BY agreementId`)
      .bind(now, id)
      .all(),
  );
  return decodeMemberships(rows.results);
});
