import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkPerson,
  Database,
  hash,
  readerFor,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { orders } from "../contract/orders.ts";
import { parcelsOfOrder, type ParcelRow } from "../orders/parcels.ts";
import { samePieces } from "../orders/pieces.ts";
import { requestsOf, returnsFor, receivedByParcel } from "../orders/requests.ts";
import { buyerReturns } from "../orders/returned.ts";
import { linesOfOrder, type OrderRow } from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { orderChanged, placedOrder, refuseWith } from "./refuse.ts";

const notify = (order: string, request: string) =>
  emailBuyer(order, { about: "return", parcel: null, request });

const openRequests = rowsOf(Schema.Struct({ id: Schema.String, language: Schema.String }));

/** A shipment can be corrected until the shop has physically received a buyer return. */
export const reverseShipmentReturns = Effect.fnUntraced(function* (parcel: ParcelRow) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const unreceived = refuse(
    forStaff.said("order.cameBack"),
    sql`SELECT 1 FROM shop_return_pieces x JOIN shop_returns r ON r.id=x.inspection
      WHERE x.parcel_id=${parcel.id} AND r.origin='buyer' LIMIT 1`,
  );
  const open = yield* openRequests(sql`SELECT q.id,o.language FROM shop_return_requests q
    JOIN shop_orders o ON o.id=q.order_id WHERE q.order_id=${parcel.order_id}
      AND q.parcel=${parcel.number} AND q.state IN ('pending','approved')`);
  const [first] = open;
  if (!first) return [unreceived];
  const say = forVisitors.in(yield* readerFor(first.language));
  return [
    unreceived,
    sql`UPDATE shop_return_requests SET state='declined',message=${say("return.deliveryChanged")}
      WHERE order_id=${parcel.order_id} AND parcel=${parcel.number} AND state IN ('pending','approved')`,
    ...(yield* Effect.forEach(open, ({ id }) => notify(parcel.order_id, id))),
  ];
});

export const recordRequest = Effect.fnUntraced(function* (
  order: OrderRow,
  parcels: readonly ParcelRow[],
  source: "buyer" | "staff",
  {
    once,
    parcel,
    things,
    reason,
    shipping,
    deduction,
  }: Omit<InputOf<typeof orders, "request_return">, "id">,
  now: number,
) {
  if (new Set(things.map((item) => item.line)).size !== things.length) return yield* orderChanged;
  const key = yield* hash(once);
  const rows = yield* requestsOf(order.id);
  const saved = rows.find((row) => row.once === key && row.source === source);
  if (saved) {
    if (
      saved.parcel !== parcel ||
      saved.reason !== reason ||
      saved.shipping !== shipping ||
      saved.deduction !== deduction ||
      !samePieces(saved.things, things)
    )
      return yield* orderChanged;
    return { id: saved.id };
  }
  const policy = (yield* Call).release.definition.shop?.returns;
  const option = policy?.shipping.find((choice) => choice.name === shipping);
  if (
    !policy ||
    !option ||
    (option.deduction ?? 0) !== deduction ||
    !policy.reasons.includes(reason)
  )
    return yield* orderChanged;
  const lines = yield* linesOfOrder(order.id);
  const { offers } = yield* returnsFor(
    order,
    lines,
    parcels,
    receivedByParcel(yield* buyerReturns(order.id)),
    rows,
    source,
    now,
  );
  const offer = offers.find((choice) => choice.parcel === parcel);
  if (
    !offer ||
    things.some(
      ({ line, quantity }) =>
        !offer.things.some((item) => item.line === line && quantity <= item.quantity),
    )
  )
    return yield* orderChanged;
  const { sql } = yield* Database;
  const id = crypto.randomUUID();
  yield* sql`INSERT INTO shop_return_requests ${sql.insert({
    id,
    order_id: order.id,
    once: key,
    source,
    parcel,
    things: JSON.stringify(
      things.map(({ line, quantity }) => {
        const { title, options } = lines.find((item) => item.id === line)!;
        return { line, quantity, title, options };
      }),
    ),
    reason,
    shipping,
    deduction,
    state: policy.automatic ? "approved" : "pending",
    message: option.instructions,
    at: now,
  })}`;
  if (policy.automatic) yield* yield* notify(order.id, id);
  return { id };
});

export const requestReturn = Effect.fn("orders.requestReturn")(function* ({
  id,
  ...input
}: InputOf<typeof orders, "request_return">) {
  yield* checkPerson("orders.edit");
  return yield* recordRequest(
    yield* placedOrder(id),
    yield* parcelsOfOrder(id),
    "staff",
    input,
    yield* Clock.currentTimeMillis,
  );
}, transaction);

export const decideReturn = Effect.fn("orders.decideReturn")(function* ({
  id,
  request,
  decision,
  message,
}: InputOf<typeof orders, "decide_return">) {
  yield* checkPerson("orders.edit");
  const row = (yield* requestsOf(id)).find((item) => item.id === request);
  if (!row) return yield* orderChanged;
  const state = decision === "closed" ? "declined" : decision;
  if ((row.state === "received" ? "approved" : row.state) === state && row.message === message)
    return;
  // A colleague can have answered since. Only an explicit close takes an approval back.
  if (row.state !== (decision === "closed" ? "approved" : "pending")) return yield* orderChanged;
  if (state === "approved" && (yield* placedOrder(id)).status === "cancelled")
    return yield* staffRefusal("condition", forStaff.said("return.orderCancelled"));
  const { sql } = yield* Database;
  yield* sql`UPDATE shop_return_requests SET state=${state}, message=${message} WHERE id=${request}`;
  yield* yield* notify(id, request);
}, transaction);
