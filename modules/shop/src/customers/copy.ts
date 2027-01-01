import type { Subject } from "@repo/accounts/contract";
import { Database, isOneOf, readCopyRows, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { parcelsOf } from "../orders/parcels.ts";
import { BillingText, linesOf, OrderRow, statusOf } from "../orders/rows.ts";
import { begunBy, cartsOf } from "./orders-of.ts";

const readOrders = rowsOf(Schema.Struct({ ...OrderRow.fields, billing: BillingText }));

export const copyOrders = Effect.fnUntraced(function* (who: Subject) {
  const { sql } = yield* Database;
  const orders = yield* readOrders(sql`SELECT o.*, s.billing
    FROM shop_order_details o LEFT JOIN shop_order_sales s ON s.order_id = o.id
    WHERE person_id = ${who.account} OR (${begunBy(sql, who)}) ORDER BY updated_at`);
  const ids = orders.map(({ id }) => id);
  const lines = yield* linesOf(ids);
  const parcels = yield* parcelsOf(ids);
  const returns = yield* readCopyRows(sql`SELECT order_id, things, amount, at
    FROM shop_returns WHERE ${isOneOf(sql, "order_id", ids)}`);
  const returnRequests =
    yield* readCopyRows(sql`SELECT order_id, parcel, things, reason, shipping, deduction,
    state, CASE WHEN state <> 'pending' THEN message END AS message, at
    FROM shop_return_requests WHERE ${isOneOf(sql, "order_id", ids)}`);
  const cart =
    yield* readCopyRows(sql`SELECT title, variant, options, price, note, quantity, added_at
    FROM shop_cart_lines WHERE owner IN (${cartsOf(sql, who)})`);
  return {
    data: {
      shop: {
        cart,
        returns,
        returnRequests,
        orders: orders.map((order) => ({
          id: order.id,
          number: order.reference,
          placedAt: order.placed_at,
          paidAt: order.paid_at,
          cancelledAt: order.cancelled_at,
          status: statusOf(order),
          currency: order.currency,
          ...((order.email === null || who.addresses.includes(order.email.toLowerCase())) && {
            ...Struct.pick(order, ["name", "email", "phone", "recipient", "address", "country"]),
            billing: order.billing ?? order.draft_billing,
          }),
          code: order.code,
          lines: lines.get(order.id) ?? [],
          parcels: (parcels.get(order.id) ?? []).map(
            ({ number, state, tracking, sent_at, reported_at, things }) => ({
              number,
              state,
              tracking,
              sentAt: sent_at,
              reportedAt: reported_at,
              things,
            }),
          ),
        })),
      },
    },
  };
});
