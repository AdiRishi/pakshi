import { PlaceSchema } from "@repo/addresses/schema";
import { StaffMoney, WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { Options, Order } from "./index.ts";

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

/**
 * `paid` waits for staff to pack it. `ready` is packed and waits for the buyer to come, and the site
 * still sees it as `paid`.
 */
const OrderStatus = Schema.Literals(["paid", "ready", "sent", "collected", "cancelled"]);
/** Some things in a sentence, such as "Moor jumper, S × 2". */
const Named = Schema.Struct({ title: Schema.String, options: Options, quantity: Schema.Int });
const ListedOrder = Schema.Struct({
  id: Schema.String,
  number: Schema.String,
  status: OrderStatus,
  buyer: Order.fields.buyer,
  /** What is in it, without what came back. */
  things: Schema.Array(Named),
  total: StaffMoney,
  /** What Pakshi or the bank gave back, or is about to. */
  refunded: Schema.NullOr(StaffMoney),
  /** What the way of delivery was called. */
  delivery: Schema.String,
  collects: Schema.Boolean,
  paidAt: Time,
});
export type ListedOrder = typeof ListedOrder.Type;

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

  /** Orders that somebody paid, the newest first. Those that wait come with the oldest first. */
  call("shop.orders", {
    input: {
      status: Schema.NullOr(OrderStatus),
      /** A whole number, or the start of a name or an email address. Empty for all. */
      search: Schema.String,
      cursor: Cursor,
    },
    output: Schema.Struct({ items: Schema.Array(ListedOrder), nextCursor: Cursor }),
    staff: { can: "orders.read" },
    reads: true,
  }),
  /** How many orders there are in each state. 100 means that many or more. */
  call("shop.count_orders", {
    input: {},
    output: Schema.Struct({
      /** As in `shop.awaited_orders`. */
      processing: Schema.Int,
      paid: Schema.Int,
      ready: Schema.Int,
      sent: Schema.Int,
      collected: Schema.Int,
      cancelled: Schema.Int,
    }),
    staff: { can: "orders.read" },
    reads: true,
  }),
  /**
   * Orders whose money is on its way from the bank, the oldest first and at most 100. Their things are out
   * of the stock already, so they are in `toSend`. They become orders to send by themselves.
   */
  call("shop.awaited_orders", {
    input: {},
    output: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        number: Schema.String,
        buyer: Order.fields.buyer,
        total: StaffMoney,
        /** When the buyer went on to pay. */
        at: Time,
        payment: Schema.String,
        things: Schema.Array(
          Schema.Struct({ product: Schema.String, variant: Schema.String, ...Named.fields }),
        ),
      }),
    ),
    staff: { can: "orders.read" },
    reads: true,
  }),
  call("shop.order", {
    input: { id: Schema.String },
    output: Schema.Struct({
      ...ListedOrder.fields,
      /** The one that the buyer reads, such as "en-GB". */
      language: Schema.String,
      phone: Text,
      address: Order.fields.address,
      accountId: Text,
      lines: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          product: Schema.String,
          variant: Schema.String,
          title: Schema.String,
          options: Options,
          sku: Text,
          /** The buyer's wish for this line. */
          note: Text,
          quantity: Schema.Int,
          /** How many came back. */
          returned: Schema.Int,
          /** How many the buyer still has, or waits for. */
          left: Schema.Int,
          /** For one of them, before a discount. */
          price: StaffMoney,
          /** What the buyer paid for all of them. */
          total: StaffMoney,
        }),
      ),
      discount: Schema.NullOr(Schema.Struct({ code: Schema.String, amount: StaffMoney })),
      deliveryPrice: StaffMoney,
      /** What `total` includes, or `null` if the site has no tax. */
      tax: Schema.NullOr(StaffMoney),
      /** Also of an order that waits again, because it wasn't sent after all. */
      trackingUrl: Text,
      /** When the buyer last got an email that it is ready or was sent. The next one is another. */
      toldAt: Schema.NullOr(Time),
      readyAt: Schema.NullOr(Time),
      /** Or when the buyer collected it. */
      sentAt: Schema.NullOr(Time),
      cancelledAt: Schema.NullOr(Time),
      /** The payment in `money.payment`, with its refunds. */
      payment: Schema.String,
      /** Whether all of `refunded` has arrived. */
      isBack: Schema.Boolean,
      /** Why some of it hasn't, such as a bank that refused it, in sentences for staff. */
      refundProblems: Schema.Array(Schema.String),
      /** Which of the things that are left `shop.take_back` takes. `some` is all but the last. */
      canComeBack: Schema.Literals(["none", "some", "all"]),
      /** What came back, the oldest first. */
      returns: Schema.Array(
        Schema.Struct({
          at: Time,
          by: Text,
          things: Things,
          /** What went back for it, or `null`. */
          amount: Schema.NullOr(StaffMoney),
        }),
      ),
    }),
    staff: { can: "orders.read" },
    reads: true,
  }),
  /** What goes into some parcels, and to whom, in the order that you ask for them. */
  call("shop.slips", {
    input: { orders: Schema.Array(Schema.String).check(Schema.isMaxLength(1000)) },
    output: Schema.Array(
      Schema.Struct({
        number: Schema.String,
        name: Schema.String,
        address: Order.fields.address,
        delivery: Schema.String,
        /** The one that the buyer reads, such as "en-GB". */
        language: Schema.String,
        paidAt: Time,
        /** Without what came back. */
        things: Schema.Array(Schema.Struct({ ...Named.fields, sku: Text, note: Text })),
      }),
    ),
    staff: { can: "orders.read" },
    reads: true,
  }),
  /**
   * The buyer gets an email. All steps of an order are refused with `condition` if a colleague was
   * faster, so that the step doesn't fit any more.
   */
  call("shop.mark_sent", {
    input: { id: Schema.String, trackingUrl: Text },
    output: Schema.Null,
    staff: { can: "orders.fulfil" },
    thing: "order",
  }),
  /** Another tracking address, or none. With `tellBuyer` the buyer gets the email again. */
  call("shop.correct_sent", {
    input: { id: Schema.String, trackingUrl: Text, tellBuyer: Schema.Boolean },
    output: Schema.Null,
    staff: { can: "orders.fulfil" },
    thing: "order",
  }),
  /**
   * It isn't ready, or wasn't sent or collected after all, so it is where it was before that. The
   * buyer hears nothing, and the tracking link stays for the next time.
   */
  call("shop.step_back", {
    input: {
      id: Schema.String,
      /** The status that the person saw. */
      from: Schema.Literals(["ready", "sent", "collected"]),
    },
    output: Schema.Null,
    staff: { can: "orders.fulfil" },
    thing: "order",
  }),
  /**
   * Corrects who gets an order that waits, and where. The country stays, because the delivery is paid
   * for it. Emails about the money go to the new address too.
   */
  call("shop.change_buyer", {
    input: {
      id: Schema.String,
      name: Schema.String,
      email: Schema.String,
      phone: Text,
      address: Schema.NullOr(PlaceSchema),
    },
    output: Schema.Null,
    staff: { can: "orders.edit" },
    thing: "order",
  }),
  /** For an order that the buyer comes for. They get an email that says where and when. */
  call("shop.mark_ready", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: { can: "orders.fulfil" },
    thing: "order",
  }),
  /** The buyer came for it. It doesn't have to be marked as ready first. */
  call("shop.mark_collected", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: { can: "orders.fulfil" },
    thing: "order",
  }),
  /** What the buyer paid for these things, to suggest it before somebody gives money back. */
  call("shop.price_things", {
    input: { id: Schema.String, things: Things },
    output: WireMoney,
    staff: { can: "orders.edit" },
    reads: true,
  }),
  /**
   * Things came back, or were never sent, and no money goes back. Also for the parcel of an order that
   * was cancelled after it was sent.
   */
  call("shop.take_back", {
    input: { id: Schema.String, once, things: Things },
    output: Schema.Null,
    staff: { can: "orders.edit" },
    thing: "order",
  }),
  /** The same, and this much money goes back. `invalid` if it is more than is left of the payment. */
  call("shop.take_back_and_refund", {
    input: { id: Schema.String, once, things: Things, amount: WireMoney },
    output: Schema.Null,
    staff: { can: "payments.refund" },
    thing: "order",
  }),
  /**
   * Cancels the whole order and gives back all that is left of the money. What wasn't sent goes back
   * into the stock. The site hears `order.cancelled`.
   */
  call("shop.cancel_order", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff: { can: "payments.refund" },
    thing: "order",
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
