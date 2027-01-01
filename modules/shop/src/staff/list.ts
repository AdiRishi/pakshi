import { chooseIn, inOrderOf, type MoneyTable, pageOfIds } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import {
  checkPage,
  checkRows,
  Database,
  isOneOf,
  mostCounted,
  readPage,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import { paymentsByOrder } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import type { Order } from "../contract/index.ts";
import { type ListedOrder, type orders as contract, orderStatuses } from "../contract/orders.ts";
import { waitingLabels } from "../couriers/rows.ts";
import { havingAll } from "../finding/terms.ts";
import { allocationsFor } from "../orders/allocations.ts";
import { dueAtDoor } from "../orders/cash.ts";
import { draftStatuses } from "../orders/draft-payment.ts";
import { summarizeFunding } from "../orders/funding.ts";
import { parcelsOf, parcelsThatWait } from "../orders/parcels.ts";
import { presenterFor } from "../orders/present.ts";
import { findOrders, linesOf, siteStatusOf } from "../orders/rows.ts";
import { orderNumberIn, orderTermsIn } from "../orders/terms.ts";
import { missingOf } from "../stock/allocation.ts";
import { orderFlags, orderAccess, orderLine } from "./lines.ts";
import { canDraft } from "./refuse.ts";

const isReleased = "status = 'placed' AND released_at IS NOT NULL AND fulfilment_state";
/** What is true of the orders that staff call this, as `statusOf` says it of one. */
const conditions: Record<ListedOrder["status"], string> = {
  started: "status = 'draft' AND (payment_id IS NOT NULL OR staff_draft = 1)",
  unpaid: "status = 'placed' AND released_at IS NULL",
  to_send: `${isReleased} IN ('unsent', 'packed') AND collects = 0`,
  to_collect: `${isReleased} = 'unsent' AND collects = 1`,
  ready: `${isReleased} = 'packed' AND collects = 1`,
  part_sent: `${isReleased} = 'part_sent'`,
  sent: `${isReleased} = 'sent'`,
  not_delivered: `${isReleased} = 'stranded'`,
  delivered: `${isReleased} = 'delivered' AND collects = 0`,
  collected: `${isReleased} = 'delivered' AND collects = 1`,
  cancelled: "status = 'cancelled'",
};
export const hasStatus = (sql: SqlClient, ...statuses: readonly ListedOrder["status"][]) =>
  sql<object>`${sql.or(statuses.map((status) => sql`(${sql.literal(conditions[status])})`))}`;

export const needsBuyer = (sql: SqlClient) =>
  hasStatus(sql, "unpaid", "to_send", "part_sent", "to_collect", "ready");

type List = InputOf<typeof contract, "list">;
type Show = List["show"];
/**
 * What is true of the orders in each view. For the first three, SQLite looks into the small index of what
 * is still here, because it reads the same words there. The plus signs keep it from sorting all that was
 * ever sent, where the index by time has the newest at once.
 */
const stillHere = "fulfilment_state IN ('unsent', 'packed', 'part_sent')";
const views: Record<Show, string> = {
  to_send: `${stillHere} AND ((${conditions.to_send}) OR (${conditions.part_sent}))`,
  to_collect: `${stillHere} AND status = 'placed' AND released_at IS NOT NULL AND collects = 1`,
  returns:
    "id IN (SELECT order_id FROM shop_return_requests WHERE state IN ('pending','approved'))",
  to_decide: `id IN (SELECT order_id FROM shop_parcels WHERE ${parcelsThatWait})`,
  drafts: "status = 'draft' AND staff_draft = 1",
  unpaid: `${stillHere} AND ((${conditions.started}) OR (${conditions.unpaid}))`,
  sent: "+status = 'placed' AND +fulfilment_state IN ('stranded', 'sent', 'delivered')",
  all: "(+status <> 'draft' OR payment_id IS NOT NULL)",
};
const isQueue = (show: Show) => show === "to_send" || show === "to_collect";

const at = "coalesce(placed_at, updated_at)";
const ordersTable = (contacts: boolean): MoneyTable => ({
  name: "shop_orders",
  amount: "(SELECT sum(l.value) FROM shop_order_lines l WHERE l.order_id = shop_orders.id)",
  latest: at,
  createdAt: at,
  filters: {
    at: { field: { kind: "datetime" }, value: at },
    status: {
      field: { kind: "select", options: orderStatuses },
      value: `CASE ${orderStatuses.map((one) => `WHEN ${conditions[one]} THEN '${one}'`).join(" ")} END`,
    },
    ...(contacts && {
      country: { field: { kind: "text" }, value: "country" },
      person: { field: { kind: "text" }, value: "person_id" },
    }),
  },
});

const readSequence = rowsOf(Schema.Struct({ number: Schema.Int }));

/** All of them, for whoever chooses many. */
export const chooseOrders = Effect.fnUntraced(function* (asked: List) {
  const { sql } = yield* Database;
  const typed = asked.search?.trim() ?? "";
  const { contacts } = yield* orderAccess;
  const reference = orderNumberIn(typed);
  const [named] =
    reference === null
      ? []
      : yield* readSequence(
          sql`SELECT number FROM shop_order_details WHERE reference = ${reference}`,
        );
  // Only bare digits can also match part of a phone number.
  const exact = !contacts || (reference !== null && !/^\d+$/u.test(typed));
  const terms = exact ? [] : orderTermsIn(typed);
  const { where } = yield* havingAll(terms, {
    rows: sql`shop_order_terms WHERE 1`,
    owner: sql`order_id`,
    of: sql`shop_orders.id`,
  });
  // Only the order number is searchable without access to buyer details.
  const isFound = !typed || terms.length ? where : sql`number = ${named?.number ?? null}`;
  const selected = asked.ids ? isOneOf(sql, "id", asked.ids) : sql`1`;
  if (asked.show === "drafts") yield* canDraft;
  const visible =
    asked.show === "drafts" ? sql`1` : sql`(staff_draft = 0 OR placed_at IS NOT NULL)`;
  const wanted = sql`${visible} AND ${sql.literal(views[asked.show])} AND ${isFound} AND ${selected}`;
  return yield* chooseIn(ordersTable(contacts), wanted, asked, {
    usually: isQueue(asked.show) ? "asc" : "desc",
    // Whoever has these digits in their phone number comes after it.
    ...(!exact && named && { first: `number IS ${named.number}` }),
  });
});

const orderPage = Effect.fnUntraced(function* (asked: List) {
  const { sql } = yield* Database;
  const { search, show, where = {} } = asked;
  const chosen = yield* chooseOrders(asked);
  const { ids, nextCursor, total, seen } = yield* pageOfIds(
    { ...chosen, selectionRevision: "revision" },
    [show, search, where, asked.ids ?? null],
    asked,
  );
  const orders = inOrderOf(ids, yield* findOrders(isOneOf(sql, "id", ids)));
  return { ids, orders, nextCursor, total, seen };
});

export const listDrafts = Effect.fn("orders.drafts")(function* (
  input: InputOf<typeof contract, "drafts">,
) {
  const { orders, nextCursor, total } = yield* orderPage({ ...input, show: "drafts" });
  const statusOf = yield* draftStatuses(orders);
  return {
    items: orders.map((order) => ({
      id: order.id,
      revision: order.revision,
      at: order.updated_at,
      draftState: statusOf(order).state,
      buyer: { name: order.name ?? "", email: order.email ?? "" },
    })),
    nextCursor,
    total,
  };
}, transaction);

export const listOrders = Effect.fn("orders.list")(function* (asked: List) {
  const { ids, orders, nextCursor, total, seen } = yield* orderPage(asked);
  const lines = yield* linesOf(ids);
  const access = yield* orderAccess;
  const payments = access.payments ? yield* paymentsByOrder(ids) : null;
  const allocations = payments ? yield* allocationsFor(ids) : null;
  const cash = orders
    .filter((one) => one.pay_by === "cash" && one.paid_at === null)
    .map((one) => one.id);
  const parcels = payments && cash.length ? yield* parcelsOf(cash) : null;
  const missing = yield* missingOf(ids);
  const labels = yield* waitingLabels(ids);
  const flags = yield* orderFlags(ids);
  const statusOf = asked.show === "drafts" ? yield* draftStatuses(orders) : null;
  return {
    items: orders.map((one) => {
      const own = lines.get(one.id) ?? [];
      const funding =
        payments && allocations
          ? summarizeFunding(
              one,
              own,
              dueAtDoor(one, own, parcels?.get(one.id) ?? []),
              payments.get(one.id) ?? [],
              allocations,
            )
          : null;
      const row = orderLine(
        access,
        one,
        own,
        funding,
        missing,
        flags(one.id),
        labels.get(one.id) ?? null,
      );
      return statusOf ? { ...row, draftState: statusOf(one).state } : row;
    }),
    nextCursor,
    total,
    seen,
  };
}, transaction);

const queues = ["to_send", "to_collect"] as const;
const checkQueue = checkRows(
  Schema.Struct({ count: Schema.Int, oldest: Schema.NullOr(Schema.Int) }),
);

/** How many orders each of the two queues has, as its view shows them, and since when the first waits. */
export const findQueues = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* Effect.forEach(queues, (show) =>
    Effect.map(
      sql<object>`SELECT count(*) AS count, min(at) AS oldest FROM (SELECT ${sql.literal(at)} AS at
        FROM shop_orders WHERE ${sql.literal(views[show])} ORDER BY 1 LIMIT ${mostCounted})`.pipe(
        Effect.flatMap(checkQueue),
      ),
      ([found]) => ({ show, count: found?.count ?? 0, oldest: found?.oldest ?? null }),
    ),
  );
});

