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
  /** Keep the things of the order until then. */
  until: Schema.NullOr(Schema.Int),
  /** How the money came, if staff wrote it down. */
  way: Schema.NullOr(Schema.Literals(ways)),
  paidAt: Schema.NullOr(Schema.Int),
  /** What went back or is on its way back, whoever started it. */
  refunded: Schema.Int,
  /** The part of it that hasn't arrived yet. Nobody calls `changed` when it does. */
  goingBack: Schema.Int,
  /** The part of it that a bank or somebody at the provider took, without Pakshi. */
  takenOutside: Schema.Int,
  /** Whoever gave the money back cancelled what it had paid for. */
  isCancelled: Schema.Boolean,
  /** Staff had written it down, and it never came. All of it is in `refunded`. */
  isMistaken: Schema.Boolean,
});
export type OrderPayment = typeof OrderPayment.Type;

/** The money of the orders of a shop. An order can have several payments. */
export const orderMoney = contract("order_money", {
  operations: {
    of: operation({
      says: "The payments of one order, the oldest first.",
      input: order,
      output: Schema.Array(OrderPayment),
      who: { modules: true },
      reads: true,
    }),
  },
  hooks: {
    changed: hook({
      says: "The money of an order changed, or somebody goes on to pay it. Ask for `of`, and let the order follow. Refuse if it can't: then nobody goes on to pay, money that has just come goes back, and staff can't say that a payment was a mistake. At any other time a refusal stops nothing.",
      input: order,
      /** Whether you tell the site of the money yourself. Otherwise it hears `payment.paid`. */
      output: Schema.Boolean,
    }),
    receipt: hook({
      says: "The buyer of an order gets their receipt. Say what stands below its amounts, such as where the things go.",
      input: { ...order, language: Schema.String },
      output: Schema.Array(EmailPartSchema),
      reads: true,
    }),
  },
});
