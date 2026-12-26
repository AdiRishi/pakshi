import { PlaceSchema } from "@repo/addresses/schema";
import { WireDate, WireImage, WireMoney, WireText } from "@repo/definition/schema";
import { call, calls, siteListing, sitePageOf } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { reports } from "../rules/order.ts";

const Text = Schema.NullOr(Schema.String);
/** Such as `{ Size: "S" }`. */
export const Options = Schema.Record(Schema.String, Schema.String);

const Discount = Schema.Struct({ code: Schema.String, amount: WireMoney });

export const Cart = Schema.Struct({
  lines: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      variantId: Schema.String,
      title: Schema.String,
      options: Options,
      image: Schema.NullOr(WireImage),
      quantity: Schema.Int,
      total: WireMoney,
      problem: Text,
      note: Text,
    }),
  ),
  count: Schema.Int,
  discount: Schema.NullOr(Discount),
  codeProblem: Text,
  total: WireMoney,
});
export type Cart = typeof Cart.Type;

/** Where an order goes. What the buyer left out is empty. */
const Address = Schema.Struct({
  ...PlaceSchema.fields,
  /** All of it as the post there writes it, with the name and the country. */
  lines: Schema.Array(Schema.String),
});

/** Some pieces of a line. */
const Sent = Schema.Struct({
  line: Schema.String,
  title: Schema.String,
  options: Options,
  quantity: Schema.Int,
});
const Parcel = Schema.Struct({
  /** Its place among the parcels of the order, from 1. */
  number: Schema.Int,
  things: Schema.Array(Sent),
  /** The number that the courier gave it, or `null`. */
  tracking: Text,
  trackingUrl: Text,
  sentAt: WireDate,
  state: Schema.Literals(reports),
  /** When somebody said that of it. `null` for one that was only sent. */
  reportedAt: Schema.NullOr(WireDate),
});

export const Order = Schema.Struct({
  id: Schema.String,
  number: Schema.String,
  /** Its own page, for whoever has the address. */
  url: Schema.String,
  /** `unpaid` while its money is on its way, or if staff wrote down money that never came. */
  status: Schema.Literals([
    "unpaid",
    /** It can be sent, and the buyer pays at the door. */
    "placed",
    "paid",
    "part_sent",
    "sent",
    "not_delivered",
    "delivered",
    "collected",
    "cancelled",
  ]),
  lines: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      productId: Schema.String,
      variantId: Schema.String,
      sku: Text,
      price: WireMoney,
      title: Schema.String,
      options: Options,
      quantity: Schema.Int,
      /** How many the shop left out, or never sent because the order was cancelled. */
      cancelled: Schema.Int,
      /** How many are on their way, or with the buyer. What came back with a parcel isn't in it. */
      sent: Schema.Int,
      /** How many of these came back. */
      returned: Schema.Int,
      note: Text,
      total: WireMoney,
    }),
  ),
  discount: Schema.NullOr(Discount),
  delivery: WireMoney,
  /** For the way to pay, such as cash at the door. */
  fee: Schema.NullOr(WireMoney),
  total: WireMoney,
  /** `null` if the buyer collects it. */
  address: Schema.NullOr(Address),
  buyer: Schema.Struct({ name: Schema.String, email: Schema.String, phone: Text }),
  accountId: Text,
  /** `cash`: the buyer pays at the door. */
  payBy: Schema.Literals(["online", "cash"]),
  /** What they still have to pay there, or `null` if they pay online or the order is cancelled. */
  due: Schema.NullOr(WireMoney),
  /** Those that have left, the first one first. */
  parcels: Schema.Array(Parcel),
  /** When the buyer placed it, also if the money came later. */
  createdAt: WireDate,
});
export type Order = typeof Order.Type;

