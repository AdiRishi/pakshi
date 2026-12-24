import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { PaymentProvider, PaymentSession } from "@pakshi/payment-service";
import { Attempt, Terms, type PurchaseKey } from "@repo/checkout";
import { Schema } from "effect";

export type Database = Pick<D1Database, "prepare" | "batch">;
export type Account = Pick<PaymentProvider, "provider" | "merchant">;
export const leaseMillis = 30_000;
/** Stripe needs 30 minutes left on a new session. The rest covers a retry after a lost reply. */
export const sessionMillis = 35 * 60_000;
const encodeTerms = Schema.encodeSync(Schema.fromJsonString(Terms));

const fields = {
  ...Attempt.fields,
  terms: Schema.fromJsonString(Terms),
  lease: Schema.NullOr(Schema.String),
};
const Row = Schema.Union([
  Schema.Struct({
    ...fields,
    status: Schema.Literals(["pending", "expired", "rejected"]),
    sessionId: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    ...fields,
    status: Schema.Literal("paid"),
    sessionId: Schema.NonEmptyString,
    paymentId: Schema.NonEmptyString,
    fulfilledAt: Schema.NullOr(Schema.Natural),
  }),
]);
export type Checkout = typeof Row.Type;
export type Paid = Extract<Checkout, { status: "paid" }>;
const decodeRow = Schema.decodeUnknownSync(Schema.NullOr(Row));
const decodeRows = Schema.decodeUnknownSync(Schema.Array(Row));

const columns = `checkout_id AS checkoutId, buyer, idempotency_key AS idempotencyKey,
  provider, merchant, terms, created_at AS createdAt, expires_at AS expiresAt, status,
  session_id AS sessionId, payment_id AS paymentId, fulfilled_at AS fulfilledAt, lease`;

export const table = `CREATE TABLE IF NOT EXISTS payments_checkouts (
  checkout_id TEXT PRIMARY KEY,
  buyer TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  merchant TEXT NOT NULL,
  terms TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'expired', 'rejected')),
  session_id TEXT,
  payment_id TEXT,
  fulfilled_at INTEGER,
  due_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  refunded INTEGER,
  refund_change INTEGER NOT NULL DEFAULT 0,
  UNIQUE (buyer, idempotency_key),
  UNIQUE (provider, merchant, session_id),
  UNIQUE (provider, merchant, payment_id),
  CHECK ((status = 'paid') = (payment_id IS NOT NULL)),
  CHECK (payment_id IS NULL OR session_id IS NOT NULL)
) STRICT`;

export const due = `CREATE INDEX IF NOT EXISTS payments_due
  ON payments_checkouts(status, due_at) WHERE fulfilled_at IS NULL`;

const agreement = "$.quote.lines[0].fulfilment.agreementId";
const period = "$.quote.lines[0].fulfilment.startsAt";

export const renewals = `CREATE INDEX IF NOT EXISTS payments_renewals
  ON payments_checkouts(json_extract(terms, '${agreement}'), json_extract(terms, '${period}'))
  WHERE status IN ('pending', 'paid') AND json_extract(terms, '${agreement}') IS NOT NULL`;

const availablePeriod = `NOT EXISTS (
  SELECT 1 FROM payments_checkouts c WHERE c.status IN ('pending', 'paid')
    AND json_extract(c.terms, '${agreement}') = json_extract(?6, '${agreement}')
    AND json_extract(c.terms, '${period}') = json_extract(?6, '${period}')
    AND json_extract(c.terms, '$.quote.amount') > (
      SELECT coalesce(sum(amount), 0) FROM payments_refunds
      WHERE checkout_id = c.checkout_id AND status = 'succeeded'
    )
)`;

/** Stands in for the provider's references when gift credit covers the whole sale. */
export const creditReceipt = (checkoutId: string) => "credit:" + checkoutId;

/** Wait as long again as it has already been open, so abandoned payments cannot crowd out new ones. */
export function nextCheck(createdAt: number, now: number) {
  return now + Math.min(now - createdAt, 60 * 60_000);
}

