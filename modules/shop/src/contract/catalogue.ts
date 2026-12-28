import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Options } from "./index.ts";

/** Why the stock of a variant lets nobody buy it. */
const shortages = ["uncounted", "sold_out", "promised", "held", "late"] as const;

const Availability = Schema.Struct({
  product: Schema.String,
  variant: Schema.String,
  /** Empty for one that was never published. */
  options: Options,
  /** Whether the published product has it. */
  isPublished: Schema.Boolean,
  /** The markets in which it has a price. */
  pricedIn: Schema.Array(Schema.String),
  stock: Schema.Struct({
    state: Schema.Literals(["available", ...shortages]),
    /** The stock item that decides it. For a kit, the component that is short. */
    item: Schema.String,
    /** The name of that item, if it has one. */
    name: Schema.NullOr(Schema.String),
    /** How many of the item one unit of the variant takes. */
    units: Schema.Int,
  }),
  /** The markets in which a buyer can put one into the cart now. */
  buyableIn: Schema.Array(Schema.String),
});
export type Availability = typeof Availability.Type;

/** What buyers can get of the products, which is more than whether staff have published them. */
export const catalogue = contract("catalogue", {
  operations: {
    availability: operation({
      says: "Whether buyers can buy each variant of these products now, and what stops them. A stock state of `uncounted` has no count yet, `sold_out` has nothing on the shelf, `promised` has only pieces that are sold and not sent, `held` has only pieces in a checkout or a reservation, and `late` waits for a delivery whose day has passed. It leaves out a variant that nobody has published, priced or counted. Delivery and tax can still refuse an address.",
      input: { products: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
      output: Schema.Struct({
        /** The markets that buyers can choose, and the countries that each one serves. */
        markets: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            currency: Schema.String,
            countries: Schema.Array(Schema.String),
          }),
        ),
        variants: Schema.Array(Availability),
      }),
      who: { business: true, staff: { can: "products.read" } },
      reads: true,
    }),
  },
});
