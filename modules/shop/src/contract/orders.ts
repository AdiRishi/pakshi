import { PlaceSchema } from "@repo/addresses/schema";
import { StaffMoney, WireImage, WireMoney } from "@repo/definition/schema";
import {
  contract,
  operation,
  pageOf,
  siteListing,
  sitePageOf,
  sortedListing,
} from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Options, Order } from "./index.ts";

const Text = Schema.NullOr(Schema.String);
/** Milliseconds since 1970. */
const Time = Schema.Int;
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
/** `crypto.randomUUID()`, made when the dialog opens, so that two clicks do it a single time. */
const once = Schema.NonEmptyString;

export const orderStatuses = [
  /** The buyer went on to pay and hasn't yet. It has no number. */
  "started",
  /** The bank takes its time, or staff wrote down money that never came. */
  "unpaid",
  "to_send",
  /** The buyer comes for it, and nobody has packed it. */
  "to_collect",
  /** It is packed, and the buyer can come. The site still sees it as `paid`. */
  "ready",
  "sent",
  "collected",
  "cancelled",
] as const;

/** Some things in a sentence, such as "Moor jumper, S × 2". */
const Named = Schema.Struct({ title: Schema.String, options: Options, quantity: Schema.Int });
const Listed = Schema.Struct({
  id: Schema.String,
  /** `null` until money is there or on its way. */
  number: Schema.NullOr(Schema.String),
  status: Schema.Literals(orderStatuses),
  /** How many pieces buyers have paid for that aren't there. The latest orders have to wait for them. */
  missing: Schema.Int,
  /** Staff have written something down about it, for each other. */
  hasNotes: Schema.Boolean,
  buyer: Order.fields.buyer,
  /** What is in it, without what came back. */
  things: Schema.Array(Named),
  /** `null` if the buyer collects it. */
  town: Text,
  /** What the way of delivery was called. */
  delivery: Schema.String,
  total: StaffMoney,
  /** What Pakshi or the bank gave back, or is about to. */
  refunded: Schema.NullOr(StaffMoney),
  /** When it was placed, or else when the buyer went on to pay. */
  at: Time,
});
export type ListedOrder = typeof Listed.Type;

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

/** The search finds a number, and the beginning of a name, an email or a part of a phone number. */
export const OrdersAsked = Schema.Struct({
  ...sortedListing,
  /**
   * The first two are queues, with whoever has waited longest first. `where` goes by `at`, `status`
   * and `country`.
   */
  show: Schema.Literals(["to_send", "to_collect", "unpaid", "sent", "all"]),
});

const reading = { staff: { can: "orders.read" } } as const;
const sending = { staff: { can: "orders.fulfil" } } as const;
const editing = { staff: { can: "orders.edit" } } as const;
const refunding = { staff: { can: "payments.refund" } } as const;
const ofOrder = { thing: "order" } as const;

/**
 * What the business does with orders, in Studio and with `site.system.shop.orders`. Each step is refused
 * with `condition` if a colleague was faster, so that it doesn't fit the order any more.
 */
