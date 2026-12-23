import type { D1Database } from "@cloudflare/workers-types";
import type { PaymentSession } from "@pakshi/payment-service";
import { Attempt, Terms, type PurchaseKey } from "@repo/checkout";
import { Schema } from "effect";

import * as Recovery from "./recovery.js";

export type Database = Pick<D1Database, "prepare" | "batch">;
export const leaseMillis = 30_000;
const encodeTerms = Schema.encodeSync(Schema.fromJsonString(Terms));

const fields = {
  ...Attempt.fields,
  terms: Schema.fromJsonString(Terms),
  lease: Schema.NullOr(Schema.String),
};
const Row = Schema.Union([
  Schema.Struct({
    ...fields,
    status: Schema.Literals(["creating", "pending", "expired"]),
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
  provider, merchant, terms, created_at AS createdAt, status, session_id AS sessionId,
  payment_id AS paymentId, fulfilled_at AS fulfilledAt, lease`;

export const table = `CREATE TABLE IF NOT EXISTS payments_checkouts (
  checkout_id TEXT PRIMARY KEY,
  buyer TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  merchant TEXT NOT NULL,
  terms TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('creating', 'pending', 'expired', 'paid')),
  session_id TEXT,
  payment_id TEXT,
  fulfilled_at INTEGER,
  due_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  UNIQUE (buyer, idempotency_key),
  UNIQUE (provider, merchant, session_id),
  UNIQUE (provider, merchant, payment_id),
  CHECK ((status = 'paid') = (payment_id IS NOT NULL)),
  CHECK (payment_id IS NULL OR session_id IS NOT NULL)
) STRICT`;

export const due = `CREATE INDEX IF NOT EXISTS payments_due
  ON payments_checkouts(status, due_at) WHERE fulfilled_at IS NULL`;

export const renewals = `CREATE INDEX IF NOT EXISTS payments_renewals
  ON payments_checkouts(json_extract(terms, '$.fulfilment.agreementId'), json_extract(terms, '$.fulfilment.startsAt'))
  WHERE status != 'expired' AND json_extract(terms, '$.fulfilment.agreementId') IS NOT NULL`;

const availablePeriod = `NOT EXISTS (
  SELECT 1 FROM payments_checkouts c WHERE c.status != 'expired'
    AND json_extract(c.terms, '$.fulfilment.agreementId') = json_extract(?6, '$.fulfilment.agreementId')
    AND json_extract(c.terms, '$.fulfilment.startsAt') = json_extract(?6, '$.fulfilment.startsAt')
    AND json_extract(c.terms, '$.amount') > (
      SELECT coalesce(sum(amount), 0) FROM payments_refunds
      WHERE checkout_id = c.checkout_id AND status = 'succeeded'
    )
)`;

export function makeCheckouts(db: Database, attempts: Recovery.Attempts) {
  async function find(checkoutId: string) {
    return decodeRow(
      await db
        .prepare(`SELECT ${columns} FROM payments_checkouts
      WHERE checkout_id = ?`)
        .bind(checkoutId)
        .first(),
    );
  }

  async function lookup({ buyer, idempotencyKey }: PurchaseKey) {
    return decodeRow(
      await db
        .prepare(`SELECT ${columns} FROM payments_checkouts
      WHERE buyer = ? AND idempotency_key = ?`)
        .bind(buyer, idempotencyKey)
        .first(),
    );
  }

  function reservation(attempt: Attempt, source?: Recovery.Snapshot | "hold") {
    const { checkoutId, buyer, idempotencyKey, provider, merchant, terms, createdAt } = attempt;
    const restored = source === "hold" ? null : source;
    const receipt = restored && terms.amount === 0 ? Recovery.creditReceipt(checkoutId) : null;
    const renewal = !source && terms.fulfilment.kind === "pass" && terms.fulfilment.agreementId;
    const guard = source === "hold" ? "changes() = 1" : renewal ? availablePeriod : "true";
    const status = receipt ? "paid" : restored ? "pending" : "creating";
    return db
      .prepare(`INSERT INTO payments_checkouts
      (checkout_id, buyer, idempotency_key, provider, merchant, terms, created_at, due_at, status, session_id, payment_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}
      ON CONFLICT (buyer, idempotency_key) DO NOTHING`)
      .bind(
        checkoutId,
        buyer,
        idempotencyKey,
        provider,
        merchant,
        encodeTerms(terms),
        createdAt,
        // The buyer's request opens a new session. Recovery steps in only if that request dies.
        status === "creating" ? createdAt + leaseMillis : 0,
        status,
        receipt ?? restored?.sessionId ?? null,
        receipt,
      );
  }

  async function insert(attempt: Attempt, restored?: Recovery.Snapshot) {
    await reservation(attempt, restored).run();
    return lookup(attempt);
  }

  async function byKey(scope: PurchaseKey) {
    const row = await lookup(scope);
    if (row) return row;
    const saved = await Recovery.byKey(attempts, scope);
    return saved && insert(saved.attempt, saved);
  }

  async function byId(checkoutId: string, authorized: (attempt: Attempt) => boolean) {
    const row = await find(checkoutId);
    if (row) return authorized(row) ? row : null;
    const saved = await Recovery.byId(attempts, checkoutId);
    if (!saved || !authorized(saved.attempt)) return null;
    const restored = await insert(saved.attempt, saved);
    return restored?.checkoutId === checkoutId && authorized(restored) ? restored : null;
  }

  async function claim(checkoutId: string, now: number) {
    return decodeRow(
      await db
        .prepare(`UPDATE payments_checkouts
      SET lease = hex(randomblob(16)), due_at = ?1 + ?2
      WHERE checkout_id = ?3 AND status IN ('creating', 'pending')
        AND (lease IS NULL OR due_at <= ?1) RETURNING ${columns}`)
        .bind(now, leaseMillis, checkoutId)
        .first(),
    );
  }

  async function begin(row: Checkout) {
    const receipt = row.terms.amount === 0 ? Recovery.creditReceipt(row.checkoutId) : null;
    const result = await db
      .prepare(`UPDATE payments_checkouts SET status = ?1, session_id = ?2, payment_id = ?2
      WHERE checkout_id = ?3 AND status = 'creating' AND lease = ?4`)
      .bind(receipt ? "paid" : "pending", receipt, row.checkoutId, row.lease)
      .run();
    return result.meta.changes === 1;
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
      WHERE status IN ('creating', 'pending') AND fulfilled_at IS NULL AND due_at <= ?
      ORDER BY due_at, rowid LIMIT 10`)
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

  async function accept(row: Checkout, session: PaymentSession) {
    const paymentId = session.status === "paid" ? session.paymentId : null;
    const status = session.status === "open" ? "pending" : session.status;
    // A paid row with fulfilled_at NULL is itself the durable fulfilment job.
    const result = await db
      .prepare(`UPDATE OR IGNORE payments_checkouts
      SET session_id = ?1, payment_id = ?2, status = ?3,
          lease = CASE WHEN ?3 = 'paid' THEN NULL ELSE lease END,
          due_at = CASE WHEN ?3 = 'paid' THEN 0 ELSE due_at END
      WHERE checkout_id = ?4 AND (session_id IS NULL OR session_id = ?1)
        AND (status IN ('pending', 'creating') OR (status = 'expired' AND ?3 = 'paid'))`)
      .bind(session.id, paymentId, status, row.checkoutId)
      .run();
    if (result.meta.changes) return true;
    const current = await find(row.checkoutId);
    return (
      current?.sessionId === session.id &&
      ((current.status === "paid" && current.paymentId === paymentId) ||
        (current.status === "expired" && status === "expired"))
    );
  }

  return {
    byId,
    byKey,
    lookup,
    reservation,
    insert,
    claim,
    begin,
    accept,
    release,
    pending,
    claimPaid,
    fulfilled,
    find,
  };
}
