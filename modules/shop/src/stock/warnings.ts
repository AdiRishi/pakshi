import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import type { stock } from "../contract/stock.ts";
import { forStaff } from "../texts/staff/index.ts";

export const stockSettings = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ low_at: Schema.Int, told_day: Schema.NullOr(Schema.String) }),
    execute: () => sql`SELECT low_at, told_day FROM shop_stock_settings`,
  });
  return yield* Effect.orDie(read());
});

/** Keep the first crossing until the stock recovers, even if the number changes again before the email. */
export const checkWarnings = Effect.fnUntraced(function* (which: Statement<object>) {
  const { sql } = yield* Database;
  return sql<object>`UPDATE shop_variants SET
      low_since = iif(low_since IS NULL, ${yield* Clock.currentTimeMillis}, NULL), low_told = 0
    WHERE ${which} AND (low_since IS NOT NULL) <>
      (on_sale = 1 AND counted = 1 AND stock IS NOT NULL
        AND stock < coalesce(low_at, (SELECT low_at FROM shop_stock_settings)))`;
});

const readUpdated = rowsOf(Schema.Struct({ id: Schema.String }));

export const setWarnings = Effect.fn("stock.setWarnings")(function* ({
  usual,
  changes,
}: InputOf<typeof stock, "set_warnings">) {
  const { sql } = yield* Database;
  const ids = changes.map(({ variant }) => variant);
  if (new Set(ids).size !== ids.length)
    return yield* staffRefusal("invalid", forStaff.said("stock.twice"));
  const which = isOneOf(sql, "id", ids);
  if (changes.length) {
    const updated = yield* readUpdated(sql`UPDATE shop_variants SET low_at = value ->> 'lowAt'
      FROM json_each(${JSON.stringify(changes)}) WHERE shop_variants.id = value ->> 'variant'
      RETURNING id`);
    if (updated.length !== changes.length) {
      const found = new Set(updated.map(({ id }) => id));
      for (const id of ids)
        if (!found.has(id))
          return yield* staffRefusal("not_found", forStaff.said("stock.noVariant", { id }));
    }
  }
  if (usual !== undefined) yield* sql`UPDATE shop_stock_settings SET low_at = ${usual}`;
  yield* yield* checkWarnings(usual === undefined ? which : sql`(low_at IS NULL OR ${which})`);
});
