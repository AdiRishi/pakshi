import { day, hour } from "@repo/definition/time";
import { transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt, type Subscription } from "../books/rows.ts";
import { doAt, scheduleJob } from "../jobs.ts";
import {
  type ProviderSchedules,
  ProviderUnclear,
  type ScheduledPayment,
  type ScheduleQuery,
  type ScheduleStanding,
} from "../provider/index.ts";
import { Providers, providerTitle } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
import { samePeriod } from "../rules/periods.ts";
import { receive } from "../settling/settle.ts";
import {
  awaitingCancellation,
  endsUnpaid,
  mustStopSchedule,
  periodWhileUnsettled,
} from "./calendar.ts";
import { nextPaymentOf } from "./next-payment.ts";
import { endNow } from "./over.ts";
import { saveSubscription } from "./saving.ts";
import { stopRenewing } from "./stop.ts";
import { matchPlan } from "./unsettled.ts";

const unresolved = (message: string) => new ProviderUnclear({ message, keyRefused: false });

const stopAndConfirm = Effect.fnUntraced(function* (
  schedules: ProviderSchedules,
  query: ScheduleQuery & { readonly reference: string },
) {
  const stop = yield* Effect.result(schedules.stop(query.reference));
  // The provider may have stopped the series even if its reply was lost.
  const confirmed = yield* schedules.read(query);
  if (!confirmed || confirmed.reference !== query.reference || confirmed.state !== "stopped")
    return yield* stop._tag === "Failure"
      ? stop.failure
      : unresolved("The provider has not confirmed cancellation.");
  if (confirmed.payment?.state === "retrying")
    return yield* unresolved("The provider has not closed the unpaid invoice.");
  return confirmed;
});

const observe = Effect.fn("payments.observeSchedule")(function* (one: Subscription) {
  const { id, method, scheduleZone, scheduleReference: reference, provider, paidUntil } = one;
  if (!provider || !method || !scheduleZone)
    return yield* Effect.die(new Error("Missing schedule details"));
  const { account, schedules } = yield* (yield* Providers).get(provider);
  if (!schedules || account !== one.account)
    return yield* unresolved("Restore the original billing account to reconcile this schedule.");

  const query = { id, method, due: new Date(paidUntil) };
  const stopping = mustStopSchedule(one);
  // An unreadable invoice must not block cancellation of a known series.
  if (stopping && reference !== null)
    return yield* stopAndConfirm(schedules, { ...query, reference });
  const current = yield* schedules.read({ ...query, reference });
  const now = yield* Clock.currentTimeMillis;
  if (!current) {
    if (reference !== null) return yield* unresolved("The provider cannot find the schedule.");
    if (stopping) return null;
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

  const expired = now >= endsUnpaid(one) && current.payment?.state !== "paid";
  if (!expired && !stopping) return current;
  // A stopped series can still have a payable invoice after a lost reply or a failed debit.
  if (current.state === "stopped" && current.payment?.state !== "retrying") return current;
  const isUnpaid = !stopping && current.payment?.state === "retrying";
  return yield* stopAndConfirm(schedules, { ...query, reference: current.reference }).pipe(
    // It isn't paid, also if nobody confirms that the retries are over.
    Effect.tapErrorTag("ProviderUnclear", () =>
      isUnpaid && one.failedAt === null
        ? Effect.flatMap(Books, ({ subscriptions }) => subscriptions.update(id, { failedAt: now }))
        : Effect.void,
    ),
  );
});

const reconcileInvoice = Effect.fnUntraced(function* (
  one: Subscription,
  schedule: ScheduleStanding,
  paid: Extract<ScheduledPayment, { state: "paid" }>,
) {
  const { sql, subscriptions, attempts, payments, alertOnce, solved } = yield* Books;
  const { provider, account } = one;
  const { payment, isNew } = yield* nextPaymentOf(one);
  const { deal } = payment;
  if (!provider || !account || !deal)
    return yield* Effect.die(new Error("Missing renewal details"));
  const [other] = yield* sql`SELECT 1 FROM payments_receipts
    WHERE provider = ${provider} AND account = ${account} AND reference = ${paid.reference}
      AND (attempt_id IS NOT NULL OR scheduled_payment IS NOT ${payment.id})
    UNION ALL SELECT 1 FROM payments_attempts WHERE provider = ${provider} AND account = ${account}
      AND reference = ${paid.reference} AND state = 'paid'`;
  if (other) return yield* unresolved("This payment already belongs to another period.");
  const about = `invoice:${payment.id}:${paid.reference}`;
  const expected = {
    amount: { minorUnits: payment.amount, currency: payment.currency },
    from: deal.starts,
    until: deal.until,
  };
  const collected = {
    amount: paid.amount,
    from: paid.starts.getTime(),
    until: paid.until.getTime(),
  };
  if (
    !samePeriod(expected, collected) ||
    paid.amount.minorUnits !== payment.amount ||
    paid.amount.currency !== payment.currency
  ) {
    yield* attempts.recordReceipt(
      { provider, account, kind: "scheduled", id: null, paymentId: payment.id },
      paid,
    );
    yield* alertOnce(
      about,
      { subscription: one.id },
      {
        _tag: "schedule_mismatch",
        provider: yield* providerTitle(provider),
        schedule: schedule.reference,
        billing: schedule.state,
        invoice: paid.invoice ?? null,
        reference: paid.reference,
        paidAt: paid.at.getTime(),
        expected,
        collected,
        accessUntil:
          one.opens && one.accountId
            ? (periodWhileUnsettled(one).closesAt?.getTime() ?? null)
            : null,
      },
    );
    return "mismatch" as const;
  }
  yield* solved(about);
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
    theirs: schedule.reference,
    lookAt: null,
    state: "paid",
    createdAt: yield* Clock.currentTimeMillis,
    paidAt: paid.at.getTime(),
    reference: paid.reference,
  });
  if (isNew) yield* payments.insert(payment);
  yield* attempts.insert(attempt);
  yield* attempts.recordReceipt(attempt, paid);
  if (!mustStopSchedule(one))
    yield* subscriptions.update(one.id, { nextPayment: payment.id, scheduleUnsettled: false });
  yield* receive(
    { attempt, at: paid.at.getTime(), reference: paid.reference, method: null },
    payment,
  );
  return "matched" as const;
});

