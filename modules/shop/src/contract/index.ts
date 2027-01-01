import { partsOfPlace } from "@repo/addresses";
import { PlaceSchema } from "@repo/addresses/schema";
import { WireDate, WireImage, WireMoney, WireText } from "@repo/definition/schema";
import { BusinessBuyer, Named, WhyNoTax } from "@repo/invoices/contract";
import { call, calls, siteListing, sitePageOf } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { reports } from "../rules/order.ts";
import { Proposal } from "./edits.ts";
import { requestFields, ReturnRequests } from "./returns.ts";

export { pricing } from "./pricing.ts";

const Text = Schema.NullOr(Schema.String);
export const PaymentPurpose = Schema.Literals(["deposit", "balance", "full", "cash"]);
/** Such as `{ Size: "S" }`. */
export const Options = Schema.Record(Schema.String, Schema.String);

const Discount = Schema.Struct({ code: Schema.String, amount: WireMoney });

export const Cart = Schema.Struct({
  revision: Schema.String,
  market: Schema.String,
  lines: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      variantId: Schema.String,
      title: Schema.String,
      options: Options,
      image: Schema.NullOr(WireImage),
      quantity: Schema.Int,
      total: WireMoney,
      note: Text,
      comesOn: Text,
    }),
  ),
  count: Schema.Int,
  discount: Schema.NullOr(Discount),
  problems: Schema.Array(Schema.String),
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
  courier: Text,
  history: Schema.Array(Schema.Struct({ state: Schema.Literals(reports), at: WireDate })),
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
      comesOn: Text,
      waiting: Schema.Int,
      late: Schema.Int,
      missing: Schema.Int,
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

export const sharedOrderFields = [
  "id",
  "number",
  "url",
  "status",
  "lines",
  "discount",
  "delivery",
  "fee",
  "total",
  "payBy",
  "createdAt",
] as const;

/** An order as its own page shows it, to whoever has the address. */
const OpenedOrder = Schema.Struct({
  edit: Schema.NullOr(Proposal),
  editUrl: Text,
  returnRequests: Schema.optionalKey(ReturnRequests),
  /** Do not offer payment or handover while the order is on hold. */
  held: Schema.Boolean,
  paid: WireMoney,
  /** The agreed initial payment, or null if full payment was due. */
  deposit: Schema.NullOr(WireMoney),
  /** Included in due. Do not offer another payment while this is positive. */
  checking: WireMoney,
  /** POST to check the bank, then return to this order. */
  checkUrl: Text,
  credit: WireMoney,
  declined: Schema.Boolean,
  tax: Schema.NullOr(WireMoney),
  disputed: WireMoney,
  retained: WireMoney,
  receipts: Schema.Array(
    Schema.Struct({
      purpose: PaymentPurpose,
      parcel: Schema.NullOr(Schema.Int),
      paidAt: Schema.NullOr(WireDate),
      amount: WireMoney,
      refunded: WireMoney,
      goingBack: WireMoney,
      disputed: WireMoney,
    }),
  ),
  documents: Schema.Array(
    Schema.Struct({
      ...Named.fields,
      credit: Schema.NullOr(Schema.Struct({ amount: WireMoney, tax: WireMoney })),
    }),
  ),
  exchanges: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["original", "replacement"]),
      number: Schema.String,
      difference: WireMoney,
      url: Text,
    }),
  ),
  ...Struct.pick(Order.fields, [...sharedOrderFields, "address", "due"]),
  /**
   * What matters now, for the heading of the page. `placed`: the buyer pays at the door, and nothing has
   * left yet. `not_arrived`: a parcel was refused, or is back or
   * lost, and nothing else is on its way. `again`: that was so, and what was in it is sent once more.
   * `nothing`: all of the money went back, or nothing is left of the order.
   */
  news: Schema.Literals([
    "to_pay",
    "paying",
    "held",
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
      /** Still to collect at this handover. */
      due: Schema.NullOr(WireMoney),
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
        isCounted: Schema.Boolean,
        comesOn: Text,
      }),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
export type Product = typeof Product.Type;

