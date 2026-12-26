import { refusalOf } from "@repo/data";
import { log } from "@repo/module/runtime";
import type { Refusal, RuleBroken } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { dealOf, type Attempt, type Payment, type UnusableReason } from "../books/rows.ts";
import type { Alert } from "../books/story.ts";
import { Goods, soldBy } from "../goods.ts";
import { doAt, settleJob } from "../jobs.ts";
import {
  type ChargeStanding,
  type PaymentProvider,
  ProviderUnclear,
  type Standing,
} from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { changeAccess } from "../renewing/access.ts";
import { periodWhileCharging } from "../renewing/calendar.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { isExpected, isWatched } from "../rules/attempts.ts";
import { deliver, refundAtOnce, type Arrived } from "./arrive.ts";
import { chargeOf, checkoutOf } from "./asked.ts";
import { giveUp } from "./failed.ts";
import { holdLonger } from "./places.ts";

const minute = 60_000;
/** Money can come days later, so it looks for as long as anything can still change. */
const looksAfter = [1, 5, 15, 60].map((minutes) => minutes * minute);
const lookAfter = (looks: number) => looksAfter[looks] ?? 4 * 60 * minute;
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
    const payment = yield* (yield* Books).payments.one(attempt.paymentId);
    return payment && isExpected(payment, attempt)
      ? yield* provider.charge(charge)
      : ({ state: "failed", reason: { because: "not_needed", said: null } } as const);
  }
  return yield* new ProviderUnclear({
    message: `${provider.name} no longer finds this charge.`,
    keyRefused: false,
  });
});

/** What a page wants to know: whether the money is there, on its way, or didn't come. */
export type Outcome = "paid" | "processing" | "open" | "failed" | "unknown";

/**
 * Looks at one attempt and does what follows from the answer. A notice, a buyer who comes back and
 * the clock all lead here, and it can run as often as it likes. `scheduled` is the clock, which then
 * looks again later.
 */
export const settle = (id: string, { scheduled = false }: { readonly scheduled?: boolean } = {}) =>
  again(
    Effect.gen(function* () {
      const attempt = yield* (yield* Books).attempts.one(id);
      if (!attempt || !isWatched(attempt)) return attempt?.state === "paid" ? "paid" : "failed";
      const provider = yield* (yield* Providers).get(attempt.provider).pipe(Effect.result);
      if (provider._tag === "Failure") return yield* waitForAnswer(attempt, provider.failure);
      if (provider.success.account !== attempt.account)
        return yield* postpone(attempt, {
          _tag: "other_account",
          account: attempt.account,
          current: provider.success.account,
        });
      const standing = yield* look(provider.success, attempt).pipe(Effect.result);
      if (standing._tag === "Failure") {
        if (standing.failure._tag === "ProviderUnclear")
          return yield* waitForAnswer(attempt, standing.failure);
        return yield* record(attempt, {
          state: "failed",
          reason: { because: "refused", said: standing.failure.message },
        });
      }
      if (standing.success === null || standing.success.state === "open")
        return yield* waitForBuyer(provider.success, attempt, scheduled);
      return yield* accept(provider.success, attempt, standing.success);
    }),
  );

