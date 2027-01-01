import { OpensItems } from "@repo/access/contract";
import { PlaceSchema } from "@repo/addresses/schema";
import { WireMoney } from "@repo/definition/schema";
import { BusinessBuyer } from "@repo/invoices/contract";
import { contract, operation, pageOf, sortedListing, Steps } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { mandateMethods } from "../provider/provider.ts";
import { ProviderInvoice } from "../provider/values.ts";
import { ways } from "../rules/by-hand.ts";
import { Subscription } from "./index.ts";

const Text = Schema.NullOr(Schema.String);
/** Milliseconds since 1970. */
const Time = Schema.Int;
const RecordName = Schema.Struct({ collection: Schema.String, id: Schema.String });
const Buyer = Schema.Struct({ name: Text, email: Text });
/** It was paid with test keys, so no real money moved. */
const isTest = Schema.Boolean;
/**
 * Whether the buyer can allow later charges when nothing is due at the start. Otherwise they pay the
 * first amount through a link, and allow the later ones with that.
 */
const savesForNothing = Schema.Boolean;
/** What access opens in each collection: IDs, or "all". */
const Opens = Schema.NullOr(OpensItems);

export const standings = [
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
  /** Staff had written it down, and the money never came. */
  "mistaken",
  "failed",
  "cancelled",
] as const;

const PaymentLine = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  /** What goes back, and whether all of that has arrived. */
  refunded: Schema.NullOr(WireMoney),
  /** Confirmed refunds, pending returns and amounts withheld by the bank on the original receipt. */
  confirmed: WireMoney,
  goingBack: WireMoney,
  disputed: WireMoney,
  isBack: Schema.Boolean,
  standing: Schema.Literals(standings),
  buyer: Buyer,
  /** When it was paid, or else when it began. */
  at: Time,
  subscription: Text,
  /** Nobody has paid it as far as Pakshi knows, so staff can write it down or take it back. */
  isOpen: Schema.Boolean,
  /** Where the buyer pays it. `null` while `mayBePaid`. */
  link: Text,
  /** The last day to pay a bill of staff, such as "2027-03-04". */
  dueOn: Text,
  /** The provider was asked for the money and hasn't said what became of it. */
  isUnsure: Schema.Boolean,
  /** `isUnsure`, or money that isn't written down. Nobody asks the buyer again until that is known. */
  mayBePaid: Schema.Boolean,
  isTest,
});
export type PaymentLine = typeof PaymentLine.Type;

/** What happens next to a membership. */
export const nextSteps = [
  /** The older plan ends, and this one takes its place. */
  "start",
  /** Pakshi charges the saved card or account. */
  "charge",
  /** Pakshi emails that a charge is coming. */
  "warn",
  /** Pakshi emails a link, and the buyer pays there. */
  "remind",
  /** The buyer has the link and hasn't paid. */
  "pay",
  /** The buyer has to allow automatic charges again. */
  "approve",
  /** The provider charges by its own schedule. */
  "collect",
  /** Its charge failed, and it tries again when it decides to. */
  "collect_again",
  /** The provider has yet to confirm its schedule. */
  "enroll",
  /** The provider has yet to confirm that its schedule is over. */
  "cancel",
  /** The money is on its way, and the bank has yet to answer. */
  "confirm",
  /** The buyer may have paid. Pakshi asks the provider until that is known. */
  "find_out",
  /** Staff decide about money that was taken back. */
  "decide",
  /** A pause is over. */
  "go_on",
  "end",
] as const;

