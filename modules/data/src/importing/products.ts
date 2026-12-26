import { type Fields, priceFields, productsCollection, shopCurrency } from "@repo/definition";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Collection } from "../schema/layout.ts";

const readSlugs = rowsOf(Schema.Struct({ slug: Schema.String, id: Schema.String }));

/**
 * The IDs of the shop's products by every slug that they have or had in the first language, which is
 * what a spreadsheet has of one. `undefined` on a site without a shop.
 */
export const productsBySlug = Effect.gen(function* () {
  const { shop, languages } = (yield* Call).release.definition;
  if (!shop) return undefined;
  const { sql } = yield* Database;
  const found = yield* readSlugs(sql`SELECT slug, entry AS id FROM pakshi_addresses
    WHERE collection = ${productsCollection} AND language IN ('', ${languages[0]})`);
  return Object.fromEntries(found.map(({ slug, id }) => [slug, id]));
});

/** What a file can say. That of a product has the prices of its variants, which are kept apart from it. */
export const fieldsInFiles = Effect.fnUntraced(function* ({ name, definition }: Collection) {
  const { fields } = definition;
  const currency = shopCurrency((yield* Call).release.definition.payments);
  const { variants } = fields;
  if (name !== productsCollection || variants?.kind !== "list" || currency === undefined)
    return fields;
  const withPrices = { ...variants, fields: { ...variants.fields, ...priceFields(currency) } };
  return { ...fields, variants: withPrices } satisfies Fields;
});
