import { Opens, OpensItems } from "@repo/access/contract";
import { PlaceSchema } from "@repo/addresses/schema";
import { WireDate, WireMoney } from "@repo/definition/schema";
import { subscriptionRenewals } from "@repo/definition/wire";
import { BusinessBuyer } from "@repo/invoices/contract";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { periods } from "../rules/periods.ts";

export { type OrderPayment, orderMoney } from "./orders.ts";

const Text = Schema.NullOr(Schema.String);
const Every = Schema.Literals(periods);

/** One record, as `{ stays: "..." }`. */
const OneRecord = Schema.Record(Schema.String, Schema.String).check(
  Schema.makeFilter((record) => Object.keys(record).length === 1 || "Name one record."),
);
export type OneRecord = typeof OneRecord.Type;
const Metadata = Schema.Record(Schema.String, Schema.String);
const Values = Schema.Record(Schema.String, Schema.Json);

export const Subscription = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  opens: Schema.NullOr(OpensItems),
  for: Schema.NullOr(OneRecord),
  every: Every,
  paidUntil: WireDate,
  pausedUntil: Schema.NullOr(WireDate),
  /** `paid`: the last part of the price is paid, and nothing more is charged. */
  renewal: Schema.Literals(subscriptionRenewals),
  /** For a price in parts: how many payments are made, and how many there are. */
  parts: Schema.NullOr(Schema.Struct({ paid: Schema.Int, of: Schema.Int })),
  lastPaymentFailed: Schema.Boolean,
  manageUrl: Schema.String,
});
export type Subscription = typeof Subscription.Type;

const paid = {
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  status: Schema.Literals(["unpaid", "processing", "paid", "failed", "refunded"]),
  refunded: Schema.NullOr(WireMoney),
  paidAt: Schema.NullOr(WireDate),
};
export const Payment = Schema.Struct({
  ...paid,
  confirmed: WireMoney,
  goingBack: WireMoney,
  disputed: WireMoney,
  orderId: Text,
  source: Schema.Union([
    Schema.Literals(["site", "shop", "staff"]),
    Schema.TemplateLiteral(["extension:", Schema.String]),
  ]),
  buyer: Schema.Struct({ name: Text, email: Schema.String }),
  accountId: Text,
  opens: Schema.NullOr(OpensItems),
  once: Text,
  for: Schema.NullOr(OneRecord),
  metadata: Metadata,
  subscription: Schema.NullOr(Subscription),
  renewal: Schema.Boolean,
});
export type Payment = typeof Payment.Type;
/** What another one bought or paid. */
const PaidByAnother = Schema.Struct({ ...paid, buyer: Schema.Null });

const byVisitor = { visitor: true } as const;

/** What `site.payments` does. */
export const payments = contract("payments", {
  operations: {
    start: operation({
      says: "Finds or makes the payment for a purchase, and says where the buyer goes to pay it.",
      input: {
        title: Schema.NonEmptyString,
        /** What the tax office calls it, for the invoice. */
        taxCode: Text,
        amount: Schema.Union([
          WireMoney,
          Schema.Struct({
            entry: OneRecord,
            field: Text,
            language: Text,
            currency: Schema.optionalKey(Schema.String),
            quantity: Schema.Int.check(Schema.isGreaterThan(0)),
          }),
        ]),
        returnTo: Schema.String.check(Schema.isStartingWith("/")),
        /** The page that the visitor was on, where somebody who doesn't pay goes back to. */
        cameFrom: Schema.String,
        buyer: Schema.Struct({
          name: Text,
          email: Text,
          /** What the site knows of it. A country and a region are enough for the tax. */
          place: Schema.NullOr(PlaceSchema),
          billing: Schema.optionalKey(BusinessBuyer),
        }),
        metadata: Metadata,
        creates: Schema.NullOr(Schema.Record(Schema.String, Schema.Array(Values))),
        opens: Schema.NullOr(Opens),
        until: Schema.NullOr(WireDate),
        every: Schema.NullOr(Every),
        /** After so many payments it is all paid. */
        times: Schema.NullOr(Schema.Int),
        /** Another price for the first period. */
        first: Schema.NullOr(WireMoney),
        for: Schema.NullOr(OneRecord),
        once: Schema.NullOr(Schema.NonEmptyString),
        /** If the code names one. The Runtime knows the account of the buyer and the page that they are on. */
        language: Schema.optionalKey(Schema.NullOr(Schema.String)),
      },
      output: Schema.Struct({ id: Schema.String, url: Schema.String }),
      who: byVisitor,
      // It closes the page of a provider that is open for an older price.
      waits: true,
      thing: "payment",
    }),
    get: operation({
      says: "One payment. A visitor finds only what is theirs or what they paid for somebody else.",
      input: { id: Schema.String },
      output: Schema.NullOr(Schema.Union([Payment, PaidByAnother])),
      who: byVisitor,
      reads: true,
    }),
    list: operation({
      says: "The money for one record that arrived or is on its way, the oldest first.",
      input: { record: OneRecord },
      output: Schema.Array(Schema.Union([Payment, PaidByAnother])),
      who: byVisitor,
      reads: true,
    }),
    all: operation({
      says: "Every payment that arrived in a time, the oldest first, with what went back of it.",
      input: {
        from: Schema.NullOr(WireDate),
        until: Schema.NullOr(WireDate),
        /** Only what this account paid. A visitor never gets anyone else's. */
        accountId: Text,
        cursor: Text,
      },
      output: Schema.Struct({
        items: Schema.Array(
          Schema.Struct({
            ...Payment.fields,
            refunds: Schema.Array(Schema.Struct({ amount: WireMoney, at: WireDate })),
          }),
        ),
        nextCursor: Text,
      }),
      who: byVisitor,
      reads: true,
    }),
    bills: operation({
      says: "The bills for one record that nobody has paid, each with its address.",
      input: { record: OneRecord },
      output: Schema.Array(
        Schema.Struct({ title: Schema.String, amount: WireMoney, url: Schema.String }),
      ),
      who: byVisitor,
      reads: true,
    }),
    refund: operation({
      says: "Gives money back for a payment or a record, and cancels what was bought.",
      input: {
        /** One of these two is `null`. */
        payment: Text,
        record: Schema.NullOr(OneRecord),
        amount: Schema.NullOr(WireMoney),
        keep: Schema.NullOr(Schema.Boolean),
        once: Schema.NullOr(Schema.NonEmptyString),
      },
      output: Schema.Void,
      // Staff need it whatever the button says that asks for this.
      who: { ...byVisitor, staff: { can: "payments.refund" } },
      // The bank says first what went back already.
      waits: true,
      thing: "payment",
    }),
    subscriptions: operation({
      says: "The subscriptions of a visitor or an account that aren't over.",
      input: { accountId: Text },
      output: Schema.Array(Subscription),
      who: byVisitor,
      reads: true,
    }),
    cancel: operation({
      says: "Stops the next renewal of a subscription. What is paid for lasts until its end.",
      input: { id: Schema.String },
      output: Subscription,
      who: byVisitor,
      thing: "subscription",
    }),
  },
});
