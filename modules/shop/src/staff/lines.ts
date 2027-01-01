import { fromWire } from "@repo/definition/numbers/server";
import { wireMoney } from "@repo/definition/wire";
import { Call, mayDo, seesAmounts, Database, findNoted, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ListedOrder } from "../contract/orders.ts";
import { parcelsThatWait } from "../orders/parcels.ts";
import {
  costOf,
  type LineRow,
  namedItems,
  type OrderRow,
  statusOf,
  stillTheirs,
  toSendOf,
} from "../orders/rows.ts";
import type { Shortage } from "../stock/allocation.ts";

const readReviews = rowsOf(
  Schema.Struct({
    id: Schema.String,
    review: Schema.Literals(["parcel", "return"]),
  }),
);

export const orderFlags = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const ids = sql<object>`SELECT value FROM json_each(${JSON.stringify(orders)})`;
  const isNoted = yield* findNoted({ kind: "order", ids });
  const rows = yield* readReviews(sql`SELECT order_id AS id, 'return' AS review
    FROM shop_returns WHERE order_id IN (${ids}) AND revision IS NOT NULL AND resolution IS NULL
    UNION ALL SELECT order_id, 'return' FROM shop_return_requests WHERE order_id IN (${ids})
      AND state IN ('pending','approved')
    UNION ALL SELECT order_id, 'parcel' FROM shop_parcels
    WHERE order_id IN (${ids}) AND ${sql.literal(parcelsThatWait)}`);
  const reviews = new Map(rows.map(({ id, review }) => [id, review]));
  return (id: string) => ({ hasNotes: isNoted(id), review: reviews.get(id) ?? null });
});

export const orderAccess = Effect.map(Call, (call) => {
  const staff = call.staff ?? call.pressedBy;
  const payments = seesAmounts({ staff, release: call.release });
  const edits = (call.actor === "business" && !staff) || mayDo(staff, "orders.edit");
  return {
    payments,
    edits,
    contacts: edits || mayDo(staff, "people.read"),
    money: (amount: number, currency: string) =>
      payments ? wireMoney(amount, currency) : { $money: null },
  };
});

/** An order as every list of staff has it. */
export const orderLine = (
  access: Effect.Success<typeof orderAccess>,
  order: OrderRow,
  lines: readonly LineRow[],
  funding: ListedOrder["funding"],
  missingOf: (line: LineRow) => Shortage,
  flags: Pick<ListedOrder, "hasNotes" | "review">,
  label: ListedOrder["label"],
): ListedOrder => {
  const { total, delivery } = costOf(lines);
  const waiting = toSendOf(order, lines);
  const refunded = funding ? fromWire(funding.refunded).plus(fromWire(funding.goingBack)).units : 0;
  return {
    id: order.id,
    revision: order.revision,
    number: order.reference,
    status: statusOf(order),
    fulfilment: order.fulfilment_state,
    funding,
    missing: lines.reduce((sum, line) => sum + missingOf(line).missing, 0),
    waiting: lines.reduce((sum, line) => sum + missingOf(line).waiting, 0),
    comesOn:
      lines
        .flatMap((line) => missingOf(line).comesOn ?? [])
        .sort()
        .at(-1) ?? null,
    ...flags,
    label,
    buyer: access.contacts
      ? { name: order.name ?? "", email: order.email ?? "" }
      : { name: "", email: "" },
    things: namedItems(waiting.length ? waiting : stillTheirs(order, lines)),
    town: access.contacts ? (order.address?.city ?? null) : null,
    delivery: delivery.title,
    total: access.money(total, order.currency),
    isDueAtDoor: order.pay_by === "cash" && order.paid_at === null && order.status === "placed",
    refunded: refunded > 0 ? access.money(refunded, order.currency) : null,
    at: order.placed_at ?? order.updated_at,
  };
};
