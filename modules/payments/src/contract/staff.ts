import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { Subscription } from "./index.ts";

const Text = Schema.NullOr(Schema.String);
/** Milliseconds since 1970. */
const Time = Schema.Int;
const Cursor = Schema.NullOr(Schema.String);
const RecordName = Schema.Struct({ collection: Schema.String, id: Schema.String });
const Buyer = Schema.Struct({ name: Text, email: Text });
/** It was paid with test keys, so no real money moved. */
const isTest = Schema.Boolean;
/** What access opens in each collection: IDs, or "all". */
const Opens = Schema.NullOr(Schema.Record(Schema.String, Schema.Array(Schema.String)));

const PaymentLine = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  /** What goes back, and whether all of that has arrived. */
  refunded: Schema.NullOr(WireMoney),
  isBack: Schema.Boolean,
  standing: Schema.Literals([
    /** A bill that waits for the buyer. */
    "open",
    /** Somebody began to buy it, and didn't pay yet. */
    "started",
    /** It is charged when an older plan ends. */
    "later",
    "processing",
    "paid",
    /** Nothing of it is left. */
    "refunded",
    "failed",
    "cancelled",
  ]),
  buyer: Buyer,
  /** When it was paid, or else when it began. */
  at: Time,
  subscription: Text,
  /** Where the buyer can pay it, while they can. */
  link: Text,
  isTest,
});
export type PaymentLine = typeof PaymentLine.Type;

const MembershipLine = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  every: Subscription.fields.every,
  /**
   * `stopped` lasts until the end of what is paid. `failing` has a payment that failed. `paused` goes
   * on until staff have decided about money that was taken back.
   */
  state: Schema.Literals(["waiting", "active", "failing", "paused", "stopped", "over"]),
  buyer: Buyer,
  /** When it starts, renews or ends next, or when it ended. */
  at: Time,
  isTest,
});
export type MembershipLine = typeof MembershipLine.Type;

/** What happened, in the language of whoever asks, the oldest first. */
const Story = Schema.Array(Schema.Struct({ at: Time, words: Schema.String }));

/** What only a person can decide or do. */
const Alerts = Schema.Array(
  Schema.Struct({
    /** For `money.solved`. */
    about: Schema.String,
    words: Schema.String,
    at: Time,
    /** What was bought and by whom, or `null` if it is about no payment that Pakshi knows. */
    title: Text,
    payment: Text,
    subscription: Text,
    /** The money that should go back, for `money.refund_is_done` and `money.refund_again`. */
    refund: Text,
    /** Staff cancel what was bought, give back the rest or do neither. */
    wantsDecision: Schema.Boolean,
    /**
     * Two refunds of ours have the amount that the provider gave back. It was for the one that staff
     * had marked (`money.refund_was_marked`), or for the other one (`money.solved`).
     */
    asksWhichRefund: Schema.Boolean,
  }),
);
export type Alerts = typeof Alerts.Type;

const search = {
  /** Part of a name, an email or a title, or a whole ID. Empty for all. */
  search: Schema.String,
  cursor: Cursor,
};
const reading = { can: "payments.read" } as const;
const recording = { can: "payments.record" } as const;
const refunding = { can: "payments.refund" } as const;