const checkAgain = Effect.fnUntraced(function* (id: string, at: number) {
  yield* (yield* Books).subscriptions.update(id, { scheduleCheck: at });
  yield* doAt(scheduleJob, id, at);
});

const finishSchedule = Effect.fnUntraced(function* (one: Subscription, expired: boolean) {
  const { id } = one;
  // The last renewal's status still determines when account access closed.
  yield* (yield* Books).subscriptions.update(id, { scheduleCheck: null });
  if (one.state !== "active" || one.replacedBy !== null) return;
  if (expired) return yield* endNow(one, "payment_failed");
  if (one.renews) yield* stopRenewing(one);
  yield* announce({ _tag: "cancelled" }, [id, "provider"], { subscription: id });
});

const applyObservation = Effect.fnUntraced(function* (
  one: Subscription,
  found: ScheduleStanding | null,
  refusal?: string,
) {
  const { subscriptions, solved, alertStaff, note } = yield* Books;
  const { id } = one;
  const now = yield* Clock.currentTimeMillis;
  const current = yield* subscriptions.one(id);
  if (current?.version !== one.version) {
    if (current && (current.scheduleCheck !== null || found?.state === "active"))
      yield* checkAgain(id, now);
    return;
  }
  const invoice = found?.payment;
  const stopping = mustStopSchedule(one);
  if (refusal !== undefined)
    yield* alertStaff(
      `schedule:${id}`,
      { subscription: id },
      { _tag: "schedule_refused", said: refusal },
    );
  // The bank has yet to answer, so nobody knows more than before.
  else if (stopping || invoice?.state !== "processing") yield* solved(`schedule:${id}`);
  if (found && found.reference !== one.scheduleReference)
    yield* saveSubscription(id, { scheduleReference: found.reference });
  if (found && invoice?.state === "paid") {
    const result = yield* reconcileInvoice(one, found, invoice);
    if (result === "matched" && !stopping) return yield* checkAgain(id, now);
    if (found.state === "stopped") return yield* finishSchedule(one, false);
    yield* subscriptions.update(id, { scheduleUnsettled: true, failedAt: null });
    yield* matchPlan(id);
    return yield* checkAgain(id, now + hour);
  }
  const deadline = endsUnpaid(one);
  if (!stopping && now < deadline && one.scheduleUnsettled && invoice?.state !== "processing")
    yield* subscriptions.update(id, { scheduleUnsettled: false });
  if (invoice?.state === "retrying" && one.failedAt === null && !stopping) {
    const about = { subscription: id };
    yield* subscriptions.update(id, { failedAt: now });
    yield* note(about, { _tag: "not_paid", reason: { because: "declined", said: null } });
    const failed = { _tag: "payment_failed", first: true, due: one.paidUntil } as const;
    yield* announce(failed, [id, one.paidUntil], about);
  }
  yield* matchPlan(id);
  const unpaid = one.failedAt !== null || invoice?.state === "retrying";
  if (!stopping && unpaid && now < deadline)
    return yield* checkAgain(id, Math.min(now + hour, deadline));

  if (!found || (found.state === "stopped" && invoice?.state !== "processing"))
    return yield* finishSchedule(one, !stopping && now >= deadline);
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
    Effect.catchTag("ProviderRefused", (error) => applyObservation(one, null, error.message)),
    Effect.catchTag("ProviderUnclear", (error) =>
      transaction(
        Effect.gen(function* () {
          const current = yield* subscriptions.one(id);
          if (!current) return;
          if (current.version !== one.version) {
            // Cancellation can observe no series before the provider accepts an in-flight enrollment.
            if (one.scheduleReference === null || current.scheduleCheck !== null)
              yield* checkAgain(id, yield* Clock.currentTimeMillis);
            return;
          }
          yield* alertStaff(
            `schedule:${id}`,
            { subscription: id },
            { _tag: "schedule_unclear", said: error.message },
          );
          if (!mustStopSchedule(one)) {
            yield* subscriptions.update(id, { scheduleUnsettled: true });
            yield* matchPlan(id);
          }
          yield* checkAgain(id, (yield* Clock.currentTimeMillis) + hour);
        }),
      ),
    ),
  );
});