const MembershipLine = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  amount: WireMoney,
  every: Subscription.fields.every,
  parts: Subscription.fields.parts,
  /**
   * `held` needs buyer approval to renew after a restore.
   * `on_a_break` was paused by staff until a day. `paid_up` has paid the last part of its price, and is theirs. `stopped` lasts until the end of what is paid. `failing` has a payment that failed. `paused` goes
   * on until staff have decided about money that was taken back.
   */
  state: Schema.Literals([
    "waiting",
    "active",
    "failing",
    "paused",
    "on_a_break",
    "held",
    "stopped",
    "paid_up",
    "over",
  ]),
  buyer: Buyer,
  /** When it starts, renews or ends next, or when it ended. */
  at: Time,
  paidUntil: Time,
  /** Who collects each payment. `off` and `paid` collect nothing more. */
  renewal: Subscription.fields.renewal,
  /** Such as "Stripe", or `null` if nobody has paid online. */
  provider: Text,
  /** `null` if nothing is left to happen. */
  next: Schema.NullOr(
    Schema.Struct({
      what: Schema.Literals(nextSteps),
      /** For `pay`, `approve` and `collect_again`, when it ends without that. `null` if nobody knows. */
      at: Schema.NullOr(Time),
      by: Schema.Literals(["pakshi", "provider", "buyer", "staff", "nobody"]),
    }),
  ),
  /** `null` if it opens nothing and is for no record. */
  access: Schema.NullOr(
    Schema.Struct({
      state: Schema.Literals(["not_yet", "open", "paused", "closed"]),
      /** When that changes, or when it closed. `null` if nothing is known to change it. */
      until: Schema.NullOr(Time),
      /** It goes on after `until` if the next payment arrives. */
      unlessPaid: Schema.Boolean,
    }),
  ),
  isTest,
});
export type MembershipLine = typeof MembershipLine.Type;

const Cycle = Schema.Struct({ amount: WireMoney, from: Time, until: Time });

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
    /** The disputed renewal invoice in the merchant dashboard. */
    invoice: Schema.NullOr(ProviderInvoice),
    /** The payout that didn't arrive, for `money.payout`. */
    payout: Text,
    /** A payout failed that was never in the books, so `money.payouts` doesn't have it. */
    isLostPayout: Schema.Boolean,
    /** `money.solved` takes it off the list. If not, it stays until what it is about is settled. */
    canSolve: Schema.Boolean,
    /** Staff verify a restored refund, a cash payment or an exhausted retry before marking it complete. */
    canTryAgain: Schema.Boolean,
    /** It arrived and couldn't be counted, so it can go back with `money.give_back`. */
    isUncounted: Schema.Boolean,
    /** Staff cancel what was bought, give back the rest or do neither. */
    wantsDecision: Schema.Boolean,
    /**
     * Two refunds of ours have the amount that the provider gave back. It was for the one that staff
     * marked or held after a restore (`money.refund_was_marked`), or for the other one (`money.solved`).
     */
    asksWhichRefund: Schema.Boolean,
    /** The earlier candidate still needs verification. */
    heldRefund: Text,
    /** The provider return could be the restored refund or a separate transfer. */
    refundMatch: Schema.NullOr(Schema.Struct({ requested: Schema.String, taken: Schema.String })),
  }),
);
export type Alerts = typeof Alerts.Type;

/** The search finds a part of a name, an email or a title, or a whole ID. The latest are first. */
export const PaymentsAsked = Schema.Struct({
  ...sortedListing,
  /** `where` goes by `at`, `standing`, and `way`, which is "online" or the way of money that staff took. */
  show: Schema.Literals([
    "all",
    /** Staff have to do something, or a bank has yet to say whether the money comes. */
    "unresolved",
    "bills",
    "failed",
    "refunded",
    "disputed",
  ]),
});
export const MembershipsAsked = Schema.Struct({
  ...sortedListing,
  /** `where` goes by `every` and `paidUntil`. `attention` waits for the buyer or for staff. */
  show: Schema.Literals(["attention", "running", "stopped", "over"]),
});

export const payoutStates = [
  /** The provider says that it was paid, and nobody has looked at the bank statement. */
  "reported",
  /** Staff found it on the bank statement. */
  "arrived",
  /** Staff looked, and it isn't there. */
  "missing",
  /** The provider says that the bank sent it back. It counts whatever staff saw before. */
  "failed",
] as const;
const PayoutLine = Schema.Struct({
  id: Schema.String,
  /** As the company calls it, such as "po_1RkX". */
  reference: Schema.String,
  /** Such as "Stripe". */
  provider: Schema.String,
  /** When the provider paid it out. */
  at: Time,
  /** When the bank sent it back. */
  failedAt: Schema.NullOr(Time),
  state: Schema.Literals(payoutStates),
  /** Without the fees. */
  received: WireMoney,
  fees: WireMoney,
  /** How many payments of buyers were in it. */
  payments: Schema.Int,
});
export type PayoutLine = typeof PayoutLine.Type;

