import { Call, Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { offeredBy } from "../catalogue/product.ts";
import { takeVariants } from "../catalogue/variants.ts";
import type { StaffInput, StaffOutput } from "../contract/staff.ts";
import { pageOf, pageSize } from "../finding/pages.ts";
import { refuseWith, saveOnce } from "./refuse.ts";

/** What staff see of a variant `v`. */
const standing = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  return sql`v.product, v.id AS variant, v.stock,
    coalesce((SELECT sum(quantity) FROM shop_held h
      WHERE h.variant = v.id AND h.until > ${yield* Clock.currentTimeMillis}), 0) AS held,
    coalesce((SELECT sum(to_send) FROM shop_order_lines l
      WHERE l.variant = v.id AND l.to_send > 0), 0) AS "toSend"`;
});

export const showStock = Effect.fnUntraced(function* ({ products }: StaffInput<"shop.stock">) {
  const { sql } = yield* Database;
  return yield* sql<StaffOutput<"shop.stock">[number]>`SELECT ${yield* standing()}
    FROM json_each(${JSON.stringify(products)}) wanted
      JOIN shop_variants v ON v.product = wanted.value`;
});

type Low = StaffOutput<"shop.low_stock">["items"][number];

export const listLowStock = Effect.fnUntraced(function* ({
  atMost,
  cursor,
}: StaffInput<"shop.low_stock">) {
  const { sql } = yield* Database;
  const [counted = "", stock = "", last = ""] = cursor?.split(" ") ?? [];
  const rows = yield* sql<Omit<Low, "title" | "options" | "isCounted"> & { counted: number }>`
    SELECT ${yield* standing()}, v.counted FROM shop_variants v
    WHERE v.on_sale = 1 AND v.stock IS NOT NULL AND (v.counted, v.stock) <= (1, ${atMost})
      AND ${
        cursor === null
          ? sql`1`
          : sql`(v.counted, v.stock, v.id) > (${Number(counted)}, ${Number(stock)}, ${last})`
      }
    ORDER BY v.counted, v.stock, v.id LIMIT ${pageSize + 1}`;
  const { items, nextCursor } = pageOf(rows, (row) => [row.counted, row.stock, row.variant]);
  const [language] = (yield* Call).release.definition.languages;
  const offered = yield* offeredBy(
    items.map(({ product }) => product),
    language,
  );
  return {
    items: items.map(({ counted: isCounted, ...row }): Low => {
      const { title = "", options = {} } = offered.get(row.variant) ?? {};
      return { ...row, isCounted: isCounted === 1, title, options };
    }),
    nextCursor,
  };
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
      ? [sql<object>`UPDATE shop_variants SET stock = ${to}, counted = 1 WHERE id = ${variant}`]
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
          sql<object>`UPDATE shop_variants SET stock = stock + ${to - from}, counted = 1
            WHERE id = ${variant}`,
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
