import { isOneOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { confirmedRefund, refundAmounts } from "../rules/money.ts";

export const RefundProgress = Schema.Struct({
  confirmed: Schema.Int,
  goingBack: Schema.Int,
  disputed: Schema.Int,
});

/** Count only the receipt that paid for the sale. A duplicate charge has its own refund. */
export const refundsFor = Effect.fnUntraced(function* (payments: readonly Payment[]) {
  const { sql, refunds } = yield* Books;
  const attempts = payments.flatMap(({ paidBy, refunded }) => (refunded ? (paidBy ?? []) : []));
  const evidence = attempts.length
    ? yield* refunds.find(sql`${isOneOf(sql, "attempt_id", attempts)}
        AND (state <> 'done' OR kind = 'dispute')`)
    : [];
  const byAttempt = Map.groupBy(evidence, (one) => one.attemptId);
  return ({ paidBy, refunded, mistaken }: Payment) => {
    const { disputed, goingBack } = refundAmounts(paidBy ? (byAttempt.get(paidBy) ?? []) : []);
    const confirmed = mistaken ? 0 : confirmedRefund({ refunded, disputed, goingBack });
    return { confirmed, goingBack, disputed };
  };
});
