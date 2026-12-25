import { infiniteQueryOptions } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type Payment = Answer<"money.payment">;
export type PaymentLine = Answer<"money.payments">["items"][number];
export type Membership = Answer<"money.membership">;
export type MembershipLine = Answer<"money.memberships">["items"][number];
export type Alert = Answer<"money.alerts">[number];

/** The cursor of the first page. */
const start: string | null = null;

export function paymentsQuery(input: Omit<Question<"money.payments">, "cursor">) {
  return infiniteQueryOptions({
    queryKey: ["money.payments", input],
    queryFn: ({ pageParam }) => api.call("money.payments", { ...input, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
}

export function membershipsQuery(input: Omit<Question<"money.memberships">, "cursor">) {
  return infiniteQueryOptions({
    queryKey: ["money.memberships", input],
    queryFn: ({ pageParam }) => api.call("money.memberships", { ...input, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
}

export const alertsQuery = { ...ask("money.alerts", {}), refetchInterval: 60_000 };

/** Each question goes to the providers, and their answer rarely changes. */
export const providersQuery = { ...ask("money.providers", {}), staleTime: 5 * 60_000 };
