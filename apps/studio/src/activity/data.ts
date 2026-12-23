import type { DeliveryInfo, JobsReport, WorkflowList, WorkflowQuery } from "@pakshi/staff";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";

import { api } from "../api.ts";

export const jobsKey = ["jobs"];
export const workflowsKey = ["workflows"];
export const jobsPageSize = 100;
const runsPageSize = 50;

export type DeliveryStatus = DeliveryInfo["status"];

export const jobsQuery = (status: DeliveryStatus | undefined) =>
  infiniteQueryOptions({
    queryKey: [...jobsKey, status ?? "all"],
    queryFn: ({ pageParam }) =>
      api.jobs.list({ ...(status && { status }), ...(pageParam && { before: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: ({ deliveries }: JobsReport) =>
      deliveries.length === jobsPageSize ? deliveries.at(-1)?.deliveryId : undefined,
    refetchInterval: ({ state }) =>
      state.data?.pages[0]?.deliveries.some((delivery) => delivery.status === "pending")
        ? 5_000
        : 60_000,
  });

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
