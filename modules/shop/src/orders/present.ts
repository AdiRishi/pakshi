import { readerOf } from "@repo/definition/texts";
import { wireDate, wireMoney } from "@repo/definition/wire";
import { Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { currentBuyer, isTheirs } from "../cart/owner.ts";
import type { Order, ShopInput } from "../contract/index.ts";
import { shopOfSite } from "../site.ts";
import {
  findOrders,
  costOf,
  itemsIn,
  linesOf,
  orderById,
  presentAddress,
  type LineRow,
  type OrderRow,
  siteStatusOf,
} from "./rows.ts";

/** An account with more has a list in Studio. */
const mostOfMine = 100;

/** An order as the site gets it. */
export const presentOrder = (order: OrderRow, lines: readonly LineRow[]): Order => {
  const { discount, delivery, total } = costOf(lines);
  return {
    id: order.id,
    number: String(order.number),
    status: siteStatusOf(order),
    lines: itemsIn(lines).map(({ title, options, quantity, returned, note, value }) => ({
      title,
      options,
      quantity,
      returned,
      note: note || null,
      total: wireMoney(value, order.currency),
    })),
    discount:
      order.code === null
        ? null
        : { code: order.code, amount: wireMoney(discount, order.currency) },
    delivery: wireMoney(delivery.price, order.currency),
    total: wireMoney(total, order.currency),
    address: presentAddress(order.address, order.name, readerOf(order.language, {}).locale),
    buyer: { name: order.name ?? "", email: order.email ?? "" },
    accountId: order.account_id,
    tracking: order.sent_at === null ? null : order.tracking,
    trackingUrl: order.sent_at === null ? null : order.tracking_url,
    createdAt: wireDate(new Date(order.placed_at ?? order.updated_at)),
  };
};

export const getOrder = Effect.fn("shop.orders.get")(function* ({
  id,
}: ShopInput<"shop.orders.get">) {
  yield* shopOfSite;
  const order = yield* orderById(id);
  if (!order || order.status === "draft" || !(yield* isTheirs)(order)) return null;
  return presentOrder(order, (yield* linesOf([id])).get(id) ?? []);
});

export const listMine = Effect.fn("shop.orders.mine")(function* () {
  const { sql } = yield* Database;
  yield* shopOfSite;
  const { visitor } = yield* Call;
  const { accountId } = yield* currentBuyer;
  if (!visitor || accountId === null) return [];
  const orders = yield* findOrders(sql`account_id = ${accountId} AND placed_at IS NOT NULL
    ORDER BY placed_at DESC LIMIT ${mostOfMine}`);
  const lines = yield* linesOf(orders.map(({ id }) => id));
  return orders.map((order) => presentOrder(order, lines.get(order.id) ?? []));
});
