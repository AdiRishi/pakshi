import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import { testAccounts } from "../provider-tools/account.ts";

/** Only the attempt that brought money establishes whether it was a test. */
export const orderCharges = `SELECT p.goods, p.id, a.account LIKE '${testAccounts}' AS is_test
  FROM payments p
  JOIN payments_attempts a ON a.id = p.paid_by
  WHERE p.state = 'paid' AND p.mistaken = 0 AND p.goods IS NOT NULL AND p.amount > 0`;

const received = (sql: SqlClient) =>
  sql`p.state = 'paid' AND p.mistaken = 0 AND p.goods IS NOT NULL AND
    (a.account NOT LIKE ${testAccounts} OR (p.amount = 0 AND p.paid_by IS NULL AND p.cancelled_at IS NULL))`;

/**
 * Only the winning attempt belongs to the order. A bank debit can also settle a refund
 * already reserved by the shop. Only the rest of a dispute was taken from the merchant.
 */
export const orderMovements = (
  sql: SqlClient,
  from: number,
  until: number,
  ids?: Statement<object>,
) => {
  const paid = ids ? sql`${received(sql)} AND p.goods IN (${ids})` : received(sql);
  return sql`SELECT p.goods AS id, p.paid_at AS at, 'payment' AS kind, p.amount AS amount
      FROM payments p LEFT JOIN payments_attempts a ON a.id = p.paid_by
      WHERE ${paid} AND p.paid_at >= ${from} AND p.paid_at < ${until}
    UNION ALL
    SELECT p.goods, coalesce(r.done_at, r.created_at),
      iif(r.state = 'done', 'refund', 'pending'), r.amount
      FROM payments_refunds r JOIN payments p ON p.id = r.source AND p.paid_by = r.attempt_id
        JOIN payments_attempts a ON a.id = p.paid_by
      WHERE ${paid} AND r.kind <> 'dispute'
        AND (r.state <> 'done' OR r.counts_at IS NOT NULL)
        AND coalesce(r.done_at, r.created_at) >= ${from} AND coalesce(r.done_at, r.created_at) < ${until}
    UNION ALL
    SELECT p.goods, r.done_at, iif(t.value ->> 'refund' IS NULL, 'dispute', 'refund'), t.value ->> 'amount'
      FROM payments_refunds r JOIN payments p ON p.id = r.source AND p.paid_by = r.attempt_id
        JOIN payments_attempts a ON a.id = p.paid_by JOIN json_each(r.took) t
      WHERE ${paid} AND r.kind = 'dispute' AND r.done_at >= ${from} AND r.done_at < ${until}`;
};

/** Only settlement items that the provider identifies with the original order payment. */
export const orderSettlements = (sql: SqlClient, from: number, until: number) =>
  sql`SELECT p.goods, b.id, b.reference, b.paid_out_at, b.failed_at AS failedAt, b.checked,
      s.amount, s.fee, s.currency
    FROM payments_payouts b JOIN payments_settled s ON s.payout = b.id
      JOIN payments_attempts a ON a.reference = s.payment AND a.provider = s.provider AND a.account = s.account
      JOIN payments p ON p.paid_by = a.id AND p.id = a.payment_id
    WHERE b.paid_out_at >= ${from} AND b.paid_out_at < ${until} AND ${received(sql)}
      AND s.kind IN ('payment', 'back')`;
