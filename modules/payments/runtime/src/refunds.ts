import type { PaymentProvider, PaymentRefund, RefundRequest } from "@pakshi/payment-service";
import { purchase, type Attempt, type PaidCheckout } from "@repo/checkout";
import { Clock, Effect, Schema } from "effect";

import { leaseMillis, type Database, type Paid, type Checkout } from "./checkouts.js";
import * as Recovery from "./recovery.js";

const Input = Schema.Struct({
  checkoutId: Schema.NonEmptyString,
  idempotencyKey: Schema.NonEmptyString.check(Schema.isTrimmed()),
  amount: Schema.Natural,
});
export type RefundInput = typeof Input.Type;
const valid = Schema.is(Input);

export type RefundResult =
  | { readonly status: "invalid" | "unpaid" | "unsupported" | "conflict" | "excess" }
  | { readonly status: PaymentRefund["status"]; readonly refunded: number };

export type RefundedCheckout = PaidCheckout & {
  readonly refundId: string;
  /** The total verified refund amount in minor units for this purchase. */
  readonly refunded: number;
};

export interface Options {
  readonly db: Database;
  readonly attempts: Recovery.Attempts;
  /** Apply each verified refund idempotently by checkoutId and refundId, even if fulfilment needs a retry. */
  readonly onRefund: (purchase: RefundedCheckout) => Effect.Effect<void, string>;
}

export const table = `CREATE TABLE IF NOT EXISTS payments_refunds (
  reference TEXT PRIMARY KEY,
  checkout_id TEXT NOT NULL REFERENCES payments_checkouts(checkout_id),
  idempotency_key TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  created_at INTEGER NOT NULL,
  refund_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  due_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  notified_at INTEGER,
  UNIQUE (checkout_id, idempotency_key),
  UNIQUE (checkout_id, refund_id),
  CHECK (status = 'pending' OR refund_id IS NOT NULL)
) STRICT`;

export const due = `CREATE INDEX IF NOT EXISTS payments_refunds_due
  ON payments_refunds(status, due_at) WHERE notified_at IS NULL`;

const columns = `checkout_id AS checkoutId, idempotency_key AS idempotencyKey,
  amount, reference, created_at AS createdAt, refund_id AS refundId, status, lease`;

const decode = Schema.decodeUnknownSync(
  Schema.NullOr(
    Schema.Struct({
      ...Recovery.Refund.fields,
      checkoutId: Schema.NonEmptyString,
      lease: Schema.NullOr(Schema.String),
    }),
  ),
);

function requestFor(row: Paid, refund: Recovery.Refund): RefundRequest {
  const { checkoutId, sessionId, paymentId, terms } = row;
  return {
    payment: {
      status: "paid",
      id: sessionId,
      checkoutId,
      paymentId,
      amount: terms.amount,
      currency: terms.currency,
    },
    reference: refund.reference,
    amount: refund.amount,
    createdAt: refund.createdAt,
  };
}

function matches(result: PaymentRefund, request: RefundRequest, id: string | null) {
  return (
    Boolean(result.id) &&
    (id === null || result.id === id) &&
    result.amount === request.amount &&
    result.currency === request.payment.currency &&
    result.paymentId === request.payment.paymentId
  );
}

async function reconcile(
  attempts: Recovery.Attempts,
  row: Paid,
  refund: Recovery.Refund,
  adapter: PaymentProvider["refunds"],
) {
  if (row.terms.amount === 0) return Recovery.reverseCredit(attempts, row, refund);
  if (!adapter) return null;
  const original = await Recovery.reserveRefund(attempts, row, refund);
  if (!original || original.status !== "pending") return original;
  if (refund.refundId && refund.refundId !== original.refundId) return null;
  const request = requestFor(row, original);
  let id = original.refundId;
  if (!id) {
    const result = await adapter.start(request);
    if (!matches(result, request, null)) return original;
    id = result.id;
    const pending = { ...original, refundId: id };
    if (!(await Recovery.identifyRefund(attempts, row.checkoutId, original.reference, id)))
      return original;
    if (result.status === "pending") return pending;
  }
  const current = await adapter.read(request, id);
  if (!matches(current, request, id)) return { ...original, refundId: id };
  if (
    current.status !== "pending" &&
    !(await Recovery.settleRefund(attempts, original.reference, current.status))
  )
    return null;
  return { ...original, refundId: id, status: current.status };
}

