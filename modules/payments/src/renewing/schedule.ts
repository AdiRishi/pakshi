import { day, hour } from "@repo/definition/values";
import { transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt, type Subscription } from "../books/rows.ts";
import { doAt, scheduleJob } from "../jobs.ts";
import {
  ProviderUnclear,
  type ScheduledPayment,
  type ScheduleStanding,
} from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
import { graceDays } from "../rules/renewals.ts";
import { receive } from "../settling/settle.ts";
import { awaitingCancellation, mustStopSchedule } from "./calendar.ts";
import { nextPaymentOf } from "./next-payment.ts";
import { stopRenewing } from "./stop.ts";

const unresolved = (message: string) => new ProviderUnclear({ message, keyRefused: false });

const observe = Effect.fn("payments.observeSchedule")(function* (one: Subscription) {
  const { id, method, scheduleZone, scheduleReference: reference, provider, paidUntil } = one;
  if (!provider || !method || !scheduleZone)
    return yield* Effect.die(new Error("Missing schedule details"));
  const { account, schedules } = yield* (yield* Providers).get(provider);
  if (!schedules || account !== one.account)
    return yield* unresolved("Restore the original billing account to reconcile this schedule.");

  const query = { id, reference, method, due: new Date(paidUntil) };
  const current = yield* schedules.read(query);
  const now = yield* Clock.currentTimeMillis;
  if (!current) {
    if (reference !== null) return yield* unresolved("The provider cannot find the schedule.");
    if (mustStopSchedule(one)) return null;
    const { attempts, subscriptions } = yield* Books;
    const amount = { minorUnits: one.price, currency: one.currency };
    const terms = { amount, method, every: one.every };
    if (
      !one.approvedBy ||
      !(yield* attempts.hasCurrentApproval(one.approvedBy)) ||
      !schedules.supports(terms) ||
      now >= paidUntil
    )
      return null;
    if (yield* awaitingCancellation(id))
      return yield* unresolved("Waiting for the previous schedule to stop.");
    if ((yield* subscriptions.one(id))?.version !== one.version) return null;
    const enrolled = yield* schedules.start({
      ...terms,
      id,
      description: one.title,
      firstDue: query.due,
      timeZone: scheduleZone,
    });
    return { reference: enrolled, state: "active", payment: null } as const;
  }
  if (reference !== null && current.reference !== reference)
    return yield* unresolved("The provider returned a different schedule.");

  const expired = now >= paidUntil + graceDays * day && current.payment?.state !== "paid";
  if (current.state === "stopped" || (!expired && !mustStopSchedule(one))) return current;
  yield* schedules.stop(current.reference);
  const confirmed = yield* schedules.read({ ...query, reference: current.reference });
  if (!confirmed || confirmed.reference !== current.reference || confirmed.state !== "stopped")
    return yield* unresolved("The provider has not confirmed cancellation.");
  return confirmed;
});

const credit = Effect.fnUntraced(function* (
  one: Subscription,
  reference: string,
  paid: Extract<ScheduledPayment, { state: "paid" }>,
) {
  const { sql, subscriptions, attempts, payments } = yield* Books;
  const { provider, account } = one;
  const { payment, isNew } = yield* nextPaymentOf(one);
  const { deal } = payment;
  if (!provider || !account || !deal)
    return yield* Effect.die(new Error("Missing renewal details"));
  // Some providers record invoice boundaries in whole seconds.
  const second = (ms: number) => Math.floor(ms / 1000);
  if (
    second(paid.starts.getTime()) !== second(deal.starts) ||
    second(paid.until.getTime()) !== second(deal.until) ||
    paid.amount.minorUnits !== payment.amount ||
    paid.amount.currency !== payment.currency
  )
    return yield* unresolved("The invoice does not match the agreed amount or service period.");
  const [other] = yield* attempts.find(sql`provider = ${provider} AND account = ${account}
      AND reference = ${paid.reference} AND state = 'paid'`);
  if (other) return yield* unresolved("This payment already belongs to another period.");
  const attempt = newAttempt({
    id: yield* nameFor("scheduled", payment.id),
    paymentId: payment.id,
    subscriptionId: one.id,
    kind: "scheduled",
    number: 0,
    provider,
    account,
    amount: payment.amount,
    currency: payment.currency,
    asked: null,
    terms: payment.terms,
    deal,
    theirs: reference,
    lookAt: null,
    state: "paid",
    createdAt: yield* Clock.currentTimeMillis,
    paidAt: paid.at.getTime(),
    reference: paid.reference,
  });
  if (isNew) yield* payments.insert(payment);
  yield* attempts.insert(attempt);
  if (!mustStopSchedule(one)) yield* subscriptions.update(one.id, { nextPayment: payment.id });
  yield* receive(
    { attempt, at: paid.at.getTime(), reference: paid.reference, method: null },
    payment,
  );
});

