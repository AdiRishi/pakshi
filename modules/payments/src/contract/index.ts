import { PlaceSchema } from "@repo/addresses/schema";
import { WireDate, WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

const Text = Schema.NullOr(Schema.String);
const Every = Schema.Literals(["month", "year"]);

/** Each collection with an ID, several, or "all" for everything in it, now and later. */
const Opens = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Array(Schema.String)]),
);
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
  renewal: Schema.Literals(["automatic", "by_link", "off"]),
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
/** What somebody else paid for the same record. */
const PaidByAnother = Schema.Struct({ ...paid, buyer: Schema.Null });

/** What `site.payments` asks the Runtime for. */
export const PaymentsCalls = calls(
  call("payments.start", {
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
      /** Another price for the first month or year. */
      first: Schema.NullOr(WireMoney),
      for: Schema.NullOr(OneRecord),
      once: Schema.NullOr(Schema.NonEmptyString),
    },
    output: Schema.Struct({ id: Schema.String, url: Schema.String }),
    thing: "payment",
  }),
  call("payments.get", {
    input: { id: Schema.String },
    output: Schema.NullOr(Payment),
    reads: true,
  }),
  call("payments.list", {
    input: { record: OneRecord },
    output: Schema.Array(Schema.Union([Payment, PaidByAnother])),
    reads: true,
  }),
  /** Every payment that arrived in a time, the oldest first, with what went back of it. */
  call("payments.all", {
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
    reads: true,
  }),
  call("payments.bills", {
    input: { record: OneRecord },
    output: Schema.Array(
      Schema.Struct({ title: Schema.String, amount: WireMoney, url: Schema.String }),
    ),
    reads: true,
  }),
  call("payments.refund", {
    input: {
      /** One of these two is `null`. */
      payment: Text,
      record: Schema.NullOr(OneRecord),
      amount: Schema.NullOr(WireMoney),
      keep: Schema.NullOr(Schema.Boolean),
      once: Schema.NullOr(Schema.NonEmptyString),
    },
    output: Schema.Void,
    // Whatever the button says that asks for it.
    staff: { can: "payments.refund" },
    thing: "payment",
  }),
  call("payments.subscriptions", {
    input: { accountId: Text },
    output: Schema.Array(Subscription),
    reads: true,
  }),
  call("payments.cancel", {
    input: { id: Schema.String },
    output: Subscription,
    thing: "subscription",
  }),
);

type PaymentsCall = RpcGroup.Rpcs<typeof PaymentsCalls>;
/** What a call brings, as in `PaymentsInput<"payments.start">`. */
export type PaymentsInput<Name extends PaymentsCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<PaymentsCall, Name>
>;
