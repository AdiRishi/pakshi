import type { WorkflowList, WorkflowQuery } from "@pakshi/staff";
import { infiniteQueryOptions, queryOptions, type QueryClient } from "@tanstack/react-query";

import { api, badgesQuery } from "../api.ts";

export const jobsKey = ["jobs"];
export const workflowsKey = ["workflows"];
const failuresPageSize = 100;
const runsPageSize = 50;

export const jobsQuery = infiniteQueryOptions({
  queryKey: [...jobsKey, "list"],
  queryFn: ({ pageParam }) => api.jobs("list", pageParam ? { before: pageParam } : {}),
  initialPageParam: "",
  getNextPageParam: ({ failures }) =>
    failures.length === failuresPageSize ? failures.at(-1)?.id : undefined,
  refetchInterval: ({ state }) =>
    state.data?.pages[0]?.failures.some(({ status }) => status === "retrying") ? 5_000 : 60_000,
});

/** Under the jobs, so that acting on one also refreshes what is left. */
export const healthQuery = queryOptions({
  queryKey: [...jobsKey, "health"],
  queryFn: () => api.jobs("health", null),
  refetchInterval: 60_000,
});

/** The count beside Activity changes with the jobs. */
export const refreshJobs = (client: QueryClient) =>
  Promise.all(
    [jobsKey, badgesQuery.queryKey].map((queryKey) => client.invalidateQueries({ queryKey })),
  );

const endedStatuses = new Set(["complete", "terminated", "errored", "timed_out", "missing_code"]);

export function hasEnded({ status }: Pick<WorkflowList["runs"][number], "status">) {
  return endedStatuses.has(status);
}

export const runsQuery = (state: WorkflowQuery["state"]) =>
  infiniteQueryOptions({
    queryKey: [...workflowsKey, "list", state ?? "all"],
    queryFn: ({ pageParam }) =>
      api.workflows.list({ ...(state && { state }), ...(pageParam && { before: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: ({ runs }: WorkflowList) =>
      runs.length === runsPageSize ? runs.at(-1)?.id : undefined,
    refetchInterval: ({ state: { data } }) =>
      data?.pages[0]?.runs.some((run) => !hasEnded(run)) ? 10_000 : 60_000,
  });

export const runQuery = (id: string) =>
  queryOptions({
    queryKey: [...workflowsKey, "run", id],
    queryFn: () => api.workflows.get(id),
    staleTime: 0,
    refetchInterval: ({ state: { data } }) => (data && hasEnded(data) ? false : 4_000),
  });
