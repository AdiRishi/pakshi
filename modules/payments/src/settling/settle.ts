import { day, hour, minute } from "@repo/definition/values";
import { log, transaction } from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { conflictsWithOrder } from "../books/order.ts";
import { dealOf, type Attempt, type Payment } from "../books/rows.ts";
import type { Alert } from "../books/story.ts";
import { doAt, settleJob } from "../jobs.ts";
import {
  type Amount,
  type Charge,
  type ChargeStanding,
  type PaymentProvider,
  ProviderUnclear,
  type Standing,
} from "../provider/index.ts";
import { Providers, readTakenBack, traceProvider } from "../providers.ts";
import { changeAccess } from "../renewing/access.ts";
import { periodWhileCharging, renewalOf } from "../renewing/calendar.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { matchAccess } from "../renewing/unsettled.ts";
import { isExpected, isWatched } from "../rules/attempts.ts";
import { goneIn } from "../rules/taken-back.ts";
import { siteTimeZone } from "../site.ts";
import { deliver, refundAtOnce, type Arrived } from "./arrive.ts";
import { chargeOf, checkoutOf } from "./asked.ts";
import { giveUp } from "./failed.ts";
import { holdLonger } from "./places.ts";
import { isSamePerson } from "./whose.ts";

/** Money can come days later, so it looks for as long as anything can still change. */
const looksAfter = [1, 5, 15, 60].map((minutes) => minutes * minute);
const lookAfter = (looks: number) => looksAfter[looks] ?? 4 * hour;
/** After this many looks without an answer, staff hear of it. */
const patience = 5;

/**
 * Asks how it stands. A charge that the provider never heard of is made now, under its name, if its
 * payment still waits for it.
 */
const look = Effect.fnUntraced(function* (provider: PaymentProvider, attempt: Attempt) {
  if (attempt.kind !== "charge") return yield* provider.look(checkoutOf(attempt));
  const charge = chargeOf(attempt);
  const known = yield* provider.lookCharge(charge);
  if (known) return known;
  if (attempt.state === "asked") {
    return (yield* mayCharge(attempt, charge))
      ? yield* provider.charge(charge)
      : ({ state: "failed", reason: { because: "not_needed", said: null } } as const);
  }
  return yield* new ProviderUnclear({
    message: `${provider.name} no longer finds this charge.`,
    keyRefused: false,
  });
});

/** A queued request can outlive its approval, or the buyer can cancel during the lookup. */
const mayCharge = Effect.fnUntraced(function* (attempt: Attempt, charge: Charge) {
  const { payments, subscriptions, attempts } = yield* Books;
  const payment = yield* payments.one(attempt.paymentId);
  if (!payment || !isExpected(payment, attempt) || !(yield* attempts.isStill(attempt)))
    return false;
  const plan = yield* subscriptions.one(attempt.subscriptionId);
  if (
    !plan ||
    plan.nextPayment !== payment.id ||
    plan.paused ||
    (plan.state !== "active" && plan.state !== "waiting")
  )
    return false;
  return (
    plan.provider === attempt.provider &&
    plan.account === attempt.account &&
    plan.method?.reference === charge.method.reference &&
    (yield* renewalOf(plan)).kind === "automatic"
  );
}, transaction);

type Answer = Exclude<Standing | ChargeStanding, { state: "open" }>;
type Billing = Pick<PaymentProvider, "renewals" | "schedules">;
/** What is known about an attempt after its provider was asked. */
type Heard =
  | Exclude<Answer, { state: "paid" }>
  | (Extract<Answer, { state: "paid" }> & { readonly billing: Billing })
  /** Nobody has paid yet, and the page is still there. */
  | { readonly state: "open" }
  | {
      readonly state: "unknown";
      readonly reason: ProviderUnclear | Extract<Alert, { _tag: "other_account" }>;
    }
  /** Money that isn't what was asked for. */
  | { readonly state: "wrong"; readonly has: Amount; readonly provider: string };

const unclear = (reason: ProviderUnclear): Heard => ({ state: "unknown", reason });

const nobodyPaid = {
  state: "failed",
  reason: { because: "nobody_paid", said: null },
} as const satisfies Heard;

/** The provider that has an attempt, or what is wrong with asking it. */
const providerOf = Effect.fnUntraced(function* (attempt: Attempt) {
  const { get } = yield* Providers;
  const provider = yield* Effect.result(get(attempt.provider));
  if (provider._tag === "Failure") return { heard: unclear(provider.failure) };
  const { account } = provider.success;
  if (account === attempt.account) return { provider: provider.success };
  const alert = { _tag: "other_account", account: attempt.account, current: account } as const;
  return { heard: { state: "unknown", reason: alert } as const satisfies Heard };
});

