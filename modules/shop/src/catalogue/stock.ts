import { refuseIf } from "@repo/data";
import { Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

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

/** The same variant can be in an order twice, with different wishes. */
const summed = (items: readonly Item[]) =>
  [...Map.groupBy(items, ({ variant }) => variant)].map(
    ([variant, all]) => [variant, all.reduce((sum, { quantity }) => sum + quantity, 0)] as const,
  );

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
  items: readonly Item[],
  until: number,
  instead: "all" | "more" = "all",
) {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  const now = yield* Clock.currentTimeMillis;
  const wanted = JSON.stringify(summed(items));
  return [
    ...(instead === "all"
      ? [
          sql<object>`DELETE FROM shop_held WHERE order_id = ${order}
            AND variant NOT IN (SELECT value ->> 0 FROM json_each(${wanted}))`,
        ]
      : []),
    // Two can come in the same millisecond, and the second one is still the second.
    sql<object>`INSERT INTO shop_held (variant, order_id, quantity, since, until)
      SELECT value ->> 0, ${order}, value ->> 1,
        max(${now}, 1 + coalesce((SELECT max(since) FROM shop_held
          WHERE variant = value ->> 0), 0)), ${until} FROM json_each(${wanted})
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
    refuse(
      soldOut,
      `SELECT 1 FROM shop_held h LEFT JOIN shop_variants v ON v.id = h.variant
        WHERE h.order_id = ? AND (v.id IS NULL OR v.stock < (SELECT sum(o.quantity)
          FROM shop_held o WHERE o.variant = h.variant AND o.until > ?
            AND o.since <= h.since))`,
      [order, now],
    ),
  ];
});

/** The things that an order was made for, in the words of `keepStock`. */
export const itemsOf = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return yield* sql<Item>`SELECT variant, quantity FROM shop_order_lines
    WHERE order_id = ${order}`;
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
