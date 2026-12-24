import type { Memberships } from "@pakshi/access-service";
import type { Database } from "@pakshi/runtime";
import type { PassPeriod, Passes, SoldPlan } from "@pakshi/subscription-service";
import { and, eq, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { memberships } from "./membership.js";
import { agreements, periods } from "./tables.js";

const isMillis = Schema.is(Schema.Natural);

/** The plans of this release, which the page reads when staff choose. */
export class Plans extends Context.Service<Plans, { readonly sold: SoldPlan[] }>()(
  "subscriptions/Plans",
) {}

interface GivenPeriod extends PassPeriod {
  readonly givenBy?: string;
  readonly note?: string | undefined;
}

/** Saves a period that someone paid for or was given, together with the access that it opens. */
export function openPeriods(database: Database["Service"], access: Memberships["Service"]) {
  const { db, batch } = database;
  return Effect.fnUntraced(function* (
    input: GivenPeriod,
    refundedAt: number | null,
  ): Effect.fn.Return<void, Error> {
    const { checkoutId, agreementId = checkoutId, customerId, plan, startsAt, endsAt } = input;
    if (!isMillis(startsAt) || !isMillis(endsAt) || endsAt <= startsAt) {
      return yield* Effect.fail(
        new Error("A paid period requires increasing timestamps in milliseconds."),
      );
    }

    const { givenBy, note } = input;
    const period = { checkoutId, agreementId, customerId, startsAt, endsAt, givenBy, note };
    const saved = sql`SELECT 1 FROM subscriptions_periods p
      JOIN subscriptions_agreements a ON a.agreement_id = p.agreement_id
      WHERE p.checkout_id = ${checkoutId} AND p.agreement_id = ${agreementId}
        AND a.customer_id = ${customerId} AND a.plan = ${plan}
        AND p.starts_at = ${startsAt} AND p.ends_at = ${endsAt}`;
    const grant =
      refundedAt !== null
        ? access.end(period, { at: refundedAt }, sql`EXISTS (${saved} AND p.ended_at IS NOT NULL)`)
        : access.grant(period, input.resources, sql`EXISTS (${saved} AND p.ended_at IS NULL)`);

    const [, , , match] = yield* batch([
      db.run(sql`INSERT INTO ${agreements} (agreement_id, customer_id, plan)
        SELECT ${agreementId}, ${customerId}, ${plan} WHERE NOT EXISTS (
          SELECT 1 FROM subscriptions_periods WHERE checkout_id = ${checkoutId}
        ) ON CONFLICT(agreement_id) DO NOTHING`),
      db.run(sql`INSERT INTO ${periods}
        (checkout_id, agreement_id, starts_at, ends_at, given_by, note, ended_at)
        SELECT ${checkoutId}, agreement_id, ${startsAt}, ${endsAt}, ${givenBy ?? null},
          ${note ?? null}, ${refundedAt}
        FROM subscriptions_agreements
        WHERE agreement_id = ${agreementId} AND customer_id = ${customerId} AND plan = ${plan}
          AND (${refundedAt} IS NOT NULL OR (
            (non_renewing_at IS NULL OR non_renewing_at >= ${input.checkoutOpenedAt})
            -- Staff can have given this time after the buyer opened the checkout. They still get it.
            AND NOT EXISTS (
              SELECT 1 FROM subscriptions_periods
              WHERE agreement_id = ${agreementId} AND starts_at = ${startsAt}
                AND checkout_id != ${checkoutId} AND ended_at IS NULL AND given_by IS NULL)))
        ON CONFLICT(checkout_id) DO UPDATE SET ended_at = excluded.ended_at
        WHERE excluded.ended_at IS NOT NULL AND ended_at IS NULL
          AND agreement_id = excluded.agreement_id
          AND starts_at = excluded.starts_at AND ends_at = excluded.ends_at`),
      grant,
      db.all(saved),
    ]);
    if (!match.length)
      return yield* Effect.fail(new Error("The period conflicts with the checkout or agreement."));
  });
}
export type SavePeriod = ReturnType<typeof openPeriods>;

export function openPasses(
  database: Database["Service"],
  record: SavePeriod,
  { sold }: Plans["Service"],
): Passes["Service"] {
  return {
    renewalStart: Effect.fnUntraced(function* ({ agreementId, customerId, plan }) {
      const [pass] = yield* memberships(database, sql`agreement_id = ${agreementId}`);
      return pass?.renews && pass.customerId === customerId && pass.plan === plan
        ? pass.paidThrough
        : null;
    }),
    fulfil: (period) => record(period, null),
    refund: (period) => Effect.flatMap(Clock.currentTimeMillis, (now) => record(period, now)),
    sells: (plans) => void sold.push(...plans),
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
