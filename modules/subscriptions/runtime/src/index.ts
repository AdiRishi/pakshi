import type { D1Database } from "@cloudflare/workers-types";
import type { MembershipGrants, MembershipPeriod } from "@pakshi/access-service";
import { Passes } from "@pakshi/subscription-service";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
  db: D1Database;
  customers: { lookup(userId: string): Effect.Effect<string | null> };
  access: MembershipGrants;
}

const isMillis = Schema.is(Schema.Natural);

export function makeSubscriptions({ db, customers, access }: SubscriptionOptions) {
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch([
          db.prepare(`CREATE TABLE IF NOT EXISTS subscription_agreements (
            agreement_id TEXT PRIMARY KEY,
            customer_id TEXT NOT NULL,
            plan TEXT NOT NULL,
            non_renewing_at INTEGER,
            cancelled_at INTEGER
          ) STRICT`),
          db.prepare(`CREATE INDEX IF NOT EXISTS subscription_customer
            ON subscription_agreements(customer_id)`),
          db.prepare(`CREATE TABLE IF NOT EXISTS subscription_periods (
            checkout_id TEXT PRIMARY KEY,
            agreement_id TEXT NOT NULL REFERENCES subscription_agreements(agreement_id),
            starts_at INTEGER NOT NULL,
            ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
            refunded_at INTEGER
          ) STRICT`),
          db.prepare(`CREATE INDEX IF NOT EXISTS subscription_history
            ON subscription_periods(agreement_id)`),
        ]),
      ),
    );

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
    const saved = db
      .prepare(`SELECT 1 FROM subscription_periods JOIN subscription_agreements USING (agreement_id)
        WHERE checkout_id = ? AND agreement_id = ? AND customer_id = ? AND plan = ?
          AND starts_at = ? AND ends_at = ?`)
      .bind(checkoutId, agreementId, customerId, plan, startsAt, endsAt);
    const grant =
      refundedAt !== null
        ? access.refund(period, refundedAt)
        : access.grant(period, input.resources);

    const [, , , match] = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`INSERT INTO subscription_agreements (agreement_id, customer_id, plan)
            SELECT ?, ?, ? WHERE NOT EXISTS (
              SELECT 1 FROM subscription_periods WHERE checkout_id = ?
            ) ON CONFLICT(agreement_id) DO NOTHING`)
          .bind(agreementId, customerId, plan, checkoutId),
        db
          .prepare(`INSERT INTO subscription_periods
            (checkout_id, agreement_id, starts_at, ends_at, refunded_at)
            SELECT ?1, agreement_id, ?2, ?3, ?4 FROM subscription_agreements
            WHERE agreement_id = ?5 AND customer_id = ?6 AND plan = ?7
              AND (?4 IS NOT NULL OR (cancelled_at IS NULL AND
                (non_renewing_at IS NULL OR non_renewing_at >= ?8) AND NOT EXISTS (
                  SELECT 1 FROM subscription_periods WHERE agreement_id = ?5 AND starts_at = ?2
                    AND checkout_id != ?1 AND refunded_at IS NULL)))
            ON CONFLICT(checkout_id) DO UPDATE SET refunded_at = excluded.refunded_at
            WHERE excluded.refunded_at IS NOT NULL AND refunded_at IS NULL
              AND agreement_id = excluded.agreement_id
              AND starts_at = excluded.starts_at AND ends_at = excluded.ends_at`)
          .bind(
            checkoutId,
            startsAt,
            endsAt,
            refundedAt,
            agreementId,
            customerId,
            plan,
            input.checkoutOpenedAt ?? null,
          ),
        grant,
        saved,
      ]),
    );
    if (!match?.results.length) {
      return yield* Effect.fail(new Error("The period conflicts with the checkout or agreement."));
    }
  });

  const cancelAtPeriodEnd = Effect.fnUntraced(function* (agreementId: string) {
    const now = yield* Clock.currentTimeMillis;
    const result = yield* Effect.promise(() =>
      db
        .prepare(`UPDATE subscription_agreements SET non_renewing_at = coalesce(non_renewing_at, ?)
          WHERE agreement_id = ? AND cancelled_at IS NULL`)
        .bind(now, agreementId)
        .run(),
    );
    return result.meta.changes === 1;
  });

  const cancel = Effect.fnUntraced(function* (agreementId: string) {
    const now = yield* Clock.currentTimeMillis;
    const [agreement] = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`UPDATE subscription_agreements SET cancelled_at = coalesce(cancelled_at, ?)
            WHERE agreement_id = ?`)
          .bind(now, agreementId),
        access.cancel(agreementId, now),
      ]),
    );
    return agreement?.meta.changes === 1;
  });

  const get = (agreementId: string) =>
    Effect.map(memberships(db, "agreement_id", agreementId), (rows) => rows[0] ?? null);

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
  ): Effect.fn.Return<readonly Membership[]> {
    const customerId = yield* customers.lookup(userId);
    return customerId === null ? [] : yield* memberships(db, "customer_id", customerId);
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

export const passes = ({
  renewalStart,
  fulfil,
  refund,
}: Pick<ReturnType<typeof makeSubscriptions>, "renewalStart" | "fulfil" | "refund">) =>
  Layer.succeed(Passes, { renewalStart, fulfil, refund });
