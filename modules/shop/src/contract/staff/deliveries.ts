import { PlaceSchema } from "@repo/addresses/schema";
import { WireMoney } from "@repo/definition/schema";
import { contract, operation, type InputOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Carrier, Postage } from "../couriers.ts";

/** A text by language, such as `{ "en-GB": "Royal Mail", fr: "Par la poste" }`. */
const Translated = Schema.Record(Schema.String, Schema.String);

/** What a delivery costs. Each step is a price up to and with a limit. An order above all of them can't have it. */
const Price = Schema.Union([
  Schema.Struct({ by: Schema.Literal("order"), price: WireMoney }),
  Schema.Struct({
    by: Schema.Literal("weight"),
    steps: Schema.Array(
      Schema.Struct({
        /** In grams. `null` in the last one if it is for everything that is heavier. */
        upTo: Schema.NullOr(Schema.Int),
        price: WireMoney,
      }),
    ).check(Schema.isMinLength(1)),
    /** What a thing counts as whose product says no weight. */
    gramsWithout: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  }),
  Schema.Struct({
    /** What the things cost, after a discount. */
    by: Schema.Literal("value"),
    steps: Schema.Array(Schema.Struct({ upTo: Schema.NullOr(WireMoney), price: WireMoney })).check(
      Schema.isMinLength(1),
    ),
  }),
]);

/** Zero for a new one. A save or delete at an older revision than the stored one is refused. */
const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const Delivery = Schema.Struct({
  /** `crypto.randomUUID()` for a new one. */
  id: Schema.NonEmptyString,
  /** Needs the first language of the site. The others fall back to it. */
  name: Translated,
  /** What the buyer should know, such as how long it takes, or where to collect it and when. */
  help: Translated,
  /**
   * Where it goes: countries, such as "GB", and IDs of zones. The site says in `deliverTo` where the shop
   * delivers at all.
   */
  goesTo: Schema.Array(Schema.String),
  /** Where it doesn't go although `goesTo` says so, such as to a zone of its country. */
  notTo: Schema.Array(Schema.String),
  /** The buyer comes for it, so it needs no address and goes nowhere. */
  collects: Schema.Boolean,
  /** Stock location ID for pickup or dispatch. Without a link, pickup uses the seller's tax location. */
  location: Schema.optionalKey(Schema.NullOr(Schema.NonEmptyString)),
  /** Only offer the service when the courier quotes it. Charge the quote or the merchant tariff. */
  carrier: Schema.optionalKey(Schema.NullOr(Carrier)),
  price: Price,
  /** Free if the things cost this much, after a discount. */
  freeFrom: Schema.NullOr(WireMoney),
  /** Tags of the products that it doesn't take, such as "fuel". An order with one of them needs another way. */
  notFor: Schema.Array(Schema.String),
  revision: Revision,
});

const Zone = Schema.Struct({
  /** `crypto.randomUUID()` for a new one. */
  id: Schema.NonEmptyString,
  /** For staff, such as "Highlands and islands". */
  name: Schema.String,
  countries: Schema.Array(Schema.String),
  /** Codes of the states that are in it. With these or `postcodes`, a zone has a single country. */
  regions: Schema.Array(Schema.String),
  /**
   * What else is in it: "BT" for every postcode that begins so, or "400001 - 400099". Without these and
   * `regions`, it is all of the countries.
   */
  postcodes: Schema.Array(Schema.String).check(Schema.isMaxLength(2000)),
  revision: Revision,
});

/** Why a buyer isn't offered a method. */
const NotOffered = Schema.Literals([
  /** Its location is closed, has no address or doesn't let buyers collect there. */
  "location",
  /** It doesn't go to this address. */
  "elsewhere",
  /** The region or the postcode decides, and nobody has said it. */
  "say_where",
  /** The order is too heavy or costs too much for its prices. */
  "too_much",
  /** The sender or the box of its courier is missing. */
  "courier_setup",
  /** A courier or tax provider only quotes for a whole address. */
  "whole_address",
  /** The courier didn't quote its service for this parcel in the currency of the market. */
  "no_quote",
  /** The shop collects tax there but cannot calculate it. */
  "no_tax",
]);
export type NotOffered = typeof NotOffered.Type;

