import type { InputOf } from "@repo/module/contract";
import { Call, checkPerson, Database, hash, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { parcelsOf, type ParcelRow } from "../orders/parcels.ts";
import { samePieces } from "../orders/pieces.ts";
import { requestsOf, returnsFor, receivedByParcel } from "../orders/requests.ts";
import { buyerReturns } from "../orders/returned.ts";
import { linesOf, type OrderRow } from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { forStaff } from "../texts/staff/index.ts";
import { placedOrder } from "./refuse.ts";

const changed = staffRefusal("condition", forStaff.said("order.changed"));
const notify = Effect.fnUntraced(function* (order: string, request: string) {
  yield* yield* emailBuyer(order, { about: "return", parcel: null, request });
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
) {
  if (new Set(things.map((item) => item.line)).size !== things.length) return yield* changed;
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
      return yield* changed;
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
    return yield* changed;
  const lines = (yield* linesOf([order.id])).get(order.id) ?? [];
  const { offers } = yield* returnsFor(
    order,
    lines,
    parcels,
    receivedByParcel(yield* buyerReturns(order.id)),
    rows,
    source,
  );
  const offer = offers.find((choice) => choice.parcel === parcel);
  if (
    !offer ||
    things.some(
      ({ line, quantity }) =>
        !offer.things.some((item) => item.line === line && quantity <= item.quantity),
    )
  )
    return yield* changed;
  const { sql } = yield* Database;
  const id = crypto.randomUUID();
  yield* sql`INSERT INTO shop_return_requests ${sql.insert({
    id,
    order_id: order.id,
    once: key,
    source,
    parcel,
    things: JSON.stringify(things),
    reason,
    shipping,
    deduction,
    state: policy.automatic ? "approved" : "pending",
    message: option.instructions,
    at: yield* Clock.currentTimeMillis,
  })}`;
  if (policy.automatic) yield* notify(order.id, id);
  return { id };
});

export const requestReturn = Effect.fn("orders.requestReturn")(function* ({
  id,
  ...input
}: InputOf<typeof orders, "request_return">) {
  yield* checkPerson("orders.edit");
  return yield* recordRequest(
    yield* placedOrder(id),
    (yield* parcelsOf([id])).get(id) ?? [],
    "staff",
    input,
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
  if (!row) return yield* changed;
  if (row.state !== "pending") {
    if ((row.state === "received" ? "approved" : row.state) === decision && row.message === message)
      return;
    return yield* changed;
  }
  const { sql } = yield* Database;
  yield* sql`UPDATE shop_return_requests SET state=${decision}, message=${message} WHERE id=${request}`;
  yield* notify(id, request);
}, transaction);