/** Saves when to look at an attempt next, and what else changed about it. */
const lookLater = Effect.fnUntraced(function* (
  attempt: Attempt,
  changes: Partial<Attempt> = {},
  latest = Infinity,
) {
  const { attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const lookAt = Math.min(now + lookAfter(attempt.looks), latest);
  return together(
    attempts.change(attempt, { ...changes, looks: attempt.looks + 1, lookAt }),
    yield* doAt(settleJob, attempt.id, lookAt),
  );
});

/** Nobody knows, so nothing changes, and staff hear of it if there is something to say. */
const postpone = Effect.fnUntraced(function* (attempt: Attempt, alert: Alert | null) {
  const { save, alertStaff } = yield* Books;
  const about = { payment: attempt.paymentId, subscription: attempt.subscriptionId };
  yield* save(
    together(
      yield* lookLater(attempt),
      alert && (yield* alertStaff(`attempt:${attempt.id}`, about, alert)),
    ),
  );
  return "unknown" as const;
});

/** A provider that doesn't answer may do so soon, so staff hear of it only if that goes on. */
const waitForAnswer = (
  attempt: Attempt,
  { message: said, keyRefused }: Pick<ProviderUnclear, "message" | "keyRefused">,
) =>
  postpone(
    attempt,
    keyRefused || attempt.looks + 1 >= patience ? { _tag: "payment_unclear", said } : null,
  );

const waitForBuyer = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  scheduled: boolean,
) {
  const { save, payments } = yield* Books;
  const payment = yield* payments.one(attempt.paymentId);
  const end = attempt.expiresAt ?? Infinity;
  if (payment?.state === "closed" || end <= (yield* Clock.currentTimeMillis))
    return yield* close(provider, attempt);
  if (scheduled) yield* save(yield* lookLater(attempt, {}, end));
  return "open" as const;
});

/** Stops the page of a checkout. The buyer can be faster, and then that counts. */
export const close = Effect.fnUntraced(function* (provider: PaymentProvider, attempt: Attempt) {
  const standing = yield* provider.close(checkoutOf(attempt)).pipe(Effect.result);
  if (standing._tag === "Failure") return yield* waitForAnswer(attempt, standing.failure);
  if (standing.success.state === "open")
    return yield* waitForAnswer(attempt, {
      message: `${provider.name} didn't close its page.`,
      keyRefused: false,
    });
  return yield* accept(provider, attempt, standing.success);
});

type Answer = Exclude<Standing | ChargeStanding, { state: "open" }>;

const wrongAlert = (id: string) => `wrong:${id}`;

/**
 * Money that isn't what was asked for delivers nothing. Staff give it back at the provider, and then
 * it is as if nobody had paid.
 */
const accept = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  answer: Answer,
) {
  const { id, amount: minorUnits, currency, paymentId: payment, subscriptionId } = attempt;
  if (answer.state !== "paid") return yield* record(attempt, answer);
  const has = answer.amount;
  if (has.minorUnits === minorUnits && has.currency === currency)
    return yield* record(attempt, answer);
  const taken = yield* provider.takenBack(answer.reference).pipe(Effect.result);
  if (taken._tag === "Failure") return yield* waitForAnswer(attempt, taken.failure);
  const back = taken.success.filter(({ decided }) => decided !== "won");
  if (back.reduce((sum, one) => sum + one.amount.minorUnits, 0) >= has.minorUnits)
    return yield* record(attempt, {
      state: "failed",
      reason: { because: "nobody_paid", said: null },
    });
  const { save, alertOnce } = yield* Books;
  yield* save(
    together(
      yield* lookLater(attempt),
      yield* alertOnce(
        wrongAlert(id),
        { payment, subscription: subscriptionId },
        { _tag: "wrong_amount", provider: provider.name, has, asked: { minorUnits, currency } },
      ),
    ),
  );
  return "unknown" as const;
});

const record = Effect.fnUntraced(function* (attempt: Attempt, answer: Answer) {
  const { save, payments, solved } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const payment = yield* payments.one(attempt.paymentId);
  const known = together(
    yield* solved(`attempt:${attempt.id}`),
    yield* solved(wrongAlert(attempt.id)),
  );
  switch (answer.state) {
    case "paid": {
      const { reference, method } = answer;
      const arrived = { attempt, at: answer.at.getTime(), reference, method };
      yield* attempt.kind === "card" ? saveCard(arrived) : receive(arrived, payment);
      return "paid" as const;
    }
    case "processing": {
      const written = together(
        yield* lookLater(attempt, { state: "processing" }),
        known,
        payment && attempt.state !== "processing" ? yield* onItsWay(payment) : null,
      );
      const held = payment ? yield* holdLonger(payment, now + 14 * 24 * 60 * minute) : [];
      yield* save(together(written, held)).pipe(
        // Somebody else has the place. If it isn't free when the money comes, the money goes back.
        Effect.catchIf(
          (error) => broken(error) && refusalOf(error) !== undefined,
          () => save(written),
        ),
      );
      return "processing" as const;
    }
    case "abandoned": {
      const until = answer.lateUntil.getTime();
      const change =
        until <= now
          ? yield* giveUp(attempt, payment, { reason: { because: "nobody_paid", said: null } })
          : yield* lookLater(attempt, { state: "late", expiresAt: until }, until);
      yield* save(together(known, change));
      return "failed" as const;
    }
    case "failed":
    case "needs_buyer":
    case "revoked": {
      const failure =
        answer.state === "needs_buyer"
          ? ({ reason: { because: "needs_buyer", said: null }, needsBuyer: true } as const)
          : answer.state === "revoked"
            ? ({ reason: answer.reason, revoked: true } as const)
            : { reason: answer.reason };
      yield* save(together(known, yield* giveUp(attempt, payment, failure)));
      return "failed" as const;
    }
  }
});

