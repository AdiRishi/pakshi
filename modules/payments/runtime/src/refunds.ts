import type { PaymentProvider, PaymentRefund, RefundRequest } from "@pakshi/payment-service";
import { purchase, type Attempt, type PaidCheckout } from "@repo/checkout";
import { Clock, Effect, Schema } from "effect";

import {
  creditReceipt,
  leaseMillis,
  nextCheck,
  type Database,
  type Paid,
  type Checkout,
} from "./checkouts.js";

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
  CHECK (status != 'succeeded' OR refund_id IS NOT NULL)
) STRICT`;

export const due = `CREATE INDEX IF NOT EXISTS payments_refunds_due
  ON payments_refunds(status, due_at) WHERE notified_at IS NULL`;

const columns = `checkout_id AS checkoutId, idempotency_key AS idempotencyKey,
  amount, reference, created_at AS createdAt, refund_id AS refundId, status, lease`;

export const Refund = Schema.Struct({
  checkoutId: Schema.NonEmptyString,
  idempotencyKey: Schema.NonEmptyString,
  reference: Schema.NonEmptyString,
  amount: Schema.Natural,
  createdAt: Schema.Natural,
  refundId: Schema.NullOr(Schema.NonEmptyString),
  status: Schema.Literals(["pending", "succeeded", "failed"]),
  lease: Schema.NullOr(Schema.String),
});
type Refund = typeof Refund.Type;
const decode = Schema.decodeUnknownSync(Schema.NullOr(Refund));

function requestFor(row: Paid, refund: Refund): RefundRequest {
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

async function issue(row: Paid, refund: Refund, adapter: NonNullable<PaymentProvider["refunds"]>) {
  const request = requestFor(row, refund);
  let id = refund.refundId;
  if (!id) {
    const result = await adapter.start(request);
    if (result.status === "rejected") return { refundId: null, status: "failed" as const };
    if (!matches(result, request, null)) return null;
    id = result.id;
    if (result.status === "pending") return { refundId: id, status: result.status };
  }
  const current = await adapter.read(request, id);
  return { refundId: id, status: matches(current, request, id) ? current.status : "pending" };
}

export function verifiedTotal(db: Database, checkoutId: string) {
  return db
    .prepare(`SELECT sum(amount) AS refunded FROM payments_refunds
    WHERE checkout_id = ? AND status = 'succeeded'`)
    .bind(checkoutId)
    .first<number>("refunded");
}

export function makeRefunds(
  { db, onRefund }: Options,
  findCheckout: (checkoutId: string) => Promise<Checkout | null>,
  account: (attempt: Attempt) => PaymentProvider | undefined,
) {
  async function total(checkoutId: string) {
    return (await verifiedTotal(db, checkoutId)) ?? 0;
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
    const result =
      adapter &&
      (yield* Effect.orElseSucceed(
        Effect.tryPromise(() => issue(row, claimed, adapter)),
        () => null,
      ));
    const status = result?.status ?? "pending";
    yield* Effect.promise(() =>
      db
        .prepare(`UPDATE payments_refunds
      SET status = ?, refund_id = ?, lease = NULL, due_at = ?
      WHERE reference = ? AND lease = ?`)
        .bind(
          status,
          result?.refundId ?? claimed.refundId,
          status === "pending" ? nextCheck(claimed.createdAt, now) : 0,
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
    if (row.terms.amount === 0) {
      // A zero-due sale has one local reversal and no merchant transaction.
      yield* Effect.promise(() =>
        db
          .prepare(`INSERT INTO payments_refunds
          (checkout_id, idempotency_key, amount, reference, created_at, refund_id, status)
          VALUES (?, ?, 0, ?, ?, ?, 'succeeded') ON CONFLICT DO NOTHING`)
          .bind(checkoutId, idempotencyKey, crypto.randomUUID(), now, creditReceipt(checkoutId))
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
      if (row?.status !== "paid") continue;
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

  return { refund, drain, total };
}
