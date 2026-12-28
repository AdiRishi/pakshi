import { refuseIf } from "@repo/data";
import { priceFields } from "@repo/definition";
import { inEnglish } from "@repo/definition/texts";
import type { WireMoney } from "@repo/definition/wire";
import { Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { type ProductVariant, takeVariants } from "../catalogue/variants.ts";
import type { StaffInput } from "../contract/staff.ts";
import { shopOfSite } from "../site.ts";
import { maybeMinor } from "../staff/amounts.ts";
import { forStaff } from "../texts/staff/index.ts";
import { marketById } from "./markets.ts";

/**
 * Statements that change prices, for the transaction of whoever saves them. It stops if a colleague
 * has written another price since `from`. The same change again does nothing.
 */
export const settingPrices = Effect.fnUntraced(function* (
  changes: StaffInput<"shop.set_prices">["changes"],
  market = "default",
) {
  const { sql } = yield* Database;
  const { currency } = yield* marketById(market);
  const refuse = yield* refuseIf;
  const taken = yield* takeVariants(changes);
  const ids = changes.map(({ variant }) => variant);
  const other = staffRefusal("condition", forStaff.said("price.changed"));
  const setting = yield* Effect.forEach(
    changes,
    Effect.fnUntraced(function* ({ variant, price, recommended }) {
      const isHere = sql`variant = ${variant} AND market = ${market} AND currency = ${currency}`;
      const statements: Statement<object>[] = [
        sql`INSERT INTO shop_prices (variant, market, currency, is_staffs)
          VALUES (${variant}, ${market}, ${currency}, 1) ON CONFLICT DO UPDATE SET is_staffs = 1`,
      ];
      for (const [column, change] of [
        ["price", price],
        ["recommended", recommended],
      ] as const) {
        if (!change) continue;
        const [from, to] = [
          yield* maybeMinor(change.from, currency),
          yield* maybeMinor(change.to, currency),
        ];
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
  if (market !== "default") return [...taken, ...setting.flat()];
  return [
    ...taken,
    ...setting.flat(),
    refuse(
      staffRefusal("invalid", forStaff.said("price.needed")),
      sql`SELECT 1 FROM shop_variants v
        LEFT JOIN shop_prices p ON p.variant = v.id AND p.market = 'default' AND p.currency = ${currency}
        WHERE ${isOneOf(sql, "v.id", ids)} AND v.on_sale = 1 AND p.price IS NULL`,
    ),
  ];
});

const readPriced = rowsOf(Schema.Struct({ variant: Schema.String }));

/** Refuses to publish a variant that nobody has given a price, beside the place where it is missing. */
export const refuseWithoutPrice = Effect.fnUntraced(function* (
  shown: readonly { readonly entry: string; readonly item: string }[],
) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const ids = shown.map(({ item }) => item);
  const priced = yield* readPriced(sql`SELECT variant FROM shop_prices
    WHERE market = 'default' AND currency = ${currency} AND price IS NOT NULL
      AND ${isOneOf(sql, "variant", ids)}`);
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
  const taken = yield* takeVariants(pairs.map(([, variant]) => ({ product, variant })));
  yield* batch([
    ...taken,
    sql`INSERT INTO shop_prices (variant, market, currency, price, recommended, is_staffs)
      SELECT c.value ->> 1, p.market, p.currency, p.price, p.recommended, 1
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
  const taken = yield* takeVariants(rows);
  yield* batch([
    ...taken,
    sql`INSERT INTO shop_prices (variant, currency, price, recommended, is_staffs)
      SELECT value ->> 'variant', ${currency}, value ->> 'amount', value ->> 'suggested', 0
      FROM json_each(${listed}) WHERE true
      ON CONFLICT DO UPDATE SET price = coalesce(excluded.price, shop_prices.price), recommended = excluded.recommended
        WHERE is_staffs = 0`,
  ]);
});
