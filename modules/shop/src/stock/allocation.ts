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
      SELECT c.id, c.order_id, c.item, c.per_unit AS perUnit, c.units AS needed,
        -c.stock - sum(c.units) OVER (
          PARTITION BY c.item ORDER BY o.number DESC, c.position DESC ROWS UNBOUNDED PRECEDING
        ) AS start
      FROM shop_commitments c JOIN shop_orders o ON o.id = c.order_id
      WHERE c.stock < 0 AND c.item IN (${items})
    ), supply AS (
      SELECT id, item, day, units,
        sum(units) OVER (PARTITION BY item ORDER BY day, id) AS finish
      FROM shop_expected WHERE received IS NULL AND sells = 1 AND item IN (${items})
    )
    SELECT w.id,w.item,w.perUnit,w.order_id, min(w.needed, w.start + w.needed) AS short,
      s.id AS delivery, s.day,
      min(w.start + w.needed, s.finish) - max(w.start, s.finish - s.units) AS units
    FROM wanted w LEFT JOIN supply s ON s.item = w.item AND s.finish > w.start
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
