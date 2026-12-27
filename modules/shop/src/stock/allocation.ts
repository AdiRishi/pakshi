import { isOneOf, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { LineRow } from "../orders/rows.ts";
import { today } from "./free.ts";

export interface Shortage {
  readonly missing: number;
  readonly waiting: number;
  readonly late: number;
  readonly comesOn: string | null;
}
export const onShelf: Shortage = { missing: 0, waiting: 0, late: 0, comesOn: null };

const line = { id: LineRow.fields.id, order_id: LineRow.fields.order_id, short: Schema.Int };
const readAllocations = rowsOf(
  Schema.Union([
    Schema.Struct({ ...line, delivery: Schema.String, day: Schema.String, units: Schema.Int }),
    Schema.Struct({ ...line, delivery: Schema.Null, day: Schema.Null, units: Schema.Null }),
  ]),
);

/**
 * Number the pieces beyond the shelf from zero. A line and a delivery each cover an interval of
 * those numbers. Only their overlap waits for that delivery. Rank all orders before filtering.
 */
export const allocation = Effect.fnUntraced(function* (variants: Statement<object>) {
  const { sql } = yield* Database;
  const rows = yield* readAllocations(sql`WITH wanted AS (
      SELECT l.id, l.order_id, l.variant, l.to_send,
        -v.stock - sum(l.to_send) OVER (
          PARTITION BY l.variant ORDER BY o.number DESC, l.position DESC ROWS UNBOUNDED PRECEDING
        ) AS start
      FROM shop_variants v CROSS JOIN shop_order_lines l ON l.variant = v.id AND l.to_send > 0
        JOIN shop_orders o ON o.id = l.order_id
      WHERE v.stock < 0 AND v.id IN (${variants})
    ), supply AS (
      SELECT id, variant, day, units,
        sum(units) OVER (PARTITION BY variant ORDER BY day, id) AS finish
      FROM shop_expected WHERE received IS NULL AND sells = 1 AND variant IN (${variants})
    )
    SELECT w.id, w.order_id, min(w.to_send, w.start + w.to_send) AS short,
      s.id AS delivery, s.day,
      min(w.start + w.to_send, s.finish) - max(w.start, s.finish - s.units) AS units
    FROM wanted w LEFT JOIN supply s ON s.variant = w.variant AND s.finish > w.start
      AND s.finish - s.units < w.start + w.to_send
    WHERE w.start + w.to_send > 0 ORDER BY s.day`);
  const now = yield* today;
  const lines = new Map<string, Shortage>();
  const orders = new Map<string, Set<string>>();
  const dates = new Map<string, string>();
  for (const { id, order_id, short, delivery, day, units } of rows) {
    const previous = lines.get(id) ?? onShelf;
    const waiting = previous.waiting + (delivery === null ? 0 : units);
    const late = previous.late + (day !== null && day < now ? units : 0);
    lines.set(id, { missing: short - waiting, waiting, late, comesOn: day });
    if (day !== null) dates.set(order_id, day);
    if (delivery !== null) {
      const buyers = orders.get(delivery) ?? new Set();
      buyers.add(order_id);
      orders.set(delivery, buyers);
    }
  }
  return {
    orders,
    dates,
    of: ({ id }: Pick<LineRow, "id">) => lines.get(id) ?? onShelf,
  };
});

export const missingOf = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const variants = sql`SELECT variant FROM shop_order_lines
    WHERE ${isOneOf(sql, "order_id", orders)} AND to_send > 0`;
  return (yield* allocation(variants)).of;
});

export const notHere = ({ missing, waiting }: Shortage) => missing + waiting;
