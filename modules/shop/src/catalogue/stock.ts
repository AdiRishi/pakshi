import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** How much other drafts than this one keep now. `key` is the column of the variant or the code. */
export const heldByOthers = Effect.fnUntraced(function* (
  kind: "stock" | "code",
  key: string,
  order: string | null,
  which: "all" | "older" = "all",
) {
  const { sql } = yield* Database;
  const older = sql`AND o.rowid < (SELECT rowid FROM shop_orders WHERE id = ${order})`;
  return sql`coalesce((SELECT sum(x.amount) FROM shop_holds x JOIN shop_orders o ON o.id = x.order_id
    WHERE x.kind = ${kind} AND x.key = ${sql.literal(key)}
      AND o.held_until > ${yield* Clock.currentTimeMillis} AND o.id <> ${order ?? ""} ${which === "older" ? older : sql``}), 0)`;
});

/**
 * How many of these variants a buyer can have now. `null` for one that nobody counts. What others
 * are paying for is taken off, and what this order keeps isn't. One that isn't there has none.
 */
export const freeStock = Effect.fnUntraced(function* (
  variants: readonly string[],
  order: string | null = null,
) {
  const { sql } = yield* Database;
  const rows = yield* sql<{ id: string; free: number | null }>`SELECT v.id,
      v.stock - ${yield* heldByOthers("stock", "v.id", order)} AS free
    FROM json_each(${JSON.stringify([...new Set(variants)])}) wanted
      JOIN shop_variants v ON v.id = wanted.value`;
  const known = new Map(rows.map(({ id, free }) => [id, free === null ? null : Math.max(0, free)]));
  return (variant: string) => (known.has(variant) ? (known.get(variant) ?? null) : 0);
});

/** Whether that many can be had, as `freeStock` says it. */
export const fits = (free: number | null, quantity = 1) => free === null || free >= quantity;
