import type { MembershipPeriod, Memberships } from "@pakshi/access-service";
import type { Customers } from "@pakshi/customer-service";
import type { Database } from "@pakshi/runtime";
import { sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { memberships, type Membership } from "./membership.js";

export type { Membership };

export interface PaidPeriod extends Omit<MembershipPeriod, "agreementId"> {
  /** Renewals refer to the first checkout. Each paid period has its own checkout ID. */
  readonly agreementId?: string;
  /** A buyer can pay a previously opened checkout after stopping further renewals. */
  readonly checkoutOpenedAt?: number;
  readonly plan: string;
  /** Resources agreed at checkout, even if the plan has since changed. */
  readonly resources: readonly string[];
}

interface SubscriptionOptions {
  readonly database: Database["Service"];
  readonly customers: Customers["Service"];
  readonly access: Memberships["Service"];
}

const isMillis = Schema.is(Schema.Natural);

/** TEMPORARY. The tables become migrations when Subscriptions is a module. */
const tables = [
  `CREATE TABLE IF NOT EXISTS subscription_agreements (
    agreement_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    non_renewing_at INTEGER,
    cancelled_at INTEGER
  ) STRICT`,
  "CREATE INDEX IF NOT EXISTS subscription_customer ON subscription_agreements(customer_id)",
  `CREATE TABLE IF NOT EXISTS subscription_periods (
    checkout_id TEXT PRIMARY KEY,
    agreement_id TEXT NOT NULL REFERENCES subscription_agreements(agreement_id),
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
    refunded_at INTEGER
  ) STRICT`,
  "CREATE INDEX IF NOT EXISTS subscription_history ON subscription_periods(agreement_id)",
] as const;

export function makeSubscriptions({ database, customers, access }: SubscriptionOptions) {
  const { db, run, batch } = database;
  const initialize = Effect.fnUntraced(function* () {
    for (const statement of tables) yield* run(db.run(sql.raw(statement)));
  });

  const record = Effect.fnUntraced(function* (
    input: PaidPeriod,
    refundedAt: number | null,
  ): Effect.fn.Return<void, Error> {
    const { checkoutId, agreementId = checkoutId, customerId, plan, startsAt, endsAt } = input;
    if (!isMillis(startsAt) || !isMillis(endsAt) || endsAt <= startsAt) {
      return yield* Effect.fail(
        new Error("A paid period requires increasing timestamps in milliseconds."),
      );
    }

    const period = { checkoutId, agreementId, customerId, startsAt, endsAt };
    const saved = sql`SELECT 1 FROM subscription_periods p
      JOIN subscription_agreements a ON a.agreement_id = p.agreement_id
      WHERE p.checkout_id = ${checkoutId} AND p.agreement_id = ${agreementId}
        AND a.customer_id = ${customerId} AND a.plan = ${plan}
        AND p.starts_at = ${startsAt} AND p.ends_at = ${endsAt}`;
    const grant =
      refundedAt !== null
        ? access.refund(period, refundedAt, sql`EXISTS (${saved} AND p.refunded_at IS NOT NULL)`)
        : access.grant(period, input.resources, sql`EXISTS (${saved} AND p.refunded_at IS NULL)`);

    const [, , , match] = yield* batch([
      db.run(sql`INSERT INTO subscription_agreements (agreement_id, customer_id, plan)
        SELECT ${agreementId}, ${customerId}, ${plan} WHERE NOT EXISTS (
          SELECT 1 FROM subscription_periods WHERE checkout_id = ${checkoutId}
        ) ON CONFLICT(agreement_id) DO NOTHING`),
      db.run(sql`INSERT INTO subscription_periods
        (checkout_id, agreement_id, starts_at, ends_at, refunded_at)
        SELECT ${checkoutId}, agreement_id, ${startsAt}, ${endsAt}, ${refundedAt}
        FROM subscription_agreements
        WHERE agreement_id = ${agreementId} AND customer_id = ${customerId} AND plan = ${plan}
          AND (${refundedAt} IS NOT NULL OR (cancelled_at IS NULL AND
            (non_renewing_at IS NULL OR non_renewing_at >= ${input.checkoutOpenedAt ?? null})
            AND NOT EXISTS (
              SELECT 1 FROM subscription_periods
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

  const cancelAtPeriodEnd = Effect.fnUntraced(function* (agreementId: string) {
    const now = yield* Clock.currentTimeMillis;
    const { meta } = yield* run(
      db.run(sql`UPDATE subscription_agreements
        SET non_renewing_at = coalesce(non_renewing_at, ${now})
        WHERE agreement_id = ${agreementId} AND cancelled_at IS NULL`),
    );
    return meta.changes === 1;
  });

  const cancel = Effect.fnUntraced(function* (agreementId: string) {
    const now = yield* Clock.currentTimeMillis;
    const [{ meta }] = yield* batch([
      db.run(sql`UPDATE subscription_agreements SET cancelled_at = coalesce(cancelled_at, ${now})
        WHERE agreement_id = ${agreementId}`),
      access.cancel(
        agreementId,
        now,
        sql`EXISTS (SELECT 1 FROM subscription_agreements a
          WHERE a.agreement_id = ${agreementId} AND a.cancelled_at IS NOT NULL)`,
      ),
    ]);
    return meta.changes === 1;
  });

  const get = (agreementId: string) =>
    Effect.map(memberships(database, "agreement_id", agreementId), (rows) => rows[0] ?? null);

  const renewalStart = Effect.fnUntraced(function* ({
    agreementId,
    customerId,
    plan,
  }: Pick<Membership, "agreementId" | "customerId" | "plan">) {
    const pass = yield* get(agreementId);
    return pass?.renews && pass.customerId === customerId && pass.plan === plan
      ? pass.paidThrough
      : null;
  });

  const list = Effect.fnUntraced(function* (
    userId: string,
  ): Effect.fn.Return<readonly Membership[], Error> {
    const customerId = yield* customers.lookup(userId);
    return customerId === null ? [] : yield* memberships(database, "customer_id", customerId);
  });

  return {
    initialize,
    fulfil: (period: PaidPeriod) => record(period, null),
    refund: (period: PaidPeriod) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => record(period, now)),
    cancelAtPeriodEnd,
    cancel,
    get,
    renewalStart,
    list,
  };
}
