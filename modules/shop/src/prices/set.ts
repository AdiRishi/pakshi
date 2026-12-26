import { refuseIf } from "@repo/data";
import { priceFields } from "@repo/definition";
import { inEnglish } from "@repo/definition/texts";
import type { WireMoney } from "@repo/definition/wire";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { type ProductVariant, takeVariants } from "../catalogue/variants.ts";
import { shopOfSite } from "../site.ts";
import { maybeMinor } from "../staff/amounts.ts";
import { forStaff } from "../texts/staff/index.ts";

interface Changed {
  readonly from: WireMoney | null;
  readonly to: WireMoney | null;
}
export interface PriceChange extends ProductVariant {
  readonly price?: Changed | undefined;
  readonly recommended?: Changed | undefined;
}

/**
 * Statements that change prices, for the transaction of whoever saves them. It stops if a colleague
 * has written another price since `from`. The same change again does nothing.
 */
export const settingPrices = Effect.fnUntraced(function* (changes: readonly PriceChange[]) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const refuse = yield* refuseIf;
  const listed = JSON.stringify(changes.map(({ product, variant }) => ({ product, variant })));
  const taken = yield* takeVariants(
    sql`SELECT value ->> 'product' AS product, value ->> 'variant' AS variant
      FROM json_each(${listed})`,
  );
  const other = staffRefusal("condition", forStaff.said("price.changed"));
  const setting = yield* Effect.forEach(
    changes,
    Effect.fnUntraced(function* ({ variant, price, recommended }) {
      const isHere = sql`variant = ${variant} AND currency = ${currency}`;
      const statements: Statement<object>[] = [
        sql`INSERT INTO shop_prices (variant, currency, is_staffs)
          VALUES (${variant}, ${currency}, 1) ON CONFLICT DO UPDATE SET is_staffs = 1`,
      ];
      for (const [column, change] of [
        ["price", price],
        ["recommended", recommended],
      ] as const) {
        if (!change) continue;
        const [from, to] = [yield* maybeMinor(change.from), yield* maybeMinor(change.to)];
        const now = sql.literal(column);
        statements.push(
          refuse(
            other,
            sql`SELECT 1 FROM shop_prices WHERE ${isHere}
              AND ${now} IS NOT ${from} AND ${now} IS NOT ${to}`,
          ),
          sql`UPDATE shop_prices SET ${now} = ${to} WHERE ${isHere}`,
        );
      }
      return statements;
    }),
  );
  return [
    ...taken,
    ...setting.flat(),
    refuse(
      staffRefusal("invalid", forStaff.said("price.needed")),
      sql`SELECT 1 FROM json_each(${listed}) c JOIN shop_variants v ON v.id = c.value ->> 'variant'
        LEFT JOIN shop_prices p ON p.variant = v.id AND p.currency = ${currency}
        WHERE v.on_sale = 1 AND p.price IS NULL`,
    ),
  ];
});

/** Refuses to publish a variant that nobody has given a price, beside the place where it is missing. */
export const refuseWithoutPrice = Effect.fnUntraced(function* (
  shown: readonly { readonly entry: string; readonly item: string }[],
) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const priced = yield* sql<{ variant: string }>`SELECT variant FROM shop_prices
    WHERE currency = ${currency} AND price IS NOT NULL
      AND variant IN (SELECT value FROM json_each(${JSON.stringify(shown.map(({ item }) => item))}))`;
  const known = new Set(priced.map(({ variant }) => variant));
  const says = forStaff.said("price.missing");
  const problems = [...Map.groupBy(shown, ({ entry }) => entry).values()].flatMap((variants) =>
    variants.flatMap(({ item }, index) =>
      known.has(item)
        ? []
        : [
            {
              field: "variants",
              path: `variants.${index + 1}.price`,
              label: priceFields(currency).price.label,
              message: inEnglish(says),
              says,
            },
          ],
    ),
  );
  if (problems.length)
    return yield* staffRefusal("invalid", says, { fields: ["variants"], problems });
});

/** Gives a copy of a product the prices of the original, variant for variant. */
export const copyPrices = Effect.fnUntraced(function* (
  product: string,
  pairs: readonly (readonly [from: string, to: string])[],
) {
  const { sql, batch } = yield* Database;
  const listed = JSON.stringify(pairs);
  const taken = yield* takeVariants(
    sql`SELECT ${product} AS product, value ->> 1 AS variant FROM json_each(${listed})`,
  );
  yield* batch([
    ...taken,
    sql`INSERT INTO shop_prices (variant, currency, price, recommended, is_staffs)
      SELECT c.value ->> 1, p.currency, p.price, p.recommended, 1
      FROM json_each(${listed}) c JOIN shop_prices p ON p.variant = c.value ->> 0
      WHERE true ON CONFLICT DO NOTHING`,
  ]);
});

interface Imported extends ProductVariant {
  readonly price: WireMoney | null;
  readonly recommended: WireMoney | null;
}

/** Writes what the file of an import says. What staff have written since stays. */
export const importPrices = Effect.fnUntraced(function* (prices: readonly Imported[]) {
  const { sql, batch } = yield* Database;
  const { currency } = yield* shopOfSite;
  const rows = yield* Effect.forEach(prices, ({ price, recommended, ...one }) =>
    Effect.map(Effect.all([maybeMinor(price), maybeMinor(recommended)]), ([amount, suggested]) => ({
      ...one,
      amount,
      suggested,
    })),
  );
  const listed = JSON.stringify(rows);
  const taken = yield* takeVariants(
    sql`SELECT value ->> 'product' AS product, value ->> 'variant' AS variant
      FROM json_each(${listed})`,
  );
  yield* batch([
    ...taken,
    sql`INSERT INTO shop_prices (variant, currency, price, recommended, is_staffs)
      SELECT value ->> 'variant', ${currency}, value ->> 'amount', value ->> 'suggested', 0
      FROM json_each(${listed}) WHERE true
      ON CONFLICT DO UPDATE SET price = coalesce(excluded.price, shop_prices.price), recommended = excluded.recommended
        WHERE is_staffs = 0`,
  ]);
});
