import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Subscription } from "../books/rows.ts";
import { doAt, renewJob } from "../jobs.ts";
import { hoursToCharge, stepOf } from "./calendar.ts";

/** When the clock has to look at a subscription again. `null` if it never does. */
const nextStepAt = Effect.fnUntraced(function* (one: Subscription) {
  if (one.state === "ended" || one.state === "replaced") return null;
  const hours = yield* hoursToCharge(one).pipe(
    // The clock looks again and tells staff what is missing.
    Effect.orElseSucceed(() => null),
  );
  return stepOf(one, hours)?.at ?? null;
});

/** Writes down that the provider has this card, so that Pakshi can tell it to forget it. */
export const keepCard = Effect.fnUntraced(function* ({
  method,
  provider,
  account,
}: Pick<Subscription, "method" | "provider" | "account">) {
  if (!method) return;
  const { sql } = yield* Books;
  yield* sql`INSERT INTO payments_cards (method, provider, account)
    VALUES (${JSON.stringify(method)}, ${provider}, ${account}) ON CONFLICT DO NOTHING`;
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
  if (changes.method) yield* keepCard(next);
  if (nextAt !== null) yield* doAt(renewJob, id, nextAt);
});

export const saveNewSubscription = Effect.fnUntraced(function* (one: Subscription) {
  const { subscriptions } = yield* Books;
  const nextAt = yield* nextStepAt(one);
  yield* subscriptions.insert({ ...one, nextAt });
  yield* keepCard(one);
  if (nextAt !== null) yield* doAt(renewJob, one.id, nextAt);
});
