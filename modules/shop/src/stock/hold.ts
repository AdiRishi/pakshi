import { refuseIf } from "@repo/data";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { heldByOthers } from "../orders/held.ts";
import { soldOut } from "../refusals.ts";
import { itemSupply } from "./free.ts";

/** Stops a batch if a draft keeps more than there is, beside what these others keep. */
export const checkHeldStock = Effect.fnUntraced(function* (order: string, others: "all" | "older") {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  return refuse(
    soldOut,
    sql`SELECT 1 FROM shop_holds h LEFT JOIN shop_items i ON i.id = h.key
      WHERE h.order_id = ${order} AND h.kind = 'stock'
        AND (i.id IS NULL OR ${yield* itemSupply} < h.amount + ${yield* heldByOthers("stock", "h.key", order, others)})`,
  );
});

/** Ends what a draft keeps of something that isn't there any more, because staff have counted less. */
export const dropLostStock = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return sql<object>`DELETE FROM shop_holds AS h WHERE order_id = ${order} AND kind = 'stock'
    AND amount > (SELECT ${yield* itemSupply} - ${yield* heldByOthers("stock", "i.id", order)}
      FROM shop_items i WHERE i.id = h.key)`;
});

/** Keeps at least so many of each for a draft. */
export const holdStock = Effect.fnUntraced(function* (
  order: string,
  things: readonly { readonly variant: string; readonly quantity: number }[],
) {
  const { sql } = yield* Database;
  const list = JSON.stringify(things.map(({ variant, quantity }) => [variant, quantity]));
  return sql<object>`INSERT INTO shop_holds (order_id, kind, key, amount)
    SELECT ${order}, 'stock', c.item, sum((value ->> 1)*c.units) FROM json_each(${list})
      JOIN shop_components c ON c.variant=value ->> 0 GROUP BY c.item
    ON CONFLICT DO UPDATE SET amount = max(amount, excluded.amount)`;
});
