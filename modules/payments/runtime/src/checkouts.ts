import type { PaymentProvider, PaymentRequest, PaymentSession } from "@pakshi/payment-service";
import type { Database, Jobs, Statement } from "@pakshi/runtime";
import type { Attempt, PurchaseKey } from "@repo/payments-contract";
import { and, eq, gt, inArray, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Check, Deliver, ReadNotice } from "./jobs.js";
import { agreement, checkouts, deliveries, period } from "./tables.js";

export type Account = Pick<PaymentProvider, "provider" | "merchant">;
export const hour = 60 * 60_000;
/** Staff can settle a payment by hand once its provider has not answered for this long. */
export const silence = 24 * hour;
/** How long one request may take to hear from the provider. */
export const leaseMillis = 30_000;
/** Stripe needs 30 minutes left on a new session. The rest covers a retry after a lost reply. */
export const sessionMillis = 35 * 60_000;

export type Checkout = typeof checkouts.$inferSelect;
export interface Paid extends Checkout {
  readonly status: "paid";
  readonly sessionId: string;
  readonly paymentId: string;
  readonly paidAt: number;
}

export function paymentRequest({
  checkoutId,
  createdAt,
  expiresAt,
  terms,
}: Pick<Checkout, "checkoutId" | "createdAt" | "expiresAt" | "terms">): PaymentRequest {
  const { quote, presentation, returnUrl } = terms;
  const { amount, currency, contact, lines } = quote;
  const [{ title }] = lines;
  const { email } = contact;
  const session = { checkoutId, createdAt, expiresAt, presentation, returnUrl };
  return { ...session, title, email, amount, currency };
}

export const isSilent = ({ unansweredSince }: Checkout, now: number) =>
  unansweredSince !== null && now - unansweredSince >= silence;

/** The table requires a session, a payment and its date for every paid checkout. */
export function isPaid(row: Checkout | null): row is Paid {
  return row?.status === "paid";
}

const termsPath = (path: string) => sql`json_extract(terms, ${sql.raw(`'${path}'`)})`;

/** A second unrefunded purchase of the same period would take money for nothing. */
const periodAvailable = (terms: Attempt["terms"]) => sql`NOT EXISTS (
  SELECT 1 FROM payments_checkouts WHERE status IN ('pending', 'paid')
    AND ${termsPath(agreement)} = json_extract(${JSON.stringify(terms)}, ${agreement})
    AND ${termsPath(period)} = json_extract(${JSON.stringify(terms)}, ${period})
    AND ${termsPath("$.quote.amount")} > coalesce(refunded, 0)
)`;

/** Stands in for the provider's references when gift credit covers the whole sale. */
export const creditReceipt = (checkoutId: string) => "credit:" + checkoutId;

/** A provider's date, or `now` if it has none or an impossible one, which must never stop a payment. */
export const dateOr = (now: number, date: number | undefined) =>
  date !== undefined && new Date(date).getTime() === date ? date : now;

/** Wait as long again as it has already been open, so abandoned payments cannot crowd out new ones. */
export function nextCheck(createdAt: number, now: number, longest = hour) {
  return now + Math.min(now - createdAt, longest);
}

