import { Attempt, Terms } from "@repo/checkout";
import { Effect, Schema } from "effect";

import type { Database } from "./checkouts.js";
import type { CheckoutModules } from "./fulfilment.js";
import { Refund, type RefundInput } from "./refunds.js";

export const PaymentList = Schema.Struct({
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  status: Schema.optionalKey(
    Schema.Literals(["pending", "paid", "expired", "rejected", "refunding", "refunded", "failed"]),
  ),
  cursor: Schema.optionalKey(Attempt.fields.checkoutId),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
});
export type PaymentList = typeof PaymentList.Type;
const validList = Schema.is(PaymentList);

const row = Schema.Struct({
  checkoutId: Attempt.fields.checkoutId,
  createdAt: Attempt.fields.createdAt,
  buyer: Attempt.fields.buyer,
  terms: Schema.fromJsonString(Terms),
  status: Schema.Literals(["pending", "paid", "expired", "rejected"]),
  paymentId: Schema.NullOr(Schema.NonEmptyString),
  fulfilled: Schema.BooleanFromBit,
  attempts: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        kind: Refund.fields.kind,
        createdAt: Refund.fields.createdAt,
        refundId: Refund.fields.refundId,
        status: Refund.fields.status,
        amount: Schema.Natural,
        applied: Schema.BooleanFromBit,
      }),
    ),
  ),
});
type Row = typeof row.Type;
const decode = Schema.decodeUnknownSync(Schema.NullOr(row));
const decodeRows = Schema.decodeUnknownSync(Schema.Array(row));
const decodeReview = Schema.decodeUnknownSync(
  Schema.NullOr(Schema.Struct({ ...row.fields, retry: Schema.BooleanFromBit })),
);

const columns = `c.checkout_id AS checkoutId, c.created_at AS createdAt, c.buyer, c.terms,
  c.status,
  CASE WHEN json_extract(c.terms, '$.amount') > 0 THEN c.payment_id END AS paymentId,
  c.fulfilled_at IS NOT NULL AS fulfilled,
  (SELECT json_group_array(json_object(
    'kind', r.kind, 'amount', r.amount, 'createdAt', r.created_at,
    'refundId', CASE WHEN r.amount > 0 THEN r.refund_id END,
    'status', r.status, 'applied', r.notified_at IS NOT NULL
  ) ORDER BY r.created_at, r.rowid) FROM payments_refunds r
    WHERE r.checkout_id = c.checkout_id) AS attempts`;

function balance({ attempts, terms }: Row) {
  let refunded = 0;
  let pending = 0;
  let applying = false;
  let disputed = false;
  let full = false;
  let overturned = false;
  for (const attempt of attempts) {
    if (attempt.status === "pending") {
      pending += attempt.amount;
      disputed ||= attempt.kind === "dispute";
    }
    if (attempt.status === "succeeded") {
      refunded = Math.min(refunded + attempt.amount, terms.amount);
      applying ||= !attempt.applied;
      // A zero-due sale is reversed only once there is a successful local refund.
      full = refunded === terms.amount;
    }
    overturned ||= attempt.kind === "dispute" && attempt.status === "failed" && attempt.applied;
  }
  const failed = attempts.findLast(({ kind }) => kind === "refund")?.status === "failed";
  return { refunded, pending, applying, disputed, overturned: overturned && !full, full, failed };
}

function history(row: Row) {
  const totals = balance(row);
  const open = row.status === "paid" && !totals.pending && !totals.applying && !totals.full;
  // Staff reviewing the same balance share a key, including across tabs or a lost reply.
  const nextKey = open ? `staff:${row.checkoutId}:${row.attempts.length}` : null;
  return { ...totals, nextKey, attempts: row.attempts };
}

function summary({ checkoutId, createdAt, terms, status, fulfilled }: Row) {
  const { title, amount, currency } = terms;
  return { checkoutId, createdAt, title, amount, currency, status, fulfilled };
}

function filter(status: NonNullable<PaymentList["status"]>) {
  switch (status) {
    case "pending":
    case "paid":
    case "expired":
    case "rejected":
      return `c.status = '${status}'`;
    case "refunding":
      return `EXISTS (SELECT 1 FROM payments_refunds r WHERE r.checkout_id = c.checkout_id
        AND r.status != 'failed' AND r.notified_at IS NULL)`;
    case "refunded":
      return `EXISTS (SELECT 1 FROM payments_refunds r WHERE r.checkout_id = c.checkout_id
        AND r.status = 'succeeded')`;
    case "failed":
      return `(SELECT r.status FROM payments_refunds r
        WHERE r.checkout_id = c.checkout_id AND r.kind = 'refund'
        ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) = 'failed'`;
  }
}

