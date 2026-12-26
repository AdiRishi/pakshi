import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Subscription } from "../books/rows.ts";
import { changeAccess } from "../renewing/access.ts";
import { periodOf } from "../renewing/calendar.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { closeUnpaid } from "../renewing/stop.ts";

/** What names the alert for money that a bank or a dashboard took back. */
export const takenAlert = (id: string) => `taken:${id}`;

/** The plans that this payment pays for, also with credit that it gave to a later one. */
const plansOf = Effect.fnUntraced(function* (payment: string) {
  const { sql, subscriptions } = yield* Books;
  return yield* subscriptions.find(sql`state IN ('active', 'waiting') AND id IN (
    SELECT subscription_id FROM payments WHERE id = ${payment}
      OR id IN (SELECT payment_id FROM payments_holdings WHERE source = ${payment}))`);
});

/** Changes a plan that begins to wait or goes on, and how long its access lasts. */
const saveWithAccess = Effect.fnUntraced(function* (
  one: Subscription,
  changes: Partial<Subscription>,
) {
  return together(
    yield* saveSubscription(one, changes),
    // The access of one that another plan replaces ends with it in any case.
    one.state === "active" &&
      one.replacedBy === null &&
      (yield* changeAccess(one, periodOf({ ...one, ...changes }))),
  );
});

/** These plans wait until staff have decided: they go on, and nobody is charged or asked to pay. */
export const pausePlans = Effect.fnUntraced(function* (payment: string) {
  const { note } = yield* Books;
  const plans = (yield* plansOf(payment)).filter(({ paused }) => !paused);
  const change = together(
    yield* Effect.forEach(plans, (one) => saveWithAccess(one, { paused: true })),
    yield* Effect.forEach(plans, (one) => note({ subscription: one.id }, { _tag: "paused" })),
  );
  return { change, pauses: plans.some(({ renews, replacedBy }) => renews && replacedBy === null) };
});

/** The time that passed while a plan waited is free, and the next period begins now. */
const resume = Effect.fnUntraced(function* (one: Subscription) {
  const now = yield* Clock.currentTimeMillis;
  const isLate = one.renews && one.replacedBy === null && one.paidUntil < now;
  const { closed, isOnItsWay } = yield* closeUnpaid(one, true);
  if (one.state !== "active" || !isLate || isOnItsWay)
    return yield* saveWithAccess(one, { paused: false });
  return together(
    yield* saveWithAccess(one, {
      paused: false,
      countedFrom: now,
      periods: 0,
      paidUntil: now,
      nextPayment: null,
      failedAt: null,
      failures: 0,
      reminders: 0,
    }),
    closed,
  );
});

/**
 * Solves what staff had to decide about the money of a payment, or `only` one of these alerts. Its
 * plans go on, unless they wait for something else too. Those that end in the same batch are in
 * `ends`. `null` if there was nothing to decide.
 */
export const takenIsDecided = Effect.fnUntraced(function* (
  payment: string,
  { only, ends = [] }: { readonly only?: string; readonly ends?: readonly string[] } = {},
) {
  const { sql, solved, wantsDecision } = yield* Books;
  const open = yield* sql<{ about: string }>`SELECT about FROM payments_attention
    WHERE payment_id = ${payment} AND solved_at IS NULL AND ${wantsDecision}
      ${only === undefined ? sql`` : sql`AND about = ${only}`}`;
  if (!open.length) return null;
  const abouts = open.map(({ about }) => about);
  const waiting = yield* sql<{ id: string }>`SELECT p.subscription_id AS id
    FROM payments_attention a JOIN payments p ON p.id = a.payment_id
      OR p.id IN (SELECT payment_id FROM payments_holdings WHERE source = a.payment_id)
    WHERE a.solved_at IS NULL AND ${wantsDecision} AND p.subscription_id IS NOT NULL
      AND a.about NOT IN (SELECT value FROM json_each(${JSON.stringify(abouts)}))`;
  const stay = new Set([...ends, ...waiting.map(({ id }) => id)]);
  const plans = (yield* plansOf(payment)).filter(({ id, paused }) => paused && !stay.has(id));
  return together(yield* Effect.forEach(abouts, solved), yield* Effect.forEach(plans, resume));
});

/** `leftBy` is who decided that nothing else changes. */
export const decideTaken = (payment: string, leftBy: string | null = null) =>
  again(
    Effect.gen(function* () {
      const { save, note } = yield* Books;
      const change = yield* takenIsDecided(payment);
      if (!change) return;
      const left =
        leftBy !== null && (yield* note({ payment }, { _tag: "left_as_it_is", staff: leftBy }));
      yield* save(together(change, left));
    }),
  );
