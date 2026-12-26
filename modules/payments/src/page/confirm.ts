import type { Place } from "@repo/addresses";
import type { Reader } from "@repo/definition/texts";
import { transaction, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt, type Attempt, type Deal, type Payment } from "../books/rows.ts";
import { doAt, settleJob } from "../jobs.ts";
import { compareAfterRestore } from "../notices/compare.ts";
import type { Entrance, PaymentProvider } from "../provider/index.ts";
import { chargesAlone, providerNameFor, Providers } from "../providers.ts";
import { canBePaid } from "../rules/attempts.ts";
import { deliver } from "../settling/arrive.ts";
import { checkoutOf } from "../settling/asked.ts";
import { holdLonger } from "../settling/places.ts";
import { close, type Outcome, settle } from "../settling/settle.ts";
import { checkoutFor, pageStaysFor } from "./checkout.ts";
import { offerFor, textOf, type Offer } from "./offer.ts";

const minute = 60_000;
const holdAfter = 5 * minute;
/** An amount holds for as long as the page that shows it can reasonably be open. */
const offerHolds = 60 * minute;

/** Goods have their price for as long as they are kept for the buyer. */
export const isNoLongerKept = ({ goods, heldUntil }: Payment, now: number) =>
  goods !== null && (heldUntil ?? 0) <= now;

