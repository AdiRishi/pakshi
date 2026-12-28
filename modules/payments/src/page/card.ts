import type { Reader } from "@repo/definition/texts";
import { minute } from "@repo/definition/values";
import { Call, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt, type Payer, type Subscription } from "../books/rows.ts";
import { doAt, settleJob } from "../jobs.ts";
import { compareAfterRestore } from "../notices/compare.ts";
import type { Checkout } from "../provider/index.ts";
import { chargesAlone, providerNameFor, Providers } from "../providers.ts";
import { renewalOf } from "../renewing/calendar.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { isTheirs } from "../rules/purchase.ts";
import { siteAddress } from "../site.ts";
import { currentPerson } from "../starting/people.ts";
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

export const isBuyer = Effect.fnUntraced(function* (one: Subscription) {
  const { visitor } = yield* Call;
  return (
    visitor !== null &&
    isTheirs(one, { accountId: (yield* currentPerson)?.id ?? null, guest: visitor.guest })
  );
});

/** Opens the provider's page for another card. Nothing is charged there. */
export const changeCard = Effect.fnUntraced(function* (
  one: Subscription,
  language: Reader,
  held: boolean,
) {
  const { name, provider, now: canNow } = yield* canChangeCard(one);
  if (held && (!canNow || !(yield* isBuyer(one)))) return { next: "try_later" } as const;
  const payer = held
    ? {
        accountId: one.accountId,
        guest: one.guest,
        email: one.buyerEmail,
        name: null,
        place: null,
        language: language.tag,
      }
    : null;
  if (canNow)
    return yield* enter(
      provider,
      yield* transaction(askForCard(one, { name, account: provider.account }, language, payer)),
    );
  // The next payment comes with a link, and the buyer chooses the card there.
  yield* transaction(forgetCard(one.id));
  return { next: "later" } as const;
});

const forgetCard = Effect.fnUntraced(function* (id: string) {
  yield* saveSubscription(id, { method: null, approvedBy: null });
  yield* (yield* Books).note({ subscription: id }, { _tag: "card_forgotten" });
});

/**
 * Whether the buyer of a plan on hold can only go on by paying the next period themselves. A provider
 * that keeps a card for nothing can take a new approval at once.
 */
export const goesOnByLink = Effect.fnUntraced(function* (one: Subscription) {
  if ((yield* renewalOf(one)).kind !== "held") return false;
  if (one.paidUntil <= (yield* Clock.currentTimeMillis) || (yield* isBeingPaid(one))) return false;
  return !(yield* canChangeCard(one)).now;
});

/** The bank has yet to answer about the next period. */
export const isBeingPaid = Effect.fnUntraced(function* ({ nextPayment }: Subscription) {
  return (yield* (yield* Books).payments.one(nextPayment))?.state === "processing";
});

/**
 * The buyer of a plan on hold asks for a link, which goes out as for any plan that they pay themselves.
 * Nothing uses the old agreement any more, so the provider forgets it.
 */
export const askForLink = Effect.fnUntraced(function* (one: Subscription) {
  if (one.provider === null || !(yield* isBuyer(one))) return false;
  // The bank can have taken the money for the next period after the backup.
  yield* compareAfterRestore(one.provider);
  return yield* transaction(
    Effect.gen(function* () {
      const { subscriptions, note } = yield* Books;
      const latest = yield* subscriptions.one(one.id);
      if (!latest || !(yield* goesOnByLink(latest))) return false;
      yield* saveSubscription(one.id, { method: null, approvedBy: null, reminders: 0 });
      yield* note({ subscription: one.id }, { _tag: "link_asked" });
      return true;
    }),
  );
});

const askForCard = Effect.fnUntraced(function* (
  one: Subscription,
  { name, account }: { readonly name: string; readonly account: string },
  language: Reader,
  payer: Payer | null,
) {
  const { sql, attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const { currency, every, price, title } = one;
  const before = yield* attempts.find(sql`subscription_id = ${one.id} AND kind = 'card'`);
  const number = before.length;
  // A restore can lose the last setup while the bank still remembers its result.
  const id = yield* nameFor("card", one.id, crypto.randomUUID());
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
    agreement: agreementFor(
      { title, every, amount: { minorUnits: price, currency }, first: 0 },
      language,
    ),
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
    agreementAfter: yield* attempts.generation,
    payer,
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
