import { wireMoney } from "@repo/definition/wire";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { RequestedItems, RequestState, type ReturnRequests } from "../contract/returns.ts";
import { bringsCash } from "./cash.ts";
import type { ParcelRow } from "./parcels.ts";
import type { ReturnedPiece } from "./returned.ts";
import { isReleased, type LineRow, type OrderRow } from "./rows.ts";

const requests = rowsOf(
  Schema.Struct({
    id: Schema.String,
    once: Schema.String,
    source: Schema.Literals(["buyer", "staff"]),
    parcel: Schema.Int,
    state: RequestState,
    reason: Schema.String,
    shipping: Schema.String,
    deduction: Schema.Int,
    message: Schema.String,
    things: Schema.fromJsonString(RequestedItems),
  }),
);
const pieces = rowsOf(
  Schema.Struct({
    request: Schema.String,
    line: Schema.String,
    received: Schema.Int,
    damaged: Schema.Int,
  }),
);

export const requestsOf = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  const rows = yield* requests(
    sql`SELECT * FROM shop_return_requests WHERE order_id=${order} ORDER BY at,id`,
  );
  const receipts = rows.length
    ? yield* pieces(sql`SELECT r.request,p.line,sum(p.units) AS received,
      sum(p.units-p.restocked) AS damaged FROM shop_returns r JOIN shop_return_pieces p ON p.inspection=r.id
      WHERE r.order_id=${order} AND r.request IS NOT NULL GROUP BY r.request,p.line`)
    : [];
  const byRequest = Map.groupBy(receipts, (row) => row.request);
  return rows.map((row) => ({
    ...row,
    things: row.things.map(({ line, quantity }) => {
      const receipt = byRequest.get(row.id)?.find((piece) => piece.line === line);
      const received = receipt?.received ?? 0;
      return {
        line,
        quantity,
        received,
        damaged: receipt?.damaged ?? 0,
        outstanding: row.state === "declined" ? 0 : quantity - received,
      };
    }),
  }));
});
type Requests = Effect.Success<ReturnType<typeof requestsOf>>;

export function expected(requests: Requests, parcel: number, line: string) {
  return requests.reduce(
    (total, row) =>
      row.parcel === parcel
        ? total + (row.things.find((thing) => thing.line === line)?.outstanding ?? 0)
        : total,
    0,
  );
}

export function receivedByParcel(received: readonly ReturnedPiece[]) {
  const back = Map.groupBy(received, (piece) => piece.parcel);
  return (parcel: number, line: string) =>
    (back.get(parcel) ?? []).reduce(
      (sum, piece) => sum + (piece.line === line ? piece.units : 0),
      0,
    );
}

export const returnsFor = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  parcels: readonly ParcelRow[],
  returned: ReturnType<typeof receivedByParcel>,
  rows: Requests,
  audience: "buyer" | "staff",
) {
  const policy = (yield* Call).release.definition.shop?.returns;
  const now = yield* Clock.currentTimeMillis;
  const offers =
    policy &&
    order.status === "placed" &&
    (isReleased(order) || order.paid_once) &&
    !parcels.some(bringsCash)
      ? parcels.flatMap((parcel) => {
          if (parcel.state !== "delivered" && (policy.deliveredOnly || parcel.state !== "sent"))
            return [];
          const at = (parcel.state === "delivered" ? parcel.reported_at : null) ?? parcel.sent_at;
          if (at === null || at + policy.days * 86_400_000 <= now) return [];
          const things = parcel.things.flatMap(({ line, quantity }) => {
            const sku = lines.find((item) => item.id === line)?.sku;
            if (sku && policy.excludedSkus?.includes(sku)) return [];
            const left =
              quantity - returned(parcel.number, line) - expected(rows, parcel.number, line);
            return left > 0 ? [{ line, quantity: left }] : [];
          });
          return things.length ? [{ parcel: parcel.number, things }] : [];
        })
      : [];
  return {
    offers,
    reasons: policy?.reasons ?? [],
    automatic: !!policy?.automatic,
    shipping:
      policy?.shipping.map(({ name, deduction }) => ({
        name,
        deduction: wireMoney(deduction ?? 0, order.currency),
      })) ?? [],
    requests: rows.map(({ id, parcel, reason, shipping, deduction, state, message, things }) => ({
      id,
      parcel,
      reason,
      shipping,
      deduction: wireMoney(deduction, order.currency),
      state,
      message: state === "pending" && audience === "buyer" ? null : message,
      things,
    })),
  } satisfies ReturnRequests;
});
