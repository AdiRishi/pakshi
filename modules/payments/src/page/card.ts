import type { Language } from "@repo/pages";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import type { Attempt, Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { moneyText } from "../money-text.ts";
import type { Checkout } from "../provider/index.ts";
import { chargesAlone, providerNameFor, Providers, siteAddress } from "../providers.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { enter } from "./confirm.ts";
import { everyWord } from "./page-words.ts";

const minute = 60_000;

/** Whether the provider can take another card now, or only with the next payment. */
export const canChangeCard = Effect.fnUntraced(function* ({
  price: minor,
  currency,
}: Subscription) {
  const name = yield* providerNameFor(currency);
  const provider = yield* (yield* Providers).get(name);
  const alone = chargesAlone(provider, { minor, currency });
  return { name, provider, now: alone?.savesForNothing === true };
});

/** Opens the provider's page for another card. Nothing is charged there. */
export const changeCard = Effect.fnUntraced(function* (one: Subscription, language: Language) {
  const books = yield* Books;
  const { name, provider, now: canNow } = yield* canChangeCard(one);
  if (!canNow) {
    // The next payment comes with a link, and the buyer chooses the card there.
    yield* books.batch([
      books.unchanged("payments_subscriptions", one),
      ...(yield* saveSubscription(books, one, { method: null })),
      books.note({ subscription: one.id }, "The buyer uses another card for the next payment."),
    ]);
    return { next: "later" } as const;
  }
  const { currency, every, price, title } = one;
  const before = yield* books.attempts(books.sql`subscription_id = ${one.id} AND kind = 'card'`);
  const amount = { minor: price, currency };
  const expiresAt = books.now + 35 * minute;
  const asked: Checkout = {
    id: yield* nameFor("card", one.id, before.length),
    amount: { minor: 0, currency },
    lines: [{ title, amount: { minor: 0, currency } }],
    buyer: { email: one.buyerEmail, name: one.buyerName },
    returnUrl: new URL(`/pakshi/subscriptions/${one.secret}/back`, yield* siteAddress).href,
    expiresAt: new Date(expiresAt),
    language: language.tag,
    agreement: {
      every,
      amount,
      most: amount,
      description: `${title}, ${moneyText(amount, language.tag)} ${everyWord(every, language)}`,
    },
    reference: null,
  };
  const attempt: Attempt = {
    id: asked.id,
    paymentId: null,
    subscriptionId: one.id,
    kind: "card",
    number: before.length,
    provider: name,
    account: provider.account,
    amount: 0,
    currency,
    asked: JSON.stringify(asked),
    terms: 0,
    deal: null,
    state: "asked",
    theirs: null,
    reference: null,
    reason: null,
    expiresAt,
    lookAt: books.now + minute,
    looks: 0,
    createdAt: books.now,
    paidAt: null,
  };
  yield* books.batch([
    books.unchanged("payments_subscriptions", one),
    books.insert("payments_attempts", attempt),
    yield* actAt("attempt", attempt.id, attempt.lookAt),
  ]);
  return yield* enter(provider, attempt);
});