const broken = (error: { readonly _tag: string }): error is RuleBroken =>
  error._tag === "RuleBroken";

/** Delivers what was paid, or gives the money back if that is no longer possible. */
const receive = Effect.fnUntraced(function* (arrived: Arrived, payment: Payment | null) {
  const { attempt } = arrived;
  if (!payment) return yield* Effect.die(new Error(`Attempt ${attempt.id} pays nothing.`));
  const { save, solved } = yield* Books;
  const known = yield* solved(`attempt:${attempt.id}`);
  const refundAll = (because: UnusableReason) =>
    Effect.flatMap(refundAtOnce(payment, arrived, because), (all) => save(together(known, all)));
  yield* deliver(payment, arrived, dealOf(payment, attempt)).pipe(
    Effect.flatMap((all) => save(together(known, all))),
    Effect.catchTag("NotAsAgreed", ({ because }) => refundAll(because)),
    Effect.catchIf(
      (error) => !broken(error) || refusalOf(error) !== undefined,
      (error) => {
        if (error._tag === "SqlError") return Effect.fail(error);
        const refusal: Refusal | undefined = broken(error) ? refusalOf(error) : error;
        if (refusal?.code === "full" || refusal?.code === "duplicate")
          return refundAll(payment.goods === null ? "place_gone" : "sold_out");
        // The price of goods holds for as long as they are kept, and this money came later.
        if (payment.goods !== null && refusal?.code === "condition")
          return refundAll("terms_changed");
        return Effect.andThen(
          log.warning("Nothing can be delivered for a payment", refusal),
          refundAll("undeliverable"),
        );
      },
    ),
  );
});

/** The buyer has paid, and the bank takes its time. Their place is kept, and nothing else renews. */
const onItsWay = Effect.fnUntraced(function* (payment: Payment) {
  const { payments, subscriptions, note } = yield* Books;
  if (payment.state === "paid" || payment.state === "closed") return null;
  const one = yield* subscriptions.one(payment.subscriptionId);
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  const sold = soldBy(payment);
  return together(
    // The clock asked for this charge, and that is written down already.
    payment.state !== "processing" && [
      payments.change(payment, { state: "processing" }),
      sold && (yield* (yield* Goods).expect(sold)),
      yield* note(about, { _tag: "on_its_way" }),
    ],
    one?.state === "active" &&
      (yield* changeAccess(one, periodWhileCharging(one, yield* Clock.currentTimeMillis))),
  );
});

/** The buyer gave another card for later. Nothing was charged. */
const saveCard = Effect.fnUntraced(function* ({ attempt, at, method }: Arrived) {
  const { save, subscriptions, attempts, note } = yield* Books;
  const one = yield* subscriptions.one(attempt.subscriptionId);
  const isOver = !one || one.state === "ended" || one.state === "replaced";
  yield* save(
    together(
      attempts.change(attempt, { state: "paid", paidAt: at, lookAt: null }),
      !isOver &&
        method && [
          yield* saveSubscription(one, {
            provider: attempt.provider,
            account: attempt.account,
            method,
            needsBuyer: false,
          }),
          yield* note({ subscription: one.id }, { _tag: "card_changed", card: method.label }),
        ],
    ),
  );
});
