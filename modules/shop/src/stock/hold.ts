import { refuseIf } from "@repo/data";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { heldByOthers } from "../orders/held.ts";
import { soldOut } from "../refusals.ts";
import { available } from "./free.ts";

/** Stops a batch if a draft keeps more than there is, beside what these others keep. */
export const checkHeldStock = Effect.fnUntraced(function* (order: string, others: "all" | "older") {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  return refuse(
    soldOut,
    sql`SELECT 1 FROM shop_holds h LEFT JOIN shop_variants v ON v.id = h.key
      WHERE h.order_id = ${order} AND h.kind = 'stock'
        AND (v.id IS NULL OR ${yield* available} < h.amount + ${yield* heldByOthers("stock", "h.key", order, others)})`,
  );
});

/** Ends what a draft keeps of something that isn't there any more, because staff have counted less. */
export const dropLostStock = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return sql<object>`DELETE FROM shop_holds AS h WHERE order_id = ${order} AND kind = 'stock'
    AND amount > (SELECT ${yield* available} - ${yield* heldByOthers("stock", "v.id", order)}
      FROM shop_variants v WHERE v.id = h.key)`;
});

/** Keeps at least so many of each for a draft. */
export const holdStock = Effect.fnUntraced(function* (
  order: string,
  things: readonly { readonly variant: string; readonly quantity: number }[],
) {
  const { sql } = yield* Database;
  const list = JSON.stringify(things.map(({ variant, quantity }) => [variant, quantity]));
  return sql<object>`INSERT INTO shop_holds (order_id, kind, key, amount)
    SELECT ${order}, 'stock', value ->> 0, sum(value ->> 1) FROM json_each(${list}) GROUP BY 3
    ON CONFLICT DO UPDATE SET amount = max(amount, excluded.amount)`;
});
