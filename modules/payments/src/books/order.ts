import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { takenOutside } from "../rules/money.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Books } from "./books.ts";
import type { Payment } from "./rows.ts";

/** A replacement bill takes the place of one payment. A deposit and balance are separate obligations. */
export const sharesOrder = Effect.fnUntraced(function* ({ id, goods }: Payment) {
  if (goods === null) return false;
  const { sql } = yield* Books;
  const [other] = yield* sql`SELECT 1 FROM payments p WHERE p.goods=${goods} AND p.id<>${id}
    AND p.state<>'closed' AND p.mistaken=0 AND p.cancelled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM payments_refunds r WHERE r.attempt_id=p.paid_by AND r.kind='undelivered')
    LIMIT 1`;
  return !!other;
});

export const requireSinglePayment = Effect.fnUntraced(function* (payment: Payment) {
  if (yield* sharesOrder(payment))
    return yield* staffRefusal("condition", forStaff.said("refund.splitOrder"));
});

/** Don't accept another payment while the provider has taken money from this order. */
export const orderOnHold = Effect.fnUntraced(function* ({ goods }: Pick<Payment, "goods">) {
  if (goods === null) return false;
  const { sql, refunds } = yield* Books;
  const disputed = yield* refunds.find(sql`kind='dispute' AND attempt_id IN
    (SELECT paid_by FROM payments WHERE goods=${goods} AND state='paid' AND mistaken=0)`);
  return takenOutside(disputed) > 0;
});
