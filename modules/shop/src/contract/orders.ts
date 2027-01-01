import { PlaceSchema } from "@repo/addresses/schema";
import { StaffMoney, WireImage, WireMoney } from "@repo/definition/schema";
import { BusinessBuyer } from "@repo/invoices/contract";
import {
  contract,
  operation,
  pageOf,
  siteListing,
  sitePageOf,
  sortedListing,
} from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { fulfilmentStates, parcelStates, reports } from "../rules/order.ts";
import { claimOperations } from "./claims.ts";
import { draftOperations, DraftState } from "./drafts.ts";
import { editOperations } from "./edits.ts";
import { Options, Order, PaymentPurpose } from "./index.ts";
import {
  Origin,
  RefundCredits,
  Resolution,
  ReturnRequests,
  returnOperations,
  Things,
} from "./returns.ts";
import { revisionOperations } from "./revisions.ts";
import { Location } from "./stock.ts";

const Text = Schema.NullOr(Schema.String);
/** Milliseconds since 1970. */
const Time = Schema.Int;
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
/** `crypto.randomUUID()`, made when the dialog opens, so that two clicks do it a single time. */
const once = Schema.NonEmptyString;
const DocumentReference = Schema.Struct({ id: Schema.String, number: Schema.String });
/** `shelf`: they never left, and the buyer doesn't get them. `buyer`: they came back, or got lost. */
const from = Schema.Literals(["shelf", "buyer"]);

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
  /** A part of it has left, and the rest is still to be sent. */
  "part_sent",
  "sent",
  /** Nothing is left to send, and a parcel is back or lost. Somebody has to decide what happens. */
  "not_delivered",
  "delivered",
  "collected",
  "cancelled",
] as const;

const Settlement = Schema.Struct({
  /** A dispute blocks collection and handover. */
  held: Schema.Boolean,
  isTest: Schema.Boolean,
  disputed: WireMoney,
  /** Gross receipts less confirmed refunds and disputed amounts. */
  retained: WireMoney,
  deposit: Schema.NullOr(WireMoney),
  paid: WireMoney,
  due: WireMoney,
  checking: WireMoney,
  credit: WireMoney,
  /** Confirmed refunds, excluding disputes and money still on its way. */
  refunded: WireMoney,
  goingBack: WireMoney,
  declined: Schema.Boolean,
});

/** Some things in a sentence, such as "Moor jumper, S × 2". */
const Named = Schema.Struct({ title: Schema.String, options: Options, quantity: Schema.Int });
const Slipped = Schema.Struct({ ...Named.fields, sku: Text, note: Text });
const Listed = Schema.Struct({
  revision: Schema.Int,
  id: Schema.String,
  /** `null` until the order is placed. */
  number: Schema.NullOr(Schema.String),
  status: Schema.Literals(orderStatuses),
  draftState: Schema.optionalKey(DraftState),
  /** Parcel progress, even while a hold prevents further dispatch. */
  fulfilment: Schema.Literals(fulfilmentStates),
  funding: Schema.NullOr(Settlement),
  /** Units that stock and expected deliveries cannot cover. Earlier orders take priority. */
  missing: Schema.Int,
  waiting: Schema.Int,
  comesOn: Text,
  /** Staff have written something down about it, for each other. */
  hasNotes: Schema.Boolean,
  /** The outstanding parcel or inspection decision, independent of dispatch. */
  review: Schema.NullOr(Schema.Literals(["parcel", "return"])),
  label: Schema.NullOr(Schema.Literals(["asked", "booked"])),
  buyer: Schema.Struct({ name: Schema.String, email: Schema.String }),
  /** What is still to be sent. If that is nothing, what the buyer has or waits for. */
  things: Schema.Array(Named),
  /** `null` if the buyer collects it. */
  town: Text,
  /** What the way of delivery was called. */
  delivery: Schema.String,
  total: StaffMoney,
  /** The buyer pays at the door, and the couriers haven't brought all of it. */
  isDueAtDoor: Schema.Boolean,
  /** What Pakshi or the bank gave back, or is about to. */
  refunded: Schema.NullOr(StaffMoney),
  /** When it was placed, or else when the buyer went on to pay. */
  at: Time,
});
export type ListedOrder = typeof Listed.Type;

