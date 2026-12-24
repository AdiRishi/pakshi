import type { PaymentProvider, PaymentRefund, RefundRequest } from "@pakshi/payment-service";
import { paymentRequest, type Attempt } from "@repo/checkout";
import { Clock, Effect, Option, Schema } from "effect";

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

export interface VerifiedRefund {
  readonly refundId: string;
  /** The total returned to the buyer in minor units, including lost disputes. */
  readonly refunded: number;
  /** Goes up each time the total changes, which it can do in both directions. */
  readonly change: number;
}

export interface Options {
  readonly db: Database;
  /**
   * Apply the total idempotently by checkoutId, even if fulfilment needs a retry. The total falls
   * when the buyer's bank returns a refund or the merchant wins back a lost dispute.
   */
  readonly onRefund: (purchase: Paid, refund: VerifiedRefund) => Effect.Effect<void, string>;
}

export const table = `CREATE TABLE IF NOT EXISTS payments_refunds (
  reference TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'refund' CHECK (kind IN ('refund', 'dispute')),
  checkout_id TEXT NOT NULL REFERENCES payments_checkouts(checkout_id),
  idempotency_key TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  created_at INTEGER NOT NULL,
  refund_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  due_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  -- When a total that includes this refund was first sent to the other modules.
  counted_at INTEGER,
  -- When the other modules applied the total for the current status.
  notified_at INTEGER,
  UNIQUE (checkout_id, idempotency_key),
  UNIQUE (checkout_id, refund_id),
  CHECK (status != 'succeeded' OR refund_id IS NOT NULL)
) STRICT`;

export const due = `CREATE INDEX IF NOT EXISTS payments_refunds_due
  ON payments_refunds(status, due_at) WHERE notified_at IS NULL`;

const columns = `checkout_id AS checkoutId, idempotency_key AS idempotencyKey,
  kind, amount, reference, created_at AS createdAt, refund_id AS refundId, status, lease`;