/** Asks how an attempt stands. This changes nothing here. */
const ask = Effect.fnUntraced(function* (attempt: Attempt) {
  const found = yield* providerOf(attempt);
  if ("heard" in found) return found.heard;
  const { provider } = found;
  const standing = yield* look(provider, attempt).pipe(Effect.result);
  if (standing._tag === "Failure") {
    if (standing.failure._tag === "ProviderUnclear") return unclear(standing.failure);
    return {
      state: "failed",
      reason: { because: "refused", said: standing.failure.message },
    } as const satisfies Heard;
  }
  if (standing.success !== null && standing.success.state !== "open")
    return yield* check(provider, attempt, standing.success);
  const { payments } = yield* Books;
  const payment = yield* payments.one(attempt.paymentId);
  const isOver = (attempt.expiresAt ?? Infinity) <= (yield* Clock.currentTimeMillis);
  if (payment?.state === "closed" || isOver) return yield* askToClose(provider, attempt);
  return { state: "open" } as const satisfies Heard;
});

/** Stops the page of a checkout. The buyer can be faster, and then that counts. */
const askToClose = Effect.fnUntraced(function* (provider: PaymentProvider, attempt: Attempt) {
  const standing = yield* provider.close(checkoutOf(attempt)).pipe(Effect.result);
  if (standing._tag === "Failure") return unclear(standing.failure);
  if (standing.success.state === "open")
    return unclear(
      new ProviderUnclear({
        message: `${provider.name} didn't close its page.`,
        keyRefused: false,
      }),
    );
  return yield* check(provider, attempt, standing.success);
});

/**
 * Money that isn't what was asked for delivers nothing. Staff give it back at the provider, and then
 * it is as if nobody had paid.
 */
const check = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  answer: Answer,
) {
  if (answer.state !== "paid") return answer;
  const { amount: has, reference } = answer;
  if (has.minorUnits === attempt.amount && has.currency === attempt.currency)
    return { ...answer, billing: provider };
  const taken = yield* readTakenBack(provider, reference, has.currency).pipe(Effect.result);
  if (taken._tag === "Failure") return unclear(taken.failure);
  return goneIn(taken.success) >= has.minorUnits
    ? nobodyPaid
    : ({ state: "wrong", has, provider: provider.name } as const satisfies Heard);
});

/** What a page wants to know: whether the money is there, on its way, or didn't come. */
export type Outcome = "paid" | "processing" | "open" | "failed" | "unknown";

/**
 * Looks at one attempt and does what follows from the answer. A notice, a buyer who comes back and
 * the clock all lead here, and it can run as often as it likes. `scheduled` is the clock, which then
 * looks again later.
 */
export const settle = Effect.fn("payments.settleAttempt")(function* (
  id: string,
  { scheduled = false }: { readonly scheduled?: boolean } = {},
) {
  const { attempts } = yield* Books;
  for (;;) {
    const attempt = yield* attempts.one(id);
    if (!attempt || !isWatched(attempt)) return attempt?.state === "paid" ? "paid" : "failed";
    yield* traceProvider(attempt.provider, attempt.account);
    const heard = yield* ask(attempt);
    const outcome = yield* writeDown(attempt, heard, scheduled);
    if (outcome) return outcome;
  }
});

/** Stops the page of a checkout, and does what follows from that. */
export const close = Effect.fnUntraced(function* (attempt: Attempt) {
  const found = yield* providerOf(attempt);
  const heard = "heard" in found ? found.heard : yield* askToClose(found.provider, attempt);
  return (yield* writeDown(attempt, heard, false)) ?? (yield* settle(attempt.id));
});

/** Names the alert for money that arrived and that nothing could be done with. */
const uncountedAlert = ({ id }: Pick<Attempt, "id">) => `uncounted:${id}`;
/** Names the alert for a provider that doesn't say what became of an attempt. */
const unclearAlert = ({ id }: Pick<Attempt, "id">) => `attempt:${id}`;

/**
 * Does what follows from an answer. Money that is there and breaks something here must not get lost, so
 * staff hear of it, and the clock tries again.
 */
const writeDown = (attempt: Attempt, heard: Heard, scheduled: boolean) => {
  const written = follow(attempt, heard, scheduled);
  if (heard.state !== "paid" || attempt.amount === 0) return written;
  return Effect.catchCauseIf(
    written,
    (cause) => !Cause.hasInterruptsOnly(cause),
    (cause) => notCounted(attempt, cause),
  );
};

