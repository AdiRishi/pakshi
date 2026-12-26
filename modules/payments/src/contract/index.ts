import { Opens } from "@repo/access/contract";
import { PlaceSchema } from "@repo/addresses/schema";
import { EmailPartSchema, WireDate, WireMoney } from "@repo/definition/schema";
import { contract, hook, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { periods } from "../rules/periods.ts";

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
  opens: Schema.NullOr(Opens),
  for: Schema.NullOr(OneRecord),
  every: Every,
  paidUntil: WireDate,
  pausedUntil: Schema.NullOr(WireDate),
  /** `paid`: the last part of the price is paid, and nothing more is charged. */
  renewal: Schema.Literals(["automatic", "by_link", "off", "paid"]),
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
  buyer: Schema.Struct({ name: Text, email: Schema.String }),
  accountId: Text,
  opens: Schema.NullOr(Opens),
  once: Text,
  for: Schema.NullOr(OneRecord),
  metadata: Metadata,
  subscription: Schema.NullOr(Subscription),
  renewal: Schema.Boolean,
});
export type Payment = typeof Payment.Type;
/** What another one bought or paid. */
const PaidByAnother = Schema.Struct({ ...paid, buyer: Schema.Null });

/** An order of the shop, and the payment that something happens to. */
const orderAndPayment = { order: Schema.String, payment: Schema.String };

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
        amount: WireMoney,
        returnTo: Schema.String.check(Schema.isStartingWith("/")),
        /** The page that the visitor was on, where somebody who doesn't pay goes back to. */
        cameFrom: Schema.String,
        buyer: Schema.Struct({
          name: Text,
          email: Text,
          /** What the site knows of it. A country and a region are enough for the tax. */
          place: Schema.NullOr(PlaceSchema),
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
  hooks: {
    kept: hook({
      says: "A buyer goes on to pay an order. Keep its things until then, or refuse if they are gone.",
      input: { ...orderAndPayment, until: Schema.Int },
      output: Schema.Void,
    }),
    expected: hook({
      says: "The buyer has paid an order, and their bank takes its time. Its things are still kept. Don't refuse here, because the money can't wait.",
      input: orderAndPayment,
      output: Schema.Void,
    }),
    paid: hook({
      says: "The money for an order is there. Give the buyer its things, or refuse, and all of the money goes back.",
      input: { ...orderAndPayment, paidAt: Schema.Int },
      output: Schema.Void,
    }),
    released: hook({
      says: "Nobody pays an order any more. Others can have its things. Don't refuse here, because nobody could undo it.",
      input: orderAndPayment,
      output: Schema.Void,
    }),
    cancelled: hook({
      says: "A paid order is cancelled as a whole, and its money goes back.",
      input: orderAndPayment,
      output: Schema.Void,
    }),
    owed: hook({
      says: "Staff had written down money for an order that never came. Let it wait for its payment again, which is `instead` now, and keep its things until then. Say whether it does. One that is on its way to the buyer can't.",
      input: { ...orderAndPayment, instead: Schema.String, until: Schema.Int },
      output: Schema.Boolean,
    }),
    receipt: hook({
      says: "The buyer of an order gets their receipt. Say what stands below its amounts, such as where the things go.",
      input: { order: Schema.String, language: Schema.String },
      output: Schema.Array(EmailPartSchema),
      reads: true,
    }),
  },
});