const CorrectedBuyer = Schema.Union([
  BusinessBuyer,
  Schema.Struct({
    kind: Schema.Literal("individual"),
    name: Schema.String,
    place: PlaceSchema,
    /** Only the country and, where needed for tax, the region are known. */
    withheld: Schema.Boolean,
  }),
]);

const reading = { staff: { can: "payments.read" } } as const;
const recording = { staff: { can: "payments.record" } } as const;
const refunding = { staff: { can: "payments.refund" } } as const;

/** What staff do with money in Studio. */
export const money = contract("money", {
  operations: {
    payments: operation({
      says: "Payments, the latest first. The search finds an amount too, such as 12.50.",
      input: PaymentsAsked.fields,
      output: Schema.Struct(pageOf(PaymentLine)),
      who: reading,
      reads: true,
    }),
    payment: operation({
      says: "One payment with its refunds, and with what happened to it.",
      input: { id: Schema.String },
      output: Schema.Struct({
        ...PaymentLine.fields,
        accountId: Text,
        startedAt: Time,
        paidAt: Schema.NullOr(Time),
        /** Gross receipts less confirmed refunds and amounts withheld by the bank. */
        retained: WireMoney,
        /** The time of a membership that it pays for. */
        period: Schema.NullOr(Schema.Struct({ from: Time, until: Time })),
        /** What somebody said yes to on the payment page. `null` if nobody was there, as for a renewal. */
        agreed: Schema.NullOr(
          Schema.Struct({
            at: Time,
            by: Buyer,
            title: Schema.String,
            price: WireMoney,
            firstPrice: Schema.NullOr(WireMoney),
            every: Schema.NullOr(Subscription.fields.every),
            /** It renews by itself with what they paid with, up to this amount. */
            most: Schema.NullOr(WireMoney),
          }),
        ),
        /** Each time that somebody or Pakshi tried to pay it, the oldest first. */
        attempts: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            /** `scheduled`: the provider charged it by its own schedule. */
            kind: Schema.Literals(["checkout", "charge", "scheduled"]),
            /**
             * `asked`: nobody knows yet whether the provider heard it. `late`: it is given up, and
             * money can still come until `until`.
             */
            state: Schema.Literals(["asked", "open", "processing", "late", "paid", "failed"]),
            /** Such as "Stripe", or `null` if staff took the money. */
            provider: Text,
            byHand: Schema.NullOr(Schema.Literals(ways)),
            reference: Text,
            amount: WireMoney,
            /** What the provider first reported for each payment, even when it differed or went back. */
            receipts: Schema.Array(
              Schema.Struct({
                account: Text,
                reference: Schema.String,
                amount: WireMoney,
                paidAt: Time,
              }),
            ),
            startedAt: Time,
            endedAt: Schema.NullOr(Time),
            /** When Pakshi asks the provider again. */
            looksAt: Schema.NullOr(Time),
            /** The provider hasn't answered since then. */
            silentSince: Schema.NullOr(Time),
            until: Schema.NullOr(Time),
          }),
        ),
        /** What the provider paid out of it, and what it took off for refunds. */
        settled: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            kind: Schema.Literals(["payment", "back"]),
            /** In the currency of the bank account. */
            amount: WireMoney,
            fee: WireMoney,
            /** For `money.payout`. */
            payout: Schema.String,
            reference: Schema.String,
            at: Time,
            failedAt: Schema.NullOr(Time),
            state: Schema.Literals(payoutStates),
          }),
        ),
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
        /** Staff took the money, so no provider knows of it. */
        byHand: Schema.NullOr(Schema.Literals(ways)),
        /** Staff wrote this bill, and can take it back. */
        isOwnBill: Schema.Boolean,
        /** Cancelling this purchase requires the whole order. */
        sharesOrder: Schema.Boolean,
        /** The payment that takes the place of this one, because the buyer still has to pay. */
        instead: Text,
        /** Other money that is there for the same record. It doesn't go back when staff delete that. */
        besides: Schema.Array(
          Schema.Struct({ id: Schema.String, buyer: PaymentLine.fields.buyer, amount: WireMoney }),
        ),
        /** Each decision involving this payment, with its original amounts in this currency. */
        approvals: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            at: Time,
            why: Schema.String,
            keep: Schema.Boolean,
            amount: WireMoney,
            parts: Schema.Array(
              Schema.Struct({
                /** The payment holding the money, its original receipt and the route back. */
                payment: Schema.String,
                source: Schema.String,
                attempt: Schema.String,
                amount: WireMoney,
              }),
            ),
          }),
        ),
        /** Confirmed transfers for approved refunds, including transfers the bank later returned. */
        transfers: Schema.Array(
          Schema.Struct({
            /** The name of this transfer at the provider. A retry after refusal has a new name. */
            reference: Schema.String,
            approval: Schema.String,
            refund: Schema.String,
            payment: Schema.String,
            source: Schema.String,
            attempt: Schema.String,
            amount: WireMoney,
            /** Provider refund time, which can precede confirmation. */
            at: Time,
          }),
        ),
        refunds: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            approval: Text,
            amount: WireMoney,
            /** `won`: the bank decided the dispute for the owner, who has the money again. */
            state: Schema.Literals(["asked", "processing", "done", "failed", "by_hand", "won"]),
            why: Schema.String,
            at: Time,
            /** When the money went back, as whoever sent it says. */
            doneAt: Schema.NullOr(Time),
            /** Who sends it, or `null` if staff do. */
            provider: Text,
            /** What to look for at the provider. */
            reference: Text,
            /** The other payment that this money was moved from or to. */
            other: Text,
          }),
        ),
        alerts: Alerts,
        story: Story,
      }),
      who: reading,
      reads: true,
    }),
    memberships: operation({
      says: "Memberships and other subscriptions, the latest first.",
      input: MembershipsAsked.fields,
      output: Schema.Struct(pageOf(MembershipLine)),
      who: reading,
      reads: true,
    }),
    membership: operation({
      says: "One membership with its payments, and with what happens to it next.",
      input: { id: Schema.String },
      output: Schema.Struct({
        ...MembershipLine.fields,
        accountId: Text,
        /** What the next charge goes to, such as "Visa 4242". `null` if nothing is charged by itself. */
        card: Text,
        /** What the buyer allowed for the charges that nobody asks them about. */
        consent: Schema.NullOr(
          Schema.Struct({
            at: Time,
            /** The bank asks them again above this. */
            most: WireMoney,
          }),
        ),
        /** The record that it is for. */
        record: Schema.NullOr(RecordName),
        /** The record goes when the membership ends. */
        madeRecord: Schema.Boolean,
        opens: Opens,
        /** Whether `money.pause` works now. A provider's own schedule can't be paused. */
        canPause: Schema.Boolean,
        /** The one that takes its place. */
        replacedBy: Text,
        /** The provider's first report of each disputed renewal, even after staff close the alert. */
        mismatches: Schema.Array(
          Schema.Struct({
            schedule: Schema.String,
            invoice: Schema.NullOr(ProviderInvoice),
            reference: Schema.String,
            paidAt: Time,
            expected: Cycle,
            collected: Cycle,
            solvedAt: Schema.NullOr(Time),
          }),
        ),
        payments: Schema.Array(
          Schema.Struct({
            ...PaymentLine.fields,
            /** The time that it pays for, or `null` for a part of a price. */
            period: Schema.NullOr(Schema.Struct({ from: Time, until: Time })),
          }),
        ),
        alerts: Alerts,
        story: Story,
      }),
      who: reading,
      reads: true,
    }),
    about: operation({
      says: "What was paid for a record or by a person, what is open, and what comes next.",
      input: {
        about: Schema.Union([
          Schema.Struct({ record: RecordName }),
          Schema.Struct({
            accountId: Schema.String,
            withoutOrders: Schema.optionalKey(Schema.Boolean),
          }),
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
      who: reading,
      reads: true,
    }),

    ask: operation({
      says: "Makes a bill for anything, with a link where somebody can pay it. It can go out by email.",
      input: {
        title: Schema.NonEmptyString,
        amount: WireMoney,
        buyer: Buyer,
        /** For the page and the emails. `null` for that of their account, or else the first of the site. */
        language: Text,
        /** The last day to pay it, such as "2027-03-04". `null` for two weeks from now. */
        due: Text,
        /** Pakshi sends them the link, and once more on the last day. */
        sends: Schema.Boolean,
        /** Studio makes it when the dialog opens, so that two clicks make one bill. */
        once: Schema.NonEmptyString,
      },
      output: Schema.Struct({ id: Schema.String, url: Schema.String }),
      who: recording,
      thing: "payment",
      // Another amount closes the page of the bank that is open for this one.
      waits: true,
    }),
    take_bill_back: operation({
      says: "Closes a bill of `money.ask` that nobody has paid.",
      input: {
        payment: Schema.String,
        /** The booking or the other record that it is for goes too. Without it, that stays. */
        cancels: Schema.optionalKey(Schema.Boolean),
      },
      output: Schema.Void,
      who: recording,
      many: { list: "money.payments", takes: "payment", saysWhy: true },
      thing: "payment",
      waits: true,
    }),
    prepare_record: operation({
      says: "What staff have to know before `money.record`, because the tax or the invoice depends on it.",
      input: { payment: Schema.String },
      output: Schema.Struct({
        /** What nobody has said about the buyer yet, or `null`. */
        missing: Schema.NullOr(
          Schema.Struct({
            /** Where the business is. */
            country: Schema.String,
            name: Schema.Boolean,
            /** For buyers in the same country, one of `regions`. */
            region: Schema.Boolean,
            /** They may keep it to themselves. */
            address: Schema.Boolean,
            regions: Schema.Array(Schema.Struct({ code: Schema.String, name: Schema.String })),
          }),
        ),
        /** What they said the last time. */
        place: Schema.NullOr(PlaceSchema),
        /** Such as "Stripe", if it hasn't said whether this was paid there. Then `checked` is needed. */
        unsureAt: Text,
      }),
      who: recording,
      reads: true,
    }),
    record: operation({
      says: "Says that staff have the money for an open payment, such as in cash. What it pays for is delivered.",
      input: {
        payment: Schema.String,
        way: Schema.Literals(ways),
        /** The day on which they got it, such as "2027-03-04", on the calendar of the site. */
        day: Schema.String,
        /** Staff looked at the provider, which doesn't answer, and this wasn't paid there. */
        checked: Schema.optionalKey(Schema.Boolean),
        /** What `money.prepare_record` says is missing. */
        buyer: Schema.NullOr(
          Schema.Struct({
            name: Schema.String,
            place: PlaceSchema,
            /** They would rather not say their address. */
            withheld: Schema.Boolean,
          }),
        ),
      },
      output: Schema.Void,
      who: recording,
      thing: "payment",
      waits: true,
    }),
    look_again: operation({
      says: "Asks the provider now what became of a payment, which Pakshi does by itself from time to time.",
      input: { payment: Schema.String },
      output: Schema.Void,
      who: recording,
      thing: "payment",
      waits: true,
    }),
    was_a_mistake: operation({
      says: "Takes away money that staff had written down and that never came. The payment stays in the books.",
      input: {
        payment: Schema.String,
        /** From `money.payment`. If some of it went back since, that is refused with `condition`. */
        left: WireMoney,
        reason: Schema.NonEmptyString,
        /**
         * `owed`: they still have to pay, so a new bill takes its place, and what they bought waits for
         * that. `cancel`: what they bought goes too.
         */
        outcome: Schema.Literals(["owed", "cancel"]),
        /**
         * The last day to pay the new bill. `null` for two weeks from now. An order keeps its things
         * until then. Split orders keep their open-ended balance. For a membership it is always a week.
         */
        due: Text,
      },
      /** The bill that takes its place. */
      output: Schema.Struct({ instead: Text }),
      who: recording,
      thing: "payment",
      // The bank says first what went back of other payments for the same thing.
      waits: true,
    }),

    prepare_refund: operation({
      says: "What a refund would do, before anybody agrees to it.",
      input: {
        payment: Schema.String,
        /** The name for `money.refund`, for `given`. */
        once: Schema.optionalKey(Schema.NonEmptyString),
        /**
         * What the page that somebody comes from says is left. If some of it went back since, that is
         * refused with `condition`, and nobody refunds because of an old page. `null` for a page that
         * says nothing about it.
         */
        left: Schema.NullOr(WireMoney),
      },
      output: Schema.Struct({
        /** What went back already under this name, for when the answer to `money.refund` got lost. */
        given: Schema.NullOr(WireMoney),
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
        /** Staff took the money themselves, so they give it back themselves. */
        wasByHand: Schema.Boolean,
        /** For `money.refund`. */
        seen: Schema.String,
      }),
      who: reading,
      reads: true,
      waits: true,
    }),
    refund: operation({
      says: "Gives money back for a payment. What was bought stays or ends with it.",
      input: {
        payment: Schema.String,
        amount: WireMoney,
        /** They keep the booking or the access. */
        keep: Schema.Boolean,
        /** From `money.prepare_refund`, like `seen`. */
        left: WireMoney,
        /** It is refused if something has changed since. */
        seen: Schema.String,
        /** The same as before, so that two clicks give the money back once. */
        once: Schema.NonEmptyString,
      },
      output: Schema.Void,
      who: refunding,
      thing: "payment",
      waits: true,
    }),
    give_back: operation({
      says: "Gives back money that arrived and that Pakshi couldn't count. Nobody can pay this any more, and a membership that it was for stops renewing.",
      input: { payment: Schema.String },
      output: Schema.Void,
      who: refunding,
      thing: "payment",
      waits: true,
    }),
    refund_is_done: operation({
      says: "Says that staff gave a refund back outside of Pakshi.",
      input: { refund: Schema.String },
      output: Schema.Void,
      who: refunding,
      thing: "payment",
      waits: true,
    }),
    refund_again: operation({
      says: "Tries a refund again that a bank refused.",
      input: { refund: Schema.String },
      output: Schema.Void,
      who: refunding,
      thing: "payment",
    }),
    refund_was_marked: operation({
      says: "Identifies the refund covered by a provider return.",
      input: {
        about: Schema.String,
        /** Required only for refundMatch. Neither choice sends money. */
        match: Schema.optionalKey(Schema.Literals(["same", "separate"])),
      },
      output: Schema.Void,
      who: refunding,
      thing: "payment",
    }),
    prepare_correction: operation({
      says: "What the invoice of a payment says of its buyer, before staff correct it.",
      input: { payment: Schema.String },
      output: Schema.Struct({
        /** Of the invoice that is wrong. */
        number: Schema.String,
        buyer: CorrectedBuyer,
        /** The seller's country. */
        country: Schema.String,
        /** The tax depends on them for buyers in that country. Empty elsewhere. */
        regions: Schema.Array(Schema.Struct({ code: Schema.String, name: Schema.String })),
      }),
      who: reading,
      reads: true,
    }),
    correct_invoice: operation({
      says: "Takes back an invoice whose buyer or tax is wrong, and issues a new one. No money moves.",
      input: {
        payment: Schema.String,
        /** The invoice that is wrong, as they saw it. */
        number: Schema.String,
        /** Business billing preserves the contact and the original place of supply. */
        buyer: CorrectedBuyer,
        reason: Schema.NonEmptyString,
        /** Studio creates this ID on first submission and reuses it if the reply is lost. */
        once: Schema.NonEmptyString,
      },
      /** The invoice that counts now. If a colleague was faster, it is theirs, and nothing was done. */
      output: Schema.Struct({ id: Schema.String, number: Schema.String, colleague: Text }),
      who: recording,
      thing: "payment",
    }),
    stop: operation({
      says: "Ends a membership now, or when what is paid is over. No money goes back either way.",
      input: { membership: Schema.String, now: Schema.Boolean },
      output: Schema.Void,
      who: recording,
      many: { list: "money.memberships", takes: "membership", saysWhy: true },
      thing: "subscription",
    }),
    pause: operation({
      says: "Pauses a membership until a day. It opens nothing and nothing is charged, and what is paid for is still there afterwards.",
      input: {
        membership: Schema.String,
        /** The day on which it goes on, such as "2027-03-01", at most a year ahead. */
        until: Schema.String,
      },
      output: Schema.Void,
      who: recording,
      thing: "subscription",
    }),
    go_on: operation({
      says: "Ends the pause of a membership now.",
      input: { membership: Schema.String },
      output: Schema.Void,
      who: recording,
      thing: "subscription",
    }),

    alerts: operation({
      says: "What only a person can decide or do about money.",
      input: {},
      output: Alerts,
      who: reading,
      reads: true,
    }),
    solved: operation({
      says: "Marks an alert as dealt with, if it says `canSolve`. If somebody had to decide about money, that stays as it is.",
      input: { about: Schema.String },
      output: Schema.Void,
      who: recording,
      thing: "payment",
    }),
    providers: operation({
      says: "Asks each payment provider whether it works with the keys that Pakshi has.",
      input: {},
      output: Schema.Array(
        Schema.Struct({
          title: Schema.String,
          currencies: Schema.Array(Schema.String),
          /** Those that the site names and the owner's account doesn't take. Nobody can pay online in them. */
          untaken: Schema.Array(Schema.String),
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
      who: reading,
      reads: true,
      waits: true,
    }),
    methods: operation({
      says: "What people can pay with in each currency of the site, who takes renewals, and when money last arrived. `money.providers` says whether it works now.",
      input: {},
      output: Schema.Array(
        Schema.Struct({
          currency: Schema.String,
          /** The title in `money.providers`. */
          provider: Schema.String,
          /** Less than this can't be paid. */
          least: WireMoney,
          /** Who takes the money for each renewal of a subscription. */
          renewals: Schema.Union([
            /** They pay each one through a link. */
            Schema.Struct({ by: Schema.Literal("buyer") }),
            Schema.Struct({ by: Schema.Literal("provider"), savesForNothing }),
            Schema.Struct({
              by: Schema.Literal("pakshi"),
              savesForNothing,
              /** Above it, the buyer pays through a link. */
              most: Schema.NullOr(WireMoney),
              /** What the buyer can allow it with, if they choose. */
              methods: Schema.Array(Schema.Literals(mandateMethods)),
            }),
          ]),
          /** Otherwise staff give money back at the provider and write it down. */
          refunds: Schema.Boolean,
          /** The last payment that arrived with the account whose keys Pakshi has. */
          lastPaidAt: Schema.NullOr(Time),
        }),
      ),
      who: reading,
      reads: true,
    }),
    payouts: operation({
      says: "What the payment companies paid into the bank account in a time, for each currency. They say it once a day. Tests stay out.",
      input: { steps: Steps, until: Time },
      output: Schema.Array(
        Schema.Struct({
          currency: Schema.String,
          /** What was paid out, without the fees. What is `missing` isn't in it. */
          received: WireMoney,
          fees: WireMoney,
          /** What the bank sent back or staff didn't find. */
          missing: WireMoney,
          count: Schema.Int,
          /** Those that nobody has compared with the bank statement. */
          unchecked: Schema.Int,
          /** `received` in each step. */
          overTime: Schema.Array(WireMoney),
          /** The newest first, at most 100. */
          latest: Schema.Array(PayoutLine),
        }),
      ),
      who: reading,
      reads: true,
    }),
    payout: operation({
      says: "One payout with the payments and refunds that were in it.",
      input: { id: Schema.String },
      output: Schema.Struct({
        ...PayoutLine.fields,
        checkedBy: Text,
        checkedAt: Schema.NullOr(Time),
        /** How many there are of `items`, which has at most 200. */
        count: Schema.Int,
        items: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            kind: Schema.Literals(["payment", "back", "other"]),
            /** What was bought, or what the provider calls it. */
            title: Text,
            /** `null` if the books have no payment for it. */
            payment: Text,
            buyer: Schema.NullOr(Buyer),
            /** Before the fee. Below zero for what was taken off. */
            amount: WireMoney,
            fee: WireMoney,
          }),
        ),
        alerts: Alerts,
      }),
      who: reading,
      reads: true,
    }),
    check_payout: operation({
      says: "Says whether a payout is on the bank statement. No money moves.",
      input: { payout: Schema.String, found: Schema.Boolean },
      output: Schema.Void,
      who: recording,
      thing: "payout",
    }),
    export: operation({
      says: "Each payment and each refund of a time as a CSV file, for the bookkeeper, with what the bank account got for it. Tests stay out.",
      input: {
        from: Time,
        until: Time,
        /** Which day counts. `payout`: when the bank account got it, with a line for the sum of each payout. */
        by: Schema.Literals(["sale", "payout"]),
      },
      output: Schema.Struct({ name: Schema.String, csv: Schema.String }),
      who: reading,
      reads: true,
      log: "download",
    }),
  },
});
