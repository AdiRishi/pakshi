import * as Effect from "effect/Effect";

import type { Books } from "../books/books.ts";
import type { Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { hoursToCharge, stepOf } from "./calendar.ts";

/** Works out when the clock has to look at a subscription again, and saves it with the job. */
export const withNextStep = Effect.fnUntraced(function* (one: Subscription) {
  if (one.state === "ended" || one.state === "replaced")
    return { row: { ...one, nextAt: null }, job: [] };
  const hours = yield* hoursToCharge(one).pipe(
    // The clock looks again and tells staff what is missing.
    Effect.orElseSucceed(() => null),
  );
  const { at } = stepOf(one, hours);
  return { row: { ...one, nextAt: at }, job: [yield* actAt("subscription", one.id, at)] };
});

/** Writes down that the provider has this card, so that Pakshi can tell it to forget it. */
export const keepCard = (sql: Books["sql"], { method, provider, account }: Subscription) =>
  method
    ? [
        sql<object>`INSERT INTO payments_cards (method, provider, account)
          VALUES (${JSON.stringify(method)}, ${provider}, ${account}) ON CONFLICT DO NOTHING`,
      ]
    : [];

/** Saves the changed parts of a subscription, and when to look at it next. */
export const saveSubscription = Effect.fnUntraced(function* (
  { sql, update }: Books,
  one: Subscription,
  changes: Partial<Subscription>,
) {
  const { row, job } = yield* withNextStep({ ...one, ...changes });
  return [
    update("payments_subscriptions", one.id, { ...changes, nextAt: row.nextAt }),
    ...(changes.method ? keepCard(sql, row) : []),
    ...job,
  ];
});

/** Why somebody has access, as the access module names it. */
export const reasonFor = (accountId: string, id: string) =>
  ({ accountId, kind: "subscription", id }) as const;
