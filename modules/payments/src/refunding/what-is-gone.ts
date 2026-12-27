import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { newRefund, type Payment, type Refund } from "../books/rows.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import { totalOf } from "../rules/money.ts";
import { planTaken } from "../rules/returns.ts";

/** Reserve the available balance without reporting an unverified second transfer. */
export const reserveReturn = Effect.fnUntraced(function* (source: string, amount: number) {
  const { holdings } = yield* Books;
  const took = planTaken(source, yield* holdings.from(source), amount);
  const total = totalOf(took);
  for (const one of took) yield* holdings.take(one.payment, source, one.amount);
  return { took: took.map((one) => ({ ...one, refund: null })), total };
});

export const takeOut = Effect.fnUntraced(function* ({ id }: Payment, amount: number) {
  const reserved = yield* reserveReturn(id, amount);
  yield* (yield* Books).payments.addRefunded(id, reserved.total);
  return reserved;
});

/** Another refund for a part of this one, whose number is `count` among those of its payment. */
export const owedAgain = Effect.fnUntraced(function* (
  before: Refund,
  amount: number,
  count: number,
) {
  const now = yield* Clock.currentTimeMillis;
  const { request, paymentId, source, attemptId, currency, kind, cause, target } = before;
  const id = yield* nameFor("refund", attemptId, count);
  const what = { request, paymentId, source, attemptId, currency, kind, cause, target };
  return newRefund({ ...what, id, amount, lookAt: now, createdAt: now });
});

/**
 * The owner has this money again. A payment that had it gets it back. If it stood for a refund of
 * ours, the buyer has nothing from that any more, so a new one goes out. It gives what stays.
 */
export const putBack = Effect.fnUntraced(function* (payment: Payment, { took, attemptId }: Refund) {
  const { sql, payments, refunds, holdings, note } = yield* Books;
  const own = took.filter(({ refund }) => refund === null);
  const kept = totalOf(own);
  yield* payments.addRefunded(payment.id, -kept);
  for (const one of own) yield* holdings.add(one.payment, payment.id, one.amount);
  for (const { refund, amount } of took) {
    const all = yield* refunds.find(sql`attempt_id = ${attemptId}`);
    const before = all.find(({ id }) => id === refund);
    if (!before) continue;
    const row = yield* owedAgain(before, amount, all.length);
    yield* refunds.insert(row);
    yield* doAt(sendRefundJob, row.id);
    yield* note(
      { payment: payment.id },
      { _tag: "owed_again", amount: { minorUnits: amount, currency: row.currency } },
    );
  }
  return kept;
});
