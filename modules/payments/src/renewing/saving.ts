import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Subscription } from "../books/rows.ts";
import { doAt, renewJob } from "../jobs.ts";
import { hoursToCharge, stepOf } from "./calendar.ts";

/** Works out when the clock has to look at a subscription again, and saves it with the job. */
const withNextStep = Effect.fnUntraced(function* (one: Subscription) {
  if (one.state === "ended" || one.state === "replaced")
    return { row: { ...one, nextAt: null }, job: null };
  const hours = yield* hoursToCharge(one).pipe(
    // The clock looks again and tells staff what is missing.
    Effect.orElseSucceed(() => null),
  );
  const step = stepOf(one, hours);
  if (!step) return { row: { ...one, nextAt: null }, job: null };
  return { row: { ...one, nextAt: step.at }, job: yield* doAt(renewJob, one.id, step.at) };
});

/** Writes down that the provider has this card, so that Pakshi can tell it to forget it. */
const keepCard = Effect.fnUntraced(function* ({ method, provider, account }: Subscription) {
  const { sql } = yield* Books;
  return (
    method &&
    sql`INSERT INTO payments_cards (method, provider, account)
      VALUES (${JSON.stringify(method)}, ${provider}, ${account}) ON CONFLICT DO NOTHING`
  );
});

/** Changes a subscription that is still as it was read, and saves when to look at it next. */
export const saveSubscription = Effect.fnUntraced(function* (
  one: Subscription,
  changes: Partial<Subscription>,
) {
  const { subscriptions } = yield* Books;
  const { row, job } = yield* withNextStep({ ...one, ...changes });
  return together(
    subscriptions.change(one, { ...changes, nextAt: row.nextAt }),
    changes.method ? yield* keepCard(row) : null,
    job,
  );
});

export const saveNewSubscription = Effect.fnUntraced(function* (one: Subscription) {
  const { subscriptions } = yield* Books;
  const { row, job } = yield* withNextStep(one);
  return together(subscriptions.insert(row), yield* keepCard(row), job);
});
