import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/runtime/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { Order } from "./index.ts";

/*
 * What staff do with the shop, and the area that each part of it needs:
 *
 * - `content`: products, categories and stock. Products and categories are the collections
 *   `shop/products` and `shop/categories`, with all the calls `content.*`. The ID of an item in the
 *   field `variants` is the ID of the variant, so whoever copies a product must leave these IDs out.
 * - `records`: orders, sending them, taking things back without money, and the export.
 * - `money`: discount codes, the prices of delivery, and everything that gives money back. The last
 *   needs the second step too.
 */
const content = { area: "content" } as const;
const records = { area: "records" } as const;
const money = { area: "money" } as const;
const givesMoneyBack = { area: "money", secondStep: true } as const;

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

/** `paid` waits to be sent or collected. */
export const OrderStatus = Order.fields.status;
const OrderLine = Schema.Struct({
  id: Schema.String,
  number: Schema.String,
  status: OrderStatus,
  buyer: Order.fields.buyer,
  /** How many things are in it. */
  count: Schema.Int,
  total: WireMoney,
  /** What went back so far. */
  refunded: Schema.NullOr(WireMoney),
  /** What the way of delivery was called. */
  delivery: Schema.String,
  collects: Schema.Boolean,
  paidAt: Time,
});
export type OrderLine = typeof OrderLine.Type;

const Address = Schema.Struct({
  line1: Schema.String,
  line2: Schema.String,
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  /** Such as "GB". */
  country: Schema.String,
});

/** Some of the things of one line of an order. */
const Things = Schema.Array(
  Schema.Struct({
    /** The `id` of the line. */
    line: Schema.String,
    quantity: Count,
    /** They can be sold again, so they go back into the stock. */
    restock: Schema.Boolean,
  }),
).check(Schema.isMinLength(1));

export const ShopStaffCalls = calls(
  /**
   * The stock of the variants of these products. One that was never published or counted isn't in
   * it, and its stock is 0.
   */
  call("shop.stock", {
    input: { products: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
    output: Schema.Array(Stock),
    staff: content,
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
    staff: content,
  }),
  /** Who corrected the stock of a variant, the newest first and at most 50. */
  call("shop.stock_changes", {
    input: { variant: Schema.String },
    output: Schema.Array(
      Schema.Struct({ from: Stock.fields.stock, to: Stock.fields.stock, at: Time, by: Text }),
    ),
    staff: content,
  }),

  /** All ways of delivery, the cheapest first. */
  call("shop.deliveries", { input: {}, output: Schema.Array(Delivery), staff: money }),
  /** Orders that are there keep the price that their buyer paid. */
  call("shop.save_delivery", { input: Delivery.fields, output: Schema.Null, staff: money }),
  call("shop.delete_delivery", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: money,
  }),

  /** The newest first. */
  call("shop.codes", {
    input: { cursor: Cursor },
    output: Schema.Struct({
      items: Schema.Array(Schema.Struct({ ...Code.fields, used: Schema.Int })),
      nextCursor: Cursor,
    }),
    staff: money,
  }),
  call("shop.save_code", {
    input: {
      ...Code.fields,
      /** A new one is refused with `duplicate` if the code is there already. */
      isNew: Schema.Boolean,
    },
    output: Schema.Null,
    staff: money,
  }),
  call("shop.delete_code", {
    input: { code: Schema.String },
    output: Schema.Null,
    staff: money,
  }),

  /** Orders that somebody paid, the newest first. */
  call("shop.orders", {
    input: {
      status: Schema.NullOr(OrderStatus),
      /** A number, or the start of a name or an email address. Empty for all. */
      search: Schema.String,
      cursor: Cursor,
    },
    output: Schema.Struct({ items: Schema.Array(OrderLine), nextCursor: Cursor }),
    staff: records,
  }),
  call("shop.order", {
    input: { id: Schema.String },
    output: Schema.Struct({
      ...OrderLine.fields,
      phone: Text,
      /** `null` if the buyer collects it. */
      address: Schema.NullOr(Address),
      accountId: Text,
      lines: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          product: Schema.String,
          variant: Schema.String,
          title: Schema.String,
          options: Schema.Record(Schema.String, Schema.String),
          sku: Text,
          /** The buyer's wish for this line. */
          note: Text,
          quantity: Schema.Int,
          /** How many came back. */
          returned: Schema.Int,
          /** For one of them, before a discount. */
          price: WireMoney,
          /** What the buyer paid for all of them. */
          total: WireMoney,
        }),
      ),
      discount: Schema.NullOr(Schema.Struct({ code: Schema.String, amount: WireMoney })),
      deliveryPrice: WireMoney,
      /** What `total` includes, or `null` if the site has no tax. */
      tax: Schema.NullOr(WireMoney),
      trackingUrl: Text,
      sentAt: Schema.NullOr(Time),
      cancelledAt: Schema.NullOr(Time),
      /** The payment in `money.payment`, with its refunds. */
      payment: Schema.String,
      /** What came back, the oldest first. */
      returns: Schema.Array(
        Schema.Struct({
          at: Time,
          by: Text,
          things: Things,
          /** What went back for it, or `null`. */
          amount: Schema.NullOr(WireMoney),
        }),
      ),
    }),
    staff: records,
  }),
  /** The buyer gets an email. `condition` if the order doesn't wait to be sent any more. */
  call("shop.mark_sent", {
    input: { id: Schema.String, trackingUrl: Text },
    output: Schema.Null,
    staff: records,
  }),
  /** For an order that the buyer comes for. */
  call("shop.mark_collected", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: records,
  }),
  /** What the buyer paid for these things, to suggest it before somebody gives money back. */
  call("shop.price_things", {
    input: { id: Schema.String, things: Things },
    output: WireMoney,
    staff: records,
  }),
  /** Things came back, or were never sent, and no money goes back. */
  call("shop.take_back", {
    input: { id: Schema.String, once, things: Things },
    output: Schema.Null,
    staff: records,
  }),
  /** The same, and this much money goes back. `invalid` if it is more than is left of the payment. */
  call("shop.take_back_and_refund", {
    input: { id: Schema.String, once, things: Things, amount: WireMoney },
    output: Schema.Null,
    staff: givesMoneyBack,
  }),
  /**
   * Cancels the whole order and gives back all that is left of the money. What wasn't sent goes back
   * into the stock. The site hears `order.cancelled`.
   */
  call("shop.cancel_order", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: givesMoneyBack,
  }),
  /**
   * A file for Excel with the orders that were paid in a time, up to 10,000. More are refused with
   * `too_many`. Save `csv` as it is.
   */
  call("shop.export_orders", {
    input: { from: Time, until: Time },
    output: Schema.Struct({ name: Schema.String, csv: Schema.String }),
    staff: records,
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
