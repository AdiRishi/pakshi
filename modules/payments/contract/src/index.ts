import * as Schema from "effect/Schema";

import { Offer, OfferTax, Presentation } from "./checkout.ts";
import { name } from "./name.ts";

export * from "./checkout.ts";
export * from "./staff.ts";

const path = Schema.String.check(
  Schema.isPattern(/^\/(?!\/)[^\\#\s]*$/u),
  Schema.isMaxLength(1024),
);

export const PaymentsOptions = Schema.Struct({
  /** The modules that take payment. The first takes new ones, and the rest finish old ones. */
  providers: Schema.Array(name),
  offers: Schema.Record(name, Offer),
  tax: OfferTax,
  presentation: Presentation,
  returnPath: path,
});
export type PaymentsOptions = typeof PaymentsOptions.Type;