/** What staff do with money in Studio. */
export const PaymentsStaffCalls = calls(
  /** The latest first. `search` finds an amount too, such as "12.50". */
  call("money.payments", {
    input: { ...search, show: Schema.Literals(["all", "bills", "failed", "refunded"]) },
    output: Schema.Struct({ items: Schema.Array(PaymentLine), nextCursor: Cursor }),
    staff: reading,
    reads: true,
  }),
  call("money.payment", {
    input: { id: Schema.String },
    output: Schema.Struct({
      ...PaymentLine.fields,
      accountId: Text,
      /** What can still go back, with the credit that it took from an older plan. */
      left: WireMoney,
      credit: WireMoney,
      creates: Schema.Array(RecordName),
      for: Schema.NullOr(RecordName),
      /** The ID of the order of the shop that it pays for, as in `shop.order`. */
      order: Text,
      opens: Opens,
      metadata: Schema.Record(Schema.String, Schema.String),
      /** Such as "Stripe", and its own name for the payment. */
      provider: Text,
      reference: Text,
      refunds: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          amount: WireMoney,
          /** `won`: the bank decided the dispute for the owner, who has the money again. */
          state: Schema.Literals(["asked", "processing", "done", "failed", "by_hand", "won"]),
          why: Schema.String,
          at: Time,
        }),
      ),
      alerts: Alerts,
      story: Story,
    }),
    staff: reading,
    reads: true,
  }),
  call("money.memberships", {
    input: { ...search, show: Schema.Literals(["running", "failing", "stopped", "over"]) },
    output: Schema.Struct({ items: Schema.Array(MembershipLine), nextCursor: Cursor }),
    staff: reading,
    reads: true,
  }),
  call("money.membership", {
    input: { id: Schema.String },
    output: Schema.Struct({
      ...MembershipLine.fields,
      accountId: Text,
      /** Such as "Visa 4242", or `null` if the buyer pays each time. */
      card: Text,
      /** The record that it is for. */
      record: Schema.NullOr(RecordName),
      /** The record goes when the membership ends. */
      madeRecord: Schema.Boolean,
      opens: Opens,
      /** What Pakshi does by itself, or `null` if it is over or paused. */
      next: Schema.NullOr(
        Schema.Struct({ what: Schema.Literals(["charge", "remind", "end", "start"]), at: Time }),
      ),
      /** The one that takes its place. */
      replacedBy: Text,
      payments: Schema.Array(PaymentLine),
      alerts: Alerts,
      story: Story,
    }),
    staff: reading,
    reads: true,
  }),
  /** What was paid for a record or by a person, what is open, and what comes next. */
  call("money.about", {
    input: {
      about: Schema.Union([
        Schema.Struct({ record: RecordName }),
        Schema.Struct({ accountId: Schema.String }),
      ]),
    },
    output: Schema.Struct({
      /** One for each currency, without what went back and without tests. */
      paid: Schema.Array(WireMoney),
      open: Schema.Array(PaymentLine),
      memberships: Schema.Array(MembershipLine),
      /** The latest. */
      payments: Schema.Array(PaymentLine),
      hasMore: Schema.Boolean,
    }),
    staff: reading,
    reads: true,
  }),

  /** What a refund would do, before anybody agrees to it. */
  call("money.prepare_refund", {
    input: { payment: Schema.String },
    output: Schema.Struct({
      /** At most, if they keep what they bought. */
      left: WireMoney,
      /** What they can lose with it, or `null` if there is nothing to lose. */
      cancels: Schema.NullOr(
        Schema.Struct({
          records: Schema.Array(RecordName),
          /** The title of the order of the shop. What wasn't sent goes back into the stock. */
          order: Text,
          memberships: Schema.Array(Schema.String),
          opens: Opens,
          /** Everything that was paid for it, and the other payments in that. */
          most: WireMoney,
          others: Schema.Array(Schema.Struct({ title: Schema.String, amount: WireMoney })),
          /** What goes back unless somebody writes another amount. */
          usual: WireMoney,
        }),
      ),
      /** Pakshi can't send it, so staff give it back there, such as at "mIPS". */
      byHandAt: Text,
      /** For `money.refund`. */
      seen: Schema.String,
    }),
    staff: reading,
    reads: true,
  }),
  call("money.refund", {
    input: {
      payment: Schema.String,
      amount: WireMoney,
      /** They keep the booking or the access. */
      keep: Schema.Boolean,
      /** From `money.prepare_refund`. It is refused if something has changed since. */
      seen: Schema.String,
      /** Studio makes it when the dialog opens, so that two clicks give the money back once. */
      once: Schema.NonEmptyString,
    },
    output: Schema.Null,
    staff: refunding,
    thing: "payment",
  }),
  /** Staff gave the money back outside of Pakshi. */
  call("money.refund_is_done", {
    input: { refund: Schema.String },
    output: Schema.Null,
    staff: refunding,
    thing: "payment",
  }),
  call("money.refund_again", {
    input: { refund: Schema.String },
    output: Schema.Null,
    staff: refunding,
    thing: "payment",
  }),
  /** The answer to an alert with `asksWhichRefund`. Pakshi sends the other one. */
  call("money.refund_was_marked", {
    input: { about: Schema.String },
    output: Schema.Null,
    staff: refunding,
    thing: "payment",
  }),
  /** It ends now, or when what is paid is over. No money goes back either way. */
  call("money.stop", {
    input: { membership: Schema.String, now: Schema.Boolean },
    output: Schema.Null,
    staff: recording,
    thing: "subscription",
  }),

  call("money.alerts", { input: {}, output: Alerts, staff: reading, reads: true }),
  call("money.solved", {
    input: { about: Schema.String },
    output: Schema.Null,
    staff: recording,
    thing: "payment",
  }),
  /** Asks each provider now whether it works with the keys that Pakshi has. */
  call("money.providers", {
    input: {},
    output: Schema.Array(
      Schema.Struct({
        title: Schema.String,
        currencies: Schema.Array(Schema.String),
        state: Schema.Literals([
          "ready",
          "test",
          "missing",
          "refused",
          "unclear",
          /** A developer's computer, where nobody pays. */
          "pretend",
        ]),
        /** The settings without a value, and where to find each. */
        missing: Schema.Array(Schema.Struct({ name: Schema.String, help: Schema.String })),
        /** What the provider answered, if it refused. */
        said: Text,
        /** Where the provider sends its notices, if the owner has to say so there. */
        noticesTo: Text,
      }),
    ),
    staff: reading,
    reads: true,
  }),
  /** For the bookkeeper: each payment and each refund of a time, as a CSV file. Tests stay out. */
  call("money.export", {
    input: { from: Time, until: Time },
    output: Schema.Struct({ name: Schema.String, csv: Schema.String }),
    staff: reading,
    reads: true,
    log: "download",
  }),
);

type StaffCall = RpcGroup.Rpcs<typeof PaymentsStaffCalls>;
export type StaffInput<Name extends StaffCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<StaffCall, Name>
>;
