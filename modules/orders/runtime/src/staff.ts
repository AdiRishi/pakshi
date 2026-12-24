import type { Payments, QuoteSource } from "@pakshi/payment-service";
import type { Database } from "@pakshi/runtime";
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

import type { SaveChange } from "./changes.js";
import { events, restoration, transition } from "./lifecycle.js";
import type { Records, SavedOrder } from "./records.js";
import { actions, orders } from "./tables.js";

const encodeChange = Schema.encodeSync(Schema.fromJsonString(OrderChange));

const contains = (value: SQL, text: string) => sql`instr(lower(${value}), lower(${text}))`;
const matches = (text: string) => sql`(${contains(sql`${orders.orderId}`, text)}
  OR ${contains(sql`${orders.checkoutId}`, text)} OR ${contains(sql`${orders.buyer}`, text)}
  OR ${contains(sql`${orders.paymentId}`, text)} OR ${contains(sql`${orders.tracking}`, text)}
  OR CAST(${orders.number} AS TEXT) = ${text.replace(/^#/u, "")}
  OR ${contains(sql`json_extract(contact, '$.name')`, text)}
  OR ${contains(sql`json_extract(contact, '$.email')`, text)}
  OR ${contains(sql`json_extract(contact, '$.phone')`, text)}
  OR ${contains(sql`json_extract(terms, '$.delivery.address.name')`, text)}
  OR ${contains(sql`json_extract(terms, '$.reference')`, text)}
  OR EXISTS (SELECT 1 FROM json_each(terms, '$.lines') line
    WHERE ${contains(sql`json_extract(line.value, '$.title')`, text)}
      OR ${contains(sql`json_extract(line.value, '$.variantTitle')`, text)}
      OR ${contains(sql`json_extract(line.value, '$.sku')`, text)}
      OR ${contains(sql`json_extract(line.value, '$.variantId')`, text)}))`;

export const matching = ({ q, status }: Pick<OrderList, "q" | "status">) => {
  const text = q?.trim();
  return and(text ? matches(text) : undefined, status && eq(orders.status, status));
};

export function openStaff(
  { db, run }: Database["Service"],
  save: SaveChange,
  { find, page }: Records,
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

  const list = Effect.fnUntraced(function* (query: OrderList) {
    const { items, nextCursor } = yield* page(matching(query), query);
    const sales = yield* payments.sales(items.map(({ checkoutId }) => checkoutId));
    return {
      items: items.map(({ terms, ...order }) => ({
        orderId: order.orderId,
        number: order.number,
        contact: order.contact,
        checkoutId: order.checkoutId,
        createdAt: order.createdAt,
        status: order.status,
        amount: order.amount,
        currency: order.currency,
        refunded: order.refunded,
        title: terms.lines.find(({ kind }) => kind === "physical")?.title ?? "",
        others: terms.lines.length - 1,
        giftCard: terms.giftCard,
        delivery: terms.delivery.kind,
        stockReturn: order.stockReturn,
        balance: sales.get(order.checkoutId)?.balance ?? null,
      })),
      nextCursor,
    } satisfies OrderPage;
  });

  /** Repeating a change with the revision it was made for returns the first result. */
  const update = Effect.fnUntraced(function* (change: OrderChange) {
    const { orderId, revision } = change;
    const order = yield* find(eq(orders.orderId, orderId));
    if (!order) return { status: "missing" } satisfies OrderUpdate;
    const command = encodeChange(change);
    if (order.revision === revision) {
      const next = transition(order, change);
      if (!next) return { status: "invalid" } satisfies OrderUpdate;
      const event = events[change.action];
      yield* save(order, { next, command, restore: restoration(order, change), event });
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