/** What the list of people says of somebody who has bought. */
export const OrdersOfPerson = Schema.Struct({
  person: Schema.String,
  orders: Schema.Int,
  /** When they placed the last one. */
  last: Time,
});

/** Some of the things of one line of an order. */
export const ReturnedThings = Schema.fromJsonString(Things);

/** Some pieces of a line, for a parcel. */
const Piece = Schema.Struct({ line: Schema.String, quantity: Count });
export const ParcelItems = Schema.Array(
  Schema.Struct({
    ...Piece.fields,
    /** How many of the line the person saw to be sent. It is refused if that has changed. */
    of: Schema.optionalKey(Schema.Int),
  }),
).check(Schema.isMinLength(1));

/** The search finds a number, and the beginning of a name, an email or a part of a phone number. */
export const OrdersAsked = Schema.Struct({
  ...sortedListing,
  /**
   * The first two are queues, with whoever has waited longest first. `to_decide` has parcels that are back
   * or lost, or that arrived after staff had decided about them. `returns` has open return requests. `where` goes by `at`, `status`,
   * `country` and `person`, which is an ID.
   */
  show: Schema.Literals([
    "to_send",
    "to_collect",
    "to_decide",
    "returns",
    "drafts",
    "unpaid",
    "sent",
    "all",
  ]),
});

const Funding = Schema.Struct({
  ...Settlement.fields,
  payments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      attempt: Text,
      purpose: PaymentPurpose,
      state: Schema.Literals(["open", "checking", "paid", "closed", "mistaken"]),
      way: Schema.NullOr(Schema.Literals(["cash", "transfer", "other"])),
      paidAt: Schema.NullOr(Time),
      isTest: Schema.Boolean,
      amount: WireMoney,
      /** Includes disputed amounts and pending refunds. */
      refunded: WireMoney,
      confirmed: WireMoney,
      retained: WireMoney,
      disputed: WireMoney,
      goingBack: WireMoney,
      /** Unapplied amount still available to return on this payment. */
      credit: WireMoney,
      /** Gross value assigned to each line. A null line is unapplied credit. */
      allocations: Schema.Array(Schema.Struct({ line: Text, amount: WireMoney })),
    }),
  ),
});

const reading = { staff: { can: "orders.read" } } as const;
const sending = { business: true, staff: { can: "orders.fulfil" } } as const;
const editing = { staff: { can: "orders.edit" } } as const;
const refunding = { staff: { can: "payments.refund" } } as const;
const ofOrder = { thing: "order" } as const;

/**
 * What the business does with orders, in Studio and with `site.system.shop.orders`. Each step is refused
 * with `condition` if a colleague was faster, so that it doesn't fit the order any more.
 */
