import { savePublication } from "@repo/data";
import { productsCollection } from "@repo/definition";
import { nameOfThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import {
  Call,
  checkPerson,
  Database,
  type ReadThing,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { offeredBy } from "../catalogue/product.ts";
import type { StaffInput } from "../contract/staff.ts";
import { marketById } from "../prices/markets.ts";
import { settingPrices } from "../prices/set.ts";
import { countStock } from "../stock/correct.ts";
import { forStaff } from "../texts/staff/index.ts";

const readRows = rowsOf(
  Schema.Struct({
    product: Schema.String,
    variant: Schema.String,
    on_sale: Schema.BooleanFromBit,
    price: Schema.NullOr(Schema.Int),
    recommended: Schema.NullOr(Schema.Int),
  }),
);

export const showProductPrices = Effect.fnUntraced(function* ({
  products,
  market = "default",
}: StaffInput<"shop.prices"> & { readonly market?: string }) {
  const { sql } = yield* Database;
  const { currency } = yield* marketById(market);
  const money = (amount: number | null) => (amount === null ? null : wireMoney(amount, currency));
  const rows =
    yield* readRows(sql`SELECT v.product, v.id AS variant, v.on_sale, p.price, p.recommended
    FROM json_each(${JSON.stringify(products)}) wanted
      JOIN shop_variants v ON v.product = wanted.value
      JOIN shop_prices p ON p.variant = v.id AND p.market = ${market} AND p.currency = ${currency}`);
  return rows.map(({ on_sale: isOnSale, price, recommended, ...row }) => ({
    ...row,
    isOnSale,
    price: money(price),
    recommended: money(recommended),
  }));
});

export const setPrices = Effect.fnUntraced(function* ({
  changes,
  stock,
  market,
}: StaffInput<"shop.set_prices"> & { readonly market?: string }) {
  if (stock) {
    yield* checkPerson("stock.edit");
    yield* countStock(stock);
  }
  const ids = [...new Set(changes.map(({ product }) => product))];
  yield* savePublication(productsCollection, ids, yield* settingPrices(changes, market));
  return null;
}, transaction);

const readChanges = Schema.decodeUnknownOption(
  Schema.Struct({
    market: Schema.optionalKey(Schema.String),
    changes: Schema.Array(Schema.Struct({ product: Schema.String, variant: Schema.String })),
  }),
);

/** The prices that somebody changed, for the activity log. */
export const priceThing: ReadThing<
  Exclude<Effect.Services<ReturnType<typeof showProductPrices | typeof offeredBy>>, Call>
> = Effect.fnUntraced(function* (input) {
  const parsed = Option.getOrUndefined(readChanges(input));
  if (!parsed) return null;
  const { changes, market = "default" } = parsed;
  const wanted = new Set(changes.map(({ variant }) => variant));
  const products = [...new Set(changes.map(({ product }) => product))];
  const [language] = (yield* Call).release.definition.languages;
  const offered = yield* offeredBy(products, language);
  const rows = (yield* showProductPrices({ products, market })).filter(({ variant }) =>
    wanted.has(variant),
  );
  const [first, ...others] = rows;
  if (!first) return null;
  // One that was never in the shop has no name for others yet.
  const nameOf = (variant: string) => {
    const known = offered.get(variant);
    return known ? nameOfThing(known) : forStaff.said("price.ofNew");
  };
  const name = nameOf(first.variant);
  return {
    kind: "price",
    id: others.length ? null : first.variant,
    name: others.length ? forStaff.said("log.andOthers", { thing: name }) : name,
    needs: "products.read",
    fields: Object.fromEntries(
      rows.flatMap(({ variant, price, recommended }) => [
        [variant, { label: nameOf(variant), value: price }],
        ...(recommended
          ? [
              [
                `${variant} recommended`,
                { label: forStaff.said("price.recommended"), value: recommended },
              ] as const,
            ]
          : []),
      ]),
    ),
  };
});
