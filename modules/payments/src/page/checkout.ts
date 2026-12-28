import type { Reader } from "@repo/definition/texts";
import { readerFor } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { moneyText } from "../money-text.ts";
import type { Agreement, Amount, Checkout } from "../provider/index.ts";
import { siteAddress } from "../site.ts";
import { forVisitors } from "../texts/index.ts";

/** Stripe keeps a page open for at least 30 minutes. */
export const pageStaysFor = 35 * 60_000;

/** The first charge can be higher than the later ones, for example with a fee for joining. */
export const mostAllowed = (first: number, price: number) => Math.max(first, price);

interface Agreed {
  readonly title: string;
  readonly every: Agreement["every"];
  /** What each later charge will be. */
  readonly amount: Amount;
  /** What the buyer pays now. */
  readonly first: number;
}

/** What the buyer allows for later charges, in the words that their bank shows. */
export const agreementFor = (
  { title, every, amount, first }: Agreed,
  language: Reader,
): Agreement => ({
  every,
  amount,
  most: { ...amount, minorUnits: mostAllowed(first, amount.minorUnits) },
  description: `${title}, ${moneyText(amount, language.locale)} ${forVisitors.in(language)(every)}`,
});

/** What a provider is asked for when somebody pays on its page. */
export const checkoutFor = Effect.fnUntraced(function* (
  { title, price, currency, every, secret, buyerEmail, buyerName }: Payment,
  {
    id,
    amount,
    expiresAt,
    quotedAt,
    mandateMethod,
    keepsCard,
    language: tag,
  }: {
    readonly id: string;
    readonly amount: Amount;
    readonly expiresAt: number;
    readonly quotedAt?: number;
    readonly mandateMethod?: NonNullable<Checkout["mandateMethod"]>;
    readonly keepsCard: boolean;
    readonly language: string;
  },
) {
  const language = yield* readerFor(tag);
  return {
    id,
    amount,
    lines: [{ title, amount }],
    buyer: { email: buyerEmail, name: buyerName },
    returnUrl: new URL(`/pakshi/pay/${secret}/back`, yield* siteAddress).href,
    expiresAt: new Date(expiresAt),
    ...(quotedAt !== undefined && { quotedAt }),
    ...(mandateMethod && { mandateMethod }),
    language: language.tag,
    agreement:
      keepsCard && every !== null
        ? agreementFor(
            { title, every, amount: { minorUnits: price, currency }, first: amount.minorUnits },
            language,
          )
        : null,
    reference: null,
  } satisfies Checkout;
});