export function verifiedTotal(db: Database, checkoutId: string) {
  return db
    .prepare(`SELECT sum(amount) AS refunded FROM payments_refunds
    WHERE checkout_id = ? AND status = 'succeeded'`)
    .bind(checkoutId)
    .first<number>("refunded");
}

export function makeRefunds(
  { db, attempts, onRefund }: Options,
  findCheckout: (checkoutId: string) => Promise<Checkout | null>,
  account: (attempt: Attempt) => PaymentProvider | undefined,
  prepare?: (row: Paid) => Effect.Effect<boolean>,
) {
  async function total(checkoutId: string) {
    return (await verifiedTotal(db, checkoutId)) ?? 0;
  }

  async function restore(row: Attempt) {
    const saved = await Recovery.refunds(attempts, row);
    if (!saved.length) return;
    await db
      .prepare(`INSERT INTO payments_refunds
      (checkout_id, idempotency_key, reference, amount, created_at, refund_id, status)
      SELECT ?1, json_extract(value, '$.idempotencyKey'), json_extract(value, '$.reference'),
        json_extract(value, '$.amount'), json_extract(value, '$.createdAt'),
        json_extract(value, '$.refundId'), json_extract(value, '$.status')
      FROM json_each(?2) WHERE true
      ON CONFLICT(checkout_id, idempotency_key) DO UPDATE
      SET refund_id = excluded.refund_id, status = excluded.status, lease = NULL, due_at = 0
      WHERE payments_refunds.status = 'pending' AND payments_refunds.reference = excluded.reference
        AND (excluded.status != 'pending' OR
          (payments_refunds.refund_id IS NULL AND excluded.refund_id IS NOT NULL))`)
      .bind(row.checkoutId, JSON.stringify(saved))
      .run();
  }

  async function get({ checkoutId, idempotencyKey }: RefundInput) {
    return decode(
      await db
        .prepare(`SELECT ${columns} FROM payments_refunds
      WHERE checkout_id = ? AND idempotency_key = ?`)
        .bind(checkoutId, idempotencyKey)
        .first(),
    );
  }

  const check = Effect.fnUntraced(function* (row: Paid, reference: string, now: number) {
    const claimed = yield* Effect.promise(async () =>
      decode(
        await db
          .prepare(`UPDATE payments_refunds
      SET lease = hex(randomblob(16)), due_at = ?1 + ?2
      WHERE reference = ?3 AND status = 'pending' AND (lease IS NULL OR due_at <= ?1)
      RETURNING ${columns}`)
          .bind(now, leaseMillis, reference)
          .first(),
      ),
    );
    if (!claimed) return;
    const adapter = account(row)?.refunds;
    const result = yield* Effect.orElseSucceed(
      Effect.tryPromise(() => reconcile(attempts, row, claimed, adapter)),
      () => null,
    );
    const status = result?.status ?? "pending";
    yield* Effect.promise(() =>
      db
        .prepare(`UPDATE payments_refunds
      SET status = ?, refund_id = ?, lease = NULL, due_at = ?
      WHERE reference = ? AND lease = ?`)
        .bind(
          status,
          result?.refundId ?? claimed.refundId,
          status === "pending" ? now + leaseMillis : 0,
          claimed.reference,
          claimed.lease,
        )
        .run(),
    );
  });

  const refund = Effect.fnUntraced(function* (input: RefundInput): Effect.fn.Return<RefundResult> {
    if (!valid(input)) return { status: "invalid" };
    const { checkoutId, idempotencyKey, amount } = input;
    const row = yield* Effect.promise(() => findCheckout(checkoutId));
    if (row?.status !== "paid") return { status: "unpaid" };
    const now = yield* Clock.currentTimeMillis;
    if (row.terms.amount === 0 && amount !== 0) return { status: "excess" };
    if (row.terms.amount !== 0 && amount === 0) return { status: "invalid" };
    yield* Effect.promise(() => restore(row));
    if (row.terms.amount === 0) {
      // A zero-due sale has one local reversal and no merchant transaction.
      yield* Effect.promise(() =>
        db
          .prepare(`INSERT INTO payments_refunds
          (checkout_id, idempotency_key, amount, reference, created_at, refund_id)
          VALUES (?, ?, 0, ?, ?, ?) ON CONFLICT DO NOTHING`)
          .bind(
            checkoutId,
            idempotencyKey,
            crypto.randomUUID(),
            now,
            Recovery.creditReceipt(checkoutId),
          )
          .run(),
      );
    } else if (account(row)?.refunds) {
      const reference = crypto.randomUUID();
      yield* Effect.promise(() =>
        db
          .prepare(`INSERT INTO payments_refunds
        (checkout_id, idempotency_key, amount, reference, created_at)
        SELECT ?1, ?2, ?3, ?4, ?5
        WHERE ?3 <= ?6 - (SELECT coalesce(sum(amount), 0) FROM payments_refunds
          WHERE checkout_id = ?1 AND status != 'failed')
        ON CONFLICT (checkout_id, idempotency_key) DO NOTHING`)
          .bind(checkoutId, idempotencyKey, amount, reference, now, row.terms.amount)
          .run(),
      );
    }
    const entry = yield* Effect.promise(() => get(input));
    if (!entry) return { status: amount === 0 || account(row)?.refunds ? "excess" : "unsupported" };
    if (entry.amount !== amount) return { status: "conflict" };
    if (entry.status === "pending") yield* check(row, entry.reference, now);
    const current = entry.status === "pending" ? yield* Effect.promise(() => get(input)) : entry;
    return {
      status: current?.status ?? "pending",
      refunded: yield* Effect.promise(() => total(checkoutId)),
    };
  });

  const drain = Effect.fnUntraced(function* (now: number) {
    const pending = yield* Effect.promise(() =>
      db
        .prepare(`SELECT r.reference, r.checkout_id AS checkoutId
          FROM payments_refunds r JOIN payments_checkouts c USING (checkout_id)
          WHERE r.status = 'pending' AND r.notified_at IS NULL AND r.due_at <= ?
            AND c.status = 'paid'
          ORDER BY r.due_at, r.rowid LIMIT 10`)
        .bind(now)
        .all<{ reference: string; checkoutId: string }>(),
    );
    for (const { reference, checkoutId } of pending.results) {
      const row = yield* Effect.promise(() => findCheckout(checkoutId));
      if (row?.status === "paid") yield* check(row, reference, now);
    }
    for (let i = 0; i < 10; i++) {
      const claim = yield* Effect.promise(async () =>
        decode(
          await db
            .prepare(`UPDATE payments_refunds
        SET lease = hex(randomblob(16)), due_at = ?1 + ?2
        WHERE reference = (
          SELECT r.reference FROM payments_refunds r JOIN payments_checkouts c USING (checkout_id)
          WHERE r.status = 'succeeded' AND r.notified_at IS NULL AND r.due_at <= ?1
            AND c.status = 'paid'
          ORDER BY r.due_at, r.rowid LIMIT 1
        ) RETURNING ${columns}`)
            .bind(now, leaseMillis)
            .first(),
        ),
      );
      if (!claim?.refundId) break;
      const row = yield* Effect.promise(() => findCheckout(claim.checkoutId));
      if (row?.status !== "paid" || (prepare && !(yield* prepare(row)))) continue;
      const refunded = yield* Effect.promise(() => total(row.checkoutId));
      const delivered = yield* Effect.isSuccess(
        onRefund({
          ...purchase(row, row.paymentId),
          refundId: claim.refundId,
          refunded,
        }),
      );
      if (delivered)
        yield* Effect.promise(() =>
          db
            .prepare(`UPDATE payments_refunds
        SET notified_at = ?, lease = NULL WHERE reference = ? AND lease = ?`)
            .bind(now, claim.reference, claim.lease)
            .run(),
        );
    }
  });

  return { refund, drain, restore, total };
}
