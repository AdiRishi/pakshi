import { exact, sumOf } from "@repo/definition/numbers/server";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import type { OrderPayment } from "@repo/payments/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { LineRow, OrderRow } from "./rows.ts";
import { countsAsFundingUse } from "./sales.ts";

const readAllocations = rowsOf(
  Schema.Struct({
    id: Schema.Int,
    payment: Schema.String,
    line: Schema.NullOr(Schema.String),
    amount: Schema.Int,
    remaining: Schema.Int,
    transferred: Schema.Int,
  }),
);

/** A revision can move an allocation or leave a credit. Earlier distributions stay in the history. */
export const allocationsFor = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const selected = isOneOf(sql, "order_id", orders);
  // Only the first transfer spends the original allocation. Cancelling an unpaid
  // upgrade at any depth releases its share back to that same allocation.
  const rows = yield* readAllocations(sql`WITH latest AS (
    SELECT order_id, payment, max(revision) AS revision FROM shop_order_allocations
      WHERE ${selected} GROUP BY order_id,payment
  ), used AS (
    SELECT a.order_id,a.payment,a.line,
      sum(CASE WHEN u.inherited IS NULL THEN u.amount ELSE 0 END)
        - sum(CASE WHEN ${sql.literal(countsAsFundingUse)} THEN 0 ELSE u.amount END) AS amount,
      sum(CASE WHEN u.request IS NOT NULL THEN u.amount ELSE 0 END) AS refunded
    FROM shop_order_allocations a JOIN shop_funding_uses u ON u.allocation=a.id
    WHERE ${selected} GROUP BY a.order_id,a.payment,a.line
  )
  SELECT a.id,a.payment,a.line,a.amount,a.amount-coalesce(u.amount,0) AS remaining,
    coalesce(u.amount-u.refunded,0) AS transferred
  FROM latest JOIN shop_order_allocations a USING(order_id,payment,revision)
    LEFT JOIN used u ON u.order_id=a.order_id AND u.payment=a.payment AND u.line IS a.line
  ORDER BY a.id`);
  return Map.groupBy(rows, (row) => row.payment);
});

export type Allocations = Effect.Success<ReturnType<typeof allocationsFor>>;

export function creditOn(payment: OrderPayment, allocations: Allocations) {
  if (payment.state !== "paid" || payment.isMistaken || payment.isCancelled) return 0;
  const parts = allocations.get(payment.id) ?? [];
  const unused = parts.find((part) => part.line === null)?.remaining ?? 0;
  if (!unused) return 0;
  // Refunds outside Shop use this receipt's unapplied credit first.
  const outside = exact(payment.refunded).minus(
    ...parts.map((part) => exact(part.amount).minus(part.remaining, part.transferred)),
  );
  const left = exact(unused).minus(Math.max(0, outside.units));
  return Math.max(0, Math.min(left.units, exact(payment.amount).minus(payment.refunded).units));
}

export const outstandingCredit = (payments: readonly OrderPayment[], allocations: Allocations) =>
  sumOf(payments.map((payment) => creditOn(payment, allocations)));

const readPieces = rowsOf(Schema.Struct({ line: Schema.String, value: Schema.Int }));

/** Preserve what each tender already covered before assigning any spare money. */
export const allocatePayments = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  payments: readonly OrderPayment[],
  parcel?: { id: string; payment: string },
) {
  const receipts = payments.filter((p) => p.state === "paid" && !p.isMistaken && p.amount > 0);
  if (!receipts.length) return;
  const { sql } = yield* Database;
  const known = yield* allocationsFor([order.id]);
  const unfilled = new Map(lines.map((line) => [line.id, line.value]));
  const tenders = receipts.map(({ id, amount }) => {
    const parts = new Map<string, number>();
    let left = amount;
    const take = (line: string, limit: number) => {
      const room = unfilled.get(line) ?? 0;
      const used = Math.min(room, left, limit);
      if (!used) return;
      unfilled.set(line, exact(room).minus(used).units);
      parts.set(line, sumOf([parts.get(line) ?? 0, used]));
      left = exact(left).minus(used).units;
    };
    const before = known.get(id) ?? [];
    for (const part of before) if (part.line !== null) take(part.line, part.amount);
    return { id, before, parts, take, unallocated: () => left };
  });
  for (const { id, before, parts, take, unallocated } of tenders) {
    if (parcel?.payment === id) {
      const pieces = yield* readPieces(sql`SELECT x.line_id AS line,x.value FROM shop_parcel_lines x
        JOIN shop_order_lines l ON l.id=x.line_id WHERE x.parcel_id=${parcel.id} ORDER BY l.position`);
      for (const piece of pieces) take(piece.line, piece.value);
    }
    for (const [line, room] of unfilled) {
      if (!unallocated()) break;
      take(line, room);
    }
    const changes = new Map<string | null, number>(parts);
    if (unallocated()) changes.set(null, unallocated());
    if (
      before.length === changes.size &&
      before.every((part) => changes.get(part.line) === part.amount)
    )
      continue;
    yield* sql`INSERT INTO shop_order_allocations(order_id,revision,payment,line,amount)
      SELECT ${order.id}, ${order.revision}, ${id}, value->>0, value->>1
      FROM json_each(${JSON.stringify([...changes])})`;
  }
});
