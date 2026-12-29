import { Database, rowsOf } from "@repo/module/runtime";
import type { OrderPayment } from "@repo/payments/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { LineRow, OrderRow } from "./rows.ts";

const readAllocations = rowsOf(
  Schema.Struct({
    payment: Schema.String,
    line: Schema.NullOr(Schema.String),
    amount: Schema.Int,
  }),
);

/** A revision can move an allocation or leave a credit. Earlier distributions stay in the history. */
export const allocationsOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const rows =
    yield* readAllocations(sql`SELECT a.payment, a.line, a.amount FROM shop_order_allocations a
    JOIN (SELECT payment, max(revision) AS revision FROM shop_order_allocations
      WHERE order_id=${id} GROUP BY payment) latest USING(payment,revision)
    WHERE a.order_id=${id} ORDER BY a.rowid`);
  return Map.groupBy(rows, (row) => row.payment);
});

type Allocations = Effect.Success<ReturnType<typeof allocationsOf>>;

export function creditOn(payment: OrderPayment, allocations: Allocations) {
  if (payment.state !== "paid" || payment.isMistaken || payment.isCancelled) return 0;
  const unused = allocations.get(payment.id)?.find((part) => part.line === null)?.amount ?? 0;
  return Math.max(0, unused - payment.refunded);
}

export const outstandingCredit = (payments: readonly OrderPayment[], allocations: Allocations) =>
  payments.reduce((sum, payment) => sum + creditOn(payment, allocations), 0);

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
  const known = yield* allocationsOf(order.id);
  const unfilled = new Map(lines.map((line) => [line.id, line.value]));
  const tenders = receipts.map(({ id, amount }) => {
    const parts = new Map<string, number>();
    let left = amount;
    const take = (line: string, limit: number) => {
      const room = unfilled.get(line) ?? 0;
      const used = Math.min(room, left, limit);
      if (!used) return;
      unfilled.set(line, room - used);
      parts.set(line, (parts.get(line) ?? 0) + used);
      left -= used;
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
