import type { DiscountHook } from "@repo/carts";
import { CatalogueQuery } from "@repo/commerce-contract";
import * as Inventory from "@repo/inventory";
import * as Catalogue from "@repo/product-catalogue";
import { Effect, Option, Schema } from "effect";

import * as Carts from "./carts.js";
import { purchaseOperations } from "./purchases.js";
import { recovery } from "./recovery.js";
import { reversalOperations } from "./reversals.js";
import { staffOperations } from "./staff.js";
import { table, type Database } from "./writes.js";

export type { DiscountHook } from "@repo/carts";
export type { Settlement } from "./purchases.js";
export { AcceptedCart, type CartState } from "./recovery.js";
export type * from "@repo/commerce-contract/site";

export interface CommerceOptions {
  readonly db: Database;
  readonly discounts?: Readonly<Record<string, DiscountHook>>;
}

const query = Schema.decodeUnknownOption(CatalogueQuery, { onExcessProperty: "error" });

export function makeCommerce({ db, discounts = {} }: CommerceOptions) {
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch(
          [table, ...Catalogue.tables, ...Inventory.tables, ...Carts.tables].map((sql) =>
            db.prepare(sql),
          ),
        ),
      ),
    );
  const catalogue = Effect.fnUntraced(function* (input: CatalogueQuery) {
    const data = query(input);
    if (Option.isNone(data)) return null;
    return yield* Effect.promise(() => Catalogue.catalogue(db, data.value));
  });

  return {
    initialize,
    site: { catalogue, ...Carts.cartOperations(db, new Map(Object.entries(discounts))) },
    staff: staffOperations(db),
    ...purchaseOperations(db),
    ...recovery(db),
    ...reversalOperations(db),
  };
}