export interface Confirmation {
  readonly at: number;
  /** The offer that the buyer saw, from `textOf`. */
  readonly seen: string;
  /** Who pays. The page has checked that they may. */
  readonly accountId: string | null;
  /** The browser that finds the payment again, if nobody is signed in. */
  readonly guest: string | null;
  readonly email: string | null;
  readonly name: string | null;
  /** For the tax and the invoice. */
  readonly place: Place | null;
  /** What they answered about the plans beside this one. */
  readonly beside: "stop" | "keep" | null;
  readonly language: Reader;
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
export const confirm = Effect.fnUntraced(function* (
  { id, currency }: Payment,
  answer: Confirmation,
) {
  const name = yield* providerNameFor(currency);
  return yield* Effect.gen(function* () {
    yield* compareAfterRestore(name);
    const next = yield* transaction(agree(id, answer)).pipe(
      Effect.catchTag("Refusal", () => Effect.succeed({ next: "gone" } as const)),
    );
    if (!("attempt" in next)) return next;
    const { attempt, isOver } = next;
    const provider = yield* (yield* Providers).get(name);
    if (!isOver) return yield* enter(provider, attempt);
    // Nobody can start a second payment while the first one could still be paid.
    const isThere = attempt.provider === name && attempt.account === provider.account;
    const outcome =
      attempt.kind === "charge" || !isThere || attempt.state === "processing"
        ? yield* settle(attempt.id)
        : yield* close(attempt);
    return { next: nextAfter(outcome) } as const;
  }).pipe(
    Effect.catchTag("ProviderUnclear", (error) =>
      Effect.as(log.warning("Nobody can pay at the moment", error), {
        next: "try_later",
      } as const),
    ),
  );
});

const agree = Effect.fnUntraced(function* (
  id: string,
  { at, seen, accountId, guest, email, name, place, beside, language }: Confirmation,
) {
  const now = yield* Clock.currentTimeMillis;
  const found = yield* (yield* Books).payments.one(id);
  if (!found || found.state === "closed") return { next: "gone" } as const;
  if (found.state !== "open") return { next: "wait" } as const;
  const payment = {
    ...found,
    accountId: accountId ?? found.accountId,
    guest: accountId === null ? guest : found.guest,
    buyerEmail: email ?? found.buyerEmail,
    buyerName: name ?? found.buyerName,
    buyerPlace: place ?? found.buyerPlace,
  };
  if (at > now || at < now - offerHolds || isNoLongerKept(found, now))
    return { next: "look_again" } as const;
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
  return yield* prepare(payment, offer, deal, language);
});

/**
 * Writes down what the provider is asked for, or saves the sale at once if the provider has nothing to
 * do. It gives the attempt to enter, or an older one that `isOver` and has to be closed first.
 */
const prepare = Effect.fnUntraced(function* (
  payment: Payment,
  offer: Offer,
  deal: Deal | null,
  language: Reader,
) {
  const { sql, payments, subscriptions, attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const name = yield* providerNameFor(payment.currency);
  const provider = yield* (yield* Providers).get(name);
  const alone = chargesAlone(provider, { minorUnits: payment.price, currency: payment.currency });
  const amount = deal?.waits ? 0 : offer.due;
  const keepsCard = payment.every !== null && alone !== null;

  const who = {
    accountId: payment.accountId,
    guest: payment.guest,
    buyerEmail: payment.buyerEmail,
    buyerName: payment.buyerName,
    buyerPlace: payment.buyerPlace,
    language: language.tag,
  };

  const before = yield* attempts.find(sql`payment_id = ${payment.id}`);
  const older = before.find(canBePaid);
  if (older) {
    const isHere = older.provider === name && older.account === provider.account;
    const isOver = !isHere || !isTheSame(older, payment, deal, amount, now);
    // Two people can have the address, and whoever agreed last goes on to pay.
    if (!isOver) yield* payments.update(payment.id, who);
    return { attempt: older, isOver } as const;
  }

  const agreed = { ...payment, language: language.tag };
  if (amount === 0 && !(keepsCard && alone.savesForNothing))
    return yield* deliver(agreed, null, deal).pipe(
      Effect.andThen(payments.update(payment.id, who)),
      Effect.as({ next: "wait" } as const),
      Effect.catchTag("NotAsAgreed", () => Effect.succeed({ next: "look_again" } as const)),
    );

  const number = before.filter(({ kind }) => kind === "checkout").length;
  const id = yield* nameFor("checkout", payment.id, number);
  const { currency } = payment;
  const expiresAt = now + pageStaysFor;
  const asked = yield* checkoutFor(payment, {
    id,
    amount: { minorUnits: amount, currency },
    expiresAt,
    keepsCard,
    language: language.tag,
  });
  const attempt = newAttempt({
    id,
    paymentId: payment.id,
    subscriptionId: payment.subscriptionId,
    kind: "checkout",
    number,
    provider: name,
    account: provider.account,
    amount,
    currency,
    asked,
    terms: payment.terms,
    deal,
    expiresAt,
    lookAt: now + minute,
    createdAt: now,
  });
  yield* payments.update(payment.id, who);
  yield* holdLonger(agreed, expiresAt + holdAfter);
  yield* attempts.insert(attempt);
  yield* doAt(settleJob, id, attempt.lookAt);
  const changing = new Set((deal?.stops ?? []).flatMap((stop) => [stop.id, stop.renewsAs]));
  for (const one of changing) yield* subscriptions.update(one, { changing: id });
  return { attempt, isOver: false } as const;
});

/** What the buyer sees if a payment that they opened before can't go on. */
function nextAfter(outcome: Outcome) {
  if (outcome === "failed") return "look_again";
  return outcome === "unknown" ? "try_later" : "wait";
}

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
  Equal.equals(attempt.deal, deal) &&
  checkoutOf(attempt).buyer.email === buyerEmail &&
  (attempt.expiresAt ?? 0) > now + holdAfter;

/**
 * Asks the provider for its page, once. A company can refuse the second time, so somebody who comes
 * again gets the page that Pakshi knows, as long as they can still pay there.
 */
export const enter = Effect.fnUntraced(function* (provider: PaymentProvider, attempt: Attempt) {
  if (attempt.page) {
    const outcome = yield* settle(attempt.id);
    return outcome === "open"
      ? ({ next: "provider", entrance: attempt.page } as const)
      : ({ next: nextAfter(outcome) } as const);
  }
  const opened = yield* provider.open(checkoutOf(attempt)).pipe(Effect.result);
  if (opened._tag === "Success") {
    const { entrance, reference } = opened.success;
    yield* transaction(isOpened(attempt.id, reference, entrance));
    return { next: "provider", entrance } as const;
  }
  if (opened.failure._tag === "ProviderRefused")
    return yield* refusedBy(provider, attempt, opened.failure.message);
  yield* log.warning("A provider didn't open its page", opened.failure);
  const outcome = yield* settle(attempt.id);
  return { next: outcome === "paid" || outcome === "processing" ? "wait" : "try_later" } as const;
});

/** A notice can be faster than the answer, and what that changed stays. */
const isOpened = Effect.fnUntraced(function* (
  id: string,
  reference: string | null,
  entrance: Entrance,
) {
  const { attempts } = yield* Books;
  const latest = yield* attempts.one(id);
  yield* attempts.update(id, {
    theirs: reference,
    // Razorpay's form counts down from when it was made, so it is made again.
    page: entrance.kind === "script" ? null : entrance,
    ...(latest?.state === "asked" && { state: "open" }),
  });
});

const refusedBy = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  { id, provider: name, paymentId: payment, subscriptionId: subscription }: Attempt,
  message: string,
) {
  const { attempts, subscriptions, alertStaff } = yield* Books;
  const latest = yield* attempts.one(id);
  if (latest?.state === "asked" || latest?.state === "open")
    yield* attempts.update(id, { state: "failed", lookAt: null });
  yield* subscriptions.clearChanging(id);
  yield* alertStaff(
    `refused:${name}`,
    { payment, subscription },
    { _tag: "page_refused", provider: provider.name, said: message },
  );
  return { next: "try_later" } as const satisfies Confirmed;
}, transaction);