export function staffPayments(db: Database, review?: CheckoutModules["commerce"]["review"]) {
  const list = Effect.fnUntraced(function* (input: PaymentList = {}) {
    if (!validList(input)) return yield* Effect.fail("invalid" as const);
    const { q, status, cursor, limit = 25 } = input;
    const conditions: string[] = [];
    const values: string[] = [];
    const search = q?.trim();
    if (search) {
      conditions.push(`(instr(lower(c.checkout_id), lower(?1)) OR instr(lower(c.payment_id), lower(?1))
        OR instr(lower(json_extract(c.terms, '$.title')), lower(?1))
        OR instr(lower(json_extract(c.terms, '$.offer')), lower(?1))
        OR instr(lower(json_extract(c.terms, '$.fulfilment.customerId')), lower(?1))
        OR instr(lower(json_extract(c.terms, '$.fulfilment.recipientId')), lower(?1))
        OR EXISTS (SELECT 1 FROM payments_refunds r WHERE r.checkout_id = c.checkout_id
          AND instr(lower(r.refund_id), lower(?1))))`);
      values.push(search);
    }
    if (status) conditions.push(filter(status));
    if (cursor) {
      conditions.push(`(c.created_at, c.checkout_id) < (
        SELECT created_at, checkout_id FROM payments_checkouts WHERE checkout_id = ?)`);
      values.push(cursor);
    }
    const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
    const rows = yield* Effect.promise(() =>
      db
        .prepare(`SELECT ${columns} FROM payments_checkouts c ${where}
        ORDER BY c.created_at DESC, c.checkout_id DESC LIMIT ?`)
        .bind(...values, limit + 1)
        .all(),
    );
    const items = decodeRows(rows.results.slice(0, limit)).map((item) => ({
      ...summary(item),
      balance: balance(item),
    }));
    return {
      items,
      nextCursor: rows.results.length > limit ? (items.at(-1)?.checkoutId ?? null) : null,
    };
  });

  const get = Effect.fnUntraced(function* ({ checkoutId }: Pick<Attempt, "checkoutId">) {
    const item = decode(
      yield* Effect.promise(() =>
        db
          .prepare(`SELECT ${columns} FROM payments_checkouts c WHERE c.checkout_id = ?`)
          .bind(checkoutId)
          .first(),
      ),
    );
    if (!item) return null;
    const {
      terms: { offer, fulfilment },
      paymentId,
      buyer,
    } = item;
    const sale =
      review && fulfilment.kind === "order" && !fulfilment.collection
        ? yield* review({ buyer, quoteId: fulfilment.reference })
        : null;
    const quote = sale?.terms;
    return {
      ...summary(item),
      offer,
      paymentId,
      kind: quote ? ("cart" as const) : fulfilment.kind,
      recipientId:
        fulfilment.kind === "order" ? (fulfilment.recipientId ?? null) : fulfilment.customerId,
      giftCard: sale?.state === "released" ? 0 : (quote?.giftCard ?? 0),
      giftReturned: sale?.giftReturned ?? 0,
      hasGoods: quote ? quote.delivery !== null : fulfilment.kind === "order",
      hasAccess: quote
        ? quote.lines.some((line) => line.fulfilment.kind === "access")
        : fulfilment.kind !== "order",
      balance: history(item),
    };
  });

  const balances = Effect.fnUntraced(function* (checkoutIds: readonly string[]) {
    const rows = yield* Effect.promise(() =>
      db
        .prepare(`SELECT ${columns} FROM payments_checkouts c
        WHERE c.status = 'paid' AND c.checkout_id IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(checkoutIds))
        .all(),
    );
    return new Map(decodeRows(rows.results).map((item) => [item.checkoutId, balance(item)]));
  });

  const reviewRefund = Effect.fnUntraced(function* ({
    checkoutId,
    idempotencyKey,
  }: Pick<RefundInput, "checkoutId" | "idempotencyKey">) {
    const item = decodeReview(
      yield* Effect.promise(() =>
        db
          .prepare(`SELECT ${columns}, EXISTS (
          SELECT 1 FROM payments_refunds r WHERE r.checkout_id = c.checkout_id AND r.idempotency_key = ?
        ) AS retry FROM payments_checkouts c WHERE c.checkout_id = ?`)
          .bind(idempotencyKey, checkoutId)
          .first(),
      ),
    );
    if (item?.status !== "paid") return "unpaid" as const;
    if (item.retry) return null;
    const { full, nextKey } = history(item);
    if (full) return "excess" as const;
    return nextKey === idempotencyKey ? null : ("conflict" as const);
  });

  return { list, get, balances, reviewRefund };
}
