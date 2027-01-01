import { readerOf } from "@repo/definition/texts";
import { wireDate, wireMoney } from "@repo/definition/wire";
import { Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { currentBuyer } from "../cart/owner.ts";
import type { Order } from "../contract/index.ts";
import { orderUrl } from "../order-page/url.ts";
import { shopOfSite } from "../site.ts";
import { missingOf, onShelf } from "../stock/allocation.ts";
import { dueAtDoor } from "./cash.ts";
import { hasLeft, linesIn, type ParcelRow, parcelsOf } from "./parcels.ts";
import { afterLateDelivery, recoveredParcels } from "./returned.ts";
import {
  findOrders,
  costOf,
  itemsIn,
  linesOf,
  orderById,
  presentAddress,
  recipientOf,
  type LineRow,
  type OrderRow,
  siteStatusOf,
  statusOf,
} from "./rows.ts";
import { stockForBuyer } from "./stock-notice.ts";

/** An account with more has a list in Studio. */
const mostOfMine = 100;

/** An order as the site gets it. */
export const presentOrder = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  parcels: readonly ParcelRow[],
  shortages?: Effect.Success<ReturnType<typeof missingOf>>,
) {
  const missing = shortages ?? (yield* missingOf([order.id]));
  const { discount, delivery, fee, total } = costOf(lines);
  const due = dueAtDoor(order, lines, parcels);
  return {
    id: order.id,
    number: String(order.reference),
    url: (yield* orderUrl(order)).href,
    status: siteStatusOf(statusOf(order), order.paid_at !== null),
    lines: itemsIn(yield* afterLateDelivery(lines, recoveredParcels(lines, parcels))).map(
      ({
        id,
        product,
        variant,
        sku,
        price,
        title,
        options,
        quantity,
        cancelled,
        sent,
        returned,
        note,
        value,
      }) => ({
        id,
        productId: product ?? "",
        variantId: variant ?? "",
        sku,
        price: wireMoney(price, order.currency),
        title,
        options,
        quantity,
        ...stockForBuyer(order.status === "placed" ? missing({ id }) : onShelf),
        cancelled,
        sent,
        returned,
        note: note || null,
        total: wireMoney(value, order.currency),
      }),
    ),
    discount:
      order.code === null
        ? null
        : { code: order.code, amount: wireMoney(discount, order.currency) },
    delivery: wireMoney(delivery.price, order.currency),
    total: wireMoney(total, order.currency),
    address: presentAddress(order.address, recipientOf(order), readerOf(order.language, {}).locale),
    fee: fee && wireMoney(fee.price, order.currency),
    payBy: order.pay_by,
    due: due === null ? null : wireMoney(due, order.currency),
    buyer: { name: order.name ?? "", email: order.email ?? "", phone: order.phone },
    accountId: order.account_id,
    parcels: parcels.filter(hasLeft).map((parcel) => ({
      number: parcel.number,
      things: linesIn(parcel, lines).map(({ id, title, options, quantity }) => ({
        line: id,
        title,
        options,
        quantity,
      })),
      tracking: parcel.tracking,
      trackingUrl: parcel.tracking_url,
      courier: parcel.courier,
      history: parcel.observations
        .filter((one) => one.applied)
        .map(({ state, at }) => ({
          state,
          at: wireDate(new Date(at)),
        })),
      sentAt: wireDate(new Date(parcel.sent_at ?? order.updated_at)),
      state: parcel.state === "packed" ? "sent" : parcel.state,
      reportedAt: parcel.reported_at === null ? null : wireDate(new Date(parcel.reported_at)),
    })),
    createdAt: wireDate(new Date(order.placed_at ?? order.updated_at)),
  } satisfies Order;
});

/** Gives a function that presents these orders, with their lines and parcels. */
export const presenterFor = Effect.fnUntraced(function* (orders: readonly string[]) {
  const lines = yield* linesOf(orders);
  const parcels = yield* parcelsOf(orders);
  const missing = yield* missingOf(orders);
  return (order: OrderRow) =>
    presentOrder(order, lines.get(order.id) ?? [], parcels.get(order.id) ?? [], missing);
});

export const oneOrder = Effect.fn("orders.one")(function* ({ id }: { readonly id: string }) {
  const order = yield* orderById(id);
  if (!order || order.placed_at === null) return null;
  return yield* (yield* presenterFor([id]))(order);
});

export const listMine = Effect.fn("shop.orders.mine")(function* () {
  const { sql } = yield* Database;
  yield* shopOfSite;
  const { visitor } = yield* Call;
  const { accountId } = yield* currentBuyer;
  if (!visitor || accountId === null) return [];
  const orders = yield* findOrders(sql`account_id = ${accountId} AND placed_at IS NOT NULL
    ORDER BY placed_at DESC LIMIT ${mostOfMine}`);
  return yield* Effect.forEach(orders, yield* presenterFor(orders.map(({ id }) => id)));
});
