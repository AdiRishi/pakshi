import { groups } from "@repo/accounts/contract";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { ask, Call, checkRows, Database, isOneOf, readPage, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { OptionsText } from "../catalogue/options.ts";
import { offeredBy } from "../catalogue/product.ts";
import type { pricing } from "../contract/pricing.ts";
import { variantsNamed } from "../stock/read.ts";
import { marketById } from "./markets.ts";

/** Whom a list or a promotion can be for. */
export const audiences = ask(groups, "list", {});

const checkIds = checkRows(Schema.Struct({ id: Schema.String }));
const readVariants = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    product: Schema.String,
    title: Schema.NullOr(Schema.String),
    options: Schema.NullOr(OptionsText),
    isPublished: Schema.BooleanFromBit,
    price: Schema.NullOr(Schema.Int),
    usual: Schema.NullOr(Schema.Int),
  }),
);

export const findVariants = Effect.fn("pricing.variants")(function* ({
  market: id,
  search,
  ids,
  product,
  unpriced = false,
  limit,
  cursor,
}: InputOf<typeof pricing, "variants">) {
  const { sql } = yield* Database;
  const market = yield* marketById(id);
  const usual = yield* marketById();
  const priceIn = (one: typeof market) => sql`(SELECT price FROM shop_prices
    WHERE variant = v.id AND market = ${one.id} AND currency = ${one.currency})`;
  const [text, values] = sql`${ids ? isOneOf(sql, "v.id", ids) : sql`v.on_sale = 1`}
    AND ${product === undefined ? sql`1` : sql`v.product = ${product}`}
    AND ${unpriced ? sql`${priceIn(market)} IS NULL` : sql`1`}
    AND ${yield* variantsNamed(search)}`.compile();
  const page = yield* readPage({
    limit,
    cursor,
    columns: "v.id",
    from: "shop_variants v",
    where: { text, values },
    order: [
      { value: "v.title COLLATE NOCASE", is: "text", direction: "asc" },
      { value: "v.product", is: "text", direction: "asc" },
      { value: "v.place", is: "number", direction: "asc" },
      { value: "v.id", is: "text", direction: "asc" },
    ],
    list: ["pricing.variants", market.id, search, unpriced, ids ?? null, product ?? null],
  });
  const found = JSON.stringify((yield* checkIds(page.rows)).map((row) => row.id));
  const rows = yield* readVariants(sql`SELECT v.id AS variant, v.product, v.title, v.options,
      v.on_sale AS isPublished, ${priceIn(market)} AS price, ${priceIn(usual)} AS usual
    FROM json_each(${found}) wanted JOIN shop_variants v ON v.id = wanted.value
    ORDER BY wanted.key`);
  const [language] = (yield* Call).release.definition.languages;
  // A job writes the names a moment after somebody publishes a product.
  const unnamed = rows.flatMap(({ title, product }) => (title === null ? [product] : []));
  const offered = unnamed.length ? yield* offeredBy(unnamed, language) : null;
  return {
    items: rows.map(({ title, options, price, usual: before, ...row }) => ({
      ...row,
      title: title ?? offered?.get(row.variant)?.title ?? "",
      options: options ?? offered?.get(row.variant)?.options ?? {},
      price: price === null ? null : wireMoney(price, market.currency),
      usual: before === null ? null : wireMoney(before, usual.currency),
    })),
    nextCursor: page.nextCursor,
  };
});
