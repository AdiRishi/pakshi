import type {
  Agreement,
  Amount,
  Charge as OutsideCharge,
  Checkout as OutsideCheckout,
  Refund,
  SavedMethod,
  TakenBack,
} from "@repo/definition/wire";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { NoticeForged, ProviderRefused, ProviderUnclear } from "./errors.ts";
import type { Reason } from "./reason.ts";
import type { ProviderInvoice } from "./values.ts";

export type { Agreement, Amount, Refund, SavedMethod, TakenBack };

export const mandateMethods = ["card", "upi"] as const;
export type MandateMethod = (typeof mandateMethods)[number];

/** Our own providers learn the address for their notices when a release goes live, or never. */
export type Checkout = Omit<OutsideCheckout, "noticesUrl"> & {
  /** The instant used to price the offer, in milliseconds since 1970. */
  readonly quotedAt?: number;
  /** Only for recurring authorizations that require a method at registration. */
  readonly mandateMethod?: MandateMethod;
};
export type Charge = Omit<OutsideCharge, "noticesUrl">;

export interface Opened {
  readonly entrance: Entrance;
  /** The provider's own ID, if it can't find a checkout by our name quickly. */
  readonly reference: string | null;
}

/** How the buyer gets to the provider. Pakshi's payment page shows it. */
export type Entrance =
  | { readonly kind: "redirect"; readonly url: string }
  /** A page of the provider's inside Pakshi's page. */
  | { readonly kind: "frame"; readonly url: string }
  /** The provider's own script, with what it wants to be called with. */
  | { readonly kind: "script"; readonly script: "razorpay"; readonly options: ScriptOptions };

type ScriptOption = string | number | boolean | null;
/** Razorpay takes the buyer's name and email as an object inside the options. */
export interface ScriptOptions {
  readonly [name: string]: ScriptOption | { readonly [name: string]: ScriptOption };
}

/** What the provider says about a payment or a charge, asked at this moment. */
export type Standing =
  /** Nobody has paid, and somebody still can. */
  | { readonly state: "open" }
  /** The money is on its way, and may still fail. */
  | { readonly state: "processing" }
  | {
      readonly state: "paid";
      /** What the provider has, and not what it was asked for. `settle` compares the two. */
      readonly amount: Amount;
      readonly at: Date;
      /** What a refund needs. */
      readonly reference: string;
      /** `null` if there was no agreement, or the buyer paid in a way that can't be used again. */
      readonly method: SavedMethod | null;
    }
  /** Nothing was taken, and nothing will be. */
  | { readonly state: "failed"; readonly reason: Reason }
  /**
   * The provider has no way to close it. Pakshi stops offering it, and money can still arrive until
   * then.
   */
  | { readonly state: "abandoned"; readonly lateUntil: Date };

export type ChargeStanding =
  | Exclude<Standing, { state: "open" } | { state: "abandoned" }>
  /** The bank wants the buyer. Pakshi sends them a link to a new checkout. */
  | { readonly state: "needs_buyer" }
  /** The buyer or the bank ended the agreement, so no later charge can work either. */
  | { readonly state: "revoked"; readonly reason: Reason };

export type RefundStanding =
  | { readonly state: "processing" }
  | {
      readonly state: "done";
      /** What the provider gave back, and not what it was asked for. `sendRefund` compares the two. */
      readonly amount: Amount;
      readonly at: Date;
    }
  | { readonly state: "failed"; readonly reason: Reason };

type HistoryPayment = {
  readonly id: string;
  /** As in `Opened`. */
  readonly reference: string | null;
  /** The quote instant saved with the checkout, if the provider retains it. */
  readonly quotedAt?: number;
  /** Who paid, if the provider says so. */
  readonly email: string | null;
  /** The payment, by `Standing.reference`, if the provider says so. */
  readonly payment: string | null;
} & (
  | { readonly amount: Amount }
  /** The creation time in milliseconds to include when reading history again. */
  | { readonly pendingSince: number }
);

export interface History {
  /** Checkouts and charges with a name of ours that somebody paid, or whose money is on its way. */
  readonly paid: readonly HistoryPayment[];
  /** Payments, by `Standing.reference`, of which something went back. */
  readonly takenBack: readonly string[];
}

/**
 * A reason to look again. It never says what happened, because anybody can repeat an old message.
 */
export type Notice =
  /** Of a checkout, a charge or a refund. No two of them have the same name. */
  | { readonly id: string }
  /** `Standing.reference`, when the message has nothing else. */
  | { readonly reference: string };

/** Where a provider sends its notices, as Pakshi told it. */
export interface Webhook {
  readonly id: string;
  readonly url: string;
  /** Signs the notices. */
  readonly secret: Redacted.Redacted;
}