export const orders = contract("orders", {
  operations: {
    list: operation({
      says: "Orders for Studio, with what staff have to know to work through them.",
      input: OrdersAsked.fields,
      output: Schema.Struct(pageOf(Listed)),
      who: reading,
      reads: true,
    }),
    waiting: operation({
      says: "How many orders wait to be sent and to be collected. 100 means that many or more.",
      input: {},
      output: Schema.Struct({ toSend: Schema.Int, toCollect: Schema.Int }),
      who: reading,
      reads: true,
    }),
    get: operation({
      says: "One order for Studio, by its number, or by its ID as long as it has none.",
      input: { order: Schema.String },
      output: Schema.Struct({
        ...Listed.fields,
        /** The language that the buyer reads, such as "en-GB". */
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
            /** Of the product as it is online now. */
            image: Schema.NullOr(WireImage),
            /** The buyer's wish for this line. */
            note: Text,
            quantity: Schema.Int,
            /** How many came back. */
            returned: Schema.Int,
            /** How many the buyer still has, or waits for. */
            left: Schema.Int,
            /** Of these, how many aren't there. */
            missing: Schema.Int,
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
        paidAt: Schema.NullOr(Time),
        /** An unpaid one ends then. `null` while the bank has the money. */
        payUntil: Schema.NullOr(Time),
        /** Also of an order that waits again, because it wasn't sent after all. */
        tracking: Text,
        trackingUrl: Text,
        /** When the buyer last got an email that it is ready or was sent, or `null`. */
        toldAt: Schema.NullOr(Time),
        readyAt: Schema.NullOr(Time),
        /** Or when the buyer collected it. */
        sentAt: Schema.NullOr(Time),
        cancelledAt: Schema.NullOr(Time),
        /** The payment in `money.payment`, with its refunds. */
        payment: Text,
        /** Whether all of `refunded` has arrived. */
        isBack: Schema.Boolean,
        /** Why some of it hasn't, such as a bank that refused it, in sentences for staff. */
        refundProblems: Schema.Array(Schema.String),
        /** Which of the things that are left `take_back` takes. `some` is all but the last. */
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
      who: reading,
      reads: true,
    }),
    slips: operation({
      says: "What goes into some parcels, and to whom, in the order that you ask for them.",
      input: { orders: Schema.Array(Schema.String).check(Schema.isMaxLength(1000)) },
      output: Schema.Array(
        Schema.Struct({
          number: Schema.String,
          name: Schema.String,
          address: Order.fields.address,
          delivery: Schema.String,
          /** The language that the buyer reads, such as "en-GB". */
          language: Schema.String,
          paidAt: Time,
          /** Without what came back. */
          things: Schema.Array(Schema.Struct({ ...Named.fields, sku: Text, note: Text })),
        }),
      ),
      who: reading,
      reads: true,
    }),
    send: operation({
      says: "Says that an order was sent. The buyer gets an email.",
      input: {
        id: Schema.String,
        /** The number that the courier gave the parcel, or the web address where the buyer follows it. */
        tracking: Text,
        /** Somebody can still press "Take back", so the email waits for half a minute. */
        canTakeBack: Schema.optionalKey(Schema.Boolean),
      },
      output: Schema.Void,
      who: { ...sending, business: true },
      ...ofOrder,
    }),
    correct_tracking: operation({
      says: "Gives an order that was sent another tracking number or link, or none.",
      input: { id: Schema.String, tracking: Text, tellBuyer: Schema.Boolean },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    ready: operation({
      says: "Says that a buyer can come for an order. They get an email that says where and when.",
      input: { id: Schema.String, canTakeBack: Schema.optionalKey(Schema.Boolean) },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    collected: operation({
      says: "Says that the buyer came for an order. It doesn't have to be ready first.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    step_back: operation({
      says: "Takes the last step back: an order isn't ready, or wasn't sent or collected after all. An email that hasn't gone out yet stays here, and what was typed for tracking is kept for the next time.",
      input: {
        id: Schema.String,
        /** The status that the person saw. */
        from: Schema.Literals(["ready", "sent", "collected"]),
      },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    change_buyer: operation({
      says: "Corrects who gets an order that waits, and where. The country stays, because the delivery is paid for it. Emails about the money go to the new address too.",
      input: {
        id: Schema.String,
        name: Schema.String,
        email: Schema.String,
        phone: Text,
        address: Schema.NullOr(PlaceSchema),
      },
      output: Schema.Void,
      who: editing,
      ...ofOrder,
    }),
    price_of: operation({
      says: "What the buyer paid for some things of an order, to suggest it before a refund.",
      input: { id: Schema.String, things: Things },
      output: WireMoney,
      who: editing,
      reads: true,
    }),
    take_back: operation({
      says: "Things came back, or can't be sent after all, and no money goes back. Also for the parcel of an order that was cancelled after it was sent.",
      input: { id: Schema.String, once, things: Things },
      output: Schema.Void,
      who: editing,
      ...ofOrder,
    }),
    take_back_and_refund: operation({
      says: "The same, and this much money goes back. `invalid` if it is more than is left of the payment.",
      input: { id: Schema.String, once, things: Things, amount: WireMoney },
      output: Schema.Void,
      who: refunding,
      waits: true,
      ...ofOrder,
    }),
    cancel: operation({
      says: "Cancels a whole order and gives back all that is left of the money. What wasn't sent goes back into the stock. The site hears `order.cancelled`.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: { ...refunding, business: true },
      waits: true,
      ...ofOrder,
    }),
    all: operation({
      says: "The orders of the shop for the site's code, the latest first.",
      input: { ...siteListing, status: Schema.NullOr(Order.fields.status) },
      output: Schema.Struct(sitePageOf(Order)),
      reads: true,
    }),
  },
});
/** One order, as its page in Studio has it. */
export type OrderShown = (typeof orders)["operations"]["get"]["output"]["Type"];
