import type { D1Database } from "@cloudflare/workers-types";
import {
  Order,
  OrderPage,
  SavedOrder,
  type OrderList,
  type OrderLookup,
  type OrderByCheckout,
} from "@repo/orders-contract";
import { Schema } from "effect";

export type Database = Pick<D1Database, "prepare" | "batch">;

export const tables = [
  `CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    checkout_id TEXT NOT NULL UNIQUE,
    buyer TEXT NOT NULL,
    payment_id TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount >= 0),
    currency TEXT NOT NULL,
    terms TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revision TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'placed',
    tracking TEXT,
    returned TEXT NOT NULL DEFAULT '[]',
    refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND amount),
    refund_change INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  "CREATE INDEX IF NOT EXISTS orders_recent ON orders(created_at, order_id)",
  "CREATE INDEX IF NOT EXISTS orders_status ON orders(status, created_at, order_id)",
  `CREATE TABLE IF NOT EXISTS orders_links (
    order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
    token_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS orders_refunds (
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    refund_id TEXT NOT NULL,
    refunded INTEGER NOT NULL,
    PRIMARY KEY (order_id, refund_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS orders_actions (
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    revision TEXT NOT NULL,
    command TEXT,
    restore TEXT,
    due_at INTEGER NOT NULL DEFAULT 0,
    restored_at INTEGER,
    PRIMARY KEY (order_id, revision)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS orders_restorations ON orders_actions(due_at)
    WHERE restore IS NOT NULL AND restored_at IS NULL`,
];

const json = {
  terms: Schema.fromJsonString(Order.fields.terms),
  returned: Schema.fromJsonString(Order.fields.returned),
};
export const readOrder = Schema.decodeUnknownSync(
  Schema.NullOr(
    Schema.Struct({
      ...Order.fields,
      ...json,
    }),
  ),
);
/** Rounds down for each part of a line, and the last unit back brings the rest. */
function returnedValue({ terms, returned }: Pick<Order, "terms" | "returned">) {
  let value = 0;
  for (const { variantId, quantity } of returned) {
    const line = terms.lines.find((item) => item.variantId === variantId);
    if (line) value += Number((BigInt(line.total) * BigInt(quantity)) / BigInt(line.quantity));
  }
  return value;
}

const readStaff = Schema.decodeUnknownSync(
  Schema.NullOr(
    Schema.Struct({
      ...SavedOrder.fields,
      ...json,
      refunds: Schema.fromJsonString(SavedOrder.fields.refunds),
      stockPending: Schema.BooleanFromBit,
    }),
  ),
);
const readPage = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      ...OrderPage.fields.items.value.fields,
      stockPending: Schema.BooleanFromBit,
    }),
  ),
);

const summary = `o.order_id AS orderId, o.checkout_id AS checkoutId, o.created_at AS createdAt,
  o.amount, o.currency, o.status, o.refunded`;
export const detail = `${summary}, o.terms, o.tracking, o.returned`;
const stockPending = `EXISTS (SELECT 1 FROM orders_actions a WHERE a.order_id = o.order_id
  AND a.restore IS NOT NULL AND a.restored_at IS NULL) AS stockPending`;

export async function find(db: Database, key: OrderLookup | OrderByCheckout) {
  const byOrder = "orderId" in key;
  const order = readStaff(
    await db
      .prepare(`SELECT ${detail}, ${stockPending},
    o.buyer, o.payment_id AS paymentId, o.revision,
    (SELECT json_group_array(json_object('refundId', refund_id, 'refunded', refunded))
       FROM orders_refunds r WHERE r.order_id = o.order_id) AS refunds
    FROM orders o WHERE ${byOrder ? "o.order_id" : "o.checkout_id"} = ?`)
      .bind(byOrder ? key.orderId : key.checkoutId)
      .first(),
  );
  return order && { ...order, returnedValue: returnedValue(order) };
}

export async function page(
  db: Database,
  { q, cursor, status, limit = 25 }: OrderList,
): Promise<OrderPage> {
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  const search = q?.trim();
  if (search) {
    conditions.push(`(instr(lower(o.order_id), lower(?1)) OR instr(lower(o.checkout_id), lower(?1))
      OR instr(lower(o.buyer), lower(?1)) OR instr(lower(o.payment_id), lower(?1))
      OR instr(lower(o.tracking), lower(?1))
      OR instr(lower(json_extract(o.terms, '$.delivery.address.name')), lower(?1))
      OR instr(lower(json_extract(o.terms, '$.reference')), lower(?1))
      OR EXISTS (SELECT 1 FROM json_each(o.terms, '$.lines')
        WHERE instr(lower(json_extract(value, '$.title')), lower(?1))
           OR instr(lower(json_extract(value, '$.variantTitle')), lower(?1))
           OR instr(lower(json_extract(value, '$.variantId')), lower(?1))))`);
    values.push(search);
  }
  if (status) {
    conditions.push("o.status = ?");
    values.push(status);
  }
  if (cursor) {
    conditions.push(
      `(o.created_at, o.order_id) < (SELECT created_at, order_id FROM orders WHERE order_id = ?)`,
    );
    values.push(cursor);
  }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const rows = await db
    .prepare(`SELECT ${summary}, ${stockPending},
    (SELECT json_extract(value, '$.title') FROM json_each(o.terms, '$.lines')
      WHERE json_extract(value, '$.kind') = 'physical' LIMIT 1) AS title,
    json_extract(o.terms, '$.giftCard') AS giftCard,
    json_extract(o.terms, '$.delivery.kind') AS delivery
    FROM orders o ${where} ORDER BY o.created_at DESC, o.order_id DESC LIMIT ?`)
    .bind(...values, limit + 1)
    .all();
  const items = readPage(rows.results.slice(0, limit));
  return {
    items,
    nextCursor: rows.results.length > limit ? (items.at(-1)?.orderId ?? null) : null,
  };
}
