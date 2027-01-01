import { checkProvider } from "@repo/definition/check";
import {
  type Agreement,
  type Amount,
  type Charge,
  type ChargeAnswer,
  type Checkout,
  type CheckoutAnswer,
  type HistoryAnswer,
  type MoneyAnswer,
  type NoticeAnswer,
  type OpenAnswer,
  type ProviderAnswer,
  type ProviderQuestions,
  type Refund,
  type RefundAnswer,
  type Refused,
  type SavedMethod,
  type TakenBack,
} from "@repo/definition/wire";
import { type Currency, type PaymentProvider, paymentProviderFrom } from "pakshi/extension";

export { decimalsOf } from "@repo/definition/numbers";
export { isSigned } from "@repo/definition/values";
export type {
  Agreement,
  Amount,
  Charge,
  ChargeAnswer,
  Checkout,
  CheckoutAnswer,
  HistoryAnswer,
  MoneyAnswer,
  NoticeAnswer,
  OpenAnswer,
  PaymentProvider,
  Refund,
  RefundAnswer,
  Refused,
  SavedMethod,
  TakenBack,
};

type ByCurrency<C extends Currency> = { readonly [One in C]?: number };
type Keys<Secret extends string> = { readonly [Name in Secret]: string };

/** Without it, the buyer gets a link for each renewal and pays it themselves. */
export interface Renewals<C extends Currency, Secret extends string> {
  /** Charges a saved card without the buyer. Refuse only if your company surely did nothing. */
  readonly charge: (charge: Charge, secrets: Keys<Secret>) => Promise<ChargeAnswer | Refused>;
  /** How the charge with this `id` stands now, or `null` if your company has none. */
  readonly look: (charge: Charge, secrets: Keys<Secret>) => Promise<ChargeAnswer | null>;
  /** Forgets a card, once nothing renews with it. */
  readonly forget?: (method: SavedMethod, secrets: Keys<Secret>) => Promise<void>;
  /** The most that works without the buyer, in smallest units. Above it, they get a link. Zero for a currency in which it never works. */
  readonly most?: ByCurrency<C>;
  /** Whether `open` can save a card with an amount of zero, for a trial or for another card. */
  readonly savesForNothing?: boolean;
  /** Hours from a charge to the money, if a bank has to warn the buyer first. Pakshi then asks that much earlier. */
  readonly takesHours?: number;
}

/** Without it, staff give money back at your company, and Studio tells them when. */
export interface Refunds<Secret extends string> {
  /** Gives back all or a part of a payment. Refuse only if your company surely did nothing. */
  readonly make: (refund: Refund, secrets: Keys<Secret>) => Promise<RefundAnswer | Refused>;
  /** How the refund with this `id` stands now, or `null` if your company has none. */
  readonly look: (refund: Refund, secrets: Keys<Secret>) => Promise<RefundAnswer | null>;
}

/** Without it, Pakshi looks when the buyer comes back, and then by the clock. */
export interface Notices<Secret extends string> {
  /**
   * Says what a message is about, and whether your company sent it. `body` is as it came. Pakshi then
   * asks `look`, so the message proves nothing else. `null` if it is about nothing of Pakshi's. If it
   * throws, Pakshi reads the message again later.
   */
  readonly read: (
    message: { readonly headers: Headers; readonly body: string },
    secrets: Keys<Secret>,
  ) => Promise<NoticeAnswer | null>;
  /** What your company wants to read as an answer, such as "success". */
  readonly thanks?: string;
}

/**
 * What Pakshi has to know about a company that collects money. The functions only say what the company
 * says. Pakshi keeps the books, and decides when to ask again.
 */
export interface NewPaymentProvider<C extends Currency, Secret extends string> {
  /** Permanent, in small letters and digits, such as "kitepay". The books say with it who has the money. */
  readonly id: string;
  /** What staff read, such as "Kitepay". */
  readonly title: string;
  readonly currencies: readonly C[];
  /**
   * The keys that the owner sets, with a sentence for them on where to find each. The names begin with
   * the `id` in capital letters, as in `{ KITEPAY_KEY: "In Kitepay, open Settings, then Keys." }`.
   */
  readonly secrets: Readonly<Record<Secret, string>>;
  /** The secret that says whose account it is. It stays the same when the owner gets a new key. */
  readonly account: NoInfer<Secret>;
  /** How a key for trials begins, as in `{ secret: "KITEPAY_KEY", begins: "test_" }`. Staff see which payments were made with one. */
  readonly testKeys?: { readonly secret: NoInfer<Secret>; readonly begins: string };
  /** The least that your company takes, in smallest units, as in `{ MUR: 100 }`. */
  readonly least?: ByCurrency<NoInfer<C>>;

