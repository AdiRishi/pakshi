import { refuseIf } from "@repo/data";
import { Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { soldOut } from "../refusals.ts";

export interface Item {
  readonly variant: string;
  readonly quantity: number;
}

/**
 * How many of these variants a buyer can have now. `null` for one that nobody counts. What others
 * are paying for is taken off, and what this order keeps isn't. One that isn't there has none.
 */
export const freeStock = Effect.fnUntraced(function* (
  variants: readonly string[],
  order: string | null = null,
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* sql<{ id: string; free: number | null }>`SELECT v.id, v.stock - coalesce(
      (SELECT sum(h.quantity) FROM shop_held h
        WHERE h.variant = v.id AND h.until > ${now} AND h.order_id <> ${order ?? ""}), 0) AS free
    FROM json_each(${JSON.stringify([...new Set(variants)])}) wanted
      JOIN shop_variants v ON v.id = wanted.value`;
  const known = new Map(rows.map(({ id, free }) => [id, free === null ? null : Math.max(0, free)]));
  return (variant: string) => (known.has(variant) ? (known.get(variant) ?? null) : 0);
});

/** Whether that many can be had, as `freeStock` says it. */
export const fits = (free: number | null, quantity = 1) => free === null || free >= quantity;

/** Some things, for `keepStock`. The same variant can be there twice, with different wishes. */
export const listed = Effect.fnUntraced(function* (items: readonly Item[]) {
  const { sql } = yield* Database;
  const list = JSON.stringify(items.map(({ variant, quantity }) => [variant, quantity]));
  return sql<Item>`SELECT value ->> 0 AS variant, sum(value ->> 1) AS quantity
    FROM json_each(${list}) GROUP BY 1`;
});

/** The things that an order has lines for, also if the same batch writes them. */
export const thingsOf = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return sql<Item>`SELECT variant, sum(quantity) AS quantity FROM shop_order_lines
    WHERE order_id = ${order} GROUP BY variant`;
});

/**
 * Keeps things for an order until a time. The batch fails with `soldOut` if they aren't there. An
 * order keeps its place in the queue while it wants no more than before, so that nobody who is
 * paying loses anything to somebody who came later.
 *
 * - "all" replaces what the order had.
 * - "more" leaves what it had, because somebody may be paying for that in another tab.
 */
export const keepStock = Effect.fnUntraced(function* (
  order: string,
  wanted: Statement<Item>,
  until: number,
  instead: "all" | "more" = "all",
) {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  const now = yield* Clock.currentTimeMillis;
  return [
    ...(instead === "all"
      ? [
          sql<object>`DELETE FROM shop_held WHERE order_id = ${order}
            AND variant NOT IN (SELECT variant FROM (${wanted}))`,
        ]
      : []),
    // Two can come in the same millisecond, and the second one is still the second.
    sql<object>`INSERT INTO shop_held (variant, order_id, quantity, since, until)
      SELECT w.variant, ${order}, w.quantity,
        max(${now}, 1 + coalesce((SELECT max(since) FROM shop_held
          WHERE variant = w.variant), 0)), ${until} FROM (${wanted}) w
      WHERE true
      ON CONFLICT (variant, order_id) DO UPDATE SET
        since = CASE WHEN until > ${now} AND quantity >= excluded.quantity
          THEN since ELSE excluded.since END,
        quantity = ${
          instead === "all"
            ? sql.literal("excluded.quantity")
            : sql`CASE WHEN until > ${now} THEN max(quantity, excluded.quantity)
              ELSE excluded.quantity END`
        },
        until = max(until, excluded.until)`,
    // Its own things count at any time, because late money can come when they are kept no longer.
    refuse(
      soldOut,
      `SELECT 1 FROM shop_held h LEFT JOIN shop_variants v ON v.id = h.variant
        WHERE h.order_id = ? AND (v.id IS NULL OR v.stock < (SELECT sum(o.quantity)
          FROM shop_held o WHERE o.variant = h.variant
            AND (o.order_id = h.order_id OR o.until > ?) AND o.since <= h.since))`,
      [order, now],
    ),
  ];
});

export const releaseStock = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return sql<object>`DELETE FROM shop_held WHERE order_id = ${order}`;
});

/** Takes what an order keeps out of the stock, because it is sold. */
export const sellStock = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return [
    sql<object>`UPDATE shop_variants AS v SET stock = stock - (SELECT h.quantity FROM shop_held h
        WHERE h.order_id = ${order} AND h.variant = v.id)
      WHERE id IN (SELECT variant FROM shop_held WHERE order_id = ${order})`,
    yield* releaseStock(order),
  ];
});