const notCounted = Effect.fnUntraced(function* (attempt: Attempt, cause?: Cause.Cause<unknown>) {
  const { attempts, alertStaff, solved } = yield* Books;
  if (cause) yield* log.error("Money arrived and couldn't be counted", Cause.squash(cause));
  if (!(yield* attempts.isStill(attempt))) return null;
  yield* lookLater(attempt, { silentSince: null });
  yield* solved(unclearAlert(attempt));
  const amount = { minorUnits: attempt.amount, currency: attempt.currency };
  yield* alertStaff(
    uncountedAlert(attempt),
    { payment: attempt.paymentId, subscription: attempt.subscriptionId },
    { _tag: "uncounted", amount },
  );
  yield* matchAccess(attempt.paymentId);
  return "unknown";
}, transaction);

/**
 * `null` if something else changed the attempt while the provider answered. Then nobody knows which is
 * newer, so the provider has to be asked again.
 */
const follow = Effect.fnUntraced(function* (attempt: Attempt, heard: Heard, scheduled: boolean) {
  const { payments, attempts, alertStaff, alertOnce, solved } = yield* Books;
  if (!(yield* attempts.isStill(attempt))) return null;
  const about = { payment: attempt.paymentId, subscription: attempt.subscriptionId };
  const wrongMoney = `wrong:${attempt.id}`;
  if (heard.state === "unknown") {
    const silentSince = attempt.silentSince ?? (yield* Clock.currentTimeMillis);
    yield* lookLater(attempt, { silentSince });
    yield* matchAccess(attempt.paymentId);
    const { reason } = heard;
    if (reason._tag === "other_account") yield* alertStaff(unclearAlert(attempt), about, reason);
    else if (reason.keyRefused || attempt.looks + 1 >= patience)
      yield* alertStaff(unclearAlert(attempt), about, {
        _tag: "payment_unclear",
        said: reason.message,
      });
    return "unknown";
  }
  yield* solved(unclearAlert(attempt));
  if (heard.state === "wrong") {
    const asked = { minorUnits: attempt.amount, currency: attempt.currency };
    const { has, provider } = heard;
    yield* lookLater(attempt, { silentSince: null });
    yield* alertOnce(wrongMoney, about, { _tag: "wrong_amount", provider, has, asked });
    yield* matchAccess(attempt.paymentId);
    return "unknown";
  }
  if (heard.state === "open") {
    if (scheduled || attempt.silentSince !== null)
      yield* lookLater(attempt, { silentSince: null }, attempt.expiresAt ?? Infinity);
    yield* matchAccess(attempt.paymentId);
    return "open";
  }
  const payment = yield* payments.one(attempt.paymentId);
  if (heard.state === "paid") {
    if (
      payment &&
      attempt.amount > 0 &&
      isExpected(payment, attempt) &&
      (yield* conflictsWithOrder(payment, attempt.account, "settling"))
    )
      return yield* notCounted(attempt);
    const { reference, method } = heard;
    const arrived = { attempt, at: heard.at.getTime(), reference, method };
    yield* rememberCard(arrived);
    const accepted = yield* authorizedMethod(arrived, payment, heard.billing);
    yield* attempt.kind === "card" ? saveCard(accepted) : receive(accepted, payment);
    yield* solved(uncountedAlert(attempt));
    return "paid";
  }
  yield* solved(wrongMoney);
  const now = yield* Clock.currentTimeMillis;
  switch (heard.state) {
    case "processing":
      yield* lookLater(attempt, { state: "processing", silentSince: null });
      if (!payment || !isExpected(payment, attempt)) return "processing";
      if (attempt.state !== "processing") yield* onItsWay(payment);
      yield* transaction(holdLonger(payment, now + 14 * day)).pipe(
        // Somebody else has the place. If it isn't free when the money comes, the money goes back.
        Effect.catchTag("Refusal", () => Effect.void),
      );
      return "processing";
    case "abandoned": {
      const until = heard.lateUntil.getTime();
      if (until <= now) yield* giveUp(attempt, payment, nobodyPaid);
      else yield* lookLater(attempt, { state: "late", expiresAt: until, silentSince: null }, until);
      break;
    }
    case "failed":
      yield* giveUp(attempt, payment, { reason: heard.reason });
      break;
    case "needs_buyer":
      yield* giveUp(attempt, payment, {
        reason: { because: "needs_buyer", said: null },
        needsBuyer: true,
      });
      break;
    case "revoked":
      yield* giveUp(attempt, payment, { reason: heard.reason, revoked: true });
      break;
  }
  yield* matchAccess(attempt.paymentId);
  return "failed";
}, transaction);

/** Saves when to look at an attempt next, and what else changed about it. */
const lookLater = Effect.fnUntraced(function* (
  attempt: Attempt,
  changes: Partial<Attempt> = {},
  latest = Infinity,
) {
  const now = yield* Clock.currentTimeMillis;
  const lookAt = Math.min(now + lookAfter(attempt.looks), latest);
  const { attempts } = yield* Books;
  yield* attempts.update(attempt.id, { ...changes, looks: attempt.looks + 1, lookAt });
  yield* doAt(settleJob, attempt.id, lookAt);
});