  /** Refuses if the keys don't work. Staff read the reason. Pakshi also asks it when something else throws. */
  readonly check: (secrets: Keys<NoInfer<Secret>>) => Promise<Refused | void>;
  /** Makes the page where the buyer pays. Pakshi asks again with the same `id`, and then it has to be the same payment. */
  readonly open: (
    checkout: Checkout,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<OpenAnswer | Refused>;
  /** How the checkout stands now, or `null` if your company has none with this `id`. */
  readonly look: (
    checkout: Checkout,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<CheckoutAnswer | null>;
  /** Closes the page, so that nobody can pay there any more. Pakshi looks afterwards. Without it, Pakshi watches for five days whether money still comes. */
  readonly close?: (checkout: Checkout, secrets: Keys<NoInfer<Secret>>) => Promise<Refused | void>;

  readonly renewals?: Renewals<NoInfer<C>, NoInfer<Secret>>;
  readonly refunds?: Refunds<NoInfer<Secret>>;
  readonly notices?: Notices<NoInfer<Secret>>;
  /** All that went back for a payment, by its `reference`: refunds that somebody made at your company, and disputes. */
  readonly takenBack?: (
    reference: string,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<readonly TakenBack[]>;
  /** What happened since a time. Pakshi compares it with its books once a night, because a notice can get lost and a database can be put back from a backup. */
  readonly history?: (since: Date, secrets: Keys<NoInfer<Secret>>) => Promise<HistoryAnswer>;
}

/** What the Runtime sends, after its dates have become dates again. */
interface Asked {
  readonly question: {
    readonly [Name in keyof ProviderQuestions]: {
      readonly ask: Name;
      readonly about: ProviderQuestions[Name];
    };
  }[keyof ProviderQuestions];
  readonly secrets: Keys<string>;
}

/** Lets a site collect money with another company than Stripe, Razorpay and mIPS. */
export function definePaymentProvider<
  const C extends Currency,
  const Id extends string,
  const Secret extends `${Uppercase<Id>}_${string}`,
>(provider: NewPaymentProvider<C, Secret> & { readonly id: Id }): PaymentProvider<C>;
export function definePaymentProvider(provider: NewPaymentProvider<Currency, string>) {
  const { id, title, secrets, account, testKeys, least } = provider;
  const { renewals, refunds, notices, takenBack, history } = provider;
  const problems = checkProvider(id, Object.keys(secrets), "payment provider");
  if (problems.length) throw new Error(problems.join("\n"));

  async function answer({ question, secrets: keys }: Asked): Promise<ProviderAnswer> {
    const { ask, about } = question;
    switch (ask) {
      case "check":
        return provider.check(keys);
      case "open":
        return provider.open(about, keys);
      case "look":
        return provider.look(about, keys);
      case "close":
        return provider.close?.(about, keys);
      case "charge":
        return renewals?.charge(about, keys);
      case "lookCharge":
        return renewals?.look(about, keys);
      case "forget":
        return renewals?.forget?.(about, keys);
      case "refund":
        return refunds?.make(about, keys);
      case "lookRefund":
        return refunds?.look(about, keys);
      case "takenBack":
        return takenBack?.(about, keys);
      case "history":
        return history?.(about, keys);
      case "readNotice":
        return notices?.read(
          {
            headers: new Headers(about.headers.map(([name, value]) => [name, value])),
            body: about.body,
          },
          keys,
        );
    }
  }

  return paymentProviderFrom({
    id,
    about: {
      title,
      secrets,
      account,
      ...(testKeys && { testKeys }),
      ...(least && { least }),
      ...(renewals && {
        renewals: {
          ...(renewals.most && { most: renewals.most }),
          savesForNothing: renewals.savesForNothing ?? false,
          takesHours: renewals.takesHours ?? 0,
        },
      }),
      refunds: refunds !== undefined,
      history: history !== undefined,
      ...(notices && { notices: { thanks: notices.thanks ?? "" } }),
    },
    answer,
  });
}
