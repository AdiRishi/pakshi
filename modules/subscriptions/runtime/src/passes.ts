import type { Memberships } from "@pakshi/access-service";
import type { Database } from "@pakshi/runtime";
import type { PassPeriod, Passes } from "@pakshi/subscription-service";
import { and, eq, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { memberships } from "./membership.js";
import { agreements, periods } from "./tables.js";

const isMillis = Schema.is(Schema.Natural);

export function openPasses(
  database: Database["Service"],
  access: Memberships["Service"],
): Passes["Service"] {
  const { db, batch } = database;

  const record = Effect.fnUntraced(function* (
    input: PassPeriod,
    refundedAt: number | null,
  ): Effect.fn.Return<void, Error> {
    const { checkoutId, agreementId = checkoutId, customerId, plan, startsAt, endsAt } = input;
    if (!isMillis(startsAt) || !isMillis(endsAt) || endsAt <= startsAt) {
      return yield* Effect.fail(
        new Error("A paid period requires increasing timestamps in milliseconds."),
      );
    }

    const period = { checkoutId, agreementId, customerId, startsAt, endsAt };
    const saved = sql`SELECT 1 FROM subscriptions_periods p
      JOIN subscriptions_agreements a ON a.agreement_id = p.agreement_id
      WHERE p.checkout_id = ${checkoutId} AND p.agreement_id = ${agreementId}
        AND a.customer_id = ${customerId} AND a.plan = ${plan}
        AND p.starts_at = ${startsAt} AND p.ends_at = ${endsAt}`;
    const grant =
      refundedAt !== null
        ? access.refund(period, refundedAt, sql`EXISTS (${saved} AND p.refunded_at IS NOT NULL)`)
        : access.grant(period, input.resources, sql`EXISTS (${saved} AND p.refunded_at IS NULL)`);

    const [, , , match] = yield* batch([
      db.run(sql`INSERT INTO ${agreements} (agreement_id, customer_id, plan)
        SELECT ${agreementId}, ${customerId}, ${plan} WHERE NOT EXISTS (
          SELECT 1 FROM subscriptions_periods WHERE checkout_id = ${checkoutId}
        ) ON CONFLICT(agreement_id) DO NOTHING`),
      db.run(sql`INSERT INTO ${periods}
        (checkout_id, agreement_id, starts_at, ends_at, refunded_at)
        SELECT ${checkoutId}, agreement_id, ${startsAt}, ${endsAt}, ${refundedAt}
        FROM subscriptions_agreements
        WHERE agreement_id = ${agreementId} AND customer_id = ${customerId} AND plan = ${plan}
          AND (${refundedAt} IS NOT NULL OR (
            (non_renewing_at IS NULL OR non_renewing_at >= ${input.checkoutOpenedAt})
            AND NOT EXISTS (
              SELECT 1 FROM subscriptions_periods
              WHERE agreement_id = ${agreementId} AND starts_at = ${startsAt}
                AND checkout_id != ${checkoutId} AND refunded_at IS NULL)))
        ON CONFLICT(checkout_id) DO UPDATE SET refunded_at = excluded.refunded_at
        WHERE excluded.refunded_at IS NOT NULL AND refunded_at IS NULL
          AND agreement_id = excluded.agreement_id
          AND starts_at = excluded.starts_at AND ends_at = excluded.ends_at`),
      grant,
      db.all(saved),
    ]);
    if (!match.length)
      return yield* Effect.fail(new Error("The period conflicts with the checkout or agreement."));
  });

  return {
    renewalStart: Effect.fnUntraced(function* ({ agreementId, customerId, plan }) {
      const [pass] = yield* memberships(database, sql`agreement_id = ${agreementId}`);
      return pass?.renews && pass.customerId === customerId && pass.plan === plan
        ? pass.paidThrough
        : null;
    }),
    fulfil: (period) => record(period, null),
    refund: (period) => Effect.flatMap(Clock.currentTimeMillis, (now) => record(period, now)),
  };
}

/** What visitors see and change. An agreement of someone else counts as missing. */
export function openVisitorPasses(database: Database["Service"]) {
  const { db, run } = database;
  return {
    list: (customerId: string) => memberships(database, sql`customer_id = ${customerId}`),
    cancelAtPeriodEnd: Effect.fnUntraced(function* (customerId: string, agreementId: string) {
      const now = yield* Clock.currentTimeMillis;
      const [stopped] = yield* run(
        db
          .update(agreements)
          .set({ nonRenewingAt: sql`coalesce(non_renewing_at, ${now})` })
          .where(
            and(eq(agreements.agreementId, agreementId), eq(agreements.customerId, customerId)),
          )
          .returning({ agreementId: agreements.agreementId }),
      );
      return stopped !== undefined;
    }),
  };
}
