import { readerOf } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database, staffReader } from "@repo/module/runtime";
import { refundsOf } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { offeredBy } from "../catalogue/product.ts";
import type { orders as contract, OrderShown } from "../contract/orders.ts";
import {
  costOf,
  findOrders,
  isPaid,
  itemsIn,
  type LineRow,
  linesOf,
  type OrderRow,
  presentAddress,
  stillTheirs,
} from "../orders/rows.ts";
import { notedAmong, orderLine, refundedOf } from "./lines.ts";
import { missingOf } from "./missing.ts";
import { orderNamed } from "./refuse.ts";
import { canComeBack } from "./returns.ts";

const Things = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({ line: Schema.String, quantity: Schema.Int, restock: Schema.Boolean }),
  ),
);
const readThings = Schema.decodeSync(Things);

interface ReturnRow {
  readonly things: string;
  readonly amount: number | null;
  readonly at: number;
  readonly by: string | null;
}

/** The pictures of some things as they are online now, by the ID of the variant. */
const picturesOf = Effect.fnUntraced(function* (order: OrderRow, lines: readonly LineRow[]) {
  const products = lines.flatMap(({ product }) => product ?? []);
  const offered = yield* offeredBy(products, order.language);
  return ({ variant }: LineRow) => offered.get(variant ?? "")?.image ?? null;
});

export const showOrder = Effect.fn("orders.get")(function* ({
  order: name,
}: InputOf<typeof contract, "get">) {
  const { sql } = yield* Database;
  const order = yield* orderNamed(name);
  const { id } = order;
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const refunded = yield* refundedOf([order]);
  const missing = yield* missingOf([id]);
  const isNoted = yield* notedAmong([id]);
  const pictureOf = yield* picturesOf(order, itemsIn(lines));
  const { isBack, problems } = yield* refundsOf(order.payment_id ?? "");
  const returns = yield* sql<ReturnRow>`SELECT things, amount, at, by FROM shop_returns
    WHERE order_id = ${id} ORDER BY at`;
  const money = (minorUnits: number) => wireMoney(minorUnits, order.currency);
  const { discount, delivery, tax } = costOf(lines);
  return {
    ...orderLine(order, lines, refunded(order), missing, isNoted(id)),
    language: order.language,
    phone: order.phone,
    address: presentAddress(order.address, order.name, (yield* staffReader).locale),
    accountId: order.account_id,
    lines: itemsIn(lines).map((line) => ({
      id: line.id,
      product: line.product ?? "",
      variant: line.variant ?? "",
      title: line.title,
      options: line.options,
      sku: line.sku,
      image: pictureOf(line),
      note: line.note || null,
      quantity: line.quantity,
      returned: line.returned,
      left: line.quantity - line.returned,
      missing: missing(line),
      price: money(line.price),
      total: money(line.value),
    })),
    discount: order.code === null ? null : { code: order.code, amount: money(discount) },
    deliveryPrice: money(delivery.price),
    tax: tax === null ? null : money(tax),
    paidAt: order.paid_at,
    payUntil: order.status === "placed" ? order.pay_until : null,
    tracking: order.tracking,
    trackingUrl: order.tracking_url,
    toldAt: order.told_at,
    readyAt: order.collects ? order.packed_at : null,
    sentAt: order.sent_at,
    cancelledAt: order.cancelled_at,
    payment: order.payment_id,
    isBack,
    refundProblems: problems,
    canComeBack: canComeBack(order, lines),
    returns: returns.map(({ things, amount, at, by }) => ({
      at,
      by,
      things: readThings(things),
      amount: amount === null ? null : money(amount),
    })),
  } satisfies OrderShown;
});

export const showSlips = Effect.fn("orders.slips")(function* ({
  orders,
}: InputOf<typeof contract, "slips">) {
  const { sql } = yield* Database;
  const wanted = sql`SELECT value FROM json_each(${JSON.stringify(orders)})`;
  const found = (yield* findOrders(sql`id IN (${wanted})`)).filter(isPaid);
  const lines = yield* linesOf(found.map(({ id }) => id));
  const slips = new Map(
    found.map((order) => [
      order.id,
      {
        number: String(order.number),
        name: order.name ?? "",
        // It goes to the buyer.
        address: presentAddress(order.address, order.name, readerOf(order.language, {}).locale),
        delivery: costOf(lines.get(order.id) ?? []).delivery.title,
        language: order.language,
        paidAt: order.paid_at,
        things: stillTheirs(lines.get(order.id) ?? []).map(
          ({ title, options, quantity, sku, note }) => ({
            title,
            options,
            quantity,
            sku,
            note: note || null,
          }),
        ),
      },
    ]),
  );
  return orders.flatMap((id) => slips.get(id) ?? []);
});
