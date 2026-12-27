import type { Reader } from "@repo/definition/texts";
import { minute } from "@repo/definition/values";
import { transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt, type Subscription } from "../books/rows.ts";
import { doAt, settleJob } from "../jobs.ts";
import type { Checkout } from "../provider/index.ts";
import { chargesAlone, providerNameFor, Providers } from "../providers.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { siteAddress } from "../site.ts";
import { agreementFor, pageStaysFor } from "./checkout.ts";
import { enter } from "./confirm.ts";

/** Whether the provider can take another card now, or only with the next payment. */
export const canChangeCard = Effect.fnUntraced(function* ({
  price: minorUnits,
  currency,
}: Subscription) {
  const name = yield* providerNameFor(currency);
  const provider = yield* (yield* Providers).get(name);
  const alone = chargesAlone(provider, { minorUnits, currency });
  return { name, provider, now: alone?.savesForNothing === true };
});

/** Opens the provider's page for another card. Nothing is charged there. */
export const changeCard = Effect.fnUntraced(function* (one: Subscription, language: Reader) {
  const { name, provider, now: canNow } = yield* canChangeCard(one);
  if (canNow)
    return yield* enter(
      provider,
      yield* transaction(askForCard(one, { name, account: provider.account }, language)),
    );
  // The next payment comes with a link, and the buyer chooses the card there.
  yield* transaction(forgetCard(one.id));
  return { next: "later" } as const;
});

const forgetCard = Effect.fnUntraced(function* (id: string) {
  yield* saveSubscription(id, { method: null });
  yield* (yield* Books).note({ subscription: id }, { _tag: "card_forgotten" });
});

const askForCard = Effect.fnUntraced(function* (
  one: Subscription,
  { name, account }: { readonly name: string; readonly account: string },
  language: Reader,
) {
  const { sql, attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const { currency, every, price, title } = one;
  const before = yield* attempts.find(sql`subscription_id = ${one.id} AND kind = 'card'`);
  const number = before.length;
  const id = yield* nameFor("card", one.id, number);
  const nothing = { minorUnits: 0, currency };
  const expiresAt = now + pageStaysFor;
  const asked: Checkout = {
    id,
    amount: nothing,
    lines: [{ title, amount: nothing }],
    buyer: { email: one.buyerEmail, name: one.buyerName },
    returnUrl: new URL(`/pakshi/subscriptions/${one.secret}/back`, yield* siteAddress).href,
    expiresAt: new Date(expiresAt),
    language: language.tag,
    agreement: agreementFor(title, every, { minorUnits: price, currency }, language),
    reference: null,
  };
  const attempt = newAttempt({
    id,
    paymentId: null,
    subscriptionId: one.id,
    kind: "card",
    number,
    provider: name,
    account,
    amount: 0,
    currency,
    asked,
    terms: null,
    deal: null,
    expiresAt,
    lookAt: now + minute,
    createdAt: now,
  });
  yield* attempts.insert(attempt);
  yield* doAt(settleJob, id, attempt.lookAt);
  return attempt;
});
