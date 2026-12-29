import { EmailPartSchema } from "@repo/definition/schema";
import { contract, hook, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { ways } from "../rules/by-hand.ts";

const order = { order: Schema.String };

/** Amounts are in the smallest unit of the currency, and times in milliseconds since 1970. */
const OrderPayment = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  /** `closed`: nobody can pay it any more. */
  state: Schema.Literals(["open", "processing", "paid", "closed"]),
  /** Where somebody pays it, as long as it is open and they can't have paid already. */
  url: Schema.NullOr(Schema.String),
  /** Keep the things of the order until then. */
  until: Schema.NullOr(Schema.Int),
  /** How the money came, if staff wrote it down. */
  way: Schema.NullOr(Schema.Literals(ways)),
  paidAt: Schema.NullOr(Schema.Int),
  isTest: Schema.Boolean,
  /** A provider declined the latest attempt. */
  declined: Schema.Boolean,
  /** Stable name within the order. */
  once: Schema.NullOr(Schema.String),
  /** Identifies the capture that can fund a refund. */
  attempt: Schema.NullOr(Schema.String),
  /** What went back or is on its way back, whoever started it. */
  refunded: Schema.Int,
  /** The part of it that hasn't arrived yet. Nobody calls `changed` when it does. */
  goingBack: Schema.Int,
  /** The part of it that a bank or somebody at the provider took, without Pakshi. */
  takenOutside: Schema.Int,
  /** Of refunded, the amount the bank took in a dispute and has not restored. */
  disputed: Schema.Int,
  /** Whoever gave the money back cancelled what it had paid for. */
  isCancelled: Schema.Boolean,
  /** Staff had written it down, and it never came. All of it is in `refunded`. */
  isMistaken: Schema.Boolean,
});
export type OrderPayment = typeof OrderPayment.Type;

/** What the buyer is asked to pay for an order. */
const payment = {
  ...order,
  /** Names it among the payments of the order, such as "deposit". `null` if one pays for all of it. */
  once: Schema.NullOr(Schema.String),
  /** A new order quote can have the same first instalment. Close the previous offer even then. */
  quoteChanged: Schema.optionalKey(Schema.Boolean),
  title: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  buyer: Schema.Struct({
    accountId: Schema.NullOr(Schema.String),
    guest: Schema.NullOr(Schema.String),
    name: Schema.NullOr(Schema.String),
    email: Schema.NullOr(Schema.String),
  }),
  /** Of the order. The page for paying it and its emails have the same. */
  language: Schema.String,
  /** Where they go when they have paid, as a path. */
  returnTo: Schema.String,
  /** Where they go if nobody keeps the things for them any more. */
  cameFrom: Schema.String,
};
const byModules = { modules: true } as const;

/** The money of the orders of a shop. An order can have several payments. */
export const orderMoney = contract("order_money", {
  operations: {
    prepare: operation({
      says: "Closes the page of a provider that is open for other terms, before `start`. The buyer can be faster and pay it, so read the order again after this.",
      input: payment,
      output: Schema.Void,
      who: byModules,
      waits: true,
    }),
    start: operation({
      says: "Opens a payment for an order, or changes the one of this name that is open, and says where the buyer goes. `changed` is called before it ends.",
      input: payment,
      output: Schema.Struct({ id: Schema.String, url: Schema.String }),
      who: byModules,
    }),
    balance: operation({
      says: "Opens a bill for the remaining price of a committed order and queues its payment link. A refusal leaves the bill open.",
      input: { ...payment, once: Schema.String, amount: Schema.Int.check(Schema.isGreaterThan(0)) },
      output: Schema.Struct({ id: Schema.String, url: Schema.String }),
      who: byModules,
    }),
    cash: operation({
      says: "Writes down that somebody took cash at the door for a part of an order, such as a courier for a parcel. The buyer gets a receipt. `once` names it, and a second call changes nothing.",
      input: {
        ...payment,
        once: Schema.String,
        /** When they got it. */
        at: Schema.Int,
      },
      output: Schema.Struct({ id: Schema.String }),
      who: byModules,
    }),
    no_cash: operation({
      says: "That cash never came, because the report about it was wrong. The buyer owes nothing for it by itself. Refused if some of it went back since.",
      input: {
        payment: Schema.String,
        /** Who says so, and why, for the story of the payment. */
        by: Schema.String,
        reason: Schema.String,
      },
      output: Schema.Void,
      who: byModules,
    }),
    name: operation({
      says: "Gives the payments of an order another title, such as one with its number. It changes nothing that the buyer agreed to.",
      input: { ...order, title: Schema.String },
      output: Schema.Void,
      who: byModules,
    }),
    of: operation({
      says: "The payments of one order, the oldest first.",
      input: order,
      output: Schema.Array(OrderPayment),
      who: byModules,
      reads: true,
    }),
  },
  hooks: {
    linked: hook({
      says: "Other orders connected by exchanges that must use the same test or live payment mode.",
      input: order,
      output: Schema.Array(Schema.String),
      reads: true,
    }),
    changed: hook({
      says: "The money of an order changed, or somebody goes on to pay it. Ask for `of`, and let the order follow. Refuse if it can't: then nobody goes on to pay, money that has just come goes back, and staff can't say that a payment was a mistake. At any other time a refusal stops nothing.",
      input: {
        ...order,
        /** The refund newly reserved against this receipt, excluding corrections to a mistaken payment. */
        refund: Schema.optionalKey(
          Schema.Struct({
            request: Schema.String,
            payment: Schema.String,
            amount: Schema.Int,
          }),
        ),
      },
      output: Schema.Void,
    }),
    reservation: hook({
      says: "Return the stock dates promised for this payment only. Return null unless this is the current payment of a submitted staff draft.",
      input: { ...order, payment: Schema.String },
      output: Schema.NullOr(
        Schema.Struct({
          expected: Schema.Array(Schema.Struct({ day: Schema.String, quantity: Schema.Int })),
        }),
      ),
      reads: true,
    }),
    instalments: hook({
      says: "Show the price and remaining commitment on a shared payment link. Return amounts and whether this payment was declined, without private order details.",
      input: { ...order, payment: Schema.String },
      output: Schema.NullOr(
        Schema.Struct({
          total: Schema.Int,
          deposit: Schema.NullOr(Schema.Int),
          declined: Schema.Boolean,
          paid: Schema.Int,
          due: Schema.Int,
          checking: Schema.Int,
        }),
      ),
      reads: true,
    }),
    ends: hook({
      says: "The buyer of an order reads by when to pay. Say whether you cancel the order if nobody has paid by then.",
      input: order,
      output: Schema.Boolean,
      reads: true,
    }),
    receipt: hook({
      says: "Add order details to a payment receipt or a link to a refund notice only for the buyer of the order.",
      input: {
        ...order,
        language: Schema.String,
        recipient: Schema.String,
        kind: Schema.Literals(["payment", "refund"]),
      },
      output: Schema.Array(EmailPartSchema),
      reads: true,
    }),
  },
});