export const readCount = rowsOf(Schema.Struct({ count: Schema.Int }));

/** How many orders have a parcel that waits for staff. */
export const countUndecided = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [found] = yield* readCount(sql`SELECT count(*) AS count FROM (
    SELECT DISTINCT order_id FROM shop_parcels WHERE ${sql.literal(parcelsThatWait)}
    LIMIT ${mostCounted})`);
  return found?.count ?? 0;
});

export const countWaiting = Effect.fnUntraced(function* () {
  const [toSend, toCollect] = (yield* findQueues).map(({ count }) => count);
  const { sql } = yield* Database;
  const [requests] = yield* readCount(sql`SELECT count(*) AS count FROM (SELECT DISTINCT order_id
    FROM shop_return_requests WHERE state IN ('pending','approved') LIMIT ${mostCounted})`);
  return {
    ...(requests?.count && { returns: requests.count }),
    toSend: toSend ?? 0,
    toCollect: toCollect ?? 0,
    toDecide: yield* countUndecided,
  };
});

function siteFilter(sql: SqlClient, wanted: Order["status"]) {
  const matches = orderStatuses.flatMap((status) => {
    const paid = siteStatusOf(status, true) === wanted;
    const unpaid = siteStatusOf(status, false) === wanted;
    if (!paid && !unpaid) return [];
    const state = hasStatus(sql, status);
    if (paid && unpaid) return [state];
    return [sql`${state} AND ${paid ? sql`paid_at IS NOT NULL` : sql`paid_at IS NULL`}`];
  });
  return sql.join(" OR ", true, "0")(matches);
}

const checkIds = checkRows(Schema.Struct({ id: Schema.String }));

/** For the site's code. A cart whose buyer never paid isn't there for it. */
export const allOrders = Effect.fn("orders.all")(function* ({
  status,
  ...asked
}: InputOf<typeof contract, "all">) {
  const { sql } = yield* Database;
  const states = status === null ? sql`1` : siteFilter(sql, status);
  const [text, values] = sql`placed_at IS NOT NULL AND ${states}`.compile();
  const page = yield* readPage({
    ...(yield* checkPage(asked)),
    columns: "id",
    from: "shop_orders",
    where: { text, values },
    order: [
      { value: "coalesce(placed_at, updated_at)", is: "number", direction: "desc" },
      { value: "id", is: "text", direction: "desc" },
    ],
    list: ["shop_orders", status],
  });
  const ids = (yield* checkIds(page.rows)).map(({ id }) => id);
  const orders = inOrderOf(ids, yield* findOrders(isOneOf(sql, "id", ids)));
  return {
    items: yield* Effect.forEach(orders, yield* presenterFor(ids)),
    nextCursor: page.nextCursor,
    total: page.total,
  };
});
