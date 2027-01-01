import { moneyText } from "@repo/definition/numbers";
import { readerOf } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { ask, Database, isOneOf, staffReader } from "@repo/module/runtime";
import { refundsOf } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { offeredBy } from "../catalogue/product.ts";
import type { orders as contract, OrderShown } from "../contract/orders.ts";
import { findBookings, waitingLabels } from "../couriers/rows.ts";
import { bringsCash, cashFor, dueAtDoor, ridesAlong } from "../orders/cash.ts";
import { showFunding } from "../orders/funding.ts";
import {
  isStranded,
  type ParcelRow,
  linesIn,
  parcelsOf,
  parcelsOfOrder,
} from "../orders/parcels.ts";
import { unitsOf } from "../orders/pieces.ts";
import { requestsOf, returnsFor, expected, receivedByParcel } from "../orders/requests.ts";
import {
  buyerUnits,
  buyerReturns,
  afterLateDelivery,
  readReturns,
  recoveredParcels,
} from "../orders/returned.ts";
import {
  costOf,
  findOrders,
  hereOf,
  isReleased,
  itemsIn,
  type LineRow,
  type OrderRow,
  linesOf,
  linesOfOrder,
  type ReleasedOrder,
  presentAddress,
  recipientOf,
  stillTheirs,
  toSendOf,
  withBuyer,
} from "../orders/rows.ts";
import { missingOf, notHere } from "../stock/allocation.ts";
import { readLocations } from "../stock/locations.ts";
import { canChangeBeforeBalance } from "./change.ts";
import { orderFlags, orderAccess, orderLine } from "./lines.ts";
import { orderNamed } from "./refuse.ts";
import { canLeaveOut, canRefundUnsent } from "./returns.ts";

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
  const lines = yield* linesOfOrder(id);
  const payments = yield* ask(orderMoney, "of", { order: id });
  const missing = yield* missingOf([id]);
  const labels = yield* waitingLabels([id]);
  const flags = yield* orderFlags([id]);
  const pictureOf = yield* picturesOf(order, itemsIn(lines));
  const { isBack, problems } = yield* refundsOf(
    payments.filter((p) => p.state === "paid" && !p.isMistaken).map((p) => p.id),
  );
  const parcels = yield* parcelsOfOrder(id);
  const returns = yield* readReturns(
    sql`SELECT * FROM shop_returns
      WHERE order_id = ${id} ORDER BY at`,
  );
  const received = yield* buyerReturns(id);
  const requests = yield* requestsOf(id);
  const returned = receivedByParcel(received);
  const late = recoveredParcels(lines, parcels);
  const returnable = (parcel: ParcelRow, thing: ParcelRow["things"][number]) =>
    buyerUnits(
      parcel.state,
      thing.quantity,
      parcel.assigned[thing.line] ?? 0,
      late.includes(parcel),
    ) -
    returned(parcel.number, thing.line) -
    expected(requests, parcel.number, thing.line);
  const current = yield* afterLateDelivery(lines, late, received);
  const access = yield* orderAccess;
  const choice = access.edits
    ? yield* returnsFor(
        order,
        lines,
        parcels,
        returned,
        requests,
        "staff",
        yield* Clock.currentTimeMillis,
      )
    : null;
  const { locale } = yield* staffReader;
  const money = (minorUnits: number) => access.money(minorUnits, order.currency);
  const { subtotal, discount, delivery, fee, tax } = costOf(lines);
  const due = dueAtDoor(order, lines, parcels);
  const funding = access.payments ? yield* showFunding(order, lines, due, payments) : null;
  return {
    ...orderLine(access, order, lines, funding, missing, flags(id), labels.get(id) ?? null),
    language: order.language,
    phone: access.contacts ? order.phone : null,
    recipient: access.contacts ? order.recipient : null,
    canChangeBeforeBalance: access.contacts && canChangeBeforeBalance(order),
    address: access.contacts ? presentAddress(order.address, recipientOf(order), locale) : null,
    accountId: access.contacts ? order.account_id : null,
    personId: access.contacts ? order.person_id : null,
    lines: itemsIn(current).map((line) => ({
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
    subtotal: money(subtotal),
    discount: order.code === null ? null : { code: order.code, amount: money(discount) },
    deliveryPrice: money(delivery.price),
    deliveryLocation: order.delivery_location,
    deliveryHelp: order.delivery_help,
    tax: tax === null ? null : money(tax),
    paidAt: order.paid_at,
    paid: funding?.paid ?? { $money: null },
    funding,
    isReleased: isReleased(order),
    payUntil: order.status === "placed" ? order.pay_until : null,
    parcels: parcels.map((parcel) => ({
      id: parcel.id,
      number: parcel.number,
      state: parcel.state,
      things: parcel.things.map((thing) => ({
        ...thing,
        returned: returned(parcel.number, thing.line),
        returnable: returnable(parcel, thing),
      })),
      tracking: parcel.tracking,
      trackingUrl: parcel.tracking_url,
      courier: parcel.courier,
      address: access.contacts ? presentAddress(parcel.address, parcel.recipient, locale) : null,
      picks: parcel.picks,
      trackingHistory: access.contacts ? parcel.tracking_history : [],
      packedAt: parcel.packed_at,
      sentAt: parcel.sent_at,
      toldAt: parcel.told_at,
      collect: parcel.collect === null ? null : money(parcel.collect),
      reportedAt: parcel.state === "sent" ? null : parcel.reported_at,
      isUnseen: parcel.state === "back" && parcel.looked_at === null,
      arrivedAt: parcel.arrived_at,
      lateDeliveryAt: parcel.late_delivery_at,
      latePaymentId: access.payments && parcel.late_cash ? parcel.cash_payment : null,
      canReturnLate:
        isStranded(parcel) && parcel.things.some((thing) => returnable(parcel, thing) > 0),
      observations: parcel.observations,
      decided: parcel.decided,
    })),
    cancelledAt: order.cancelled_at,
    cancellationApproval: access.payments ? order.cancellation_approval : null,
    payment: access.payments ? order.payment_id : null,
    payBy: order.pay_by,
    fee: fee && { title: fee.title, amount: money(fee.price) },
    due: due === null ? null : money(due),
    isBack,
    refundProblems: problems,
    canLeaveOut: canLeaveOut(order, lines),
    canRefundUnsent: canRefundUnsent(order),
    ...(choice && (requests.length || choice.offers.length) && { returnRequests: choice }),
    ...(access.edits &&
      parcels.length && {
        receivingLocations: (yield* readLocations)
          .filter((row) => row.active)
          .map(({ id, name }) => ({ id, name })),
      }),
    returns: returns.map(
      ({
        id,
        origin: from,
        resolution,
        revision,
        things,
        amount,
        at,
        by,
        parcel,
        request,
        location,
      }) => ({
        ...(request && { request }),
        ...(location && { location }),
        id,
        from,
        resolution,
        inspected: revision !== null,
        at,
        by,
        neverLeft: from === "shelf",
        parcel,
        things,
        amount: amount === null ? null : money(amount),
      }),
    ),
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
  preview,
}: InputOf<typeof contract, "slips">) {
  const { sql } = yield* Database;
  const { payments } = yield* orderAccess;
  const found = (yield* findOrders(isOneOf(sql, "id", orders))).filter(isReleased);
  const ids = found.map(({ id }) => id);
  const lines = yield* linesOf(ids);
  const missing = yield* missingOf(ids);
  const booked = new Map(
    (yield* findBookings(
      sql`${isOneOf(sql, "b.order_id", orders)} AND b.parcel IS NULL AND b.state = 'booked'`,
    )).map(({ order_id, items }) => [order_id, items]),
  );
  const printed: [string, number][] = [];
  const parcels = yield* parcelsOf(ids);
  const forOrder = (order: ReleasedOrder) => {
    const all = lines.get(order.id) ?? [];
    const own = parcels.get(order.id) ?? [];
    const waits = toSendOf(order, all);
    const { locale } = readerOf(order.language, {});
    const slip = (
      things: readonly LineRow[],
      later: readonly LineRow[],
      collect: number | null,
      destination: Pick<OrderRow, "address" | "name"> = {
        name: recipientOf(order),
        address: order.address,
      },
    ) => ({
      number: String(order.reference),
      name: destination.name ?? "",
      address: presentAddress(destination.address, destination.name, locale),
      delivery: costOf(all).delivery.title,
      language: order.language,
      paidAt: order.released_at,
      cashDue: Boolean(collect),
      collect: payments && collect ? moneyText(collect, order.currency, locale) : null,
      things: things.map(slipped),
      later: later.map(slipped),
    });
    const sentSlip = (parcel: (typeof own)[number]) =>
      slip(linesIn(parcel, all), waits, bringsCash(parcel) ? parcel.collect : null, {
        name: parcel.recipient,
        address: parcel.address,
      });
    if (only && "parcel" in only) {
      const parcel = own.find(({ id }) => id === only.parcel);
      return parcel ? [sentSlip(parcel)] : [];
    }
    if (!waits.length) {
      const out = own.filter(bringsCash);
      if (out.length) return out.map(sentSlip);
      return [slip(stillTheirs(order, all), [], null)];
    }
    const chosen = booked.get(order.id) ?? (only && "items" in only ? only.items : null);
    const things: LineRow[] = [];
    const later: LineRow[] = [];
    for (const line of itemsIn(all)) {
      const left = hereOf(line);
      const quantity = Math.min(
        left - notHere(missing(line)),
        chosen ? unitsOf(chosen, line.id) : left,
      );
      printed.push([line.id, quantity]);
      if (quantity > 0) things.push({ ...line, quantity });
      if (quantity < left) later.push({ ...line, quantity: left - quantity });
    }
    const collect =
      things.length && order.paid_at === null
        ? cashFor(order, all, own, (line) =>
            ridesAlong(line)
              ? line.quantity
              : (things.find(({ id }) => id === line.id)?.quantity ?? 0),
          )
        : null;
    return [slip(things, later, collect)];
  };
  const slips = new Map(found.map((order) => [order.id, forOrder(order)]));
  if (!preview && printed.length)
    yield* sql`UPDATE shop_order_lines SET on_slip = j.value ->> 1
      FROM json_each(${JSON.stringify(printed)}) j WHERE shop_order_lines.id = j.value ->> 0`;
  return orders.flatMap((id) => slips.get(id) ?? []);
});
