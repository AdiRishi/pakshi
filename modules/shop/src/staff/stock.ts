import { Call, Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { takeVariants } from "../catalogue/variants.ts";
import type { StaffInput, StaffOutput } from "../contract/staff.ts";
import { refuseWith, saveOnce } from "./refuse.ts";

export const showStock = Effect.fnUntraced(function* ({ products }: StaffInput<"shop.stock">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  // The orders that wait are few, and the sold ones many, so it starts from those that wait.
  return yield* sql<StaffOutput<"shop.stock">[number]>`WITH waiting AS (
      SELECT l.variant, sum(l.quantity - l.returned) AS quantity FROM shop_orders o
        CROSS JOIN shop_order_lines l ON l.order_id = o.id WHERE o.state = 'paid' GROUP BY l.variant)
    SELECT v.product, v.id AS variant, v.stock,
      coalesce((SELECT sum(quantity) FROM shop_held h
        WHERE h.variant = v.id AND h.until > ${now}), 0) AS held,
      coalesce((SELECT quantity FROM waiting w WHERE w.variant = v.id), 0) AS "toSend"
    FROM json_each(${JSON.stringify(products)}) wanted
      JOIN shop_variants v ON v.product = wanted.value`;
});

export const changeStock = Effect.fnUntraced(function* ({
  once,
  changes,
}: StaffInput<"shop.change_stock">) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const { staff } = yield* Call;
  const at = yield* Clock.currentTimeMillis;
  const known = JSON.stringify(changes.map(({ product, variant }) => [product, variant]));
  const taken = yield* takeVariants(
    sql`SELECT value ->> 0 AS product, value ->> 1 AS variant FROM json_each(${known})`,
  );
  const statements = changes.flatMap(({ variant, from, to }) => [
    sql<object>`INSERT INTO shop_stock_changes ${sql.insert({
      once,
      variant,
      from_stock: from,
      to_stock: to,
      at,
      by: staff?.name ?? null,
    })}`,
    ...(from === null || to === null
      ? [sql<object>`UPDATE shop_variants SET stock = ${to} WHERE id = ${variant}`]
      : [
          refuse(
            {
              en: "Somebody bought some of these in the meantime, so fewer than none would be left. Look at the number again.",
              fr: "Quelqu'un en a acheté entre-temps, il en resterait donc moins que zéro. Vérifiez à nouveau le nombre.",
            },
            `SELECT 1 FROM shop_variants WHERE id = ? AND stock + ? < 0`,
            [variant, to - from],
          ),
          // It is empty if a colleague stopped counting these, and stays so.
          sql<object>`UPDATE shop_variants SET stock = stock + ${to - from} WHERE id = ${variant}`,
        ]),
  ]);
  yield* saveOnce([...taken, ...statements], "shop_stock_changes.");
  return null;
});

export const listStockChanges = Effect.fnUntraced(function* ({
  variant,
}: StaffInput<"shop.stock_changes">) {
  const { sql } = yield* Database;
  return yield* sql<StaffOutput<"shop.stock_changes">[number]>`SELECT from_stock AS "from",
      to_stock AS "to", at, by FROM shop_stock_changes WHERE variant = ${variant}
    ORDER BY at DESC LIMIT 50`;
});
