import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { NoticeForged, ProviderRefused, ProviderUnclear } from "./errors.ts";
import type { Reason } from "./reason.ts";

/** In the currency's smallest unit as people use it, such as pence. A provider may count otherwise. */
export interface Amount {
  readonly minor: number;
  readonly currency: string;
}

/** What the buyer agrees to when the provider may charge them again without asking. */
export interface Agreement {
  readonly every: "month" | "year";
  /** What each later charge will be. A bank may want approval for anything above `most`. */
  readonly amount: Amount;
  readonly most: Amount;
  /** What the bank tells the buyer that it is for. */
  readonly description: string;
}

/** One payment that a buyer makes themselves, on a page. */
export interface Checkout {
  /**
   * Pakshi's name for this payment, at most 36 characters. Opening it again with the same name must
   * never make a second payment that somebody can pay.
   */
  readonly id: string;
  readonly amount: Amount;
  /** Everything in it, which adds up to `amount`. */
  readonly lines: readonly { readonly title: string; readonly amount: Amount }[];
  readonly buyer: { readonly email: string | null; readonly name: string | null };
  /** Pakshi's own page, where the buyer comes back, paid or not. */
  readonly returnUrl: string;
  readonly expiresAt: Date;
  /** Such as "en-GB". */
  readonly language: string;
  /** Keeps the way of paying for later charges. Amount zero with an agreement only asks for that. */
  readonly agreement: Agreement | null;
  /** What `open` said, or `null` before that and if its answer was lost. */
  readonly reference: string | null;
}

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

/** The card or account that later charges use. Only the provider can read `reference`. */
export interface SavedMethod {
  readonly reference: string;
  /** For the buyer, such as "Visa 4242" or "UPI". */
  readonly label: string;
}

/** What the provider says about a payment or a charge, asked at this moment. */
export type Standing =
  /** Nobody has paid, and somebody still can. */
  | { readonly state: "open" }
  /** The money is on its way, and may still fail. */
  | { readonly state: "processing" }
  | {
      readonly state: "paid";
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

/** A charge without the buyer. */
export interface Charge {
  /** Like `Checkout.id`: asking again with the same name never charges twice. */
  readonly id: string;
  readonly amount: Amount;
  readonly description: string;
  readonly method: SavedMethod;
  readonly buyer: { readonly email: string | null; readonly name: string | null };
}

export type ChargeStanding =
  | Exclude<Standing, { state: "open" } | { state: "abandoned" }>
  /** The bank wants the buyer. Pakshi sends them a link to a new checkout. */
  | { readonly state: "needs_buyer" }
  /** The buyer or the bank ended the agreement, so no later charge can work either. */
  | { readonly state: "revoked"; readonly reason: Reason };

export interface Refund {
  readonly id: string;
  /** From `Standing.reference`. */
  readonly payment: string;
  readonly amount: Amount;
}
export type RefundStanding =
  | { readonly state: "processing" }
  | { readonly state: "done"; readonly at: Date }
  | { readonly state: "failed"; readonly reason: Reason };

/** Money that went back to the buyer. A dispute stays in the list after the bank has decided. */
export interface TakenBack {
  /** `Refund.id` if Pakshi asked for it, and otherwise the provider's own ID. */
  readonly id: string;
  readonly amount: Amount;
  readonly why: "refund" | "dispute";
  readonly at: Date;
  /** How a dispute ended: "won" if the site's owner has the money again. `null` before that. */
  readonly decided: "won" | "lost" | null;
}

export interface History {
  /** Checkouts and charges with a name of ours that somebody paid, or whose money is on its way. */
  readonly paid: readonly {
    readonly about: "checkout" | "charge";
    readonly id: string;
    /** As in `Opened`. */
    readonly reference: string | null;
    readonly amount: Amount;
    /** Who paid, if the provider says so. */
    readonly email: string | null;
  }[];
  /** Payments, by `Standing.reference`, of which something went back. */
  readonly takenBack: readonly string[];
}

/**
 * A reason to look again. It never says what happened, because anybody can repeat an old message.
 */
export type Notice =
  | { readonly about: "checkout" | "charge" | "refund"; readonly id: string }
  /** By the provider's own reference, when the message has nothing else. */
  | { readonly about: "payment"; readonly reference: string };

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

/**
 * A company that collects money. Everything here asks the provider or tells it to do something, and
 * decides nothing. `ProviderRefused` means that nothing happened. `ProviderUnclear` means that nobody
 * knows, for example after a timeout, and Pakshi then looks before it does anything else.
 */
export interface PaymentProvider {
  readonly name: string;
  /** The account with the provider. Pakshi notes it with each payment, because a key can change. */
  readonly account: string;
  readonly currencies: readonly string[];
  /** Less than this can't be charged. */
  readonly least: (currency: string) => number;
  /**
   * `automatic`: a charge without the buyer works up to `most`, if there is one.
   * `by_link`: the buyer pays each renewal themselves.
   */
  readonly renewals:
    | {
        readonly kind: "automatic";
        readonly most: ((currency: string) => number | null) | null;
        /** Whether it can keep a card when there is nothing to pay yet. */
        readonly savesForNothing: boolean;
        /** Hours between asking for a charge and the money, because a bank must warn the buyer. */
        readonly takesHours: (currency: string) => number;
      }
    | { readonly kind: "by_link" };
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
