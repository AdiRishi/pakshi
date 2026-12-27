import { rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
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
  yield* saveSubscription(one.id, changes);
  // The access of one that another plan replaces ends with it in any case.
  if (one.state === "active" && one.replacedBy === null)
    yield* changeAccess(one, periodOf({ ...one, ...changes }));
});

/**
 * These plans wait until staff have decided: they go on, and nobody is charged or asked to pay. `true`
 * if one of them would have renewed.
 */
export const pausePlans = Effect.fnUntraced(function* (payment: string) {
  const { note } = yield* Books;
  const plans = (yield* plansOf(payment)).filter(({ paused }) => !paused);
  for (const one of plans) {
    yield* saveWithAccess(one, { paused: true });
    yield* note({ subscription: one.id }, { _tag: "paused" });
  }
  return plans.some(({ renews, replacedBy }) => renews && replacedBy === null);
});

/** The time that passed while a plan waited is free, and the next period begins now. */
const resume = Effect.fnUntraced(function* (one: Subscription) {
  const now = yield* Clock.currentTimeMillis;
  const isLate = one.state === "active" && one.renews && one.replacedBy === null;
  if (!isLate || one.paidUntil >= now) return yield* saveWithAccess(one, { paused: false });
  if (yield* closeUnpaid(one, true)) return yield* saveWithAccess(one, { paused: false });
  yield* saveWithAccess(one, {
    paused: false,
    countedFrom: now,
    periods: 0,
    paidUntil: now,
    nextPayment: null,
    failedAt: null,
    failures: 0,
    reminders: 0,
  });
});

const readAbout = rowsOf(Schema.Struct({ about: Schema.String }));
const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/**
 * Solves what staff had to decide about the money of a payment, or `only` one of these alerts. Its
 * plans go on, unless they wait for something else too. `false` if there was nothing to decide.
 */
export const takenIsDecided = Effect.fnUntraced(function* (payment: string, only?: string) {
  const { sql, solved, wantsDecision } = yield* Books;
  const open = yield* readAbout(sql`SELECT about FROM payments_attention
    WHERE payment_id = ${payment} AND solved_at IS NULL AND ${wantsDecision}
      ${only === undefined ? sql`` : sql`AND about = ${only}`}`);
  if (!open.length) return false;
  for (const { about } of open) yield* solved(about);
  const waiting = yield* readIds(sql`SELECT p.subscription_id AS id
    FROM payments_attention a JOIN payments p ON p.id = a.payment_id
      OR p.id IN (SELECT payment_id FROM payments_holdings WHERE source = a.payment_id)
    WHERE a.solved_at IS NULL AND ${wantsDecision} AND p.subscription_id IS NOT NULL`);
  const stay = new Set(waiting.map(({ id }) => id));
  for (const one of yield* plansOf(payment))
    if (one.paused && !stay.has(one.id)) yield* resume(one);
  return true;
});

/** A staff refund resolves all pending decisions on the payment. Leaving the sale unchanged resolves one. */
export const decideTaken = Effect.fnUntraced(function* (
  payment: string,
  leftAsIs?: { about: string; staff: string },
) {
  const { note } = yield* Books;
  const decided = yield* takenIsDecided(payment, leftAsIs?.about);
  if (decided && leftAsIs)
    yield* note({ payment }, { _tag: "left_as_it_is", staff: leftAsIs.staff });
}, transaction);
