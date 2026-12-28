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
  return sql`e.item = i.id AND e.received IS NULL AND e.sells = 1 AND NOT EXISTS (
    SELECT 1 FROM shop_expected late WHERE late.item = i.id AND late.received IS NULL
      AND late.sells = 1 AND late.day < ${yield* today})`;
});

export const advanceSales = Effect.gen(function* () {
  const { sql } = yield* Database;
  return sql`(SELECT coalesce(sum(e.units), 0) FROM shop_expected e WHERE ${yield* forSale})`;
});
/** What staff offer before it arrives, also while a late delivery pauses the orders for it. */
export const plannedSales = Effect.gen(function* () {
  const { sql } = yield* Database;
  return sql`(SELECT coalesce(sum(e.units), 0) FROM shop_expected e
    WHERE e.item = i.id AND e.received IS NULL AND e.sells = 1)`;
});
export const itemSupply = Effect.gen(function* () {
  const { sql } = yield* Database;
  return sql`(i.stock + ${yield* advanceSales})`;
});

export const available = Effect.gen(function* () {
  const { sql } = yield* Database;
  const held = yield* heldByOthers("stock", "i.id", null);
  return sql`(SELECT min(max(0,${yield* itemSupply} - ${held}) / c.units)
    FROM shop_components c JOIN shop_items i ON i.id=c.item WHERE c.variant=v.id)`;
});

const readStock = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    item: Schema.String,
    units: Schema.Int,
    free: Schema.NullOr(Schema.Int),
    counted: Schema.BooleanFromBit,
    arrivals: Schema.fromJsonString(
      Schema.Array(Schema.Struct({ day: Schema.String, units: Schema.Int })),
    ),
  }),
);

/** Each line consumes the same pool of components, including pieces shared by other variants. */
export const freeStock = Effect.fnUntraced(function* (
  variants: readonly string[],
  order: string | null = null,
) {
  const { sql } = yield* Database;
  const rows = yield* readStock(sql`
    SELECT c.variant,c.item,c.units,i.counted,${yield* itemSupply} - ${yield* heldByOthers("stock", "i.id", order)} AS free,
      (SELECT json_group_array(json_object('day',e.day,'units',e.units) ORDER BY e.day DESC)
        FROM shop_expected e WHERE ${yield* forSale}) AS arrivals
    FROM json_each(${JSON.stringify([...new Set(variants)])}) wanted
      JOIN shop_components c ON c.variant=wanted.value JOIN shop_items i ON i.id=c.item`);
  const known = Map.groupBy(rows, ({ variant }) => variant);
  const used = new Map<string, number>();
  return (variant: string, quantity: number, consume = false) => {
    const parts = known.get(variant) ?? [];
    let free = parts.length ? Infinity : 0;
    for (const part of parts) {
      if (part.free === null) continue;
      const left = part.free - (used.get(part.item) ?? 0);
      free = Math.min(free, Math.max(0, Math.floor(left / part.units)));
    }
    const given = Math.min(free, quantity);
    let waiting = 0;
    let comesOn: string | null = null;
    for (const part of parts) {
      if (part.free === null || !given) continue;
      const before = used.get(part.item) ?? 0;
      const end = before + given * part.units;
      if (consume) used.set(part.item, end);
      let left = part.free;
      for (const arrival of part.arrivals) {
        left -= arrival.units;
        if (left < end && (!comesOn || arrival.day > comesOn)) comesOn = arrival.day;
      }
      waiting = Math.max(waiting, Math.min(given, Math.ceil((end - left) / part.units)));
    }
    return {
      given,
      waiting,
      comesOn,
      isCounted: parts.length > 0 && parts.every((part) => part.counted),
    };
  };
});
