import type { Payments, QuoteSource } from "@pakshi/payment-service";
import type { Database, Jobs, Statement } from "@pakshi/runtime";
import {
  OrderChange,
  type OrderList,
  type OrderPage,
  type OrderUpdate,
  type StaffOrder,
} from "@repo/orders-contract";
import { and, eq, sql, type SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { restoration, transition } from "./lifecycle.js";
import { encodeReturned, type Records, type SavedOrder } from "./records.js";
import { encodeRestoration, saveRestock } from "./restock.js";
import { actions, orders } from "./tables.js";

const encodeChange = Schema.encodeSync(Schema.fromJsonString(OrderChange));

const contains = (value: SQL, text: string) => sql`instr(lower(${value}), lower(${text}))`;
const matches = (text: string) => sql`(${contains(sql`${orders.orderId}`, text)}
  OR ${contains(sql`${orders.checkoutId}`, text)} OR ${contains(sql`${orders.buyer}`, text)}
  OR ${contains(sql`${orders.paymentId}`, text)} OR ${contains(sql`${orders.tracking}`, text)}
  OR ${contains(sql`json_extract(terms, '$.delivery.address.name')`, text)}
  OR ${contains(sql`json_extract(terms, '$.reference')`, text)}
  OR EXISTS (SELECT 1 FROM json_each(terms, '$.lines') line
    WHERE ${contains(sql`json_extract(line.value, '$.title')`, text)}
      OR ${contains(sql`json_extract(line.value, '$.variantTitle')`, text)}
      OR ${contains(sql`json_extract(line.value, '$.variantId')`, text)}))`;

export function openStaff(
  { db, run, batch }: Database["Service"],
  jobs: Jobs["Service"],
  { find, select }: Records,
  {
    payments,
    source,
    linkAvailable,
  }: {
    readonly payments: Payments["Service"];
    readonly source: (module: string) => QuoteSource | null;
    readonly linkAvailable: boolean;
  },
) {
  /** Adds what Payments and the module that priced the sale know. */
  const detail = Effect.fnUntraced(function* (order: SavedOrder) {
    const { buyer, checkoutId, terms } = order;
    const sale = (yield* payments.sales([checkoutId])).get(checkoutId);
    const from = terms.stockedBy === null ? null : source(terms.stockedBy);
    const priced = from && (yield* from.review({ buyer, quoteId: terms.reference }));
    return {
      ...order,
      linkAvailable,
      giftReturned: priced?.giftReturned ?? 0,
      balance: sale?.balance ?? null,
      delivery: sale?.delivery ?? null,
      needs: sale?.needs ?? [],
    } satisfies StaffOrder;
  });

  const get = Effect.fnUntraced(function* (orderId: string) {
    const order = yield* find(eq(orders.orderId, orderId));
    return order && (yield* detail(order));
  });

  const list = Effect.fnUntraced(function* ({ q, status, cursor, limit = 25 }: OrderList) {
    const text = q?.trim();
    const found = yield* select(
      and(
        text ? matches(text) : undefined,
        status && eq(orders.status, status),
        cursor === undefined
          ? undefined
          : sql`(${orders.createdAt}, ${orders.orderId}) < (
              SELECT created_at, order_id FROM orders_records WHERE order_id = ${cursor})`,
      ),
      limit + 1,
    );
    const page = found.slice(0, limit);
    const sales = yield* payments.sales(page.map(({ checkoutId }) => checkoutId));
    return {
      items: page.map(({ terms, ...order }) => ({
        orderId: order.orderId,
        checkoutId: order.checkoutId,
        createdAt: order.createdAt,
        status: order.status,
        amount: order.amount,
        currency: order.currency,
        refunded: order.refunded,
        title: terms.lines.find(({ kind }) => kind === "physical")?.title ?? "",
        giftCard: terms.giftCard,
        delivery: terms.delivery.kind,
        stockReturn: order.stockReturn,
        balance: sales.get(order.checkoutId)?.balance ?? null,
      })),
      nextCursor: found.length > limit ? (page.at(-1)?.orderId ?? null) : null,
    } satisfies OrderPage;
  });

  /** Repeating a change with the revision it was made for returns the first result. */
  const update = Effect.fnUntraced(function* (change: OrderChange) {
    const { orderId, revision } = change;
    const order = yield* find(eq(orders.orderId, orderId));
    if (!order) return { status: "missing" } satisfies OrderUpdate;
    const command = encodeChange(change);
    const reviewed = and(eq(orders.orderId, orderId), eq(orders.revision, revision));
    if (order.revision === revision) {
      const next = transition(order, change);
      if (!next) return { status: "invalid" } satisfies OrderUpdate;
      const back = restoration(order, change);
      const save: Statement[] = back ? [yield* saveRestock(jobs, orderId)] : [];
      yield* batch([
        db.run(sql`INSERT INTO ${actions} (order_id, revision, command, restore)
          SELECT order_id, revision, ${command}, ${back && encodeRestoration(back)}
          FROM ${orders} WHERE ${reviewed}`),
        db
          .update(orders)
          .set({
            status: next.status,
            tracking: next.tracking,
            returned: encodeReturned(next.returned),
            revision: crypto.randomUUID(),
          })
          .where(reviewed),
        ...save,
      ]);
    }
    const [accepted] = yield* run(
      db
        .select({ orderId: actions.orderId })
        .from(actions)
        .where(
          and(
            eq(actions.orderId, orderId),
            eq(actions.revision, revision),
            eq(actions.command, command),
          ),
        ),
    );
    if (!accepted) return { status: "conflict" } satisfies OrderUpdate;
    const current = yield* get(orderId);
    return (
      current ? { status: "updated", order: current } : { status: "missing" }
    ) satisfies OrderUpdate;
  });

  return { list, get, update };
}
