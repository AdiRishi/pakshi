import { queryOptions, type Query, type QueryClient } from "@tanstack/react-query";

import { ask, type Answer } from "../api.ts";

export type Payment = Answer<"money.payment">;
export type PaymentLine = Answer<"money.payments">["items"][number];
export type Membership = Answer<"money.membership">;
export type MembershipLine = Answer<"money.memberships">["items"][number];
export type Payout = Answer<"money.payout">;
export type PayoutLine = Answer<"money.payouts">[number]["latest"][number];
export type Alert = Answer<"money.alerts">[number];

/** The payments that nobody can be sure of yet, or that need somebody. It counts all of them. */
export const unresolvedQuery = {
  ...ask("money.payments", {
    search: null,
    show: "unresolved",
    cursor: null,
    limit: 10,
    total: true,
  }),
  refetchInterval: 60_000,
};

export const alertsQuery = { ...ask("money.alerts", {}), refetchInterval: 60_000 };

/** Nobody can pay with it until somebody changes its settings. */
export const isBroken = ({ state, currencies }: Answer<"money.providers">[number]) =>
  state === "missing" || state === "refused" || currencies.length === 0;

/** Each question goes to the providers, and only the answer of a broken one is likely to change. */
export const providersQuery = queryOptions({
  ...ask("money.providers", {}),
  staleTime: ({ state }) => (state.data?.some(isBroken) ? 0 : 5 * 60_000),
});

/** What an order, a refund or the end of a membership can change. */
const changes = [
  "money.payments",
  "money.payment",
  "money.memberships",
  "money.membership",
  "money.about",
  "money.alerts",
  "money.prepare_refund",
  "invoices.list",
  "invoices.get",
  "invoices.about",
  "attention.waiting",
  "attention.list",
  "records.list",
  "records.open",
  "access.list",
  "orders.list",
  "orders.history",
  "orders.get",
  "orders.prepare_cancel",
  "orders.refunds",
  "orders.claims",
  "orders.draft",
  "orders.revisions",
  "orders.waiting",
  "shop.prices",
  "catalogue.availability",
  "shop.category_counts",
  "content.list",
  "shop.price_list",
  "stock.of",
  "stock.expected",
  "stock.list",
  "stock.items",
  "stock.item",
  "stock.commitments",
  "stock.reservations",
  "stock.transfers",
  "stock.locations",
  "stock.components",
  "shop.sales",
  "shop.sales_over_time",
  "money.payouts",
  "money.payout",
  "orders.slips",
  "couriers.of_order",
  "stock.history",
  "pricing.markets",
  "pricing.readiness",
  "pricing.lists",
  "pricing.promotions",
  "pricing.promotion",
  "pricing.variants",
  "shop.deliveries",
  "shop.zones",
  "orders.price_of",
];

const affected = ({ queryKey }: Query) => changes.some((one) => one === queryKey[0]);

/** After a change, everything that could show the old state is read again. */
export async function refreshShopAndMoney(client: QueryClient) {
  // Invalidation reuses a pending first read, which can still return the state before the save.
  await client.cancelQueries({
    type: "active",
    predicate: (query) => query.state.data === undefined && affected(query),
  });
  await client.invalidateQueries({ predicate: affected });
}
