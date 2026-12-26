import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { Options } from "./index.ts";

/*
 * Products and categories are the collections `shop/products` and `shop/categories`, with all the calls
 * `content.*`. The ID of an item in the field `variants` is the ID of the variant. Publishing refuses a
 * variant of another product.
 */

const Text = Schema.NullOr(Schema.String);
/** Milliseconds since 1970. */
const Time = Schema.Int;
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
/** `null` for the first page, and then `nextCursor` of the page before. */
const Cursor = Text;
/** A text by language, such as `{ "en-GB": "Royal Mail", fr: "Par la poste" }`. */
const Translated = Schema.Record(Schema.String, Schema.String);
/** `crypto.randomUUID()`, made when the dialog opens, so that two clicks do it a single time. */
const once = Schema.NonEmptyString;

const Stock = Schema.Struct({
  product: Schema.String,
  variant: Schema.String,
  /** Of the product and the variant, as visitors see them now. Empty for one that isn't on sale. */
  title: Schema.String,
  options: Options,
  isOnSale: Schema.Boolean,
  /** Whether staff have ever said how many there are. Until then nobody can buy it. */
  isCounted: Schema.Boolean,
  /** How many can be sold. `null` for something that nobody counts and that never runs out. */
  stock: Schema.NullOr(Schema.Int),
  /** How many of these are kept for people who are paying now. */
  held: Schema.Int,
  /** How many are sold and wait to be sent. `stock` doesn't have them any more. */
  toSend: Schema.Int,
});

const Code = Schema.Struct({
  /** In capitals. People type it in any way. */
  code: Schema.NonEmptyString.check(Schema.isMaxLength(50)),
  takes: Schema.Union([
    Schema.Struct({ percent: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })) }),
    Schema.Struct({ amount: WireMoney }),
  ]),
  /** What the things have to cost before the code. */
  least: Schema.NullOr(WireMoney),
  from: Schema.NullOr(Time),
  until: Schema.NullOr(Time),
  /** How many orders can use it. */
  most: Schema.NullOr(Count),
});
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

/** Some things in a sentence, such as "Moor jumper, S × 2". */
const Named = Schema.Struct({ title: Schema.String, options: Options, quantity: Schema.Int });

export const ShopStaffCalls = calls(
  /**
   * The stock of the variants of these products. One that was never published or counted isn't in
   * it, and its stock is 0.
   */
  call("shop.stock", {
    input: { products: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
    output: Schema.Array(Stock),
    staff: { can: "stock.edit" },
    reads: true,
  }),
  /**
   * Corrects the stock. `from` is the number that the person saw, and only the difference counts, so
   * nothing is lost when somebody buys one in the meantime. It is refused with `condition` if fewer
   * than none would be left.
   */
  call("shop.change_stock", {
    input: {
      once,
      changes: Schema.Array(
        Schema.Struct({
          product: Schema.String,
          variant: Schema.String,
          from: Schema.NullOr(Schema.Int),
          to: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    },
    output: Schema.Null,
    staff: { can: "stock.edit" },
    thing: "stock",
  }),
  /**
   * What nobody can buy, or soon can't: the variants on sale that staff haven't counted yet, and then
   * those of which at most this many are left, the fewest first.
   */
  call("shop.low_stock", {
    input: { atMost: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), cursor: Cursor },
    output: Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          ...Stock.fields,
          stock: Schema.Int,
        }),
      ),
      nextCursor: Cursor,
    }),
    staff: { can: "stock.edit" },
    reads: true,
  }),
  /**
   * Makes a draft of another product with the same texts, pictures and prices. Its variants are new,
   * so they have a stock of their own. `copy` is `crypto.randomUUID()`, and the ID of the new product.
   */
  call("shop.copy_product", {
    input: { product: Schema.String, copy: Schema.NonEmptyString },
    output: Schema.Null,
    staff: { can: "products.edit" },
    thing: "copied_product",
  }),
  /** Who corrected the stock of a variant, the newest first and at most 50. */
  call("shop.stock_changes", {
    input: { variant: Schema.String },
    output: Schema.Array(
      Schema.Struct({ from: Stock.fields.stock, to: Stock.fields.stock, at: Time, by: Text }),
    ),
    staff: { can: "stock.edit" },
    reads: true,
  }),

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

  /** The newest first. `search` is the start of a code. Empty for all. */
  call("shop.codes", {
    input: { search: Schema.String, cursor: Cursor },
    output: Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          ...Code.fields,
          /** How many orders have it. With a limit, whoever is paying with it now counts too. */
          used: Schema.Int,
          standing: Schema.Literals(["works", "not_yet", "over", "used_up"]),
        }),
      ),
      nextCursor: Cursor,
    }),
    staff: { can: "prices.edit" },
    reads: true,
  }),
  call("shop.save_code", {
    input: {
      ...Code.fields,
      /**
       * A new one is refused with `duplicate` if the code is there already, and another one with
       * `not_found` if it isn't there any more.
       */
      isNew: Schema.Boolean,
    },
    output: Schema.Null,
    staff: { can: "prices.edit" },
    thing: "code",
  }),
  call("shop.delete_code", {
    input: { code: Schema.String },
    output: Schema.Null,
    staff: { can: "prices.edit" },
    thing: "code",
  }),

  /**
   * What an owner asks each week, about the orders that were paid in a time. Cancelled ones don't
   * count.
   */
  call("shop.sales", {
    input: { from: Time, until: Time },
    output: Schema.Struct({
      orders: Schema.Int,
      /** What the buyers paid, with the delivery. */
      total: WireMoney,
      delivery: WireMoney,
      /** What went back of it since. */
      refunded: WireMoney,
      /** What sold best, without what came back. At most 50. */
      things: Schema.Array(
        Schema.Struct({ variant: Schema.String, ...Named.fields, total: WireMoney }),
      ),
    }),
    staff: { can: "payments.read" },
    reads: true,
  }),
  /**
   * A file for Excel with the orders that were paid in a time, up to 10,000. More are refused with
   * `too_many`. Save `csv` as it is.
   */
  call("shop.export_orders", {
    input: { from: Time, until: Time },
    output: Schema.Struct({ name: Schema.String, csv: Schema.String }),
    staff: { can: "payments.read" },
    reads: true,
    log: "download",
  }),
);

type StaffCall = RpcGroup.Rpcs<typeof ShopStaffCalls>;
/** What one of these calls brings, as in `StaffInput<"shop.mark_sent">`. */
export type StaffInput<Name extends StaffCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<StaffCall, Name>
>;
/** What one of them answers. */
export type StaffOutput<Name extends StaffCall["_tag"]> = Rpc.Success<
  Rpc.ExtractTag<StaffCall, Name>
>;
