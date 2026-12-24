import { QuoteSource } from "@pakshi/payment-service";
import type { Database as Core } from "@pakshi/runtime";
import type { DiscountHook } from "@repo/carts";
import { CatalogueQuery, type SaveResult } from "@repo/commerce-contract";
import * as Inventory from "@repo/inventory";
import * as Catalogue from "@repo/product-catalogue";
import { Effect, Layer, Option, Schema } from "effect";

import * as Carts from "./carts.js";
import { purchaseOperations } from "./purchases.js";
import { reversalOperations } from "./reversals.js";
import { staffOperations } from "./staff.js";
import { table, type Database } from "./writes.js";

export type { DiscountHook } from "@repo/carts";
export type { Settlement } from "./purchases.js";
export type * from "@repo/commerce-contract/site";

export interface CommerceOptions {
  readonly db: Database;
  readonly database: Core["Service"];
  readonly discounts?: Readonly<Record<string, DiscountHook>>;
}

const query = Schema.decodeUnknownOption(CatalogueQuery, { onExcessProperty: "error" });

export function makeCommerce({ db, database, discounts = {} }: CommerceOptions) {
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
    ...purchaseOperations(database),
    ...reversalOperations(db),
  };
}

const saved = Effect.fnUntraced(function* (result: Effect.Effect<SaveResult>) {
  const { status } = yield* result;
  if (status !== "saved") return yield* Effect.fail(new Error(status));
});

/** Prices baskets for Payments and holds the goods in them. */
export const quoteSource = (commerce: ReturnType<typeof makeCommerce>) =>
  Layer.succeed(QuoteSource("commerce"), {
    review: commerce.review,
    accept: ({ recipientId, customerId, ...claim }, open) =>
      commerce.accept(
        {
          ...claim,
          ...(recipientId !== null && { recipientId }),
          ...(customerId !== null && { customerId }),
        },
        open,
      ),
    settle: commerce.settle,
    release: commerce.release,
    refundGift: (input) => saved(commerce.refundGift(input)),
    restock: ({ lines: [first, ...others], ...input }) =>
      first ? saved(commerce.restock({ ...input, lines: [first, ...others] })) : Effect.void,
  });
