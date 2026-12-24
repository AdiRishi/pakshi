import type { D1Database } from "@cloudflare/workers-types";
import type {
  PaymentProvider,
  PaymentRefund,
  PaymentReversal,
  RefundRequest,
} from "@pakshi/payment-service";

export type RefundOutcome = "succeeded" | "failed" | "lose-reply";

export const refundTable = `CREATE TABLE IF NOT EXISTS test_payment_refunds (
  id TEXT PRIMARY KEY, merchant TEXT NOT NULL, reference TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES test_payment_sessions(id),
  amount INTEGER NOT NULL CHECK (amount > 0), created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
  UNIQUE (merchant, reference)
) STRICT`;

const paid = `s.status = 'paid' AND s.merchant = ? AND s.id = ? AND s.checkout_id = ?
  AND s.payment_id = ? AND s.amount = ? AND s.currency = ?`;

export async function refundsOf(
  db: Pick<D1Database, "prepare">,
  merchant: string,
  paymentId: string,
) {
  const { results } = await db
    .prepare(`SELECT r.id, 'refund' AS kind, r.reference, r.amount, r.status
      FROM test_payment_refunds r JOIN test_payment_sessions s ON r.session_id = s.id
      WHERE s.merchant = ? AND s.payment_id = ? ORDER BY r.rowid`)
    .bind(merchant, paymentId)
    .all<PaymentReversal>();
  return results;
}

export function refundLedger(
  db: Pick<D1Database, "prepare">,
  merchant: string,
  outcome: RefundOutcome = "succeeded",
): NonNullable<PaymentProvider["refunds"]> {
  function paymentTerms({ id, checkoutId, paymentId, amount, currency }: RefundRequest["payment"]) {
    return [merchant, id, checkoutId, paymentId, amount, currency];
  }

  async function read({ payment, reference, amount, createdAt }: RefundRequest) {
    const refund = await db
      .prepare(`SELECT r.id, s.payment_id AS paymentId, r.amount, s.currency, r.status
      FROM test_payment_refunds r JOIN test_payment_sessions s ON r.session_id = s.id
      WHERE ${paid} AND r.merchant = s.merchant AND r.reference = ? AND r.amount = ? AND r.created_at = ?`)
      .bind(...paymentTerms(payment), reference, amount, createdAt)
      .first<PaymentRefund>();
    if (!refund) throw new Error("Test refund mismatch.");
    return refund;
  }

  return {
    async start(request) {
      const { payment, reference, amount, createdAt } = request;
      if (!reference || !Number.isSafeInteger(amount) || amount < 1) {
        throw new Error("Invalid test refund.");
      }
      const result = await db
        .prepare(`INSERT INTO test_payment_refunds
        (id, merchant, session_id, reference, amount, created_at, status)
        SELECT ?, s.merchant, s.id, ?, ?, ?, ? FROM test_payment_sessions s
        WHERE ${paid} AND ? <= s.amount - (SELECT coalesce(sum(amount), 0)
          FROM test_payment_refunds WHERE session_id = s.id AND status = 'succeeded')
        ON CONFLICT (merchant, reference) DO NOTHING`)
        .bind(
          crypto.randomUUID(),
          reference,
          amount,
          createdAt,
          outcome === "failed" ? "failed" : "succeeded",
          ...paymentTerms(payment),
          amount,
        )
        .run();
      if (outcome === "lose-reply" && result.meta.changes)
        throw new Error("Test refund reply lost.");
      const issued = await db
        .prepare("SELECT 1 FROM test_payment_refunds WHERE merchant = ? AND reference = ?")
        .bind(merchant, reference)
        .first();
      return issued ? read(request) : { status: "rejected" };
    },
  };
}