const { buyer: _, accountId: __, parcels: ___, ...ofOrder } = Order.fields;
/** An order as its own page shows it, to whoever has the address. */
const OpenedOrder = Schema.Struct({
  ...ofOrder,
  /**
   * What matters now, for the heading of the page. `placed`: the buyer pays at the door, and nothing has
   * left yet. `not_arrived`: a parcel was refused, or is back or
   * lost, and nothing else is on its way. `again`: that was so, and what was in it is sent once more.
   * `nothing`: all of the money went back, or nothing is left of the order.
   */
  news: Schema.Literals([
    "to_pay",
    "paying",
    "thanks",
    "placed",
    "ready",
    "part_sent",
    "sent",
    "part_arrived",
    "arrived",
    "not_arrived",
    "again",
    "collected",
    "cancelled",
    "nothing",
  ]),
  buyerName: Text,
  /** What still has to leave the shop. */
  toCome: Schema.Array(Sent),
  /** Those that the buyer has or waits for come first, and then those that didn't arrive. */
  parcels: Schema.Array(
    Schema.Struct({
      ...Parcel.fields,
      /** Whether staff still have to decide what happens, for one that is back or lost. */
      isUndecided: Schema.Boolean,
    }),
  ),
  /**
   * The name, the address and the tracking are only there for a while. Then this says so, and where its
   * buyer signs in to see them. `signInUrl` is `null` on a site without accounts.
   */
  leftOut: Schema.NullOr(Schema.Struct({ signInUrl: Text })),
  /** What the buyer still has to pay, and where. `null` if that is nothing, or on its way. */
  toPay: Schema.NullOr(Schema.Struct({ amount: WireMoney, url: Schema.String })),
  /** What the buyer has back. */
  refunded: WireMoney,
  /** What is on its way back to them. */
  goingBack: WireMoney,
  /** Where they come for it and when, as staff wrote it. `null` if it is sent to them. */
  collect: Schema.NullOr(Schema.Struct({ place: Schema.String, isReady: Schema.Boolean })),
});
export type OpenedOrder = typeof OpenedOrder.Type;

const CategoryName = Schema.Struct({ slug: Schema.String, title: Schema.String });
export type CategoryName = typeof CategoryName.Type;
const Category = Schema.Struct({
  ...CategoryName.fields,
  /** The slug of the category that it is inside of. */
  parent: Text,
  image: Schema.NullOr(WireImage),
  description: Text,
});
export type Category = typeof Category.Type;

/** What every product has, with the site's own fields, and `url` and `seo` if the shop has a `path`. */
const Product = Schema.StructWithRest(
  Schema.Struct({
    id: Schema.String,
    slug: Schema.String,
    title: Schema.String,
    description: WireText,
    images: Schema.Array(WireImage),
    categories: Schema.Array(CategoryName),
    tags: Schema.Array(Schema.String),
    from: WireMoney,
    options: Schema.Array(
      Schema.Struct({ name: Schema.String, values: Schema.Array(Schema.String) }),
    ),
    variants: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        sku: Text,
        options: Options,
        price: WireMoney,
        was: Schema.NullOr(WireMoney),
        recommended: Schema.NullOr(WireMoney),
        image: Schema.NullOr(WireImage),
        inStock: Schema.Boolean,
      }),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
export type Product = typeof Product.Type;

/** `null` on a site with one language. */
const language = Text;

/** What `site.shop` asks the Runtime for. */
export const ShopCalls = calls(
  call("shop.products.get", {
    input: {
      by: Schema.Union([
        Schema.Struct({ id: Schema.String }),
        Schema.Struct({ slug: Schema.String }),
      ]),
      language,
    },
    output: Schema.NullOr(Product),
    reads: true,
  }),
  call("shop.products.list", {
    input: {
      /** The slug of a category in this language. */
      category: Text,
      search: Text,
      tag: Schema.optionalKey(Text),
      /** One of its sizes has all of these, and can be bought if `inStock` asks for that. */
      options: Schema.optionalKey(Options),
      inStock: Schema.optionalKey(Schema.Boolean),
      ...siteListing,
      language,
    },
    output: Schema.Struct(sitePageOf(Product)),
    reads: true,
  }),
  /** All of them, by their title. */
  call("shop.categories", { input: { language }, output: Schema.Array(Category), reads: true }),
  call("shop.cart.get", { input: { language }, output: Cart, reads: true }),
  call("shop.cart.add", {
    input: { language, variantId: Schema.String, quantity: Schema.Finite, note: Text },
    output: Cart,
    log: "never",
  }),
  call("shop.cart.set", {
    input: { language, lineId: Schema.String, quantity: Schema.Finite },
    output: Cart,
    log: "never",
  }),
  call("shop.cart.applyCode", {
    input: { language, code: Schema.String },
    output: Cart,
    log: "never",
  }),
  call("shop.checkout", {
    input: {
      language,
      /** The page that the visitor was on, where somebody who doesn't pay goes back to. */
      cameFrom: Schema.String,
    },
    output: Schema.Struct({ url: Schema.String }),
    log: "never",
  }),
  call("shop.orders.get", {
    /** The secret in the address of the order. Whoever has it is the buyer. */
    input: { link: Schema.String },
    output: Schema.NullOr(OpenedOrder),
    reads: true,
  }),
  call("shop.orders.mine", { input: {}, output: Schema.Array(Order), reads: true }),
);

type ShopCall = RpcGroup.Rpcs<typeof ShopCalls>;
/** What a call brings, as in `ShopInput<"shop.checkout">`. */
export type ShopInput<Name extends ShopCall["_tag"]> = Rpc.Payload<Rpc.ExtractTag<ShopCall, Name>>;
