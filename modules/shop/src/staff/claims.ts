import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  checkPerson,
  Database,
  hash,
  mayDo,
  recorded,
  rightsBehind,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import { orderOnHold } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Reason } from "../contract/claims.ts";
import type { orders } from "../contract/orders.ts";
import { waitingLabels } from "../couriers/rows.ts";
import { writeAddress } from "../orders/rows.ts";
import { forStaff } from "../texts/staff/index.ts";
import { placeOf } from "./change.ts";
import { orderChanged, placedOrder } from "./refuse.ts";
import { parcelToReport, reserveReplacement } from "./report.ts";
import { orderForReturn } from "./returns.ts";

const fields = {
  id: Schema.String,
  order: Schema.String,
  at: Schema.Int,
  by: Schema.NullOr(Schema.String),
};
const readClaims = rowsOf(
  Schema.Union([
    Schema.Struct({ ...fields, parcel: Schema.Int, reason: Reason }),
    Schema.Struct({
      ...fields,
      inspection: Schema.String,
      replacement: Schema.String,
      difference: Schema.Int,
    }),
  ]),
);

export const claims = Effect.fn("orders.claims")(function* ({
  id,
}: InputOf<typeof orders, "claims">) {
  yield* checkPerson("orders.read");
  const staff = yield* rightsBehind;
  const amounts = !staff || mayDo(staff, "payments.read");
  const { sql } = yield* Database;
  const { currency } = yield* placedOrder(id);
  const rows = yield* readClaims(sql`SELECT c.id, c.order_id AS "order", c.at, c.by,
    p.number AS parcel, c.reason, c.inspection, c.replacement, c.difference
    FROM shop_claims c LEFT JOIN shop_parcels p ON p.id=c.parcel_id
    WHERE c.order_id=${id} OR c.replacement=${id} ORDER BY c.at, c.id`);
  return rows.map((row) =>
    "parcel" in row
      ? { ...row, kind: "replacement" as const }
      : {
          ...row,
          kind: "exchange" as const,
          difference: amounts ? wireMoney(row.difference, currency) : null,
        },
  );
});

const readDecision = rowsOf(
  Schema.Struct({
    request: Schema.String,
    replacement: Schema.NullOr(Schema.String),
    difference: Schema.NullOr(Schema.Int),
  }),
);

const claimMade = Effect.fnUntraced(function* (once: string) {
  const { sql } = yield* Database;
  const [saved] = yield* readDecision(
    sql`SELECT request,replacement,difference FROM shop_claims WHERE id=${once}`,
  );
  return saved;
});

/** The claim itself proves what staff decided about a parcel or about things that came back. */
export const claimEvidence = (once: string, request: string) => ({
  other: forStaff.said("return.doneBefore"),
  find: Effect.map(
    claimMade(once),
    (saved) => saved && (saved.request === request ? ("same" as const) : ("other" as const)),
  ),
});

/** The order that an exchange made. Whoever reads it again still needs the right to its refund. */
export const exchangeMade = Effect.fnUntraced(function* (once: string) {
  const saved = yield* claimMade(once);
  if (saved?.difference && saved.difference < 0) yield* checkPerson("payments.refund");
  return saved?.replacement ?? (yield* orderChanged);
});

export const claimFields = Effect.fnUntraced(function* (
  order: string,
  once: string,
  request: string,
) {
  return {
    id: once,
    order_id: order,
    request,
    at: yield* Clock.currentTimeMillis,
    by: (yield* rightsBehind)?.name ?? null,
  };
});

export const claimableOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderForReturn(id);
  if (order.status !== "placed") return yield* orderChanged;
  if (yield* orderOnHold({ goods: id })) {
    const staff = yield* rightsBehind;
    const reason =
      staff && !mayDo(staff, "payments.read") ? "order.claimOnHold" : "order.claimDisputed";
    return yield* staffRefusal("condition", forStaff.said(reason));
  }
  return order;
});

export const sendAgain = Effect.fn("orders.sendAgain")(function* ({
  id,
  parcel,
}: InputOf<typeof orders, "send_again">) {
  const order = yield* claimableOrder(id);
  yield* reserveReplacement(order, yield* parcelToReport(id, parcel));
}, transaction);

export const replace = Effect.fn("orders.replace")(function* ({
  id,
  revision,
  parcel,
  reason,
  street,
  once,
}: InputOf<typeof orders, "replace">) {
  yield* checkPerson(["orders.edit", "orders.fulfil"]);
  const request = yield* hash("replace", JSON.stringify([id, revision, parcel, reason, street]));
  yield* recorded({
    evidence: claimEvidence(once, request),
    repeat: Effect.void,
    perform: Effect.gen(function* () {
      const order = yield* claimableOrder(id);
      if (order.revision !== revision || !order.address) return yield* orderChanged;
      const original = yield* parcelToReport(id, parcel);
      if ((reason === "lost") !== (original.state === "lost")) return yield* orderChanged;
      if ((yield* waitingLabels([id])).has(id))
        return yield* staffRefusal("condition", forStaff.said("courier.waits"));
      const address = yield* placeOf({ ...order.address, line1: street }, order.phone);
      const { sql } = yield* Database;
      yield* reserveReplacement(order, original);
      yield* sql`UPDATE shop_orders SET address=${writeAddress(address)} WHERE id=${id}`;
      yield* sql`INSERT INTO shop_claims ${sql.insert({ ...(yield* claimFields(id, once, request)), parcel_id: original.id, reason })}`;
    }),
  });
  return { id: once };
});