export const orders = contract("orders", {
  operations: {
    ...claimOperations,
    ...draftOperations,
    ...returnOperations,
    list: operation({
      says: "Orders for Studio, with what staff have to know to work through them.",
      input: {
        ...OrdersAsked.fields,
        /** Restrict a fresh read to the selected rows, even in a large list. */
        ids: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(500))),
      },
      output: Schema.Struct(pageOf(Listed)),
      who: { ...reading, business: true },
      reads: true,
    }),
    waiting: operation({
      says: "How many orders await dispatch, collection, a parcel decision or a return. 100 means that many or more.",
      input: {},
      output: Schema.Struct({
        toSend: Schema.Int,
        toCollect: Schema.Int,
        toDecide: Schema.Int,
        returns: Schema.optionalKey(Schema.Int),
      }),
      who: reading,
      reads: true,
    }),
    history: operation({
      says: "A customer's ten latest orders and lifetime receipts by currency. Requires people, orders and payments access.",
      input: { person: Schema.NonEmptyString },
      output: Schema.Struct({
        totals: Schema.Array(
          Schema.Struct({
            first: Time,
            orders: Schema.Int,
            paid: WireMoney,
            refunded: WireMoney,
            goingBack: WireMoney,
            disputed: WireMoney,
            retained: WireMoney,
          }),
        ),
        orders: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            number: Schema.String,
            status: Listed.fields.status,
            at: Time,
            /** All items on the order, including those already sent or returned. */
            things: Schema.Array(Named),
            funding: Settlement,
            payments: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                purpose: PaymentPurpose,
                paidAt: Schema.NullOr(Time),
                amount: WireMoney,
              }),
            ),
            parcels: Schema.Array(Schema.Struct({ number: Schema.Int, courier: Text, at: Time })),
            returns: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                from: Origin,
                resolution: Resolution,
                at: Time,
                parcel: Schema.NullOr(Schema.Int),
              }),
            ),
            refunds: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                inspection: Text,
                credits: RefundCredits,
                at: Time,
              }),
            ),
          }),
        ),
        hasMore: Schema.Boolean,
      }),
      who: { ...reading, business: true },
      reads: true,
    }),
    of_people: operation({
      says: "How many orders each of these people has placed. Whoever has none is left out.",
      input: { people: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
      output: Schema.Array(OrdersOfPerson),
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
        /** A separate delivery name, or null to use the buyer's name. */
        recipient: Text,
        canChangeBeforeBalance: Schema.Boolean,
        address: Order.fields.address,
        accountId: Text,
        /** Whose it is, also of a guest. `null` before it is placed, and once they are erased. */
        personId: Text,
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
            /** How many still have to be sent, or handed over. */
            toSend: Schema.Int,
            /** Of these, how many aren't there. */
            missing: Schema.Int,
            waiting: Schema.Int,
            comesOn: Text,
            /** How many are in parcels that are back or lost, until somebody decides. */
            stranded: Schema.Int,
            /** How many the buyer has, or are on their way. */
            withBuyer: Schema.Int,
            /** How many came back. */
            returned: Schema.Int,
            /** How many staff left out before they were sent, or never sent because it was cancelled. */
            cancelled: Schema.Int,
            /** For one of them, before a discount. */
            price: StaffMoney,
            /** What the buyer paid for all of them. */
            total: StaffMoney,
          }),
        ),
        subtotal: StaffMoney,
        discount: Schema.NullOr(Schema.Struct({ code: Schema.String, amount: StaffMoney })),
        deliveryPrice: StaffMoney,
        deliveryLocation: Schema.NullOr(Location),
        deliveryHelp: Text,
        /** What `total` includes, or `null` if the site has no tax. */
        tax: Schema.NullOr(StaffMoney),
        paidAt: Schema.NullOr(Time),
        /** What the buyer paid, before refunds. */
        paid: StaffMoney,
        /** Only available with payments.read. */
        funding: Schema.NullOr(Funding),
        /** Staff may pack it, because it is paid or because the buyer pays at the door. */
        isReleased: Schema.Boolean,
        /** An unpaid one ends then. `null` while the bank has the money. */
        payUntil: Schema.NullOr(Time),
        /**
         * The first one first. One that is `packed` waits for the buyer to collect it, or was taken back
         * and keeps what was typed for tracking.
         */
        parcels: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            /** Its place among the parcels of the order, from 1. */
            number: Schema.Int,
            state: Schema.Literals(parcelStates),
            /** What is in it, once it has left. */
            things: Schema.Array(
              Schema.Struct({
                line: Schema.String,
                quantity: Schema.Int,
                /** Of one that is back or lost, how many nobody can sell any more. */
                unfit: Schema.Int,
                returned: Schema.Int,
                /** Units the buyer can still return from this shipment. */
                returnable: Schema.Int,
              }),
            ),
            /** What the courier asks for at the door, or `null` if the buyer has paid before. */
            collect: Schema.NullOr(StaffMoney),
            reportedAt: Schema.NullOr(Time),
            /** Whether somebody still has to say what of one that is back can be sold. */
            isUnseen: Schema.Boolean,
            /** When it arrived although staff had decided about it, until they have read that. */
            arrivedAt: Schema.NullOr(Time),
            /** Remains after staff read the alert, until a correction. */
            lateDeliveryAt: Schema.NullOr(Time),
            /** A lost parcel reached the buyer after a decision and still has units to inspect. */
            canReturnLate: Schema.Boolean,
            /** The current collection after cancellation. Requires payments.read. */
            latePaymentId: Text,
            observations: Schema.Array(
              Schema.Struct({
                state: Schema.Literals(reports),
                at: Time,
                receivedAt: Time,
                applied: Schema.Boolean,
              }),
            ),
            /** What staff decided about one that is back or lost, or `null` as long as it waits. */
            decided: Schema.NullOr(Schema.Literals(["again", "cancelled"])),
            tracking: Text,
            trackingUrl: Text,
            courier: Text,
            address: Order.fields.address,
            picks: Schema.Array(
              Schema.Struct({
                item: Schema.String,
                location: Schema.String,
                units: Schema.Int,
              }),
            ),
            trackingHistory: Schema.Array(
              Schema.Struct({
                tracking: Text,
                trackingUrl: Text,
                changedAt: Time,
              }),
            ),
            packedAt: Schema.NullOr(Time),
            /** Or when the buyer collected it. */
            sentAt: Schema.NullOr(Time),
            /** When Pakshi queued the email to the buyer, or `null`. */
            toldAt: Schema.NullOr(Time),
          }),
        ),
        cancelledAt: Schema.NullOr(Time),
        /** The refund approved when staff cancelled this order. Requires payments.read. */
        cancellationApproval: Text,
        /** `cash`: the buyer pays at the door. */
        payBy: Schema.Literals(["online", "cash"]),
        /** For the way to pay, as a line of the order. */
        fee: Schema.NullOr(Schema.Struct({ title: Schema.String, amount: StaffMoney })),
        /** What they still have to pay there. `null` if they pay online, or if the order is cancelled. */
        due: Schema.NullOr(StaffMoney),
        /** The payment in `money.payment`, with its refunds. The last one if couriers brought several. */
        payment: Text,
        /** Whether all of `refunded` has arrived. */
        isBack: Schema.Boolean,
        /** Why some of it hasn't, such as a bank that refused it, in sentences for staff. */
        refundProblems: Schema.Array(Schema.String),
        /** Whether the buyer paid for items left out or in a parcel that never arrived. */
        canRefundUnsent: Schema.Boolean,
        /**
         * What staff can leave out before it is sent. `some` is all but the last piece, because an order
         * without anything is a cancelled one.
         */
        canLeaveOut: Schema.Literals(["none", "some", "all"]),
        /** For a pending request, message holds the suggested instructions. Only order editors see these. */
        returnRequests: Schema.optionalKey(ReturnRequests),
        receivingLocations: Schema.optionalKey(
          Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
        ),
        /** What came back or was left out, the oldest first. */
        returns: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            request: Schema.optionalKey(Schema.String),
            location: Schema.optionalKey(Schema.String),
            from: Origin,
            resolution: Resolution,
            inspected: Schema.Boolean,
            at: Time,
            by: Text,
            /** Staff left it out before it was sent. */
            neverLeft: Schema.Boolean,
            /** The original parcel number, if the return names one. */
            parcel: Schema.NullOr(Schema.Int),
            things: Things,
            /** What went back for it, or `null`. */
            amount: Schema.NullOr(StaffMoney),
          }),
        ),
      }),
      who: { ...reading, business: true },
      reads: true,
    }),
    funding: operation({
      says: "The balance, credit and payments of one order, with the lines each payment funded.",
      input: { id: Schema.String },
      output: Funding,
      who: { ...reading, business: true },
      reads: true,
    }),
    slips: operation({
      says: "Prepare slips in the requested order. The next bulk send checks the quantities on the latest slip.",
      input: {
        orders: Schema.Array(Schema.String).check(Schema.isMaxLength(1000)),
        /** Preview the contents without replacing the last printed quantities. */
        preview: Schema.optionalKey(Schema.Boolean),
        /** Of a single order: the parcel that has left, or what somebody has chosen for the next one. */
        only: Schema.optionalKey(
          Schema.Union([
            Schema.Struct({ parcel: Schema.String }),
            Schema.Struct({ items: Schema.Array(Piece) }),
          ]),
        ),
      },
      output: Schema.Array(
        Schema.Struct({
          number: Schema.String,
          name: Schema.String,
          address: Order.fields.address,
          delivery: Schema.String,
          /** The language that the buyer reads, such as "en-GB". */
          language: Schema.String,
          /** When it was paid, or placed if the buyer pays at the door. */
          paidAt: Time,
          /** Whether the courier still needs to collect cash for this parcel. */
          cashDue: Schema.Boolean,
          /** The amount to collect, or `null` if nothing is due or the amount is hidden. */
          collect: Text,
          /** What goes in now, or everything that the buyer has if nothing waits. */
          things: Schema.Array(Slipped),
          /** What comes in another parcel, because it isn't there or stays here for now. */
          later: Schema.Array(Slipped),
        }),
      ),
      who: sending,
      log: "never",
    }),
    send: operation({
      says: "Says that a parcel of an order was sent, with everything that is there or with some of it. The buyer gets an email about it.",
      input: {
        id: Schema.String,
        /** The order revision reviewed before handover. A retry still returns its original parcel. */
        revision: Schema.optionalKey(Schema.Int),
        /** What is in it. Without it, everything that still has to be sent and isn't missing. */
        items: Schema.optionalKey(ParcelItems),
        /** Check these items against the latest packing slip, as for a send without items. */
        checkSlip: Schema.optionalKey(Schema.Boolean),
        /**
         * Names this parcel in its order, so a second call with the same things sends nothing more. With
         * other things it is refused. Once the parcel is taken back, the name is free again.
         */
        once: Schema.optionalKey(once),
        /** The number that the courier gave the parcel, or the web address where the buyer follows it. */
        tracking: Text,
        /** Somebody can still press "Take back", so the email waits for half a minute. */
        canTakeBack: Schema.optionalKey(Schema.Boolean),
      },
      output: Schema.Struct({ parcel: Schema.String }),
      who: sending,
      ...ofOrder,
    }),
    correct_tracking: operation({
      says: "Gives a parcel that was sent another tracking number or link, or none.",
      input: {
        id: Schema.String,
        parcel: Schema.String,
        tracking: Text,
        tellBuyer: Schema.Boolean,
        /** Reuse for retries of the same email. Use a new key for a deliberate resend. */
        once: Schema.optionalKey(once),
      },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    ready: operation({
      says: "Says that a buyer can come for an order. They get an email that says where and when.",
      input: { id: Schema.String, canTakeBack: Schema.optionalKey(Schema.Boolean) },
      output: Schema.Struct({ parcel: Schema.String }),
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
      says: "Takes a step back: a parcel isn't ready, or wasn't sent or collected after all, and what was in it is still to be sent. An email that hasn't gone out yet stays here, and what was typed for tracking is kept for the next time.",
      input: {
        id: Schema.String,
        parcel: Schema.String,
        /** What the person saw. */
        from: Schema.Literals(["ready", "sent", "collected"]),
      },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    mark_delivered: operation({
      says: "Records delivery and cash for the sent parcels of the reviewed order. A changed order or a refused parcel requires review.",
      input: { id: Schema.String, revision: Schema.Int },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    report: operation({
      says: "Says what became of a parcel that was sent, as the courier tells it. A later report corrects the one before. Nothing is cancelled and no money moves: once a parcel is back or lost, staff decide about its things.",
      input: {
        id: Schema.String,
        /** Its `number`. `null` if the order has only one that has left and that nobody decided about. */
        parcel: Schema.NullOr(Schema.Int),
        state: Schema.Literals(reports),
        /** Stable identity of a courier notification across retries. */
        source: Schema.optionalKey(
          Schema.Struct({ account: Schema.NonEmptyString, event: Schema.NonEmptyString }),
        ),
        /** When it happened, if that wasn't now. A report that is older than the last one changes nothing. */
        at: Schema.optionalKey(Time),
        /**
         * Of one that is back, what nobody can sell any more. Without it, somebody in the shop has to look
         * into the parcel first, and nothing of it goes on sale.
         */
        unfit: Schema.optionalKey(Schema.Array(Piece)),
      },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    arrival_seen: operation({
      says: "Somebody has read that a parcel arrived after staff had decided about it, so Home doesn't say it any more.",
      input: { id: Schema.String, parcel: Schema.Int },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    send_again: operation({
      says: "What was in a parcel that is back or lost waits to be sent again. What can't be sold any more is taken from the stock anew.",
      input: { id: Schema.String, parcel: Schema.Int },
      output: Schema.Void,
      who: sending,
      ...ofOrder,
    }),
    cancel_parcel: operation({
      says: "What was in a parcel that is back or lost isn't sent again, and no money goes back. What can be sold goes back into the stock.",
      input: { id: Schema.String, once, parcel: Schema.Int },
      output: Schema.Void,
      who: { ...editing, business: true },
      ...ofOrder,
      recorded: "once",
    }),
    cancel_parcel_and_refund: operation({
      says: "The same, and this much money goes back. `invalid` if it is more than is left of the payment.",
      input: { id: Schema.String, once, parcel: Schema.Int, amount: WireMoney },
      output: Schema.Void,
      who: { ...refunding, business: true },
      waits: true,
      ...ofOrder,
      recorded: "once",
    }),
    ...revisionOperations,
    ...editOperations,
    correct_invoice: operation({
      says: "Credit the remaining lines of the selected invoice and reissue them to a business. Keep the original supply place, tax and order details. No money moves.",
      input: {
        id: Schema.String,
        /** The invoice number staff reviewed. */
        number: Schema.NonEmptyString,
        buyer: BusinessBuyer,
        once,
        reason: Schema.NonEmptyString.check(Schema.isTrimmed()),
      },
      output: Schema.Struct({ credit_note: DocumentReference, invoice: DocumentReference }),
      who: editing,
      ...ofOrder,
    }),
    change_buyer: operation({
      says: "Correct the buyer's contact details, recipient or delivery address while the order waits. If the order changed, review it again before reapplying the edits. Between deposit and balance, only the recipient and delivery address can change. Keep the accepted tax region and delivery route. Payment emails follow the buyer's email address.",
      input: {
        id: Schema.String,
        /** The revision from orders.get that supplied these details. */
        revision: Schema.Int,
        name: Schema.String,
        email: Schema.String,
        phone: Text,
        /** Omit to keep the recipient. Clear to deliver to the buyer. */
        recipient: Schema.optionalKey(Text),
        address: Schema.NullOr(PlaceSchema),
      },
      output: Schema.Void,
      who: editing,
      ...ofOrder,
    }),
    new_link: operation({
      says: "Ends the link with which a buyer opens their order, for one that somebody else has, and emails the buyer a new one.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: editing,
      ...ofOrder,
    }),
    price_of: operation({
      says: "What the buyer paid for some things of an order, to suggest it before a refund. Ask with `shelf` for things of a parcel that is back or lost.",
      input: { id: Schema.String, from, things: Things },
      output: WireMoney,
      who: { ...editing, business: true },
      reads: true,
    }),
    take_back: operation({
      says: "Things came back, or can't be sent after all, and no money goes back. Also for the parcel of an order that was cancelled after it was sent.",
      input: { id: Schema.String, once, from, things: Things },
      output: Schema.Void,
      who: { ...editing, business: true },
      ...ofOrder,
      recorded: "once",
    }),
    take_back_and_refund: operation({
      says: "The same, and this much money goes back. `invalid` if it is more than is left of the payment.",
      input: { id: Schema.String, once, from, things: Things, amount: WireMoney },
      output: Schema.Void,
      who: { ...refunding, business: true },
      waits: true,
      ...ofOrder,
      recorded: "once",
    }),
    prepare_cancel: operation({
      says: "How much goes back if staff cancel the order, and who gives it back.",
      input: { id: Schema.String },
      output: Schema.Struct({ left: WireMoney, byHandAt: Text, wasByHand: Schema.Boolean }),
      who: refunding,
      reads: true,
      waits: true,
    }),
    cancel: operation({
      says: "Cancels a whole order and gives back all that is left of the money. What wasn't sent goes back into the stock. The site hears `order.cancelled`.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: { ...refunding, business: true },
      waits: true,
      ...ofOrder,
    }),
    one: operation({
      says: "One order of the shop by its ID. A cart whose buyer never placed the order has none.",
      input: { id: Schema.String },
      output: Schema.NullOr(Order),
      reads: true,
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
