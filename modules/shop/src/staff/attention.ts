import { hour } from "@repo/definition/values";
import {
  Call,
  checkRows,
  Database,
  type FindAttention,
  type FindWaiting,
  mayDo,
  type Modules,
  type Settings,
  mostCounted,
  rowsOf,
  type Waiting,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { findSilent } from "../couriers/show.ts";
import { parcelsThatWait } from "../orders/parcels.ts";
import { findOrders } from "../orders/rows.ts";
import { today } from "../stock/free.ts";
import { forStaff } from "../texts/staff/index.ts";
import { countUndecided, findQueues, needsBuyer, readCount } from "./list.ts";
import { taxProblems } from "./taxes.ts";

/** Orders to send and to collect, and what nobody can buy yet because staff haven't counted it. */
export const findWaiting: FindWaiting<Database> = Effect.gen(function* () {
  const { release, staff } = yield* Call;
  if (!release.definition.shop) return [];
  const { sql } = yield* Database;
  const queues = mayDo(staff, "orders.fulfil") ? yield* findQueues : [];
  const [uncounted] = mayDo(staff, "stock.edit")
    ? yield* readCount(sql`SELECT count(*) AS count FROM (SELECT 1 FROM shop_variants
        WHERE on_sale = 1 AND stock IS NOT NULL AND counted = 0 LIMIT ${mostCounted})`)
    : [];
  const all: readonly Waiting[] = [
    {
      needs: "stock.edit",
      title: forStaff.said("home.count"),
      detail: forStaff.said("home.countWhy"),
      count: uncounted?.count ?? 0,
      oldest: null,
      newest: null,
      opens: { place: "stock", show: "uncounted" },
    },
    ...queues.map(({ show, count, oldest }): Waiting => ({
      needs: "orders.fulfil",
      title: forStaff.said(`home.${show}`),
      count,
      oldest,
      // They are packed in their order.
      newest: null,
      opens: { place: "orders", show },
    })),
  ];
  return all.filter(({ count }) => count > 0);
});

const mostUnpaid = 10;
const mostParcels = 5;
const checkParcels = checkRows(
  Schema.Struct({
    number: Schema.String,
    state: Schema.Literals(["back", "lost", "delivered"]),
    decided: Schema.NullOr(Schema.String),
    looked_at: Schema.NullOr(Schema.Int),
    arrived_at: Schema.NullOr(Schema.Int),
    reported_at: Schema.Int,
  }),
);

/** The parcels that wait for staff, the first ones by themselves and then how many there are. */
const findParcels = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* checkParcels(
    yield* sql<object>`SELECT o.reference AS number, p.state, p.decided, p.looked_at, p.arrived_at, p.reported_at
      FROM shop_parcels p JOIN shop_order_details o ON o.id = p.order_id
      WHERE ${sql.literal(parcelsThatWait)} ORDER BY p.reported_at, p.id LIMIT ${mostParcels + 1}`,
  );
  const all = yield* countUndecided;
  const line = {
    section: "problem",
    needs: "orders.fulfil",
    count: null,
    at: null,
    by: null,
  } as const;
  const why = ({ state, decided, looked_at, arrived_at }: (typeof rows)[number]) => {
    if (arrived_at !== null)
      return decided === "cancelled"
        ? "home.arrivedCancelled"
        : state === "delivered"
          ? "home.arrivedAgain"
          : "home.arrivedTwice";
    return state === "back" && looked_at === null ? "home.lookWhy" : "home.strandedWhy";
  };
  return [
    ...rows.slice(0, mostParcels).map((row) => {
      const what = row.arrived_at === null && row.state !== "delivered" ? row.state : "arrived";
      return {
        ...line,
        title: forStaff.said(`home.${what}`, { number: row.number }),
        detail: forStaff.said(why(row)),
        at: row.reported_at,
        opens: { place: "order", id: row.number },
      } as const;
    }),
    ...(rows.length > mostParcels
      ? [
          {
            ...line,
            title: forStaff.said("home.parcels", { count: all }),
            detail: forStaff.said("home.parcelsWhy"),
            opens: { place: "orders", show: "to_decide" },
          } as const,
        ]
      : []),
  ];
});

const readProblems = rowsOf(
  Schema.Struct({ noDelivery: Schema.BooleanFromBit, short: Schema.Int, late: Schema.Int }),
);
const readUnconfirmed = rowsOf(Schema.Struct({ provider: Schema.String, count: Schema.Int }));
const readOrderNumbers = rowsOf(Schema.Struct({ number: Schema.String }));

