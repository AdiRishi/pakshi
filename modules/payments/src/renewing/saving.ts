import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Subscription } from "../books/rows.ts";
import { doAt, renewJob, scheduleJob } from "../jobs.ts";
import { knownRenewal, mustStopSchedule, stepOf } from "./calendar.ts";

/** When the clock has to look at a subscription again. `null` if it never does. */
const nextStepAt = Effect.fnUntraced(function* (one: Subscription) {
  if (one.state === "ended" || one.state === "replaced") return null;
  return stepOf(one, yield* knownRenewal(one))?.at ?? null;
});

/** Changes a subscription as it is now, and saves when to look at it next. */
export const saveSubscription = Effect.fnUntraced(function* (
  id: string,
  changes: Partial<Subscription>,
) {
  const { subscriptions } = yield* Books;
  const known = yield* subscriptions.one(id);
  if (!known) return yield* Effect.die(new Error(`There is no subscription ${id}.`));
  const next = { ...known, ...changes };
  const nextAt = yield* nextStepAt(next);
  yield* subscriptions.update(id, { ...changes, nextAt });
  if (nextAt !== null) yield* doAt(renewJob, id, nextAt);
  if (next.scheduleCheck !== null && mustStopSchedule(next)) yield* doAt(scheduleJob, id);
});

export const saveNewSubscription = Effect.fnUntraced(function* (one: Subscription) {
  const { subscriptions } = yield* Books;
  const nextAt = yield* nextStepAt(one);
  yield* subscriptions.insert({ ...one, nextAt });
  if (nextAt !== null) yield* doAt(renewJob, one.id, nextAt);
  if (one.scheduleCheck !== null) yield* doAt(scheduleJob, one.id);
});
