import type { WireDate } from "./wire.ts";

// What crosses between the Runtime and a payment provider. Pakshi's own three and those by other
// authors get the same questions.

/** In the currency's smallest unit as people use it: 1999 is £19.99, and 500 is ¥500. */
export interface Amount {
  readonly minorUnits: number;
  readonly currency: string;
}

/** What the buyer agrees to when the provider may charge them again without asking. */
export interface Agreement {
  readonly every: "week" | "month" | "quarter" | "year";
  /** What each later charge will be. A bank may want approval for anything above `most`. */
  readonly amount: Amount;
  readonly most: Amount;
  /** What the bank tells the buyer that it is for. */
  readonly description: string;
}

interface Buyer {
  readonly email: string | null;
  readonly name: string | null;
}

/** One payment that a buyer makes themselves, on a page. */
export interface Checkout {
  /**
   * Pakshi's name for this payment, a UUID. Opening it again with the same name must never make a
   * second payment that somebody can pay.
   */
  readonly id: string;
  readonly amount: Amount;
  /** Everything in it, which adds up to `amount`. A discount is below zero. */
  readonly lines: readonly { readonly title: string; readonly amount: Amount }[];
  readonly buyer: Buyer;
  /** Pakshi's own page, where the buyer comes back, paid or not. */
  readonly returnUrl: string;
  /** Where the provider sends its notices, if it wants to hear that with each payment. */
  readonly noticesUrl: string;
  readonly expiresAt: Date;
  /** Such as "en-GB". */
  readonly language: string;
  /** Keeps the way of paying for later charges. Amount zero with an agreement only asks for that. */
  readonly agreement: Agreement | null;
  /** The provider's own ID, as `open` said it. `null` before that and if its answer was lost. */
  readonly reference: string | null;
}

/** The card or account that later charges use. Only the provider can read `reference`. */
export interface SavedMethod {
  readonly reference: string;
  /** For the buyer, such as "Visa 4242" or "UPI". */
  readonly label: string;
}

/** A charge without the buyer. */
export interface Charge {
  /** Like `Checkout.id`: asking again with the same name never charges twice. */
  readonly id: string;
  readonly amount: Amount;
  readonly description: string;
  readonly method: SavedMethod;
  readonly buyer: Buyer;
  /** As in `Checkout`. */
  readonly noticesUrl: string;
}

export interface Refund {
  /** Like `Checkout.id`: asking again with the same name never gives back twice. */
  readonly id: string;
  /** The `reference` of the paid checkout or charge. */
  readonly payment: string;
  readonly amount: Amount;
}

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

/** What the Runtime can ask a provider by another author, by the function that answers. */
export interface ProviderQuestions {
  readonly check: null;
  readonly open: Checkout;
  readonly look: Checkout;
  readonly close: Checkout;
  readonly charge: Charge;
  readonly lookCharge: Charge;
  readonly forget: SavedMethod;
  readonly refund: Refund;
  readonly lookRefund: Refund;
  readonly takenBack: string;
  readonly history: Date;
  readonly readNotice: {
    readonly headers: readonly (readonly [name: string, value: string])[];
    readonly body: string;
  };
}

/** A value as JSON has it on the way to the site. */
export type Written<Value> = Value extends Date
  ? WireDate
  : Value extends object
    ? { readonly [Key in keyof Value]: Written<Value[Key]> }
    : Value;

/** One of them, as the Runtime writes it. */
export type ProviderQuestion = {
  readonly [Name in keyof ProviderQuestions]: {
    readonly ask: Name;
    readonly about: Written<ProviderQuestions[Name]>;
  };
}[keyof ProviderQuestions];

/** The company said no, and nothing happened. */
export interface Refused {
  /** The reason, for the staff of the site. */
  readonly refused: string;
}

/** Where the buyer pays. */
export interface OpenAnswer {
  /** The page of your company. It begins with "https://". */
  readonly url: string;
  /** Shows that page inside Pakshi's page, for a company that wants it that way. */
  readonly inFrame?: boolean;
  /** Your company's ID for the checkout, if you need it to look again. It comes back as `checkout.reference`. */
  readonly reference?: string | null | undefined;
}