export const Refund = Schema.Struct({
  checkoutId: Schema.NonEmptyString,
  idempotencyKey: Schema.NonEmptyString,
  reference: Schema.NonEmptyString,
  kind: Schema.Literals(["refund", "dispute"]),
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

/** Null until a refund succeeds. A sale with nothing due can have one of zero. */
export async function verifiedTotal(db: Database, checkoutId: string) {
  return db
    .prepare(
      "SELECT refunded, refund_change AS change FROM payments_checkouts WHERE checkout_id = ?",
    )
    .bind(checkoutId)
    .first<{ refunded: number | null; change: number }>();
}

/**
 * Follows every write that can change a refund's status, in the same batch. A dispute can cover
 * money that an earlier refund already returned, so the charge caps the total.
 */
function recount(db: Database, checkoutId: string) {
  return db
    .prepare(`UPDATE payments_checkouts AS c
      SET refunded = t.refunded, refund_change = refund_change + 1
      FROM (SELECT min(json_extract(terms, '$.quote.amount'), (
        SELECT sum(amount) FROM payments_refunds WHERE checkout_id = ?1 AND status = 'succeeded'
      )) AS refunded FROM payments_checkouts WHERE checkout_id = ?1) t
      WHERE c.checkout_id = ?1 AND c.refunded IS NOT t.refunded`)
    .bind(checkoutId);
}

export function makeRefunds(
  { db, onRefund }: Options,
  findCheckout: (checkoutId: string) => Promise<Checkout | null>,
  account: (attempt: Attempt) => PaymentProvider | undefined,
) {
  async function total(checkoutId: string) {
    return (await verifiedTotal(db, checkoutId))?.refunded ?? 0;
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

  /** Copies the merchant's refunds and disputes. Returns false if the merchant didn't answer. */
  const sync = Effect.fnUntraced(function* (row: Checkout, paymentId: string) {
    if (row.terms.quote.amount === 0) return true;
    const adapter = account(row);
    if (!adapter) return false;
    const { checkoutId } = row;
    const reversals = yield* Effect.option(
      Effect.tryPromise(() => adapter.reversals(paymentRequest(row), paymentId)),
    );
    if (Option.isNone(reversals)) return false;
    if (reversals.value.length === 0) return true;
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.promise(() =>
      db.batch([
        ...reversals.value.map(({ id, kind, reference, amount, status }) =>
          db
            .prepare(`INSERT INTO payments_refunds
          (reference, kind, checkout_id, idempotency_key, amount, created_at, refund_id, status)
          SELECT coalesce((SELECT reference FROM payments_refunds
              WHERE checkout_id = ?2 AND (refund_id = ?1 OR reference = ?3)), ?1),
            ?4, ?2, 'merchant:' || ?1, ?5, ?6, ?1, ?7 WHERE true
          ON CONFLICT (reference) DO UPDATE SET refund_id = excluded.refund_id, status = excluded.status,
            notified_at = NULL,
            due_at = CASE excluded.status WHEN 'pending' THEN payments_refunds.due_at ELSE 0 END
          WHERE payments_refunds.amount = excluded.amount AND (payments_refunds.status = 'pending'
            -- The buyer's bank can return a refund that the merchant had confirmed.
            OR (payments_refunds.status = 'succeeded' AND excluded.status = 'failed')
            -- Without an ID it was saved as refused, but the merchant made it after all.
            OR (payments_refunds.status = 'failed' AND payments_refunds.refund_id IS NULL))`)
            .bind(id, checkoutId, reference, kind, amount, now, status),
        ),
        recount(db, checkoutId),
      ]),
    );
    return true;
  });

  const issue = Effect.fnUntraced(function* (row: Paid, refund: Refund) {
    const adapter = account(row)?.refunds;
    if (!adapter) return;
    const request = requestFor(row, refund);
    const result = yield* Effect.option(Effect.tryPromise(() => adapter.start(request)));
    if (Option.isNone(result)) return;
    const { value } = result;
    if (value.status !== "rejected" && !matches(value, request)) return;
    const [refundId, status] =
      value.status === "rejected" ? [null, "failed"] : [value.id, value.status];
    yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`UPDATE payments_refunds SET refund_id = ?, status = ?
      WHERE reference = ? AND status = 'pending'`)
          .bind(refundId, status, refund.reference),
        recount(db, row.checkoutId),
      ]),
    );
  });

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
    if (claimed.refundId) yield* sync(row, row.paymentId);
    else yield* issue(row, claimed);
    yield* Effect.promise(() =>
      db
        .prepare(`UPDATE payments_refunds
      SET lease = NULL, due_at = CASE status WHEN 'pending' THEN ? ELSE 0 END
      WHERE reference = ? AND lease = ?`)
        .bind(nextCheck(claimed.createdAt, now), claimed.reference, claimed.lease)
        .run(),
    );
  });

  const refund = Effect.fnUntraced(function* (input: RefundInput): Effect.fn.Return<RefundResult> {
    if (!valid(input)) return { status: "invalid" };
    const { checkoutId, idempotencyKey, amount } = input;
    const row = yield* Effect.promise(() => findCheckout(checkoutId));
    if (row?.status !== "paid") return { status: "unpaid" };
    const now = yield* Clock.currentTimeMillis;
    if (row.terms.quote.amount === 0 && amount !== 0) return { status: "excess" };
    if (row.terms.quote.amount !== 0 && amount === 0) return { status: "invalid" };
    if (row.terms.quote.amount === 0) {
      // A zero-due sale has one local reversal and no merchant transaction.
      yield* Effect.promise(() =>
        db.batch([
          db
            .prepare(`INSERT INTO payments_refunds
          (checkout_id, idempotency_key, amount, reference, created_at, refund_id, status)
          VALUES (?, ?, 0, ?, ?, ?, 'succeeded') ON CONFLICT DO NOTHING`)
            .bind(checkoutId, idempotencyKey, crypto.randomUUID(), now, creditReceipt(checkoutId)),
          recount(db, checkoutId),
        ]),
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
          .bind(checkoutId, idempotencyKey, amount, reference, now, row.terms.quote.amount)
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
        SET lease = hex(randomblob(16)), due_at = ?1 + ?2,
          counted_at = CASE status WHEN 'succeeded' THEN coalesce(counted_at, ?1) ELSE counted_at END
        WHERE reference = (
          SELECT r.reference FROM payments_refunds r JOIN payments_checkouts c USING (checkout_id)
          WHERE (r.status = 'succeeded' OR (r.status = 'failed' AND r.counted_at IS NOT NULL))
            AND r.notified_at IS NULL AND r.due_at <= ?1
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
      const verified = yield* Effect.promise(() => verifiedTotal(db, row.checkoutId));
      if (!verified) continue;
      const { refunded, change } = verified;
      const delivered = yield* Effect.isSuccess(
        onRefund(row, { refundId: claim.refundId, refunded: refunded ?? 0, change }),
      );
      if (delivered)
        yield* Effect.promise(() =>
          db
            .prepare(`UPDATE payments_refunds
        SET notified_at = ?, lease = NULL WHERE reference = ? AND lease = ? AND status = ?`)
            .bind(now, claim.reference, claim.lease, claim.status)
            .run(),
        );
    }
  });

  return { refund, sync, drain, total };
}
