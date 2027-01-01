import { transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { isBoughtAgain } from "../books/in-parts.ts";
import type { Subscription } from "../books/rows.ts";
import type { Note } from "../books/story.ts";
import { announce } from "../receipts/announce.ts";
import { isOnItsWay } from "../rules/attempts.ts";
import { isPaidUp } from "../rules/renewals.ts";
import { changeAccess } from "./access.ts";
import { periodOf, periodWhileCharging } from "./calendar.ts";
import { nextPaymentOf } from "./next-payment.ts";
import { endNow } from "./over.ts";
import { saveSubscription } from "./saving.ts";
import { stopRenewing } from "./stop.ts";

/** The buyer, the site or staff stop the next renewal. What is paid lasts until its end. */
export const cancelRenewal = Effect.fnUntraced(function* (
  id: string,
  why: Note = { _tag: "stopped", by: "buyer" },
) {
  const { subscriptions, note } = yield* Books;
  const one = yield* subscriptions.one(id);
  if (!one?.renews || one.replacedBy !== null) return;
  if (one.state !== "active" && one.state !== "waiting") return;
  const about = { subscription: one.id };
  yield* stopRenewing(one);
  if (one.scheduleCheck === null)
    yield* announce({ _tag: "cancelled" }, [one.id, one.version], about);
  yield* note(about, why);
}, transaction);

/** It is over now, and no money goes back. The clock does the rest, as for any that is over. */
export const endAtOnce = Effect.fnUntraced(function* (id: string, why: Note) {
  const { subscriptions, note } = yield* Books;
  const one = yield* subscriptions.one(id);
  if (one?.state !== "active" && one?.state !== "waiting") return;
  yield* endNow(one, "removed");
  yield* note({ subscription: one.id }, why);
}, transaction);

/**
 * Money that is still on its way after a stop counts again. If it has arrived already, it goes back.
 * It gives the ID of its payment.
 */
const countNextMoney = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, payments, attempts } = yield* Books;
  const { payment } = yield* nextPaymentOf(one);
  if (payment.state !== "closed") return null;
  const all = yield* attempts.find(sql`payment_id = ${payment.id}`);
  if (!all.some(isOnItsWay)) return null;
  yield* payments.update(payment.id, { state: "processing", closedBecause: null });
  return payment.id;
});

/** The buyer changes their mind before the end, as if they had never stopped it. */
export const renewAfterAll = Effect.fnUntraced(function* (id: string) {
  const { subscriptions, note } = yield* Books;
  const one = yield* subscriptions.one(id);
  if (!one || one.scheduleZone !== null || one.renews || one.replacedBy !== null || isPaidUp(one))
    return;
  const now = yield* Clock.currentTimeMillis;
  if (one.paidUntil <= now) return;
  if (one.state !== "active" && one.state !== "waiting") return;
  if (yield* isBoughtAgain(one)) return;
  const nextPayment = yield* countNextMoney(one);
  yield* saveSubscription(one.id, { renews: true, ...(nextPayment !== null && { nextPayment }) });
  if (one.state === "active")
    yield* changeAccess(
      one,
      nextPayment === null ? periodOf({ ...one, renews: true }) : periodWhileCharging(one, now),
    );
  yield* note({ subscription: one.id }, { _tag: "kept" });
}, transaction);
