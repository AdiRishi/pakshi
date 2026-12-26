import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** A text by language, such as `{ "en-GB": "Royal Mail", fr: "Par la poste" }`. */
const Translated = Schema.Record(Schema.String, Schema.String);

const Delivery = Schema.Struct({
  /** `crypto.randomUUID()` for a new one. */
  id: Schema.NonEmptyString,
  /** Needs the first language of the site. The others fall back to it. */
  name: Translated,
  /** What the buyer should know, such as how long it takes, or where to collect it and when. */
  help: Translated,
  /** Where it goes. The site says in `deliverTo` where the shop delivers at all. */
  countries: Schema.Array(Schema.String),
  /** The buyer comes for it, so it needs no address and `countries` is empty. */
  collects: Schema.Boolean,
  price: WireMoney,
  /** Free if the things cost this much, after a discount. */
  freeFrom: Schema.NullOr(WireMoney),
});

/** How orders reach their buyers, and what that costs. */
export const DeliveryCalls = calls(
  /** All ways of delivery, the cheapest first. */
  call("shop.deliveries", {
    input: {},
    output: Schema.Array(Delivery),
    staff: { can: "settings.edit" },
    reads: true,
  }),
  /** Orders that are there keep the price that their buyer paid. */
  call("shop.save_delivery", {
    input: Delivery.fields,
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
);
