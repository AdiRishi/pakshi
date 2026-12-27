import { dayOf } from "@repo/definition/values";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { heldByOthers } from "../orders/held.ts";

export const today = Effect.gen(function* () {
  return dayOf(yield* Clock.currentTimeMillis, (yield* Call).release.definition.timeZone);
});

/** The next incoming piece must have a date we can quote. A late batch needs a new date first. */
const forSale = Effect.gen(function* () {
  const { sql } = yield* Database;
  return sql`e.variant = v.id AND e.received IS NULL AND e.sells = 1 AND NOT EXISTS (
    SELECT 1 FROM shop_expected late WHERE late.variant = v.id AND late.received IS NULL
      AND late.sells = 1 AND late.day < ${yield* today})`;
});

export const available = Effect.gen(function* () {
  const { sql } = yield* Database;
  return sql`(v.stock + (SELECT coalesce(sum(e.units), 0) FROM shop_expected e WHERE ${yield* forSale}))`;
});

const stock = { id: Schema.String, free: Schema.NullOr(Schema.Finite) };
const readStock = rowsOf(
  Schema.Union([
    Schema.Struct({ ...stock, day: Schema.String, units: Schema.Int }),
    Schema.Struct({ ...stock, day: Schema.Null, units: Schema.Null }),
  ]),
);

/** Free after other drafts, and the day the last piece of a purchase is expected. */
export const freeStock = Effect.fnUntraced(function* (
  variants: readonly string[],
  order: string | null = null,
) {
  const { sql } = yield* Database;
  const rows = yield* readStock(sql`
    SELECT v.id, ${yield* available} - ${yield* heldByOthers("stock", "v.id", order)} AS free,
      e.day, e.units
    FROM json_each(${JSON.stringify([...new Set(variants)])}) wanted
      JOIN shop_variants v ON v.id = wanted.value
      LEFT JOIN shop_expected e ON ${yield* forSale}
    ORDER BY e.day DESC`);
  const known = Map.groupBy(rows, ({ id }) => id);
  const free = (variant: string) => {
    const row = known.get(variant)?.[0];
    return row?.free === null ? null : Math.max(0, row?.free ?? 0);
  };
  const expected = (variant: string, quantity: number, before = 0) => {
    let left = free(variant);
    const end = before + quantity;
    if (left === null || !quantity || end > left) return { comesOn: null, waiting: 0 };
    let comesOn: string | null = null;
    for (const row of known.get(variant) ?? []) {
      if (row.day === null) break;
      left -= row.units;
      if (left < end) comesOn ??= row.day;
    }
    return { comesOn, waiting: Math.min(quantity, Math.max(0, end - left)) };
  };
  return { free, expected };
});
