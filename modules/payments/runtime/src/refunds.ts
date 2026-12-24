import type { PaymentProvider, PaymentRefund, RefundRequest } from "@pakshi/payment-service";
import type { Database, Jobs, Statement } from "@pakshi/runtime";
import type { RefundInput, RefundResult } from "@repo/payments-contract";
import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  creditReceipt,
  dateOr,
  isPaid,
  leaseMillis,
  nextCheck,
  paymentRequest,
  type Account,
  type Checkout,
  type Checkouts,
  type Paid,
} from "./checkouts.js";
import { CheckRefunds } from "./jobs.js";
import { checkouts, refunds } from "./tables.js";

export type Refund = typeof refunds.$inferSelect;

/** Stands for the provider's ID of a refund that staff settled, if the provider never gave one. */
export const byHand = (reference: string) => "by-hand:" + reference;

function requestFor(row: Paid, refund: Refund): RefundRequest {
  const { checkoutId, sessionId, paymentId, terms } = row;
  return {
    payment: {
      status: "paid",
      id: sessionId,
      checkoutId,
      paymentId,
      amount: terms.quote.amount,
      currency: terms.quote.currency,
    },
    reference: refund.reference,
    amount: refund.amount,
    createdAt: refund.createdAt,
  };
}

function matches(result: PaymentRefund, request: RefundRequest) {
  return (
    Boolean(result.id) &&
    result.amount === request.amount &&
    result.currency === request.payment.currency &&
    result.paymentId === request.payment.paymentId
  );
}

