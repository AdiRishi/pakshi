import { transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Subscription } from "../books/rows.ts";
import { announce } from "../receipts/announce.ts";
import { isFarAway, isPaidUp, withoutPause, withPause } from "../rules/renewals.ts";
import { siteTimeZone } from "../site.ts";
import { changeAccess } from "./access.ts";
import { noticeOf, periodOf } from "./calendar.ts";
import { saveSubscription } from "./saving.ts";
import { closeNextPayment } from "./stop.ts";

const save = Effect.fnUntraced(function* (one: Subscription, changes: Partial<Subscription>) {
  yield* saveSubscription(one.id, changes);
  yield* changeAccess(one, periodOf({ ...one, ...changes }));
});

/** Whether it is paid and simply goes on. Everything else needs an answer first. */
export const canPause = Effect.fnUntraced(function* (one: Subscription, now: number) {
  const { state, renews, replacedBy, pausedUntil, paused, owedSince, failedAt, paidUntil } = one;
  const next = yield* (yield* Books).payments.one(one.nextPayment);
  return (
    one.scheduleZone === null &&
    state === "active" &&
    renews &&
    replacedBy === null &&
    pausedUntil === null &&
    !paused &&
    owedSince === null &&
    failedAt === null &&
    paidUntil > now &&
    !isPaidUp(one) &&
    next?.state !== "processing"
  );
});

/** Opens nothing and charges nothing for a while. What is paid for is still there afterwards. */
export const pausePlan = Effect.fnUntraced(function* (id: string, until: number, staff: string) {
  const { subscriptions, note } = yield* Books;
  const one = yield* subscriptions.one(id);
  const now = yield* Clock.currentTimeMillis;
  if (!one || !(yield* canPause(one, now))) return false;
  yield* closeNextPayment(one);
  const paused = withPause(one, until, now);
  yield* save(one, {
    ...paused,
    nextPayment: null,
    reminders: 0,
    // They heard of the next charge for another day, or they may have forgotten it by then.
    warns: one.warns || isFarAway({ until: paused.paidUntil, now, notice: noticeOf(one) }),
  });
  const about = { subscription: id };
  yield* note(about, { _tag: "taking_a_break", staff, until, timeZone: yield* siteTimeZone });
  yield* announce({ _tag: "on_a_break" }, [id, now], about);
  return true;
}, transaction);

/** The pause is over: on its day, or because staff say so. */
export const goOn = Effect.fnUntraced(function* (one: Subscription, staff: string | null) {
  const { note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const { pausedUntil, paidFrom, paidUntil, countedFrom, periods } = withoutPause(one, {
    now,
    timeZone: yield* siteTimeZone,
  });
  // They may have heard of the next charge for a later day.
  const warns = one.warns || (one.pausedUntil ?? 0) > now;
  yield* save(one, { pausedUntil, paidFrom, paidUntil, countedFrom, periods, warns });
  yield* note({ subscription: one.id }, { _tag: "goes_on", staff });
});
