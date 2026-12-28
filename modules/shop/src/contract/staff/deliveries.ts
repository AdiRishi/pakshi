import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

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
  price: Price,
  /** Free if the things cost this much, after a discount. */
  freeFrom: Schema.NullOr(WireMoney),
  /** Tags of the products that it doesn't take, such as "fuel". An order with one of them needs another way. */
  notFor: Schema.Array(Schema.String),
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
});

/** How orders reach their buyers, and what that costs. */
export const DeliveryCalls = calls(
  /** All ways of delivery. The one that begins with the lowest price is first. */
  call("shop.deliveries", {
    input: { market: Schema.optionalKey(Schema.String) },
    output: Schema.Array(Delivery),
    staff: { can: "settings.edit" },
    reads: true,
  }),
  /** Orders that are there keep the price that their buyer paid. */
  call("shop.save_delivery", {
    input: { ...Delivery.fields, market: Schema.optionalKey(Schema.String) },
    output: Schema.Null,
    staff: { can: "settings.edit" },
    thing: "delivery",
  }),
  call("shop.delete_delivery", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: { can: "settings.edit" },
    thing: "delivery",
  }),
  /**
   * How many published products have each of these tags, in the same order. It counts up to 1,000. A tag
   * that no product has is mostly a typing mistake.
   */
  call("shop.count_tagged", {
    input: { tags: Schema.Array(Schema.String).check(Schema.isMaxLength(50)) },
    output: Schema.Array(Schema.Struct({ tag: Schema.String, products: Schema.Int })),
    staff: { can: "settings.edit" },
    reads: true,
  }),
  /** Places that staff name once, to use them for several ways of delivery. By their names. */
  call("shop.zones", {
    input: {},
    output: Schema.Array(Zone),
    staff: { can: "settings.edit" },
    reads: true,
  }),
  /** Takes postcodes as somebody types them, such as "bt" or "400001 to 400099", and tidies them. */
  call("shop.save_zone", {
    input: Zone.fields,
    output: Schema.Null,
    staff: { can: "settings.edit" },
    thing: "zone",
  }),
  /** Refused as long as a way of delivery names it. */
  call("shop.delete_zone", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: { can: "settings.edit" },
    thing: "zone",
  }),
);