export function openRefunds(
  { db, run, batch }: Database["Service"],
  jobs: Jobs["Service"],
  { find, deliver, heard }: Pick<Checkouts, "find" | "deliver" | "heard">,
  account: (key: Account) => PaymentProvider | undefined,
) {
  const checkAt = (checkoutId: string, at: number) =>
    jobs.save(CheckRefunds, { checkoutId }, { key: checkoutId, at: new Date(at) });

  /**
   * Follows every write that can change a refund's status, in the same batch. A dispute can cover
   * money that an earlier refund already returned, so the charge caps the total.
   */
  const recount = Effect.fnUntraced(function* (checkoutId: string) {
    const now = yield* Clock.currentTimeMillis;
    const total = sql`(SELECT min(json_extract(c.terms, '$.quote.amount'), (
      SELECT sum(r.amount) FROM payments_refunds r
        WHERE r.checkout_id = c.checkout_id AND r.status = 'succeeded'))
      FROM payments_checkouts c WHERE c.checkout_id = ${checkoutId})`;
    return [
      db.run(sql`UPDATE ${checkouts} SET refunded = ${total}, refund_change = refund_change + 1,
          outstanding = 1
        WHERE checkout_id = ${checkoutId} AND refunded IS NOT ${total}`),
      db.run(sql`UPDATE ${refunds} SET counted_at = coalesce(counted_at, ${now}), counted_in = (
          SELECT refund_change FROM payments_checkouts WHERE checkout_id = ${checkoutId})
        WHERE checkout_id = ${checkoutId} AND status = 'succeeded' AND counted_in IS NULL`),
      db.run(sql`UPDATE ${refunds} SET undone_at = ${now}
        WHERE checkout_id = ${checkoutId} AND status = 'failed' AND counted_at IS NOT NULL
          AND undone_at IS NULL`),
      yield* deliver(checkoutId),
    ] satisfies Statement[];
  });

  const total = (checkoutId: string) => Effect.map(find(checkoutId), (row) => row?.refunded ?? 0);

  const get = Effect.fnUntraced(function* ({ checkoutId, idempotencyKey }: RefundInput) {
    const [refund] = yield* run(
      db
        .select()
        .from(refunds)
        .where(and(eq(refunds.checkoutId, checkoutId), eq(refunds.idempotencyKey, idempotencyKey))),
    );
    return refund;
  });

  /** Copies the merchant's refunds and disputes. Returns false if the merchant didn't answer. */
  const sync = Effect.fnUntraced(function* (row: Checkout, paymentId: string) {
    if (row.terms.quote.amount === 0) return true;
    const adapter = account(row);
    const { checkoutId } = row;
    const reversals = adapter
      ? yield* Effect.option(
          Effect.tryPromise(() => adapter.reversals(paymentRequest(row), paymentId)),
        )
      : Option.none();
    yield* heard(row, Option.isSome(reversals));
    if (Option.isNone(reversals)) return false;
    const [first, ...others] = reversals.value;
    if (!first) return true;
    const now = yield* Clock.currentTimeMillis;
    const save = ({ id, kind, reference, amount, status, returnedAt }: typeof first) =>
      db.run(sql`INSERT INTO ${refunds}
        (reference, kind, checkout_id, idempotency_key, amount, created_at, refund_id, status,
          counted_at)
        SELECT coalesce((SELECT reference FROM payments_refunds
            WHERE checkout_id = ${checkoutId} AND (refund_id = ${id} OR reference = ${reference})),
            ${id}),
          ${kind}, ${checkoutId}, ${"merchant:" + id}, ${amount}, ${now}, ${id}, ${status},
          ${status === "succeeded" ? dateOr(now, returnedAt) : null}
        WHERE true
        ON CONFLICT (reference) DO UPDATE
        SET refund_id = excluded.refund_id, status = excluded.status,
          settled_by = NULL, settled_at = NULL
        WHERE payments_refunds.amount = excluded.amount AND (payments_refunds.status = 'pending'
          -- The buyer's bank can return a refund that the merchant had confirmed.
          OR (payments_refunds.status = 'succeeded' AND excluded.status = 'failed')
          -- Without an ID it was saved as refused, but the merchant made it after all.
          OR (payments_refunds.status = 'failed' AND payments_refunds.refund_id IS NULL)
          -- Staff recorded it by hand while the merchant was silent.
          OR payments_refunds.settled_by IS NOT NULL)`);
    yield* batch([
      save(first),
      ...others.map(save),
      ...(yield* recount(checkoutId)),
      ...(reversals.value.some(({ status }) => status === "pending")
        ? [yield* checkAt(checkoutId, now + leaseMillis)]
        : []),
    ]);
    return true;
  });

  const issue = Effect.fnUntraced(function* (row: Paid, refund: Refund) {
    const adapter = account(row)?.refunds;
    const request = requestFor(row, refund);
    const result = adapter
      ? yield* Effect.option(Effect.tryPromise(() => adapter.start(request)))
      : Option.none();
    yield* heard(row, Option.isSome(result));
    if (Option.isNone(result)) return;
    const { value } = result;
    if (value.status !== "rejected" && !matches(value, request)) return;
    const outcome =
      value.status === "rejected"
        ? { refundId: null, status: "failed" as const }
        : { refundId: value.id, status: value.status, settledBy: null, settledAt: null };
    const open = eq(refunds.status, "pending");
    // A slow request can lose its lease. The refund it made counts, even if a repeat was refused
    // or staff recorded something else.
    const refused = and(eq(refunds.status, "failed"), isNull(refunds.refundId));
    const settledByStaff = isNotNull(refunds.settledBy);
    yield* batch([
      db
        .update(refunds)
        .set(outcome)
        .where(
          and(
            eq(refunds.reference, refund.reference),
            outcome.refundId ? or(open, refused, settledByStaff) : open,
          ),
        ),
      ...(yield* recount(row.checkoutId)),
    ]);
  });

  /**
   * Asks the provider about these unsettled refunds, one request at a time for each. A caller
   * that finds another at work leaves the refund to it.
   */
  const ask = Effect.fnUntraced(function* (row: Paid, unsettled: readonly Refund[]) {
    const now = yield* Clock.currentTimeMillis;
    const lease = crypto.randomUUID();
    const references = unsettled.map(({ reference }) => reference);
    const claimed = yield* run(
      db
        .update(refunds)
        .set({ lease, leaseEndsAt: now + leaseMillis })
        .where(
          and(
            inArray(refunds.reference, references),
            eq(refunds.status, "pending"),
            or(isNull(refunds.lease), lte(refunds.leaseEndsAt, now)),
          ),
        )
        .returning(),
    );
    for (const refund of claimed) if (!refund.refundId) yield* issue(row, refund);
    if (claimed.some(({ refundId }) => refundId)) yield* sync(row, row.paymentId);
    yield* run(
      db.update(refunds).set({ lease: null, leaseEndsAt: null }).where(eq(refunds.lease, lease)),
    );
  });

  const pending = (checkoutId: string) =>
    run(
      db
        .select()
        .from(refunds)
        .where(and(eq(refunds.checkoutId, checkoutId), eq(refunds.status, "pending"))),
    );

  /** Asks the provider about every refund it has not settled, then plans the next time. */
  const check = Effect.fnUntraced(function* (checkoutId: string) {
    const row = yield* find(checkoutId);
    if (!isPaid(row)) return;
    const unsettled = yield* pending(checkoutId);
    if (!unsettled.length) return;
    yield* ask(row, unsettled);
    const left = yield* pending(checkoutId);
    if (!left.length) return;
    const now = yield* Clock.currentTimeMillis;
    const newest = Math.max(...left.map(({ createdAt }) => createdAt));
    yield* batch([yield* checkAt(checkoutId, nextCheck(newest, now))]);
  });

  const refund = Effect.fnUntraced(function* (
    input: RefundInput,
  ): Effect.fn.Return<RefundResult, Error, Effect.Services<ReturnType<typeof check>>> {
    const { checkoutId, idempotencyKey, amount } = input;
    const row = yield* find(checkoutId);
    if (!isPaid(row)) return { status: "unpaid" };
    const charged = row.terms.quote.amount;
    if (charged === 0 && amount !== 0) return { status: "excess" };
    if (charged !== 0 && amount === 0) return { status: "invalid" };
    const now = yield* Clock.currentTimeMillis;
    const request = { checkoutId, idempotencyKey, amount, createdAt: now };
    if (charged === 0) {
      // A zero-due sale has one local reversal and no merchant transaction.
      yield* batch([
        db
          .insert(refunds)
          .values({
            ...request,
            reference: crypto.randomUUID(),
            refundId: creditReceipt(checkoutId),
            status: "succeeded",
          })
          .onConflictDoNothing(),
        ...(yield* recount(checkoutId)),
      ]);
    } else if (account(row)?.refunds) {
      yield* batch([
        db.run(sql`INSERT INTO ${refunds}
          (reference, checkout_id, idempotency_key, amount, created_at, status)
          SELECT ${crypto.randomUUID()}, ${checkoutId}, ${idempotencyKey}, ${amount}, ${now}, 'pending'
          WHERE ${amount} <= ${charged} - (SELECT coalesce(sum(amount), 0) FROM payments_refunds
            WHERE checkout_id = ${checkoutId} AND status != 'failed')
          ON CONFLICT (checkout_id, idempotency_key) DO NOTHING`),
        yield* checkAt(checkoutId, now + leaseMillis),
      ]);
    }
    const entry = yield* get(input);
    if (!entry) return { status: amount === 0 || account(row)?.refunds ? "excess" : "unsupported" };
    if (entry.amount !== amount) return { status: "conflict" };
    if (entry.status === "pending") yield* ask(row, [entry]);
    const current = entry.status === "pending" ? yield* get(input) : entry;
    return { status: current?.status ?? "pending", refunded: yield* total(checkoutId) };
  });

  /** Saves what staff saw in the provider's dashboard. Returns false if it was settled already. */
  const settle = Effect.fnUntraced(function* (
    checkoutId: string,
    reference: string,
    outcome: "returned" | "kept",
    settledBy: string,
  ) {
    const settledAt = yield* Clock.currentTimeMillis;
    const mine = and(
      eq(refunds.checkoutId, checkoutId),
      eq(refunds.reference, reference),
      eq(refunds.status, "pending"),
    );
    const [changed] = yield* batch([
      db
        .update(refunds)
        .set({
          settledBy,
          settledAt,
          ...(outcome === "kept"
            ? { status: "failed" }
            : { status: "succeeded", refundId: sql`coalesce(refund_id, ${byHand(reference)})` }),
        })
        .where(mine)
        .returning({ reference: refunds.reference }),
      ...(yield* recount(checkoutId)),
    ]);
    return changed.length > 0;
  });

  /** Starts the check of every unsettled refund that lost its own. */
  const resume = Effect.gen(function* () {
    const rows = yield* run(
      db
        .selectDistinct({ checkoutId: refunds.checkoutId })
        .from(refunds)
        .where(eq(refunds.status, "pending")),
    );
    for (const { checkoutId } of rows)
      yield* batch([yield* jobs.saveIfLost(CheckRefunds, { checkoutId }, checkoutId)]);
  });

  return { refund, sync, check, checkAt, settle, resume };
}
