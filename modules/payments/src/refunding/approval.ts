import { wireMoney } from "@repo/definition/wire";
import { rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { keptOnce } from "../books/names.ts";
import { Cause, type Payment, RecordName, type Refund } from "../books/rows.ts";
import { Amount } from "../provider/values.ts";
import { totalOf } from "../rules/money.ts";

export const RefundTerms = Schema.Struct({ amount: Schema.NullOr(Amount), keep: Schema.Boolean });
const storedTerms = Schema.fromJsonString(RefundTerms);
const writeTerms = Schema.encodeSync(storedTerms);
const readRequests = rowsOf(Schema.Struct({ terms: storedTerms }));
const writeCause = Schema.encodeSync(Schema.fromJsonString(Cause));
const writeRemoved = Schema.encodeSync(Schema.fromJsonString(Schema.Array(RecordName)));

export const savedRefund = Effect.fnUntraced(function* (target: string, once: string) {
  const { sql } = yield* Books;
  const [saved] = yield* readRequests(sql`SELECT terms FROM payments_refund_requests
    WHERE target = ${target} AND once = ${yield* keptOnce(once)}`);
  return saved?.terms ?? null;
});

export const approve = Effect.fnUntraced(function* (cause: Cause) {
  const { sql } = yield* Books;
  const id = crypto.randomUUID();
  const at = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO payments_refund_approvals (id, cause, at) VALUES (${id}, ${writeCause(cause)}, ${at})`;
  return { id, at, cause };
});

export type Instructions = typeof RefundTerms.Type & {
  readonly once: string | null;
  readonly cause: Cause;
};

export const saveRequest = Effect.fnUntraced(function* (
  target: string,
  { once, amount, keep, cause }: Instructions,
  removed: readonly (typeof RecordName.Type)[],
  { request = crypto.randomUUID(), approval }: { request?: string; approval?: string } = {},
) {
  const { sql } = yield* Books;
  // Correcting an entry that never arrived needs replay protection but authorizes no refund.
  const decision = cause._tag === "mistake" ? null : (approval ?? (yield* approve(cause)).id);
  yield* sql`INSERT INTO payments_refund_requests ${sql.insert({
    id: request,
    approval: decision,
    target,
    once: once === null ? null : yield* keptOnce(once),
    terms: writeTerms({ amount, keep }),
    removed: writeRemoved(removed),
  })}`;
  return { request, approval: decision, cause, target, once };
});
export type Asked = Effect.Success<ReturnType<typeof saveRequest>>;

export const savePart = Effect.fnUntraced(function* ({
  request,
  paymentId,
  source,
  attemptId,
  amount,
  currency,
}: Pick<Refund, "request" | "paymentId" | "source" | "attemptId" | "amount" | "currency">) {
  const { sql } = yield* Books;
  yield* sql`INSERT INTO payments_refund_parts (request, payment_id, source, attempt_id, amount, currency)
    VALUES (${request}, ${paymentId}, ${source}, ${attemptId}, ${amount}, ${currency})`;
});

export const saveZero = Effect.fnUntraced(function* (request: string, payment: Payment) {
  const { sql } = yield* Books;
  yield* sql`INSERT INTO payments_refund_parts (request, payment_id, amount, currency)
    VALUES (${request}, ${payment.id}, 0, ${payment.currency})`;
});

const readParts = rowsOf(
  Schema.Struct({
    id: Schema.String,
    at: Schema.Int,
    cause: Schema.fromJsonString(Cause),
    terms: storedTerms,
    request: Schema.String,
    payment: Schema.String,
    source: Schema.NullOr(Schema.String),
    attempt: Schema.NullOr(Schema.String),
    amount: Schema.Int,
    currency: Schema.String,
  }),
);

export const approvalsOf = Effect.fnUntraced(function* ({ id }: Payment) {
  const { sql } = yield* Books;
  const rows = yield* readParts(sql`
    SELECT a.id, a.at, a.cause, r.terms, p.request, p.payment_id AS payment,
      p.source, p.attempt_id AS attempt, p.amount, p.currency
    FROM payments_refund_approvals a JOIN payments_refund_requests r ON r.approval = a.id
    JOIN payments_refund_parts p ON p.request = r.id
    WHERE (a.id, p.currency) IN (
      SELECT r.approval, p.currency FROM payments_refund_parts p JOIN payments_refund_requests r ON r.id = p.request
      WHERE p.payment_id = ${id} OR p.source = ${id})
    ORDER BY a.at, a.rowid, p.rowid`);
  const approvals = [];
  for (const parts of Map.groupBy(rows, (row) => row.id).values()) {
    const [first] = parts;
    if (!first) continue;
    approvals.push({
      id: first.id,
      at: first.at,
      cause: first.cause,
      keep: first.terms.keep,
      amount: wireMoney(totalOf(parts), first.currency),
      parts: parts.flatMap(({ payment, source, attempt, amount, currency }) =>
        source === null || attempt === null
          ? []
          : [{ payment, source, attempt, amount: wireMoney(amount, currency) }],
      ),
    });
  }
  return { approvals, byRequest: new Map(rows.map((row) => [row.request, row.id])) };
});