/** How orders reach their buyers, and what that costs. */
const editing = { business: true, staff: { can: "settings.edit" } } as const;
export const deliverySettings = contract("shop", {
  operations: {
    deliveries: operation({
      says: "List delivery methods for a market, lowest starting price first.",
      input: { market: Schema.optionalKey(Schema.String) },
      output: Schema.Array(Delivery),
      who: editing,
      reads: true,
    }),
    save_delivery: operation({
      says: "Add a delivery method with revision zero or replace it at the revision shown. Existing orders keep the accepted price.",
      input: { ...Delivery.fields, market: Schema.optionalKey(Schema.String) },
      output: Delivery,
      who: editing,
      thing: "delivery",
    }),
    delete_delivery: operation({
      says: "Stop offering a delivery method, at the revision shown.",
      input: { id: Schema.String, revision: Revision },
      output: Schema.Null,
      who: editing,
      thing: "delivery",
    }),
    try_delivery: operation({
      says: "Work out what buyers at an address are offered for one parcel of ordinary goods, and why they can't have the other methods. It asks the couriers for prices and books nothing.",
      input: {
        market: Schema.optionalKey(Schema.String),
        to: PlaceSchema,
        /** Preview this installed tax provider for this request only. Omit for Pakshi rates. */
        calculator: Schema.optionalKey(Schema.NonEmptyString),
        /** What the goods cost after a discount. */
        worth: WireMoney,
        /** `null` to count as each method counts a thing without a weight. */
        grams: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
      },
      output: Schema.Struct({
        /** The cheapest first, as buyers see them. */
        offered: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            /** What the buyer pays. */
            price: WireMoney,
            /** What the courier asks the shop for. */
            postage: Schema.NullOr(
              Schema.Struct({
                courier: Schema.String,
                service: Schema.String,
                price: WireMoney,
                days: Postage.fields.days,
              }),
            ),
            /** How much of the goods and the delivery is tax. `null` if there is none. */
            tax: Schema.NullOr(WireMoney),
            /** The provider's reference when it returned a quote. */
            taxReference: Schema.optionalKey(Schema.NonEmptyString),
          }),
        ),
        others: Schema.Array(Schema.Struct({ id: Schema.String, why: NotOffered })),
      }),
      who: editing,
      waits: true,
      reads: true,
    }),
    /**
     * How many published products have each of these tags, in the same order. It counts up to 1,000. A tag
     * that no product has is mostly a typing mistake.
     */
    count_tagged: operation({
      says: "Count up to 1,000 published products for each tag.",
      input: { tags: Schema.Array(Schema.String).check(Schema.isMaxLength(50)) },
      output: Schema.Array(Schema.Struct({ tag: Schema.String, products: Schema.Int })),
      who: editing,
      reads: true,
    }),
    zones: operation({
      says: "List the named delivery zones.",
      input: {},
      output: Schema.Array(Zone),
      who: editing,
      reads: true,
    }),
    save_zone: operation({
      says: "Add a zone with revision zero or replace its countries, regions and postcode ranges at the revision shown.",
      input: Zone.fields,
      output: Zone,
      who: editing,
      thing: "zone",
    }),
    delete_zone: operation({
      says: "Remove a zone at the revision shown, after taking it off all delivery methods.",
      input: { id: Schema.String, revision: Revision },
      output: Schema.Null,
      who: editing,
      thing: "zone",
    }),
  },
});

export type DeliveryInput<Name extends keyof typeof deliverySettings.operations> = InputOf<
  typeof deliverySettings,
  Name
>;