export const findAttention: FindAttention<Database | Modules | Settings> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return [];
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* readProblems(sql`SELECT
    NOT EXISTS (SELECT 1 FROM shop_deliveries) AND EXISTS (SELECT 1 FROM shop_variants) AS "noDelivery",
    (SELECT count(*) FROM shop_expected WHERE received IS NULL AND day < ${yield* today}) AS late,
    (SELECT count(*) FROM (SELECT 1 FROM shop_items v WHERE stock < 0 AND
      -stock > (SELECT coalesce(sum(units), 0) FROM shop_expected e
        WHERE e.item = v.id AND received IS NULL AND sells = 1) LIMIT ${mostCounted})) AS short`);
  // The clock has ended all others.
  const unpaid = yield* findOrders(sql`status = 'placed' AND paid_at IS NULL AND pay_until <= ${now}
    AND fulfilment_state IN ('packed', 'part_sent') ORDER BY pay_until LIMIT ${mostUnpaid}`);
  const erased = yield* readOrderNumbers(
    sql`SELECT reference AS number FROM shop_order_details WHERE person_id IS NULL AND ${needsBuyer(sql)} ORDER BY shop_order_details.number`,
  );
  const silent = yield* findSilent(now - hour);
  const { untaxed, unavailable } = yield* taxProblems.pipe(Effect.catchTag("Refusal", Effect.die));
  const unconfirmed =
    yield* readUnconfirmed(sql`SELECT provider, count(*) AS count FROM shop_tax_recordings
    WHERE reference IS NULL AND retry_at IS NOT NULL GROUP BY provider`);
  const problem = { section: "problem", count: null, at: null, by: null } as const;
  return [
    ...(found?.noDelivery
      ? [
          {
            ...problem,
            needs: "settings.edit",
            title: forStaff.said("home.noDelivery"),
            detail: forStaff.said("home.noDeliveryWhy"),
            opens: { place: "deliveries" },
          } as const,
        ]
      : []),
    ...unconfirmed.map(
      ({ provider, count }) =>
        ({
          ...problem,
          needs: "settings.edit",
          count,
          title: forStaff.said("home.taxPending", { provider }),
          detail: forStaff.said("home.taxPendingWhy"),
          opens: { place: "taxes" },
        }) as const,
    ),
    ...unavailable.map(
      (place) =>
        ({
          ...problem,
          needs: "settings.edit",
          title: forStaff.said("home.noCalculator", { place }),
          detail: forStaff.said("home.noCalculatorWhy"),
          opens: { place: "taxes" },
        }) as const,
    ),
    ...untaxed.map(
      (place) =>
        ({
          ...problem,
          needs: "settings.edit",
          title: forStaff.said("home.noRate", { place }),
          detail: forStaff.said("home.noRateWhy"),
          opens: { place: "taxes" },
        }) as const,
    ),
    ...(found?.late
      ? [
          {
            ...problem,
            needs: "stock.edit",
            title: forStaff.said("stock.late"),
            detail: forStaff.said("stock.lateWhy"),
            count: found.late,
            opens: { place: "stock", show: "expected" },
          } as const,
        ]
      : []),
    ...(found?.short
      ? [
          {
            ...problem,
            needs: "stock.edit",
            title: forStaff.said("home.short"),
            detail: forStaff.said("home.shortWhy"),
            count: found.short,
            opens: { place: "stock", show: "out" },
          } as const,
        ]
      : []),
    ...erased.map(
      ({ number }) =>
        ({
          ...problem,
          needs: "orders.fulfil",
          title: forStaff.said("home.erased", { number }),
          detail: forStaff.said("home.erasedWhy"),
          opens: { place: "order", id: number },
        }) as const,
    ),
    ...(yield* findParcels),
    ...unpaid.map(
      ({ reference, payment_id: payment, pay_until: at }) =>
        ({
          ...problem,
          needs: "payments.record",
          title: forStaff.said("home.unpaid", { number: String(reference) }),
          detail: forStaff.said("home.unpaidWhy"),
          at,
          opens: { place: "payment", id: payment ?? "" },
        }) as const,
    ),
    ...silent.slice(0, mostUnpaid).map(
      ({ title, number, at }) =>
        ({
          ...problem,
          needs: "orders.fulfil",
          title: forStaff.said("home.asked", { title, number }),
          detail: forStaff.said("home.askedWhy"),
          at,
          opens: { place: "order", id: number },
        }) as const,
    ),
  ];
});
