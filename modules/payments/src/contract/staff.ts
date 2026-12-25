import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/runtime/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { Payment, Subscription } from "./index.ts";

const Text = Schema.NullOr(Schema.String);
/** Milliseconds since 1970. */
const Time = Schema.Int;
const Cursor = Schema.NullOr(Schema.String);

const PaymentLine = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  refunded: Schema.NullOr(WireMoney),
  status: Payment.fields.status,
  buyer: Schema.Struct({ name: Text, email: Text }),
  createdAt: Time,
  paidAt: Schema.NullOr(Time),
  subscription: Text,
  /** It was paid with test keys, so no real money moved. */
  isTest: Schema.Boolean,
});
export type PaymentLine = typeof PaymentLine.Type;

const SubscriptionLine = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  every: Subscription.fields.every,
  state: Schema.Literals(["waiting", "active", "failing", "cancelled", "over"]),
  buyer: Schema.Struct({ name: Text, email: Text }),
  paidUntil: Time,
  /** It was paid with test keys, so no real money moved. */
  isTest: Schema.Boolean,
});
export type SubscriptionLine = typeof SubscriptionLine.Type;

/** What happened, in sentences, the oldest first. */
const Story = Schema.Array(Schema.Struct({ at: Time, words: Schema.String }));

const search = {
  /** Part of a name, an email or a title, or a whole ID. Empty for all. */
  search: Schema.String,
  cursor: Cursor,
};
const money = { area: "money" } as const;
const givesMoneyBack = { area: "money", secondStep: true } as const;

/** What staff do with money in Studio. */
export const PaymentsStaffCalls = calls(
  call("money.payments", {
    input: {
      ...search,
      status: Schema.NullOr(Payment.fields.status),
      from: Schema.NullOr(Time),
      until: Schema.NullOr(Time),
    },
    output: Schema.Struct({ items: Schema.Array(PaymentLine), nextCursor: Cursor }),
    staff: money,
  }),
  call("money.payment", {
    input: { id: Schema.String },
    output: Schema.Struct({
      ...PaymentLine.fields,
      /** What can still go back, with the credit that it took from an older plan. */
      left: WireMoney,
      credit: WireMoney,
      /** The records that a refund would cancel. */
      creates: Schema.Array(Schema.Struct({ collection: Schema.String, id: Schema.String })),
      for: Schema.NullOr(Schema.Struct({ collection: Schema.String, id: Schema.String })),
      metadata: Schema.Record(Schema.String, Schema.String),
      /** Such as "stripe", and its own name for the payment. */
      provider: Text,
      reference: Text,
      refunds: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          amount: WireMoney,
          state: Schema.Literals(["asked", "processing", "done", "failed", "by_hand"]),
          kind: Schema.Literals(["asked", "undelivered", "dispute", "dashboard"]),
          why: Schema.String,
          reason: Text,
          at: Time,
        }),
      ),
      story: Story,
    }),
    staff: money,
  }),
  call("money.subscriptions", {
    input: { ...search, state: Schema.NullOr(SubscriptionLine.fields.state) },
    output: Schema.Struct({ items: Schema.Array(SubscriptionLine), nextCursor: Cursor }),
    staff: money,
  }),
  call("money.subscription", {
    input: { id: Schema.String },
    output: Schema.Struct({
      ...SubscriptionLine.fields,
      /** Such as "Visa 4242", or `null` if the buyer pays each time. */
      card: Text,
      payments: Schema.Array(PaymentLine),
      story: Story,
    }),
    staff: money,
  }),
  call("money.refund", {
    input: {
      payment: Schema.String,
      /** `null` for all that is left. */
      amount: Schema.NullOr(WireMoney),
      /** They keep the booking or the access. */
      keep: Schema.Boolean,
      /** Studio makes it when the dialog opens, so that two clicks give the money back once. */
      once: Schema.NonEmptyString,
    },
    output: Schema.Null,
    staff: givesMoneyBack,
  }),
  /** It lasts until what is paid ends, and no money goes back. */
  call("money.cancel", { input: { id: Schema.String }, output: Schema.Null, staff: money }),
  /** What only a person can decide or do. */
  call("money.attention", {
    input: {},
    output: Schema.Array(
      Schema.Struct({
        about: Schema.String,
        payment: Text,
        subscription: Text,
        words: Schema.String,
        at: Time,
      }),
    ),
    staff: money,
  }),
  call("money.solved", { input: { about: Schema.String }, output: Schema.Null, staff: money }),
  /** Staff gave the money back outside of Pakshi. */
  call("money.refund_is_done", {
    input: { refund: Schema.String },
    output: Schema.Null,
    staff: givesMoneyBack,
  }),
  call("money.refund_again", {
    input: { refund: Schema.String },
    output: Schema.Null,
    staff: givesMoneyBack,
  }),
  /** For the bookkeeper: each payment and each refund of a time, as a CSV file. Tests stay out. */
  call("money.export", {
    input: { from: Time, until: Time },
    output: Schema.Struct({ name: Schema.String, csv: Schema.String }),
    staff: money,
  }),
);

type StaffCall = RpcGroup.Rpcs<typeof PaymentsStaffCalls>;
export type StaffInput<Name extends StaffCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<StaffCall, Name>
>;