const checkAgain = Effect.fnUntraced(function* (id: string, at: number) {
  yield* (yield* Books).subscriptions.update(id, { scheduleCheck: at });
  yield* doAt(scheduleJob, id, at);
});

const applyObservation = Effect.fnUntraced(function* (
  one: Subscription,
  found: ScheduleStanding | null,
) {
  const { subscriptions, solved } = yield* Books;
  const { id } = one;
  const now = yield* Clock.currentTimeMillis;
  const current = yield* subscriptions.one(id);
  if (current?.version !== one.version) {
    if (current && (current.scheduleCheck !== null || found?.state === "active"))
      yield* checkAgain(id, now);
    return;
  }
  yield* solved(`schedule:${id}`);
  if (found && found.reference !== one.scheduleReference)
    yield* subscriptions.update(id, { scheduleReference: found.reference });
  const invoice = found?.payment;
  if (found && invoice?.state === "paid") {
    yield* credit(one, found.reference, invoice);
    if (!mustStopSchedule(one)) return yield* checkAgain(id, now);
  }
  if (invoice?.state === "retrying" && one.failedAt === null)
    yield* subscriptions.update(id, { failedAt: now });
  if (!found || (found.state === "stopped" && invoice?.state !== "processing")) {
    yield* subscriptions.update(id, { scheduleCheck: null });
    if (one.state === "active" && one.replacedBy === null) {
      if (one.renews) yield* stopRenewing(one);
      yield* announce("cancelled", [id, "provider"], { subscription: id });
    }
    return;
  }
  const next = now < one.paidUntil ? Math.min(now + day, one.paidUntil) : now + hour;
  yield* checkAgain(id, next);
}, transaction);

/** Enrollment and cancellation can both lose replies. Re-read the same series before every write. */
export const reconcileSchedule = Effect.fn("payments.reconcileSchedule")(function* (id: string) {
  const { subscriptions, alertStaff } = yield* Books;
  const one = yield* subscriptions.one(id);
  if (!one || one.scheduleCheck === null) return;
  yield* observe(one).pipe(
    Effect.flatMap((found) => applyObservation(one, found)),
    Effect.catchTag("ProviderRefused", (error) =>
      transaction(
        Effect.gen(function* () {
          yield* applyObservation(one, null);
          yield* alertStaff(
            `schedule:${id}`,
            { subscription: id },
            { _tag: "payment_unclear", said: error.message },
          );
        }),
      ),
    ),
    Effect.catchTag("ProviderUnclear", (error) =>
      transaction(
        Effect.gen(function* () {
          if ((yield* subscriptions.one(id))?.version !== one.version) return;
          yield* alertStaff(
            `schedule:${id}`,
            { subscription: id },
            { _tag: "payment_unclear", said: error.message },
          );
          yield* checkAgain(id, (yield* Clock.currentTimeMillis) + hour);
        }),
      ),
    ),
  );
});
