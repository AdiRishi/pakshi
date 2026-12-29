import { isOneOf, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { orderMoney } from "../contract/orders.ts";
import { isTestAccount, testAccounts } from "../provider-tools/account.ts";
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

/** Only the attempt that brought money establishes whether it was a test. */
export const orderCharges = `SELECT p.goods, p.id, a.account LIKE '${testAccounts}' AS is_test
  FROM payments p
  JOIN payments_attempts a ON a.id = p.paid_by
  WHERE p.state = 'paid' AND p.mistaken = 0 AND p.goods IS NOT NULL AND p.amount > 0`;

/**
 * Other payments reserve the mode while the buyer can still pay. The current payment
 * checks its own attempts before a retry and returns duplicate receipts.
 */
export const conflictsWithOrder = Effect.fnUntraced(function* (
  { id, goods }: Pick<Payment, "id" | "goods">,
  account: string,
  when: "starting" | "settling",
) {
  if (goods === null) return false;
  const { sql, watched } = yield* Books;
  const related = yield* tell(orderMoney, "linked", { order: goods });
  const orders = isOneOf(sql, "goods", [goods, ...related.flat()]);
  const pending = sql`UNION ALL
    SELECT p.goods,p.id,a.account LIKE ${testAccounts} AS is_test
      FROM payments p JOIN (SELECT payment_id, terms, account FROM payments_attempts
        WHERE amount > 0 AND ${watched}) a ON a.payment_id=p.id AND a.terms=p.terms
      WHERE p.id <> ${id} AND p.state IN ('open','processing') AND p.goods IS NOT NULL`;
  const [conflict] = yield* sql`SELECT 1 FROM (
    ${sql.literal(orderCharges)}
    ${when === "starting" ? pending : sql``}
  ) WHERE ${orders} AND is_test <> ${Number(isTestAccount(account))} LIMIT 1`;
  return !!conflict;
});
