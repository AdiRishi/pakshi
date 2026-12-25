import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";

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

/** Nobody can pay with it until somebody puts in the right keys. */
export const isBroken = ({ state }: Answer<"money.providers">[number]) =>
  state === "missing" || state === "refused";

/** Each question goes to the providers, and only the answer of a broken one is likely to change. */
export const providersQuery = queryOptions({
  ...ask("money.providers", {}),
  staleTime: ({ state }) => (state.data?.some(isBroken) ? 0 : 5 * 60_000),
});
