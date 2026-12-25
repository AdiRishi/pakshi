import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Subscription } from "../books/rows.ts";
import type { Note } from "../books/story.ts";
import { announce } from "../receipts/announce.ts";
import { isOnItsWay } from "../rules/attempts.ts";
import { changeAccess } from "./access.ts";
import { periodOf, periodWhileCharging } from "./calendar.ts";
import { nextPaymentOf } from "./next-payment.ts";
import { endNow } from "./over.ts";
import { saveSubscription } from "./saving.ts";
import { stopRenewing } from "./stop.ts";

/** The buyer, the site or staff stop the next renewal. What is paid lasts until its end. */
export const cancelRenewal = (id: string, why: Note = { _tag: "stopped", by: "buyer" }) =>
  again(
    Effect.gen(function* () {
      const { save, subscriptions, note } = yield* Books;
      const one = yield* subscriptions.one(id);
      if (!one?.renews || one.replacedBy !== null) return;
      if (one.state !== "active" && one.state !== "waiting") return;
      const about = { subscription: one.id };
      yield* save(
        together(
          yield* stopRenewing(one),
          yield* announce("cancelled", [one.id, one.version], about),
          yield* note(about, why),
        ),
      );
    }),
  );

/** It is over now, and no money goes back. The clock does the rest, as for any that is over. */
export const endAtOnce = (id: string, why: Note) =>
  again(
    Effect.gen(function* () {
      const { save, subscriptions, note } = yield* Books;
      const one = yield* subscriptions.one(id);
      if (one?.state !== "active" && one?.state !== "waiting") return;
      yield* save(
        together(yield* endNow(one, "removed"), yield* note({ subscription: one.id }, why)),
      );
    }),
  );

/** Money that is still on its way after a stop, and what makes it count again. */
const nextMoney = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, payments, attempts } = yield* Books;
  const { payment } = yield* nextPaymentOf(one);
  if (payment.state !== "closed") return null;
  const running = (yield* attempts.find(sql`payment_id = ${payment.id}`)).find(isOnItsWay);
  if (!running) return null;
  // If it arrives at this moment, it goes back, and that changes only the attempt.
  return {
    payment: payment.id,
    counts: together(
      attempts.unchanged(running),
      payments.change(payment, { state: "processing", closedBecause: null }),
    ),
  };
});

/** The buyer changes their mind before the end, as if they had never stopped it. */
export const renewAfterAll = (id: string) =>
  again(
    Effect.gen(function* () {
      const { save, subscriptions, note } = yield* Books;
      const one = yield* subscriptions.one(id);
      if (!one || one.renews || one.replacedBy !== null) return;
      const now = yield* Clock.currentTimeMillis;
      if (one.paidUntil <= now) return;
      if (one.state !== "active" && one.state !== "waiting") return;
      const money = yield* nextMoney(one);
      const period = money ? periodWhileCharging(one, now) : periodOf({ ...one, renews: true });
      yield* save(
        together(
          money?.counts ?? null,
          yield* saveSubscription(one, {
            renews: true,
            ...(money && { nextPayment: money.payment }),
          }),
          one.state === "active" && (yield* changeAccess(one, period)),
          yield* note({ subscription: one.id }, { _tag: "kept" }),
        ),
      );
    }),
  );