/** `null` on a site with one language. */
const language = Text;
const cartEdit = { language, revision: Schema.optionalKey(Schema.String) };

/** What a buyer types or chooses at the checkout. What is missing is as it was, or as their account says. */
const Typed = Schema.Struct({
  recipient: Schema.optionalKey(Schema.String),
  billing: Schema.optionalKey(Schema.NullOr(BusinessBuyer)),
  email: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  country: Schema.optionalKey(Schema.String),
  line1: Schema.optionalKey(Schema.String),
  line2: Schema.optionalKey(Schema.String),
  city: Schema.optionalKey(Schema.String),
  region: Schema.optionalKey(Schema.String),
  postcode: Schema.optionalKey(Schema.String),
  delivery: Schema.optionalKey(Schema.String),
  payBy: Schema.optionalKey(Schema.String),
});

const Choice = Schema.Struct({ value: Schema.String, label: Schema.String });

const IncludedTax = {
  tax: Schema.NullOr(WireMoney),
  taxLines: Schema.Array(
    Schema.Struct({
      taxes: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          ppm: Schema.Int,
          base: WireMoney,
          amount: WireMoney,
        }),
      ),
      noTax: Schema.NullOr(WhyNoTax),
    }),
  ),
};

const AddressFields = Schema.Array(
  Schema.Struct({
    name: Schema.Literals(partsOfPlace),
    label: Schema.String,
    required: Schema.Boolean,
    /** What is wrong with what the buyer has typed, such as a postcode that no place there has. */
    problem: Text,
    /** It shares its row with the next one or the one before. */
    isShort: Schema.Boolean,
    /** For the attributes of an input. */
    autoComplete: Schema.String,
    inputMode: Schema.Literals(["text", "numeric"]),
    /** The states of the country. Empty for whatever is typed. */
    choices: Schema.Array(Choice),
  }),
);

