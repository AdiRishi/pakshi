import type { InputOf } from "@repo/module/contract";
import { staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt } from "../books/rows.ts";
import type { orderMoney } from "../contract/orders.ts";
import { undoRecord } from "../refunding/mistake.ts";
import { takenByHand, wayOf } from "../rules/by-hand.ts";
import { deliver } from "../settling/arrive.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findKnown, saleFor } from "./for-order.ts";
import { newPayment } from "./terms.ts";

/** The books get this payment with its money, so nobody is ever asked for it on a page. */
export const takeCash = Effect.fnUntraced(function* (input: InputOf<typeof orderMoney, "cash">) {
  const { payments, attempts, note } = yield* Books;
  const { language, returnTo, cameFrom, buyer, at } = input;
  const sale = saleFor(input);
  const { purchase, settled } = yield* findKnown(sale);
  if (settled) return { id: settled.id };
  const now = yield* Clock.currentTimeMillis;
  const spoken = { language, followsBrowser: false };
  const payment = newPayment(
    { buyer: { ...buyer, place: null }, returnTo, cameFrom, metadata: {}, ...spoken },
    sale,
    { ...buyer, place: null, billing: null, emailIsGiven: true, nameIsGiven: true },
    { purchase, extension: null, createdAt: now, ...spoken },
  );
  yield* payments.insert(payment);
  const { id, amount, currency, terms } = payment;
  const attempt = newAttempt({
    id: yield* nameFor("checkout", id, takenByHand, 0),
    paymentId: id,
    subscriptionId: null,
    kind: "checkout",
    number: 0,
    provider: takenByHand,
    account: "cash",
    amount,
    currency,
    asked: null,
    terms,
    deal: null,
    lookAt: now,
    createdAt: now,
  });
  yield* attempts.insert(attempt);
  yield* note({ payment: id }, { _tag: "at_the_door" });
  // Nobody else knows this payment yet, so nothing about it can have changed.
  yield* Effect.orDie(deliver(payment, { attempt, at, reference: null, method: null }, null));
  return { id };
}, transaction);

export const cashNeverCame = Effect.fnUntraced(function* ({
  payment: id,
  by: staff,
  reason,
}: InputOf<typeof orderMoney, "no_cash">) {
  const { payments, attempts } = yield* Books;
  const payment = yield* payments.one(id);
  const attempt = payment && (yield* attempts.one(payment.paidBy));
  if (!attempt || !wayOf(attempt))
    return yield* staffRefusal("condition", forStaff.said("mistake.notByHand"));
  if (payment.mistaken) return;
  const due = { dueOn: "", remindAt: null, ends: 0 };
  yield* undoRecord({ payment, attempt, staff, reason, outcome: "nothing", due });
}, transaction);
