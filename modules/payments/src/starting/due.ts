import { dayOf, isDay } from "@repo/definition/values";
import { staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { uncountedOf } from "../books/uncounted.ts";
import { announce } from "../receipts/announce.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";

/** So many days somebody has to pay a bill if staff don't choose another day. */
const usual = 14;

/**
 * The last day to pay, as staff chose it, with the end of that day. The buyer hears of it again in the
 * morning, unless it is today.
 */
export const readDue = Effect.fnUntraced(function* (day: string | null) {
  const timeZone = yield* siteTimeZone;
  const now = yield* Clock.currentTimeMillis;
  const today = Temporal.PlainDate.from(dayOf(now, timeZone));
  const latest = today.add({ years: 1 }).toString();
  const dueOn = day ?? today.add({ days: usual }).toString();
  if (!isDay(dueOn) || dueOn < today.toString() || dueOn > latest)
    return yield* staffRefusal("invalid", forStaff.said("due.day"), { fields: ["due"] });
  const last = Temporal.PlainDate.from(dueOn);
  const at = (date: Temporal.PlainDate, plainTime: string) =>
    date.toZonedDateTime({ timeZone, plainTime }).epochMilliseconds;
  return {
    dueOn,
    remindAt: dueOn === today.toString() ? null : at(last, "09:00"),
    ends: at(last.add({ days: 1 }), "00:00"),
  };
});

/** Tells the buyer once, on the last day, that a bill is still open. After that day it would be wrong. */
export const remindOfBill = Effect.fnUntraced(function* (id: string) {
  const { payments } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const payment = yield* payments.one(id);
  if (!payment || payment.remindAt === null || payment.remindAt > now) return;
  yield* payments.update(id, { remindAt: null });
  const { state, dueOn } = payment;
  const isToday = dueOn === dayOf(now, yield* siteTimeZone);
  if (state === "open" && isToday && !(yield* uncountedOf([id])).has(id))
    yield* announce("bill_due", [id, dueOn], { payment: id });
}, transaction);