/** Nothing was taken, and nothing will be. */
interface Failed {
  readonly state: "failed";
  /** Why the bank or your company said no, in its own words. Leave it out if nobody paid. */
  readonly because?: string | null | undefined;
}

interface Paid {
  readonly state: "paid";
  /** What your company has. If it isn't what Pakshi asked for, the money isn't accepted. */
  readonly amount: Amount;
  readonly at: Date;
  /** What `refunds.make` and `takenBack` will get, to know the payment. */
  readonly reference: string;
  /** The card or account for later charges, if the checkout had an `agreement`. */
  readonly method?: SavedMethod | null | undefined;
}

/** What a checkout and a charge can both be. */
export type MoneyAnswer =
  /** The buyer has paid or the bank was asked, and the money may still fail to come. */
  { readonly state: "processing" } | Paid | Failed;

/** How a checkout stands at this moment. */
export type CheckoutAnswer =
  /** Nobody has paid, and somebody still can. */
  { readonly state: "open" } | MoneyAnswer;

/** How a charge stands at this moment. */
export type ChargeAnswer =
  | MoneyAnswer
  /** The bank wants the buyer. Pakshi sends them a link to a new checkout. */
  | { readonly state: "needs_buyer" }
  /** The buyer or the bank ended the agreement, so no later charge can work either. */
  | { readonly state: "revoked"; readonly because?: string | null | undefined };

/** How a refund stands at this moment. */
export type RefundAnswer =
  | { readonly state: "processing" }
  /** `amount` is what your company gave back. Pakshi compares it with what it asked for. */
  | { readonly state: "done"; readonly amount: Amount; readonly at: Date }
  /** Nothing went back, or it came back from the buyer's bank. */
  | Failed;

/** What was paid, and what went back, since a time. */
export interface HistoryAnswer {
  /** Checkouts and charges with an `id` of Pakshi's that somebody paid, or whose money is on its way. */
  readonly paid: readonly {
    readonly id: string;
    /** For a checkout, what `open` answered as `reference`. */
    readonly reference?: string | null | undefined;
    readonly amount: Amount;
    /** Who paid, if your company knows. */
    readonly email?: string | null | undefined;
    /**
     * What `look` says as `reference` once it is paid. With it, staff aren't asked to give money back
     * that went back already.
     */
    readonly payment?: string | null | undefined;
  }[];
  /** The `reference` of each payment of which something went back, also in a dispute. */
  readonly takenBack: readonly string[];
}

/** What a notice is about. It is only a reason to look, so it never says what happened. */
export type NoticeAnswer =
  /** The `id` of a checkout, a charge or a refund. */
  | { readonly id: string }
  /** The `reference` of a payment, if the message has nothing else. */
  | { readonly reference: string }
  /** Your company didn't send it. */
  | { readonly forged: true };

/** Anything that one of the functions can return. */
export type ProviderAnswer =
  | OpenAnswer
  | CheckoutAnswer
  | ChargeAnswer
  | RefundAnswer
  | Refused
  | readonly TakenBack[]
  | HistoryAnswer
  | NoticeAnswer
  | null
  | undefined
  | void;

/** What the Runtime has to know about a provider by another author. Its code runs in the site. */
export interface SitePaymentProvider {
  /** What staff read. */
  readonly title: string;
  /** The names of the keys, each with a sentence on where the owner finds it. */
  readonly secrets: { readonly [name: string]: string };
  /** The secret that says which merchant account it is. */
  readonly account: string;
  /** How the value of this secret begins if it is for trials. */
  readonly testKeys?: { readonly secret: string; readonly begins: string };
  /** The least that can be charged, by currency. */
  readonly least?: { readonly [currency: string]: number };
  /** Without it, the buyer pays each renewal through a link. */
  readonly renewals?: {
    readonly most?: { readonly [currency: string]: number };
    readonly savesForNothing: boolean;
    readonly takesHours: number;
  };
  /** Whether Pakshi can give money back with it. If not, staff do it by hand. */
  readonly refunds: boolean;
  readonly history: boolean;
  /** Without it, Pakshi only looks at a payment by the clock and when the buyer comes back. */
  readonly notices?: { readonly thanks: string };
}
