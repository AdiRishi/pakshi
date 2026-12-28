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

/** What the buyer allows for later charges, in the words that their bank shows. */
export const agreementFor = (
  title: string,
  every: Agreement["every"],
  amount: Amount,
  language: Reader,
): Agreement => ({
  every,
  amount,
  most: amount,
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
        ? agreementFor(title, every, { minorUnits: price, currency }, language)
        : null,
    reference: null,
  } satisfies Checkout;
});
