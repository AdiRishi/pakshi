import { refusalOf } from "@repo/data";
import type { Language } from "@repo/pages";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { actAt } from "../act.ts";
import { again, Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import type { Attempt, Deal, Payment, Subscription } from "../books/rows.ts";
import { moneyText } from "../money-text.ts";
import { compareWhatIsLate } from "../notices/compare.ts";
import type { Checkout, Entrance, PaymentProvider } from "../provider/index.ts";
import { chargesAlone, providerNameFor, Providers, siteAddress } from "../providers.ts";
import { deliver } from "../settling/arrive.ts";
import { checkoutOf } from "../settling/asked.ts";
import { close, holdLonger, settle } from "../settling/settle.ts";
import { offerFor, textOf, type Offer } from "./offer.ts";
import { everyWord } from "./words.ts";

const minute = 60_000;
/** Stripe keeps a page open for at least 30 minutes. */
const pageStaysFor = 35 * minute;
const holdAfter = 5 * minute;
/** An amount holds for as long as the page that shows it can reasonably be open. */
const offerHolds = 60 * minute;
/** A little more than the hour in which the clock compares the books. */
const comparedWithin = 70 * minute;

export interface Confirmation {
  readonly at: number;
  /** The offer that the buyer saw, from `textOf`. */
  readonly seen: string;
  /** Who pays. The page has checked that they may. */
  readonly accountId: string | null;
  readonly email: string | null;
  readonly name: string | null;
  /** What they answered about the plans beside this one. */
  readonly beside: "stop" | "keep" | null;
  readonly language: Language;
}

export type Confirmed =
  | { readonly next: "provider"; readonly entrance: Entrance }
  /** The money is there or on its way, or there was nothing to charge. */
  | { readonly next: "wait" }
  /** The numbers aren't those that the buyer saw. */
  | { readonly next: "look_again" }
  | { readonly next: "missing"; readonly what: "beside" }
  /** The place is taken, or the site no longer sells it. */
  | { readonly next: "gone" }
  | { readonly next: "try_later" };

/** The buyer says yes to what the page shows. It works everything out again before anybody pays. */
export const confirm = Effect.fnUntraced(function* (id: string, answer: Confirmation) {
  return yield* compareWhatIsLate(comparedWithin).pipe(
    Effect.andThen(again(agree(id, answer))),
    Effect.catchTags({
      ProviderUnclear: (error) =>
        Effect.as(Effect.logWarning("Nobody can pay at the moment", error), {
          next: "try_later",
        } as const),
      RuleBroken: (error) =>
        refusalOf(error) ? Effect.succeed<Confirmed>({ next: "gone" }) : Effect.die(error),
    }),
  );
});

const agree = Effect.fnUntraced(function* (
  id: string,
  { at, seen, accountId, email, name, beside, language }: Confirmation,
) {
  const books = yield* Books;
  const { now } = books;
  const found = yield* books.payment(id);
  if (!found || found.state === "closed") return { next: "gone" } as const;
  if (found.state !== "open") return { next: "wait" } as const;
  const payment = {
    ...found,
    accountId: accountId ?? found.accountId,
    buyerEmail: email ?? found.buyerEmail,
    buyerName: name ?? found.buyerName,
  };
  if (at > now || at < now - offerHolds) return { next: "look_again" } as const;
  const shown = yield* offerFor(payment, at);
  if (shown.kind === "done") return { next: "wait" } as const;
  if (shown.kind === "owned" || textOf(shown.offer) !== seen)
    return { next: "look_again" } as const;
  const { offer } = shown;
  if (offer.beside.length && beside === null) return { next: "missing", what: "beside" } as const;
  const deal = offer.deal && {
    ...offer.deal,
    cancels: beside === "stop" ? offer.beside.map((one) => one.id) : [],
  };
  return yield* prepare(books, found, payment, offer, deal, language);
});

/** Opens a page of the provider, or saves it at once if the provider has nothing to do. */
const prepare = Effect.fnUntraced(function* (
  books: Books,
  found: Payment,
  payment: Payment,
  offer: Offer,
  deal: Deal | null,
  language: Language,
) {
  const name = yield* providerNameFor(payment.currency);
  const provider = yield* (yield* Providers).get(name);
  const alone = chargesAlone(provider, { minor: payment.price, currency: payment.currency });
  const amount = deal?.waits ? 0 : offer.due;
  const keepsCard = payment.every !== null && alone !== null;

  const before = yield* books.attempts(books.sql`payment_id = ${payment.id}`);
  for (const attempt of before.filter(({ lookAt, state }) => lookAt !== null && state !== "late")) {
    const isHere = attempt.provider === name && attempt.account === provider.account;
    if (isHere && isTheSame(attempt, payment, deal, amount, books.now))
      return yield* enter(provider, attempt);
    // Nobody can start a second payment while the first one could still be paid.
    const outcome =
      attempt.kind === "charge" || !isHere || attempt.state === "processing"
        ? yield* settle(attempt.id)
        : yield* close(books, provider, attempt);
    if (outcome === "failed") return { next: "look_again" } as const;
    return { next: outcome === "unknown" ? "try_later" : "wait" } as const;
  }

  const who = {
    accountId: payment.accountId,
    buyerEmail: payment.buyerEmail,
    buyerName: payment.buyerName,
    language: language.tag,
  };
  if (amount === 0 && !(keepsCard && alone.savesForNothing)) {
    const statements = yield* deliver(books, { ...found, ...who }, null, deal).pipe(
      Effect.catchTag("NotAsAgreed", () => Effect.succeed(null)),
    );
    if (!statements) return { next: "look_again" } as const;
    yield* books.batch([...statements, books.update("payments", payment.id, who)]);
    return { next: "wait" } as const;
  }

  const number = before.filter(({ kind }) => kind === "checkout").length;
  const attempt = yield* newCheckout(payment, {
    provider,
    providerName: name,
    amount,
    deal,
    number,
    now: books.now,
    keepsCard,
    language,
  });
  const expiresAt = attempt.expiresAt ?? books.now;
  const changing: Statement<object>[] = (deal?.stops ?? []).flatMap(({ id, agreement }) =>
    [...new Set([id, agreement])].map((one) =>
      books.update("payments_subscriptions", one, {
        changing: attempt.id,
      } satisfies Partial<Subscription>),
    ),
  );
  yield* books.batch([
    books.unchanged("payments", found),
    books.update("payments", payment.id, who),
    ...(yield* holdLonger(books, { ...found, ...who }, expiresAt + holdAfter)),
    books.insert("payments_attempts", attempt),
    yield* actAt("attempt", attempt.id, attempt.lookAt),
    ...changing,
  ]);
  return yield* enter(provider, attempt);
});

const isTheSame = (
  attempt: Attempt,
  { terms, buyerEmail }: Payment,
  deal: Deal | null,
  amount: number,
  now: number,
) =>
  attempt.kind === "checkout" &&
  (attempt.state === "asked" || attempt.state === "open") &&
  attempt.terms === terms &&
  attempt.amount === amount &&
  JSON.stringify(attempt.deal) === JSON.stringify(deal) &&
  checkoutOf(attempt).buyer.email === buyerEmail &&
  (attempt.expiresAt ?? 0) > now + holdAfter;

interface CheckoutTerms {
  readonly provider: PaymentProvider;
  readonly providerName: string;
  readonly amount: number;
  readonly deal: Deal | null;
  readonly number: number;
  readonly now: number;
  readonly keepsCard: boolean;
  readonly language: Language;
}

const newCheckout = Effect.fnUntraced(function* (
  payment: Payment,
  { provider, providerName, amount, deal, number, now, keepsCard, language }: CheckoutTerms,
) {
  const { currency, every, price, title } = payment;
  const expiresAt = now + pageStaysFor;
  const asked: Checkout = {
    id: yield* nameFor("checkout", payment.id, number),
    amount: { minor: amount, currency },
    lines: [{ title, amount: { minor: amount, currency } }],
    buyer: { email: payment.buyerEmail, name: payment.buyerName },
    returnUrl: new URL(`/pakshi/pay/${payment.secret}/back`, yield* siteAddress).href,
    expiresAt: new Date(expiresAt),
    language: language.tag,
    agreement:
      keepsCard && every
        ? {
            every,
            amount: { minor: price, currency },
            most: { minor: price, currency },
            description: `${title}, ${moneyText({ minor: price, currency }, language.tag)} ${everyWord(every, language)}`,
          }
        : null,
    reference: null,
  };
  return {
    id: asked.id,
    paymentId: payment.id,
    subscriptionId: payment.subscriptionId,
    kind: "checkout",
    number,
    provider: providerName,
    account: provider.account,
    amount,
    currency,
    asked: JSON.stringify(asked),
    terms: payment.terms,
    deal,
    state: "asked",
    theirs: null,
    reference: null,
    reason: null,
    expiresAt,
    lookAt: now + minute,
    looks: 0,
    createdAt: now,
    paidAt: null,
  } satisfies Attempt;
});

/** Asks the provider for its page. Asking again for the same attempt gives the same page. */
export const enter = Effect.fnUntraced(function* (provider: PaymentProvider, attempt: Attempt) {
  const opened = yield* provider.open(checkoutOf(attempt)).pipe(Effect.result);
  if (opened._tag === "Success") {
    const { sql } = yield* Books;
    // Only this attempt's own lines change, and a notice that was faster keeps what it wrote.
    yield* sql`UPDATE payments_attempts SET theirs = ${opened.success.reference},
      state = CASE state WHEN 'asked' THEN 'open' ELSE state END WHERE id = ${attempt.id}`;
    return { next: "provider", entrance: opened.success.entrance } as const;
  }
  if (opened.failure._tag === "ProviderRefused")
    return yield* refusedBy(provider, attempt, opened.failure.message);
  yield* Effect.logWarning("A provider didn't open its page", opened.failure);
  const outcome = yield* settle(attempt.id);
  return { next: outcome === "paid" || outcome === "processing" ? "wait" : "try_later" } as const;
});

const refusedBy = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  message: string,
) {
  const books = yield* Books;
  yield* books.batch([
    books.sql`UPDATE payments_attempts SET state = 'failed', reason = ${message}, look_at = NULL
      WHERE id = ${attempt.id} AND state IN ('asked', 'open')`,
    books.sql`UPDATE payments_subscriptions SET changing = NULL, version = version + 1
      WHERE changing = ${attempt.id}`,
    books.askStaff(
      `refused:${attempt.provider}`,
      { payment: attempt.paymentId, subscription: attempt.subscriptionId },
      `${provider.name} refused to open a payment page, so nobody can pay. ${message}`,
    ),
  ]);
  return { next: "try_later" } as const satisfies Confirmed;
});
