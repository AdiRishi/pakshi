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

const line = {
  id: LineRow.fields.id,
  order_id: LineRow.fields.order_id,
  short: Schema.Int,
  item: Schema.String,
  perUnit: Schema.Int,
};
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
export const allocation = Effect.fnUntraced(function* (items: Statement<object>) {
  const { sql } = yield* Database;
  const rows = yield* readAllocations(sql`WITH wanted AS (
      SELECT l.id, l.order_id, c.item, c.units AS perUnit, l.to_send*c.units AS needed,
        -i.stock - sum(l.to_send*c.units) OVER (
          PARTITION BY c.item ORDER BY o.number DESC, l.position DESC ROWS UNBOUNDED PRECEDING
        ) AS start
      FROM shop_items i JOIN shop_order_components c ON c.item=i.id
        JOIN shop_order_lines l ON l.variant=c.variant AND l.order_id=c.order_id AND l.to_send>0
        JOIN shop_orders o ON o.id = l.order_id
      WHERE i.stock < 0 AND i.id IN (${items})
    ), supply AS (
      SELECT id, variant, day, units,
        sum(units) OVER (PARTITION BY variant ORDER BY day, id) AS finish
      FROM shop_expected WHERE received IS NULL AND sells = 1 AND variant IN (${items})
    )
    SELECT w.id,w.item,w.perUnit,w.order_id, min(w.needed, w.start + w.needed) AS short,
      s.id AS delivery, s.day,
      min(w.start + w.needed, s.finish) - max(w.start, s.finish - s.units) AS units
    FROM wanted w LEFT JOIN supply s ON s.variant = w.item AND s.finish > w.start
      AND s.finish - s.units < w.start + w.needed
    WHERE w.start + w.needed > 0 ORDER BY s.day`);
  const now = yield* today;
  const lines = new Map<string, Shortage>();
  const orders = new Map<string, Set<string>>();
  const dates = new Map<string, string>();
  for (const [id, parts] of Map.groupBy(rows, (row) => row.id)) {
    let shortage = 0;
    let missing = 0;
    let late = 0;
    let comesOn: string | null = null;
    for (const lots of Map.groupBy(parts, (row) => row.item).values()) {
      const first = lots[0];
      if (!first) continue;
      const { short, perUnit, order_id } = first;
      let supplied = 0;
      let overdue = 0;
      for (const { delivery, day, units } of lots) {
        if (delivery === null) continue;
        supplied += units;
        if (day < now) overdue += units;
        if (!comesOn || comesOn < day) comesOn = day;
        if ((dates.get(order_id) ?? "") < day) dates.set(order_id, day);
        const buyers = orders.get(delivery) ?? new Set();
        buyers.add(order_id);
        orders.set(delivery, buyers);
      }
      shortage = Math.max(shortage, Math.ceil(short / perUnit));
      missing = Math.max(missing, Math.ceil((short - supplied) / perUnit));
      late = Math.max(late, Math.ceil(overdue / perUnit));
    }
    const waiting = shortage - missing;
    lines.set(id, {
      missing,
      waiting,
      late: Math.min(late, waiting),
      comesOn: waiting ? comesOn : null,
    });
  }
  return {
    orders,
    dates,
    of: ({ id }: Pick<LineRow, "id">) => lines.get(id) ?? onShelf,
  };
});

export const missingOf = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const items = sql`SELECT item FROM shop_order_components
    WHERE ${isOneOf(sql, "order_id", orders)}`;
  return (yield* allocation(items)).of;
});

export const notHere = ({ missing, waiting }: Shortage) => missing + waiting;
