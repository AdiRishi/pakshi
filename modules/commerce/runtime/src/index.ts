import { QuoteSource } from "@pakshi/payment-service";
import type { Database } from "@pakshi/runtime";
import { CatalogueQuery, type SaveResult } from "@repo/commerce-contract";
import { sql } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";

import * as Carts from "./carts.js";
import * as Catalogue from "./catalogue.js";
import type { DiscountHook } from "./pricing.js";
import { purchaseOperations } from "./purchases.js";
import { reversalOperations } from "./reversals.js";
import { staffOperations } from "./staff.js";
import { tables } from "./tables.js";

export type { DiscountHook } from "./pricing.js";
export type { Settlement } from "./purchases.js";
export type * from "@repo/commerce-contract/site";

export interface CommerceOptions {
  readonly database: Database["Service"];
  readonly discounts?: Readonly<Record<string, DiscountHook>>;
}

const query = Schema.decodeUnknownOption(CatalogueQuery, { onExcessProperty: "error" });

export function makeCommerce({ database, discounts = {} }: CommerceOptions) {
  const initialize = () =>
    Effect.forEach(tables, (ddl) => database.run(database.db.run(sql.raw(ddl))), {
      discard: true,
    });
  const catalogue = Effect.fnUntraced(function* (input: CatalogueQuery) {
    const data = query(input);
    if (Option.isNone(data)) return null;
    return yield* Catalogue.catalogue(database, data.value);
  });

  return {
    initialize,
    site: { catalogue, ...Carts.cartOperations(database, new Map(Object.entries(discounts))) },
    staff: staffOperations(database),
    ...purchaseOperations(database),
    ...reversalOperations(database),
  };
}

const saved = Effect.fnUntraced(function* (result: Effect.Effect<SaveResult, Error>) {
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
