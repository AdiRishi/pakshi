import { readFile } from "node:fs/promises";

import type { D1Database } from "@cloudflare/workers-types";
import { makeCommerce } from "@pakshi/commerce-runtime";
import * as Commerce from "@repo/commerce-contract";
import { openDatabase } from "@repo/runtime-context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const readStore = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      products: Schema.Array(Commerce.SaveProduct),
      variants: Schema.Array(Commerce.SaveVariant),
      prices: Schema.Array(Commerce.SavePrice),
      inventory: Schema.Array(Commerce.AdjustStock),
      taxes: Schema.Array(Commerce.SaveTax),
      delivery: Schema.Array(Commerce.SaveShipping),
      discounts: Schema.Array(Commerce.SaveDiscount),
      giftCards: Schema.Array(Commerce.IssueGiftCard),
    }),
  ),
  { onExcessProperty: "error" },
);

export async function seedStore(db: D1Database, file: string) {
  const data = readStore(await readFile(file, "utf8"));
  const { staff } = makeCommerce({ db, database: openDatabase(db) });
  const writes = [
    ...data.products.map(staff.saveProduct),
    ...data.variants.map(staff.saveVariant),
    ...data.prices.map(staff.savePrice),
    ...data.inventory.map(staff.adjustStock),
    ...data.taxes.map(staff.saveTax),
    ...data.delivery.map(staff.saveShipping),
    ...data.discounts.map(staff.saveDiscount),
    ...data.giftCards.map(staff.issueGiftCard),
  ];
  for (const [index, write] of writes.entries()) {
    const result = await Effect.runPromise(write);
    if (result.status !== "saved")
      throw new Error(
        `Cannot load ${file}. Store operation ${index + 1} returned ${result.status}.`,
      );
  }
}