export function makeCheckouts(db: Database) {
  async function find(checkoutId: string) {
    return decodeRow(
      await db
        .prepare(`SELECT ${columns} FROM payments_checkouts
      WHERE checkout_id = ?`)
        .bind(checkoutId)
        .first(),
    );
  }

  async function byPayment({ provider, merchant }: Account, paymentId: string) {
    return decodeRow(
      await db
        .prepare(`SELECT ${columns} FROM payments_checkouts
      WHERE provider = ? AND merchant = ? AND payment_id = ?`)
        .bind(provider, merchant, paymentId)
        .first(),
    );
  }

  async function byKey({ buyer, idempotencyKey }: PurchaseKey) {
    return decodeRow(
      await db
        .prepare(`SELECT ${columns} FROM payments_checkouts
      WHERE buyer = ? AND idempotency_key = ?`)
        .bind(buyer, idempotencyKey)
        .first(),
    );
  }

  /**
   * The request that inserts a checkout holds its first lease and opens the session. When a source
   * holds the goods, place this immediately after the hold in the same batch. SQLite's changes()
   * must report one hold.
   */
  function reservation(attempt: Attempt) {
    const { checkoutId, buyer, idempotencyKey, provider, merchant, terms, createdAt, expiresAt } =
      attempt;
    const { source, quote } = terms;
    const guard = source === null ? availablePeriod : "changes() = 1";
    const receipt = quote.amount === 0 ? creditReceipt(checkoutId) : null;
    return db
      .prepare(`INSERT INTO payments_checkouts
      (checkout_id, buyer, idempotency_key, provider, merchant, terms, created_at, expires_at,
        status, session_id, payment_id, due_at, lease)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?12 WHERE ${guard}
      ON CONFLICT (buyer, idempotency_key) DO NOTHING`)
      .bind(
        checkoutId,
        buyer,
        idempotencyKey,
        provider,
        merchant,
        encodeTerms(terms),
        createdAt,
        expiresAt,
        receipt ? "paid" : "pending",
        receipt,
        receipt ? 0 : createdAt + leaseMillis,
        receipt ? null : checkoutId,
      );
  }

  async function claim(checkoutId: string, now: number) {
    return decodeRow(
      await db
        .prepare(`UPDATE payments_checkouts
      SET lease = hex(randomblob(16)), due_at = ?1 + ?2
      WHERE checkout_id = ?3 AND status = 'pending'
        AND (lease IS NULL OR due_at <= ?1) RETURNING ${columns}`)
        .bind(now, leaseMillis, checkoutId)
        .first(),
    );
  }

  async function release(row: Checkout, dueAt: number) {
    await db
      .prepare(`UPDATE payments_checkouts SET lease = NULL, due_at = ?
      WHERE checkout_id = ? AND lease = ?`)
      .bind(dueAt, row.checkoutId, row.lease)
      .run();
  }

  async function pending(now: number) {
    const rows = await db
      .prepare(`SELECT ${columns} FROM payments_checkouts
      WHERE status = 'pending' AND fulfilled_at IS NULL AND due_at <= ?
      ORDER BY due_at, rowid LIMIT 50`)
      .bind(now)
      .all();
    return decodeRows(rows.results);
  }

  async function claimPaid(now: number) {
    const row = decodeRow(
      await db
        .prepare(`UPDATE payments_checkouts
      SET lease = hex(randomblob(16)), due_at = ?1 + ?2
      WHERE checkout_id = (
        SELECT checkout_id FROM payments_checkouts
        WHERE status = 'paid' AND fulfilled_at IS NULL AND due_at <= ?1
        ORDER BY due_at, rowid LIMIT 1
      ) RETURNING ${columns}`)
        .bind(now, leaseMillis)
        .first(),
    );
    return row?.status === "paid" ? row : null;
  }

  async function fulfilled(row: Paid, now: number) {
    await db
      .prepare(`UPDATE payments_checkouts SET fulfilled_at = ?, lease = NULL
      WHERE checkout_id = ? AND lease = ?`)
      .bind(now, row.checkoutId, row.lease)
      .run();
  }

  async function accept(row: Checkout, session: Exclude<PaymentSession, { status: "expired" }>) {
    const paymentId = session.status === "paid" ? session.paymentId : null;
    // A paid row with fulfilled_at NULL is itself the durable fulfilment job.
    const result = await db
      .prepare(`UPDATE OR IGNORE payments_checkouts
      SET session_id = ?1, payment_id = ?2, status = ?3,
          lease = CASE WHEN ?3 = 'paid' THEN NULL ELSE lease END,
          due_at = CASE WHEN ?3 = 'paid' THEN 0 ELSE due_at END
      WHERE checkout_id = ?4 AND (session_id IS NULL OR session_id = ?1)
        AND (status = 'pending' OR (status != 'paid' AND ?3 = 'paid'))`)
      .bind(session.id, paymentId, paymentId ? "paid" : "pending", row.checkoutId)
      .run();
    if (result.meta.changes) return true;
    const current = await find(row.checkoutId);
    return (
      current?.status === "paid" &&
      current.sessionId === session.id &&
      current.paymentId === paymentId
    );
  }

  /** Runs `after` in the same batch, immediately after the write that closes the checkout. */
  async function close(
    row: Checkout,
    status: "expired" | "rejected",
    sessionId: string | null,
    after: readonly D1PreparedStatement[],
  ) {
    await db.batch([
      db
        .prepare(`UPDATE OR IGNORE payments_checkouts
        SET status = ?1, session_id = ?2, lease = NULL
        WHERE checkout_id = ?3 AND status = 'pending' AND (session_id IS NULL OR session_id = ?2)`)
        .bind(status, sessionId, row.checkoutId),
      ...after,
    ]);
    return (await find(row.checkoutId))?.status === status;
  }

  return {
    byKey,
    byPayment,
    reservation,
    claim,
    accept,
    close,
    release,
    pending,
    claimPaid,
    fulfilled,
    find,
  };
}
