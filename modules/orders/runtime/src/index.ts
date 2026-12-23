import { initializeWithConstraintChange } from "@repo/d1";
import {
  OrderByCheckout,
  OrderList,
  OrderLookup,
  OrderQuery,
  PaidOrder,
  type OrderLink,
} from "@repo/orders-contract";
import { Clock, Effect, Option, Schema } from "effect";

import { changes, type RestoreStock } from "./changes.js";
import { detail, find, page, readOrder, tables, type Database } from "./store.js";

export type * from "@repo/orders-contract/site";
export type { OrderRefund, PaidOrder, StockRestoration } from "@repo/orders-contract";

export interface OrdersOptions {
  readonly db: Database;
  /** Apply each cancellation or return once per idempotencyKey, even after a lost reply. */
  readonly restoreStock?: RestoreStock;
}

const decodePaid = Schema.decodeUnknownOption(PaidOrder);
const encodeTerms = Schema.encodeSync(Schema.fromJsonString(PaidOrder.fields.terms));
const lookup = Schema.is(OrderLookup);
const query = Schema.is(OrderQuery);
const checkoutQuery = Schema.is(OrderByCheckout);
const validList = Schema.is(OrderList);
const linkLifetime = 24 * 60 * 60 * 1000;
type PurchaseCheck = "conflict" | "match" | "reversed";
const matches = `payment_id = ?2 AND buyer = ?3 AND amount = ?4 AND currency = ?5 AND terms = ?6`;

function receipt({ checkoutId, paymentId, buyer, amount, currency, terms }: PaidOrder) {
  return [checkoutId, paymentId, buyer, amount, currency, encodeTerms(terms)];
}

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return new Uint8Array(bytes).toHex();
}

export function makeOrders({ db, restoreStock }: OrdersOptions) {
  const { update, drain, onRefund } = changes(db, restoreStock);
  const initialize = () =>
    Effect.promise(() =>
      initializeWithConstraintChange(db, {
        statements: tables,
        table: "orders",
        previousConstraint: "CHECK (amount > 0)",
        nextConstraint: "CHECK (amount >= 0)",
      }),
    );

  const checkPurchase = Effect.fnUntraced(function* (
    checkoutId: string,
    expected: Omit<PaidOrder, "checkoutId"> | null,
  ): Effect.fn.Return<"missing" | PurchaseCheck> {
    if (!expected) {
      const found = yield* Effect.promise(() =>
        db.prepare("SELECT 1 FROM orders WHERE checkout_id = ?").bind(checkoutId).first(),
      );
      return found ? "conflict" : "missing";
    }
    const decoded = decodePaid({ ...expected, checkoutId });
    if (Option.isNone(decoded)) return "conflict";
    const state = yield* Effect.promise(() =>
      db
        .prepare(`SELECT CASE
        WHEN NOT (${matches}) THEN 'conflict'
        WHEN status IN ('cancelled','partiallyReturned','returned') THEN 'reversed'
        ELSE 'match' END AS state FROM orders WHERE checkout_id = ?1`)
        .bind(...receipt(decoded.value))
        .first<PurchaseCheck>("state"),
    );
    return state ?? "missing";
  });

  const fulfil = Effect.fnUntraced(function* (
    input: PaidOrder,
  ): Effect.fn.Return<string, "invalid" | "conflict"> {
    const decoded = decodePaid(input);
    if (Option.isNone(decoded)) return yield* Effect.fail("invalid" as const);
    const { checkoutId } = decoded.value;
    const hash = yield* Effect.promise(() => digest("order:" + checkoutId));
    const orderId = "ord_" + hash.slice(0, 32);
    const now = yield* Clock.currentTimeMillis;
    const purchase = receipt(decoded.value);
    const [, match] = yield* Effect.promise(() =>
      db.batch<{ orderId: string }>([
        db
          .prepare(`INSERT INTO orders
        (checkout_id, payment_id, buyer, amount, currency, terms, order_id, created_at, revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(checkout_id) DO NOTHING`)
          .bind(...purchase, orderId, now, crypto.randomUUID()),
        db
          .prepare(`SELECT order_id AS orderId FROM orders WHERE checkout_id = ?1 AND ${matches}`)
          .bind(...purchase),
      ]),
    );
    const saved = match?.results[0];
    if (!saved) return yield* Effect.fail("conflict" as const);
    return saved.orderId;
  });

  const get = Effect.fnUntraced(function* (input: OrderQuery, buyer: string | null) {
    if (!query(input) || (!buyer && !input.token)) return null;
    const { orderId, token } = input;
    const hash = token ? yield* Effect.promise(() => digest(token)) : null;
    const now = yield* Clock.currentTimeMillis;
    return readOrder(
      yield* Effect.promise(() =>
        db
          .prepare(`SELECT ${detail} FROM orders o
      WHERE o.order_id = ? AND (o.buyer = ? OR EXISTS (SELECT 1 FROM orders_links l
        WHERE l.order_id = o.order_id AND l.token_hash = ? AND l.expires_at > ?))`)
          .bind(orderId, buyer, hash, now)
          .first(),
      ),
    );
  });

  const byCheckout = Effect.fnUntraced(function* (input: OrderByCheckout, buyer: string | null) {
    if (!buyer || !checkoutQuery(input)) return null;
    return readOrder(
      yield* Effect.promise(() =>
        db
          .prepare(`SELECT ${detail} FROM orders o
      WHERE o.checkout_id = ? AND o.buyer = ?`)
          .bind(input.checkoutId, buyer)
          .first(),
      ),
    );
  });

  const issueLink = Effect.fnUntraced(function* (
    input: OrderLookup,
  ): Effect.fn.Return<OrderLink | null> {
    if (!lookup(input)) return null;
    const { orderId } = input;
    const token = crypto.randomUUID();
    const expiresAt = (yield* Clock.currentTimeMillis) + linkLifetime;
    const hash = yield* Effect.promise(() => digest(token));
    const result = yield* Effect.promise(() =>
      db
        .prepare(`INSERT INTO orders_links
      (order_id, token_hash, expires_at)
      SELECT order_id, ?, ? FROM orders WHERE order_id = ?
      ON CONFLICT(order_id) DO UPDATE SET token_hash = excluded.token_hash,
        expires_at = excluded.expires_at`)
        .bind(hash, expiresAt, orderId)
        .run(),
    );
    return result.meta.changes ? { orderId, token, expiresAt } : null;
  });

  const list = Effect.fnUntraced(function* (input: OrderList = {}) {
    if (!validList(input)) return yield* Effect.fail("invalid" as const);
    return yield* Effect.promise(() => page(db, input));
  });

  const staffOrder = (input: OrderLookup) =>
    lookup(input) ? Effect.promise(() => find(db, input)) : Effect.succeed(null);

  return {
    initialize,
    checkPurchase,
    fulfil,
    onRefund,
    drain,
    site: { get, byCheckout },
    staff: { list, get: staffOrder, issueLink, update },
  };
}