/** Everything that a page of the site shows of a checkout. */
const OpenedCheckout = Schema.Struct({
  /** What can be bought now. Empty if everything is sold out or gone. */
  lines: Schema.Array(
    Schema.Struct({
      title: Schema.String,
      options: Options,
      image: Schema.NullOr(WireImage),
      quantity: Schema.Int,
      waiting: Schema.Int,
      comesOn: Text,
      note: Text,
      total: WireMoney,
    }),
  ),
  /** What isn't as the buyer left it in the cart, each as a sentence. */
  changes: Schema.Array(Schema.String),
  requiresAcceptance: Schema.Boolean,
  discount: Schema.NullOr(Discount),
  codeProblem: Text,
  /** Where the shop delivers. */
  countries: Schema.Array(Choice),
  country: Schema.String,
  /** The parts of an address there, in the order of the post. */
  address: AddressFields,
  billing: Schema.NullOr(
    Schema.Struct({
      country: Schema.String,
      address: AddressFields,
      taxNumber: Schema.String,
      otherNumbers: Schema.Array(Schema.Struct({ name: Schema.String, required: Schema.Boolean })),
    }),
  ),
  phoneRequired: Schema.Boolean,
  online: Schema.Boolean,
  deliveries: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      help: Schema.String,
      /** The buyer comes for it, so nobody needs their address. */
      collects: Schema.Boolean,
      price: WireMoney,
      ...IncludedTax,
      /** Of the whole order with this delivery. */
      total: WireMoney,
      deposit: Schema.NullOr(WireMoney),
      balance: Schema.NullOr(WireMoney),
      /** Send back that of the delivery whose total the buyer has read. */
      seen: Schema.String,
      cash: Schema.NullOr(
        Schema.Struct({
          fee: WireMoney,
          ...IncludedTax,
          rounding: WireMoney,
          total: WireMoney,
          seen: Schema.String,
        }),
      ),
    }),
  ),
  /** The one that is chosen. `null` if there is none. */
  deliveryId: Text,
  payBy: Schema.NullOr(Schema.Literals(["online", "cash"])),
  /**
   * Why nobody brings it to the buyer, who may still collect it: some things aren't taken there, the
   * order is too heavy or costs too much for whatever goes there, the buyer first has to say their state
   * or their postcode, or nothing goes to this address, or to this country.
   */
  noDelivery: Schema.NullOr(
    Schema.Literals(["not_taken", "too_much", "say_where", "not_there", "not_in_country"]),
  ),
  /** Show this message instead of the generic delivery reason when a required tax rate is missing. */
  taxProblem: Text,
  noDeliveryMessage: Text,
  carrierProblem: Text,
  /** The names of the things that aren't taken. */
  notTaken: Schema.Array(Schema.String),
  /** Pakshi's page for the same order, which works without scripts. */
  pakshiPage: Schema.String,
  /** The buyer's contact and delivery details. Billing is null for a personal purchase. */
  typed: Schema.Struct({
    recipient: Schema.String,
    billing: Schema.NullOr(BusinessBuyer),
    email: Schema.String,
    name: Schema.String,
    phone: Schema.String,
    ...PlaceSchema.fields,
  }),
});
export type OpenedCheckout = typeof OpenedCheckout.Type;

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
  call("shop.cart.market", {
    input: { ...cartEdit, market: Schema.NonEmptyString },
    output: Cart,
    log: "never",
  }),
  call("shop.cart.get", { input: { language }, output: Cart, reads: true }),
  call("shop.cart.add", {
    input: { language, variantId: Schema.String, quantity: Schema.Finite, note: Text },
    output: Cart,
    log: "never",
  }),
  call("shop.cart.set", {
    input: { ...cartEdit, lineId: Schema.String, quantity: Schema.Finite },
    output: Cart,
    log: "never",
  }),
  call("shop.cart.applyCode", {
    input: { ...cartEdit, code: Schema.String },
    output: Cart,
    log: "never",
  }),
  call("shop.checkout", {
    input: {
      ...cartEdit,
      /** The page that the visitor was on, where somebody who doesn't pay goes back to. */
      cameFrom: Schema.String,
    },
    output: Schema.Struct({ url: Schema.String }),
    log: "never",
  }),
  /**
   * What a checkout shows for what the buyer has chosen. `null` if it isn't theirs. `ended` points to
   * the payment status while uncertain and to the order once placed.
   */
  call("shop.open_checkout", {
    input: {
      language,
      /** The secret in the address of the checkout. */
      checkout: Schema.String,
      chosen: Typed,
      billingCountry: Schema.optionalKey(Schema.String),
      previousSeen: Schema.optionalKey(Schema.String),
      /** The country of the visitor as Cloudflare says it, such as "IN". */
      from: Text,
    },
    output: Schema.NullOr(Schema.Union([OpenedCheckout, Schema.Struct({ ended: Schema.String })])),
    reads: true,
  }),
  call("shop.place_order", {
    input: {
      language,
      checkout: Schema.String,
      seen: Schema.String,
      acceptedChanges: Schema.optionalKey(Schema.Boolean),
      typed: Typed,
    },
    /** Where the buyer pays, or their order if they have. */
    output: Schema.Struct({ url: Schema.String }),
    log: "never",
  }),
  call("shop.orders.requestReturn", {
    input: { link: Schema.NonEmptyString, ...requestFields },
    output: Schema.Struct({ id: Schema.String }),
    log: "never",
  }),
  call("shop.orders.get", {
    /** The secret in the address of the order. Whoever has it is the buyer. */
    input: { link: Schema.String },
    output: Schema.NullOr(OpenedOrder),
    reads: true,
  }),
  call("shop.orders.respond", {
    input: {
      link: Schema.String,
      proposal: Schema.String,
      decision: Schema.Literals(["accept", "decline"]),
    },
    output: Proposal,
    log: "never",
  }),
  call("shop.orders.mine", { input: {}, output: Schema.Array(Order), reads: true }),
);

type ShopCall = RpcGroup.Rpcs<typeof ShopCalls>;
/** What a call brings, as in `ShopInput<"shop.checkout">`. */
export type ShopInput<Name extends ShopCall["_tag"]> = Rpc.Payload<Rpc.ExtractTag<ShopCall, Name>>;
