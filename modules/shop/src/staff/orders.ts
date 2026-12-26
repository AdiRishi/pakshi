import { readerOf } from "@repo/definition/texts";
import { moneyText } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { checkRows, Database, staffReader } from "@repo/module/runtime";
import { refundsOf } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { offeredBy } from "../catalogue/product.ts";
import type { orders as contract, OrderShown } from "../contract/orders.ts";
import { cashFor, dueAtDoor, ridesAlong } from "../orders/cash.ts";
import { linesIn, parcelsOf } from "../orders/parcels.ts";
import {
  costOf,
  findOrders,
  hereOf,
  isReleased,
  itemsIn,
  type LineRow,
  linesOf,
  type OrderRow,
  presentAddress,
  stillTheirs,
  toSendOf,
  withBuyer,
} from "../orders/rows.ts";
import { notedAmong, orderLine, refundedOf } from "./lines.ts";
import { missingOf } from "./missing.ts";
import { orderNamed } from "./refuse.ts";
import { canLeaveOut } from "./returns.ts";

const Things = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({ line: Schema.String, quantity: Schema.Int, restock: Schema.Boolean }),
  ),
);
const checkReturns = checkRows(
  Schema.Struct({
    things: Things,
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
  const { discount, delivery, fee, tax } = costOf(lines);
  const due = dueAtDoor(order, lines, parcels);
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
      missing: missing(line),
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
    isReleased: isReleased(order),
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
      collect: parcel.collect === null ? null : money(parcel.collect),
      reportedAt: parcel.state === "sent" ? null : parcel.reported_at,
      isUnseen: parcel.state === "back" && parcel.looked_at === null,
      arrivedAt: parcel.arrived_at,
      decided: parcel.decided,
    })),
    cancelledAt: order.cancelled_at,
    payment: order.payment_id,
    payBy: order.pay_by,
    fee: fee && { title: fee.title, amount: money(fee.price) },
    due: due === null ? null : money(due),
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
  const found = (yield* findOrders(sql`id IN (${wanted})`)).filter(isReleased);
  const ids = found.map(({ id }) => id);
  const lines = yield* linesOf(ids);
  const missing = yield* missingOf(ids);
  const parcels = yield* parcelsOf(ids);
  /** What goes in now, and what comes later because it isn't there or somebody left it here. */
  const packed = (order: OrderRow) => {
    const all = lines.get(order.id) ?? [];
    const waits = toSendOf(order, all);
    if (only && "parcel" in only) {
      const parcel = parcels.get(order.id)?.find(({ id }) => id === only.parcel);
      return { things: parcel ? linesIn(parcel, all) : [], later: waits };
    }
    if (!waits.length) return { things: stillTheirs(order, all), later: [] };
    const chosen = only && "items" in only ? only.items : null;
    const now = (line: LineRow) =>
      chosen
        ? Math.min(line.quantity, chosen.find((one) => one.line === line.id)?.quantity ?? 0)
        : line.quantity - missing(line);
    const some = (of: (line: LineRow) => number) =>
      waits.map((line) => ({ ...line, quantity: of(line) })).filter(({ quantity }) => quantity > 0);
    return {
      things: some(now),
      later: some((line) => line.quantity - now(line)),
    };
  };
  /** What stands on the parcel for whoever brings it. The buyer reads it, so it is in their language. */
  const collectOf = (order: OrderRow) => {
    const all = lines.get(order.id) ?? [];
    const own = parcels.get(order.id) ?? [];
    const known = only && "parcel" in only ? own.find(({ id }) => id === only.parcel) : null;
    const { things } = packed(order);
    const collect = known
      ? known.collect
      : order.paid_at === null && toSendOf(order, all).length > 0
        ? cashFor(order, all, own, (line) =>
            ridesAlong(line)
              ? line.quantity
              : (things.find(({ id }) => id === line.id)?.quantity ?? 0),
          )
        : null;
    const { locale } = readerOf(order.language, {});
    return collect ? moneyText(collect, order.currency, locale) : null;
  };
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
        paidAt: order.released_at,
        collect: collectOf(order),
        things: packed(order).things.map(slipped),
        later: packed(order).later.map(slipped),
      },
    ]),
  );
  return orders.flatMap((id) => slips.get(id) ?? []);
});
