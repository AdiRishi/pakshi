import { infiniteQueryOptions } from "@tanstack/react-query";

import { api, type Answer } from "../api.ts";

export type Item = Answer<"attention.list">[number];

/** An email that failed is here some seconds after somebody pressed a button that sends it. */
export const attentionQuery = infiniteQueryOptions({
  queryKey: ["attention.list", {}],
  queryFn: ({ pageParam }: { pageParam: Item["nextFailures"] }) =>
    api.call("attention.list", pageParam ? { after: pageParam } : {}),
  initialPageParam: undefined,
  getNextPageParam: (items) => items.find((item) => item.nextFailures)?.nextFailures,
  select: ({ pages }) => pages.flat(),
  staleTime: 0,
  refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? false : 15_000),
});

export const keyOf = ({ section, title, opens, at, failedJobs }: Item) =>
  failedJobs?.ids.join(" ") ?? [section, title, JSON.stringify(opens), at].join(" ");
