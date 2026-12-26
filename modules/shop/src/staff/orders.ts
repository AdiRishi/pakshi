import { readerOf } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { checkRows, Database, staffReader } from "@repo/module/runtime";
import { refundsOf } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { offeredBy } from "../catalogue/product.ts";
import type { orders as contract, OrderShown } from "../contract/orders.ts";
import { linesIn, parcelsOf } from "../orders/parcels.ts";
import {
  costOf,
  findOrders,
  hereOf,
  isPaid,
  itemsIn,
  type LineRow,
  linesOf,
  type OrderRow,
  presentAddress,
  stillTheirs,
  toSendOf,
  withBuyer,
} from "../orders/rows.ts";
import { missingOf, notHere } from "../stock/allocation.ts";
import { notedAmong, orderLine, refundedOf } from "./lines.ts";
import { orderNamed } from "./refuse.ts";
import { canLeaveOut, ReturnedThings } from "./returns.ts";

const checkReturns = checkRows(
  Schema.Struct({
    things: ReturnedThings,
    amount: Schema.NullOr(Schema.Int),
    at: Schema.Int,
    by: Schema.NullOr(Schema.String),
    never_left: Schema.BooleanFromBit,
    parcel: Schema.NullOr(Schema.Int),
  }),
);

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
  const parcels = (yield* parcelsOf([id])).get(id) ?? [];
  const returns = yield* checkReturns(
    yield* sql<object>`SELECT things, amount, at, by, never_left, parcel FROM shop_returns
      WHERE order_id = ${id} ORDER BY at`,
  );
  const money = (minorUnits: number) => wireMoney(minorUnits, order.currency);
  const { discount, delivery, tax } = costOf(lines);
  return {
    ...orderLine(order, lines, refunded(order), missing, isNoted(id)),
    language: order.language,
    phone: order.phone,
    address: presentAddress(order.address, order.name, (yield* staffReader).locale),
    accountId: order.account_id,
    personId: order.person_id,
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
      toSend: order.status === "placed" ? hereOf(line) : 0,
      ...missing(line),
      stranded: line.stranded,
      withBuyer: withBuyer(line),
      returned: line.returned,
      cancelled: line.cancelled,
      price: money(line.price),
      total: money(line.value),
    })),
    discount: order.code === null ? null : { code: order.code, amount: money(discount) },
    deliveryPrice: money(delivery.price),
    tax: tax === null ? null : money(tax),
    paidAt: order.paid_at,
    payUntil: order.status === "placed" ? order.pay_until : null,
    parcels: parcels.map((parcel) => ({
      id: parcel.id,
      number: parcel.number,
      state: parcel.state,
      things: parcel.things,
      tracking: parcel.tracking,
      trackingUrl: parcel.tracking_url,
      packedAt: parcel.packed_at,
      sentAt: parcel.sent_at,
      toldAt: parcel.told_at,
      reportedAt: parcel.state === "sent" ? null : parcel.reported_at,
      isUnseen: parcel.state === "back" && parcel.looked_at === null,
      arrivedAt: parcel.arrived_at,
      decided: parcel.decided,
    })),
    cancelledAt: order.cancelled_at,
    payment: order.payment_id,
    isBack,
    refundProblems: problems,
    canLeaveOut: canLeaveOut(order, lines),
    returns: returns.map(({ things, amount, at, by, never_left: neverLeft, parcel }) => ({
      at,
      by,
      neverLeft,
      parcel,
      things,
      amount: amount === null ? null : money(amount),
    })),
  } satisfies OrderShown;
});

const slipped = ({ title, options, quantity, sku, note }: LineRow) => ({
  title,
  options,
  quantity,
  sku,
  note: note || null,
});

export const showSlips = Effect.fn("orders.slips")(function* ({
  orders,
  only,
}: InputOf<typeof contract, "slips">) {
  const { sql } = yield* Database;
  const wanted = sql`SELECT value FROM json_each(${JSON.stringify(orders)})`;
  const found = (yield* findOrders(sql`id IN (${wanted})`)).filter(isPaid);
  const ids = found.map(({ id }) => id);
  const lines = yield* linesOf(ids);
  const missing = yield* missingOf(ids);
  const parcels = only && "parcel" in only ? yield* parcelsOf(ids) : null;
  const printed: [string, number][] = [];
  /** What goes in now, and what comes later because it isn't there or somebody left it here. */
  const packed = (order: OrderRow) => {
    const all = lines.get(order.id) ?? [];
    const waits = toSendOf(order, all);
    if (parcels && only && "parcel" in only) {
      const parcel = parcels.get(order.id)?.find(({ id }) => id === only.parcel);
      return { things: parcel ? linesIn(parcel, all) : [], later: waits };
    }
    if (!waits.length) return { things: stillTheirs(order, all), later: [] };
    const chosen = only && "items" in only ? only.items : null;
    const things: LineRow[] = [];
    const later: LineRow[] = [];
    for (const line of itemsIn(all)) {
      const left = hereOf(line);
      const quantity = Math.min(
        left - notHere(missing(line)),
        chosen ? (chosen.find((one) => one.line === line.id)?.quantity ?? 0) : left,
      );
      printed.push([line.id, quantity]);
      if (quantity > 0) things.push({ ...line, quantity });
      if (quantity < left) later.push({ ...line, quantity: left - quantity });
    }
    return { things, later };
  };
  const slips = new Map(
    found.map((order) => {
      const { things, later } = packed(order);
      return [
        order.id,
        {
          number: String(order.number),
          name: order.name ?? "",
          // It goes to the buyer.
          address: presentAddress(order.address, order.name, readerOf(order.language, {}).locale),
          delivery: costOf(lines.get(order.id) ?? []).delivery.title,
          language: order.language,
          paidAt: order.paid_at,
          things: things.map(slipped),
          later: later.map(slipped),
        },
      ] as const;
    }),
  );
  if (printed.length)
    yield* sql`UPDATE shop_order_lines SET on_slip = j.value ->> 1
      FROM json_each(${JSON.stringify(printed)}) j WHERE shop_order_lines.id = j.value ->> 0`;
  return orders.flatMap((id) => slips.get(id) ?? []);
});
