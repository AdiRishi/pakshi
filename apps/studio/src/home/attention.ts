import { ask, type Answer } from "../api.ts";

/** An email that failed is here some seconds after somebody pressed a button that sends it. */
export const attentionQuery = {
  ...ask("attention.list", {}),
  staleTime: 0,
  refetchInterval: 15_000,
};
export type Item = Answer<"attention.list">[number];

export const keyOf = ({ section, title, opens, at, failedJobs }: Item) =>
  failedJobs?.ids[0] ?? [section, title, JSON.stringify(opens), at].join(" ");
