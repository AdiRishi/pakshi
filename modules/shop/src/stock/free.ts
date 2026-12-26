import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { heldByOthers } from "../orders/held.ts";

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