export function openCheckouts({ db, run, batch }: Database["Service"], jobs: Jobs["Service"]) {
  const one = Effect.fnUntraced(function* (where: SQL | undefined) {
    const [row] = yield* run(db.select().from(checkouts).where(where));
    return row ?? null;
  });

  const find = (checkoutId: string) => one(eq(checkouts.checkoutId, checkoutId));
  const byKey = ({ buyer, idempotencyKey }: PurchaseKey) =>
    one(and(eq(checkouts.buyer, buyer), eq(checkouts.idempotencyKey, idempotencyKey)));
  const byPayment = ({ provider, merchant }: Account, paymentId: string) =>
    one(
      and(
        eq(checkouts.provider, provider),
        eq(checkouts.merchant, merchant),
        eq(checkouts.paymentId, paymentId),
      ),
    );

  const bySession = ({ provider, merchant }: Account, sessionId: string) =>
    one(
      and(
        eq(checkouts.provider, provider),
        eq(checkouts.merchant, merchant),
        eq(checkouts.sessionId, sessionId),
      ),
    );

  const checkAt = (checkoutId: string, at: number) =>
    jobs.save(Check, { checkoutId }, { key: checkoutId, at: new Date(at) });
  /** One key for each sale, so a sale that fails is one failure in Activity. */
  const deliver = (checkoutId: string) => jobs.save(Deliver, { checkoutId }, { key: checkoutId });

  /**
   * The request that inserts a checkout holds its first lease and opens the session. The next
   * check covers a request that stops before it does.
   */
  const reservation = Effect.fnUntraced(function* (attempt: Attempt) {
    const { checkoutId, terms, createdAt } = attempt;
    const covered = terms.quote.amount === 0;
    const receipt = covered ? creditReceipt(checkoutId) : null;
    const leaseEndsAt = createdAt + leaseMillis;
    const follow = covered ? yield* deliver(checkoutId) : yield* checkAt(checkoutId, leaseEndsAt);
    return (allowed: SQL): readonly [Statement, Statement] => [
      db.run(sql`INSERT INTO ${checkouts}
        (checkout_id, buyer, idempotency_key, provider, merchant, terms, created_at, expires_at,
          status, session_id, payment_id, paid_at, lease, lease_ends_at, outstanding)
        SELECT ${checkoutId}, ${attempt.buyer}, ${attempt.idempotencyKey}, ${attempt.provider},
          ${attempt.merchant}, ${JSON.stringify(terms)}, ${createdAt}, ${attempt.expiresAt},
          ${covered ? "paid" : "pending"}, ${receipt}, ${receipt},
          ${covered ? createdAt : null}, ${covered ? null : checkoutId},
          ${covered ? null : leaseEndsAt}, ${covered ? 1 : 0}
        WHERE ${allowed} ON CONFLICT (buyer, idempotency_key) DO NOTHING`),
      follow,
    ];
  });

  /** Saves the checkout of an offer. A source saves its own, together with its hold. */
  const reserve = Effect.fnUntraced(function* (attempt: Attempt) {
    const statements = yield* reservation(attempt);
    yield* batch(statements(periodAvailable(attempt.terms)));
  });

  /** Remembers since when the provider has not answered about this payment. */
  const heard = Effect.fnUntraced(function* (row: Checkout, answered: boolean) {
    if (answered && row.unansweredSince === null) return;
    const since = answered
      ? null
      : sql`coalesce(${checkouts.unansweredSince}, ${yield* Clock.currentTimeMillis})`;
    yield* run(
      db
        .update(checkouts)
        .set({ unansweredSince: since })
        .where(eq(checkouts.checkoutId, row.checkoutId)),
    );
  });

  /** Returns null while another request holds the lease. */
  const claim = Effect.fnUntraced(function* (checkoutId: string, now: number) {
    const leaseEndsAt = now + leaseMillis;
    const free = or(isNull(checkouts.lease), lte(checkouts.leaseEndsAt, now));
    const [[row]] = yield* batch([
      db
        .update(checkouts)
        .set({ lease: crypto.randomUUID(), leaseEndsAt })
        .where(and(eq(checkouts.checkoutId, checkoutId), eq(checkouts.status, "pending"), free))
        .returning(),
      yield* checkAt(checkoutId, leaseEndsAt),
    ]);
    return row ?? null;
  });

  /** Ends the lease of a checkout that is still open, and plans its next check. */
  const release = Effect.fnUntraced(function* ({ checkoutId, lease }: Checkout, next: number) {
    if (!lease) return;
    yield* batch([
      db
        .update(checkouts)
        .set({ lease: null, leaseEndsAt: null })
        .where(and(eq(checkouts.checkoutId, checkoutId), eq(checkouts.lease, lease))),
      yield* checkAt(checkoutId, next),
    ]);
  });

  const accept = Effect.fnUntraced(function* (
    { checkoutId, provider, merchant }: Checkout,
    session: Exclude<PaymentSession, { status: "expired" }>,
  ) {
    const paymentId = session.status === "paid" ? session.paymentId : null;
    const mine = sql`checkout_id = ${checkoutId} AND (session_id IS NULL OR session_id = ${session.id})`;
    if (session.status === "paid") {
      const paidAt = dateOr(yield* Clock.currentTimeMillis, session.paidAt);
      yield* batch([
        db.run(sql`UPDATE OR IGNORE ${checkouts}
          SET session_id = ${session.id}, payment_id = ${paymentId}, paid_at = ${paidAt},
            status = 'paid', lease = NULL, lease_ends_at = NULL, outstanding = 1,
            settled_by = NULL, settled_at = NULL
          WHERE ${mine} AND status != 'paid'`),
        yield* deliver(checkoutId),
        // A notice of a refund that came before this found no payment, and won't come again.
        yield* jobs.save(
          ReadNotice,
          { provider, merchant, notice: { paymentId: session.paymentId } },
          { key: checkoutId },
        ),
      ]);
    } else
      yield* run(
        db.run(sql`UPDATE OR IGNORE ${checkouts} SET session_id = ${session.id}
          WHERE ${mine} AND status = 'pending'`),
      );
    const current = yield* find(checkoutId);
    return (
      current?.sessionId === session.id &&
      current.paymentId === paymentId &&
      current.status === (paymentId ? "paid" : "pending")
    );
  });

  /**
   * Plans the next look for a late payment, unless the time for one is over. Such a payment is
   * rare and nearly always comes with a notice, so these checks are further apart.
   */
  const planLate = Effect.fnUntraced(function* (
    { checkoutId, createdAt }: Checkout,
    lateUntil: number,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const next = Math.min(nextCheck(createdAt, now, 6 * hour), lateUntil);
    if (now < lateUntil) yield* batch([yield* checkAt(checkoutId, next)]);
  });

  /** Commits the statements from `free` with the close. They use its condition for their own writes. */
  const close = Effect.fnUntraced(function* (
    { checkoutId }: Checkout,
    {
      status,
      sessionId = null,
      lateUntil = null,
      settledBy = null,
    }: {
      readonly status: "expired" | "rejected";
      readonly sessionId?: string | null;
      readonly lateUntil?: number | null | undefined;
      readonly settledBy?: string | null;
    },
    free: (closed: SQL) => Effect.Effect<readonly Statement[], Error>,
  ) {
    const settledAt = settledBy === null ? null : yield* Clock.currentTimeMillis;
    const closed = sql`EXISTS (SELECT 1 FROM payments_checkouts
      WHERE checkout_id = ${checkoutId} AND status IN ('expired', 'rejected'))`;
    yield* batch([
      db.run(sql`UPDATE OR IGNORE ${checkouts}
        SET status = ${status}, session_id = ${sessionId}, lease = NULL, lease_ends_at = NULL,
          late_until = ${lateUntil}, settled_by = ${settledBy}, settled_at = ${settledAt}
        WHERE checkout_id = ${checkoutId} AND status = 'pending'
          AND (session_id IS NULL OR session_id = ${sessionId})`),
      ...(yield* free(closed)),
    ]);
    return (yield* find(checkoutId))?.status === status;
  });

  const delivered = Effect.fnUntraced(function* (checkoutId: string) {
    const [row] = yield* run(
      db.select().from(deliveries).where(eq(deliveries.checkoutId, checkoutId)),
    );
    return row !== undefined;
  });

  /**
   * Records the delivery once, with the statements that announce it. A repeated job breaks the
   * primary key, so its batch commits nothing. An order placed for this row knows its refunds and
   * no later ones, so those must be passed on again.
   */
  const recordDelivery = Effect.fnUntraced(function* (
    { checkoutId, refundChange }: Paid,
    now: number,
    announce: readonly Statement[],
  ) {
    const known = sql`min(applied_change, ${refundChange})`;
    yield* batch([
      db.insert(deliveries).values({ checkoutId, deliveredAt: now }),
      db
        .update(checkouts)
        .set({
          appliedChange: known,
          outstanding: ne(checkouts.refundChange, known),
          failedJob: null,
        })
        .where(eq(checkouts.checkoutId, checkoutId)),
      ...announce,
    ]).pipe(
      Effect.catchIf(
        ({ constraint }) => constraint?.kind === "unique",
        () => Effect.void,
      ),
    );
  });

  /** Does nothing if the sale was delivered after the caller looked. */
  const applied = (checkoutId: string, change: number, delivery: "delivered" | "undelivered") => {
    const done = sql`EXISTS (SELECT 1 FROM payments_deliveries d
      WHERE d.checkout_id = ${checkoutId})`;
    return run(
      db.run(
        delivery === "delivered"
          ? sql`UPDATE ${checkouts} SET applied_change = ${change}, failed_job = NULL,
              outstanding = refund_change != ${change}
            WHERE checkout_id = ${checkoutId} AND applied_change < ${change}`
          : sql`UPDATE ${checkouts} SET applied_change = ${change}
            WHERE checkout_id = ${checkoutId} AND applied_change < ${change} AND NOT ${done}`,
      ),
    );
  };

  /** Another delivery may have finished what this one could not. */
  const gaveUp = (checkoutId: string, failedJob: string) =>
    run(
      db.run(sql`UPDATE ${checkouts} SET failed_job = ${failedJob} WHERE checkout_id = ${checkoutId}
        AND outstanding = 1`),
    );

  /**
   * Starts what is still to be done and has no failure for staff to look at. A sale can wait for
   * a module or for goods, and a restore or a restart can lose what the queue held.
   */
  const resume = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const overdue = and(eq(checkouts.status, "pending"), lte(checkouts.expiresAt, now - hour));
    const late = and(eq(checkouts.status, "expired"), gt(checkouts.lateUntil, now));
    const undelivered = and(eq(checkouts.outstanding, true), isNull(checkouts.failedJob));
    const id = sql`${checkouts.checkoutId}`;
    for (const [job, where, order] of [
      [Deliver, undelivered, id],
      [Check, overdue, id],
      // With the plus, SQLite reads the index of late payments and not the whole table.
      [Check, late, sql`+${id}`],
    ] as const)
      for (let after = ""; ;) {
        const rows = yield* run(
          db
            .select({ checkoutId: checkouts.checkoutId })
            .from(checkouts)
            .where(and(where, gt(order, after)))
            .orderBy(order)
            .limit(100),
        );
        const [first, ...others] = yield* Effect.forEach(rows, ({ checkoutId }) =>
          jobs.saveIfLost(job, { checkoutId }, checkoutId),
        );
        if (!first) break;
        yield* batch([first, ...others]);
        after = rows.at(-1)?.checkoutId ?? after;
      }
  });

  /**
   * Deletes unpaid checkouts 30 days later, with what their buyers entered. `forgetting` deletes
   * the purchase in the same batch. It returns null while its module is switched off, and then both
   * wait. A checkout that can still turn out to be paid stays, because it can be reconciled.
   */
  const forget = Effect.fnUntraced(function* (
    forgetting: (row: Checkout) => ((deleted: SQL) => readonly Statement[]) | null,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const unpaid = and(
      inArray(checkouts.status, ["expired", "rejected"]),
      lt(checkouts.expiresAt, now - 30 * 24 * hour),
      or(isNull(checkouts.lateUntil), lte(checkouts.lateUntil, now)),
      isNull(checkouts.settledBy),
      // The buyer may have paid while the provider was silent.
      isNull(checkouts.unansweredSince),
      // Money that went back shows that somebody paid.
      sql`NOT EXISTS (SELECT 1 FROM payments_refunds r
        WHERE r.checkout_id = payments_checkouts.checkout_id)`,
    );
    for (let after = ""; ;) {
      const rows = yield* run(
        db
          .select()
          .from(checkouts)
          .where(and(unpaid, gt(checkouts.checkoutId, after)))
          .orderBy(checkouts.checkoutId)
          .limit(50),
      );
      const [first, ...others] = rows.flatMap((row) => {
        const statements = forgetting(row);
        const { checkoutId } = row;
        const deleted = sql`NOT EXISTS (SELECT 1 FROM payments_checkouts
          WHERE checkout_id = ${checkoutId})`;
        return statements
          ? [
              db.delete(checkouts).where(and(unpaid, eq(checkouts.checkoutId, checkoutId))),
              ...statements(deleted),
            ]
          : [];
      });
      if (first) yield* batch([first, ...others]);
      const last = rows.at(-1);
      if (!last) return;
      after = last.checkoutId;
    }
  });

  /** Runs a delivery that failed for good again. `false` if none has, or if a retry is running. */
  const retry = Effect.fnUntraced(function* (checkoutId: string) {
    const failedJob = (yield* find(checkoutId))?.failedJob;
    if (!failedJob) return false;
    const [taken] = yield* run(
      db
        .update(checkouts)
        .set({ failedJob: null })
        .where(and(eq(checkouts.checkoutId, checkoutId), eq(checkouts.failedJob, failedJob)))
        .returning({ checkoutId: checkouts.checkoutId }),
    );
    if (!taken) return false;
    return yield* Effect.tapError(jobs.retry(failedJob, Deliver, { checkoutId }), () =>
      gaveUp(checkoutId, failedJob),
    );
  });

  return {
    find,
    byKey,
    byPayment,
    bySession,
    planLate,
    reservation,
    reserve,
    heard,
    claim,
    release,
    deliver,
    accept,
    close,
    checkAt,
    delivered,
    recordDelivery,
    applied,
    gaveUp,
    resume,
    forget,
    retry,
  };
}
export type Checkouts = ReturnType<typeof openCheckouts>;