/** For a provider that Pakshi can tell where to send its notices. */
export interface Webhooks {
  /**
   * Has the notices sent to `url`, which only this site uses, and answers with the webhook to keep.
   * `last` is the one from the last time. `null` if the owner has made one themselves.
   */
  readonly connect: (
    url: string,
    last: Webhook | null,
  ) => Effect.Effect<Webhook | null, ProviderRefused | ProviderUnclear>;
  /** Forgets a webhook. One that is gone already is fine. */
  readonly disconnect: (id: string) => Effect.Effect<void, ProviderUnclear>;
}

/** Something that was in a payout to the owner's bank account. */
export interface Settled {
  /** The provider's own name for it. */
  readonly id: string;
  /** `back`: a refund or a dispute, or money of one that came again. `other`: about no payment. */
  readonly kind: "payment" | "back" | "other";
  /** By `Standing.reference`. */
  readonly payment: string | null;
  /** By `TakenBack.id`. */
  readonly refund: string | null;
  /** Before the fee, in the currency of the bank account. Below zero for what was taken off. */
  readonly amount: Amount;
  /** What the provider kept, in the smallest unit of the same currency. */
  readonly fee: number;
  /** What the provider writes about it, for what is about no payment. */
  readonly title: string | null;
  /**
   * As it can be found on the bank statement, and when it was paid out. Some providers only say the
   * day, such as "2027-04-01".
   */
  readonly payout: { readonly id: string; readonly at: Date | string };
}
/** A payout that never reached the bank account, or that the bank sent back after it was `settled`. */
export interface FailedPayout {
  /** Both as in `Settled.payout`. */
  readonly id: string;
  readonly paidOutAt: Date | string;
  /** What the bank account should have got. */
  readonly amount: Amount;
  /** When the money was the provider's again. `null` if it doesn't say. */
  readonly at: Date | null;
  /** Why, in the words of the provider. */
  readonly said: string | null;
}
export interface Payouts {
  readonly settled: readonly Settled[];
  /**
   * Those that failed, going back far enough before `since` that none is missed which was paid first.
   * Empty if the provider doesn't tell. Then only the bank statement says so.
   */
  readonly failed: readonly FailedPayout[];
  /** Everything up to then is in it. If that is long ago, there is more to ask for. */
  readonly until: Date;
}

export interface RenewalMethod {
  readonly amount: Amount;
  readonly every: Agreement["every"];
  readonly method: SavedMethod;
}

/** A recurring series after checkout. The first debit is due at the end of the paid period. */
export interface Schedule extends RenewalMethod {
  readonly description: string;
  /** Stable Pakshi subscription ID and idempotency key, also used to recover a lost reply. */
  readonly id: string;
  readonly firstDue: Date;
  readonly timeZone: string;
}

export interface ScheduleQuery {
  readonly id: string;
  /** The provider's subscription ID, null until enrollment is confirmed. */
  readonly reference: string | null;
  readonly method: SavedMethod;
  /** Look up this exact service period, including on a stopped schedule. */
  readonly due: Date;
}

export type ScheduledPayment =
  | { readonly state: "retrying" | "processing" }
  | {
      readonly state: "paid";
      readonly starts: Date;
      readonly until: Date;
      readonly amount: Amount;
      readonly at: Date;
      /** The payment reference for refunds. */
      readonly reference: string;
      /** The invoice in the merchant dashboard, when the provider has one. */
      readonly invoice?: typeof ProviderInvoice.Type;
    };

export interface ScheduleStanding {
  readonly reference: string;
  /** Stopped means no further debits or retries. A debit already in flight can still settle. */
  readonly state: "active" | "stopped";
  readonly payment: ScheduledPayment | null;
}

/** The provider schedules and retries payments independently of Pakshi. */
export interface ProviderSchedules {
  /** Calendar for cycles anchored at firstDue. Defaults to the site time zone. */
  readonly timeZone?: string;
  readonly supports: (renewal: RenewalMethod) => boolean;
  /** Replaying the same ID must never create a second series. Returns the provider's ID. */
  readonly start: (schedule: Schedule) => Effect.Effect<string, ProviderRefused | ProviderUnclear>;
  /** Null proves enrollment never happened. An inconclusive lookup fails with ProviderUnclear. */
  readonly read: (query: ScheduleQuery) => Effect.Effect<ScheduleStanding | null, ProviderUnclear>;
  /** Idempotent. Pakshi checks read again to confirm the stop and reconcile outstanding money. */
  readonly stop: (reference: string) => Effect.Effect<void, ProviderUnclear>;
}