/**
 * Writes down that the provider has a card, before anything decides what it is for. The provider is
 * told to forget each one that no plan uses.
 */
const rememberCard = Effect.fnUntraced(function* ({ attempt, method }: Arrived) {
  if (!method) return;
  const { sql } = yield* Books;
  yield* sql`INSERT INTO payments_cards (method, provider, account)
    VALUES (${JSON.stringify(method)}, ${attempt.provider}, ${attempt.account}) ON CONFLICT DO NOTHING`;
});

/** A new provider capability cannot retroactively authorize a method that required the buyer. */
const authorizedMethod = Effect.fnUntraced(function* (
  arrived: Arrived,
  payment: Payment | null,
  billing: Billing,
) {
  const { attempt, method } = arrived;
  if (!method || attempt.kind === "charge") return arrived;
  const { agreement } = checkoutOf(attempt);
  if (!agreement || billing.renewals.kind === "by_link") return { ...arrived, method: null };
  const terms = { amount: agreement.amount, every: agreement.every, method };
  if (
    payment?.subscriptionId === null &&
    payment.times === null &&
    !attempt.deal?.waits &&
    billing.schedules?.supports(terms)
  )
    return { ...arrived, scheduleZone: billing.schedules.timeZone ?? (yield* siteTimeZone) };
  if (billing.renewals.allowsCharge && !billing.renewals.allowsCharge(terms))
    return { ...arrived, method: null };
  return arrived;
});

/** Delivers what was paid, or gives the money back if that is no longer possible. */
export const receive = Effect.fnUntraced(function* (arrived: Arrived, payment: Payment | null) {
  const { attempt } = arrived;
  if (!payment) return yield* Effect.die(new Error(`Attempt ${attempt.id} pays nothing.`));
  yield* deliver(payment, arrived, dealOf(payment, attempt)).pipe(
    Effect.catchTags({
      NotAsAgreed: ({ because }) => refundAtOnce(payment, arrived, because),
      Refusal: (refusal) => {
        if (refusal.code === "full" || refusal.code === "duplicate")
          return refundAtOnce(payment, arrived, payment.goods === null ? "place_gone" : "sold_out");
        if (payment.goods !== null && refusal.code === "not_found")
          return refundAtOnce(payment, arrived, "cancelled");
        // The price of goods holds for as long as they are kept, and this money came later.
        if (payment.goods !== null && refusal.code === "condition")
          return refundAtOnce(payment, arrived, "terms_changed");
        return Effect.andThen(
          log.warning("Nothing can be delivered for a payment", refusal),
          refundAtOnce(payment, arrived, "undeliverable"),
        );
      },
    }),
  );
});

/** The buyer has paid, and the bank takes its time. Their place is kept, and nothing else renews. */
const onItsWay = Effect.fnUntraced(function* (payment: Payment) {
  const { payments, subscriptions, note } = yield* Books;
  if (payment.state === "paid" || payment.state === "closed") return;
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  // The clock asked for this charge, and that is written down already.
  if (payment.state !== "processing") {
    yield* payments.update(payment.id, { state: "processing" });
    yield* note(about, { _tag: "on_its_way" });
  }
  const one = yield* subscriptions.one(payment.subscriptionId);
  if (one?.state === "active")
    yield* changeAccess(one, periodWhileCharging(one, yield* Clock.currentTimeMillis));
});

/** The buyer gave another card for later. Nothing was charged. */
const saveCard = Effect.fnUntraced(function* ({ attempt, at, method }: Arrived) {
  const { subscriptions, attempts, note } = yield* Books;
  yield* attempts.update(attempt.id, {
    state: "paid",
    paidAt: at,
    lookAt: null,
    silentSince: null,
  });
  const one = yield* subscriptions.one(attempt.subscriptionId);
  if (!method || !one || one.state === "ended" || one.state === "replaced") return;
  const current = yield* attempts.one(one.approvedBy);
  if (current?.kind === "card" && current.number > attempt.number) return;
  const agreement = checkoutOf(attempt).agreement;
  if (
    one.scheduleZone !== null ||
    !one.renews ||
    one.replacedBy !== null ||
    !agreement ||
    agreement.amount.minorUnits !== one.price ||
    agreement.amount.currency !== one.currency ||
    agreement.every !== one.every ||
    !(yield* attempts.hasCurrentApproval(attempt.id)) ||
    (attempt.payer && !isSamePerson(attempt.payer, one))
  )
    return;
  const { provider, account } = attempt;
  yield* saveSubscription(one.id, {
    provider,
    account,
    method,
    approvedBy: attempt.id,
    needsBuyer: false,
  });
  yield* note({ subscription: one.id }, { _tag: "card_changed", card: method.label });
});
