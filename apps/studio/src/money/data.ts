import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type Payment = Answer<"money.payment">;
export type PaymentLine = Answer<"money.payments">["items"][number];
export type Membership = Answer<"money.membership">;
export type MembershipLine = Answer<"money.memberships">["items"][number];
export type Alert = Answer<"money.alerts">[number];

/** The lists above the tables, as the server knows them. */
export const paymentLists = [
  "all",
  "bills",
  "failed",
  "refunded",
] as const satisfies readonly Question<"money.payments">["show"][];
export const membershipLists = [
  "running",
  "failing",
  "stopped",
  "over",
] as const satisfies readonly Question<"money.memberships">["show"][];

/** One page of a list. A new question ends the one before. */
export const paymentsQuery = (input: Question<"money.payments">) =>
  queryOptions({
    queryKey: ["money.payments", input],
    queryFn: ({ signal }) => api.call("money.payments", input, { signal }),
  });
export const membershipsQuery = (input: Question<"money.memberships">) =>
  queryOptions({
    queryKey: ["money.memberships", input],
    queryFn: ({ signal }) => api.call("money.memberships", input, { signal }),
  });

export const alertsQuery = { ...ask("money.alerts", {}), refetchInterval: 60_000 };

/** Nobody can pay with it until somebody puts in the right keys. */
export const isBroken = ({ state }: Answer<"money.providers">[number]) =>
  state === "missing" || state === "refused";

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
  "shop.orders",
  "shop.order",
  "shop.count_orders",
  "shop.stock",
  "shop.low_stock",
  "shop.sales",
  "shop.slips",
  "shop.awaited_orders",
  "shop.stock_changes",
  "shop.codes",
  "shop.deliveries",
  "shop.price_things",
];

/** After a change, everything that could show the old state is read again. */
export const refreshShopAndMoney = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => changes.some((one) => one === queryKey[0]),
  });