/**
 * A company that collects money. Everything here asks the provider or tells it to do something, and
 * decides nothing. `ProviderRefused` means that nothing happened. `ProviderUnclear` means that nobody
 * knows, for example after a timeout, and Pakshi then looks before it does anything else.
 */
export interface PaymentProvider {
  readonly name: string;
  /** The account with the provider. Pakshi notes it with each payment, because a key can change. */
  readonly account: string;
  /** Less than this can't be charged. */
  readonly least: (currency: string) => number;
  /** Whether the owner's account takes a currency. Without it, nobody knows before the provider says. */
  readonly takes?: (currency: string) => boolean;
  /**
   * `automatic`: a charge without the buyer works up to `most`, if there is one.
   * `by_link`: the buyer pays each renewal themselves.
   */
  readonly renewals:
    | {
        readonly kind: "automatic";
        /** Whether Pakshi can initiate a debit against this specific authorization. */
        readonly allowsCharge?: (renewal: RenewalMethod) => boolean;
        /** Registration choices in display order. The first is the default. */
        readonly mandateMethods?: readonly MandateMethod[];
        /** How long a registered authorization lasts, for the buyer who approves it. */
        readonly mandateYears?: number;
        readonly most: ((currency: string) => number | null) | null;
        /** Whether it can keep a card when there is nothing to pay yet. */
        readonly savesForNothing: boolean;
        /** Hours between asking for a charge and the money, because a bank must warn the buyer. */
        readonly takesHours: (currency: string) => number;
      }
    | { readonly kind: "by_link" };
  /** Prefer these schedules for eligible agreements. Otherwise Pakshi can charge eligible methods. */
  readonly schedules?: ProviderSchedules;
  readonly refunds: boolean;

  readonly open: (checkout: Checkout) => Effect.Effect<Opened, ProviderRefused | ProviderUnclear>;
  readonly look: (checkout: Checkout) => Effect.Effect<Standing | null, ProviderUnclear>;
  /** Stops it. The answer is `paid` or `processing` if the buyer was faster. */
  readonly close: (checkout: Checkout) => Effect.Effect<Standing, ProviderUnclear>;

  readonly charge: (
    charge: Charge,
  ) => Effect.Effect<ChargeStanding, ProviderRefused | ProviderUnclear>;
  readonly lookCharge: (charge: Charge) => Effect.Effect<ChargeStanding | null, ProviderUnclear>;
  /** Forgets the way of paying, once nothing renews with it. */
  readonly forget: (method: SavedMethod) => Effect.Effect<void, ProviderUnclear>;

  readonly refund: (
    refund: Refund,
  ) => Effect.Effect<RefundStanding, ProviderRefused | ProviderUnclear>;
  readonly lookRefund: (refund: Refund) => Effect.Effect<RefundStanding | null, ProviderUnclear>;
  /** Everything that went back for a payment, also from the provider's own dashboard. */
  readonly takenBack: (payment: string) => Effect.Effect<readonly TakenBack[], ProviderUnclear>;
  /**
   * What happened since a time. Pakshi compares it with its own books, because a notice can get lost
   * and a database can be restored from a backup. `null` if the provider can't say.
   */
  readonly history: ((since: Date) => Effect.Effect<History, ProviderUnclear>) | null;
  /**
   * What the owner's bank account got since a time. If there is a lot of it, one answer can stop at any
   * day later than `beyond`. `null` if the provider can't say.
   */
  readonly payouts:
    | ((asked: {
        readonly since: Date;
        readonly beyond: Date;
      }) => Effect.Effect<Payouts, ProviderUnclear>)
    | null;

  /**
   * Checks who sent a message, with the bytes as they came. `null` is a genuine one that is about
   * nothing of ours. The provider waits, so this asks for nothing if it can. Only mIPS can open its
   * own messages, and when it doesn't answer that is `ProviderUnclear`: read the message again later.
   * `webhook` is the one that `connect` made.
   */
  readonly readNotice: (
    request: { readonly headers: Headers; readonly body: string },
    webhook?: Webhook | null,
  ) => Effect.Effect<Notice | null, NoticeForged | ProviderUnclear>;
  /** Whether `readNotice` asks the provider each time, so that Pakshi limits how often. */
  readonly asksToReadNotices: boolean;
  /** What the provider wants to read as an answer. */
  readonly thanks: string;
  /** Without it, the owner tells the provider where to send its notices. */
  readonly webhooks?: Webhooks;

  /** Fails with the reason if the keys don't work or belong to another account. */
  readonly check: Effect.Effect<void, ProviderRefused | ProviderUnclear>;
}
