import { day } from "@repo/definition/time";

import type { measurements, Meter } from "./catalog.ts";
import { nonnegative } from "./values.ts";

interface HostedScope {
  readonly installation: string;
  readonly projectId: string;
  readonly organizationId: string;
  readonly ownership: number;
  readonly previewId: string | null;
}

export interface UsagePeriod {
  /** Null when the host can't verify the original assignment. */
  readonly scope: "local" | HostedScope | null;
  readonly producer: (typeof measurements)[Meter]["producer"];
  /** UTC milliseconds, inclusive. Split at each change of owner or source. */
  readonly since: number;
  /** Exclusive. The current day's end advances as the producer reports more work. */
  readonly until: number;
}

type Assignment = Pick<HostedScope, "organizationId" | "ownership" | "projectId"> & {
  readonly since: Date;
  readonly until: Date | null;
};

/** A console rewind can reuse a revision. Check the owner and the entire stamped interval. */
export function hostedUsage(
  stamp: HostedScope & Omit<UsagePeriod, "scope">,
  assignment: Assignment | null,
): UsagePeriod {
  const { since, until, producer, installation, projectId, organizationId, ownership, previewId } =
    stamp;
  const matches =
    assignment?.projectId === projectId &&
    assignment.ownership === ownership &&
    assignment.organizationId === organizationId &&
    assignment.since.getTime() <= since &&
    (assignment.until === null || until <= assignment.until.getTime());
  return {
    since,
    until,
    producer,
    scope: matches ? { installation, projectId, organizationId, ownership, previewId } : null,
  };
}

/** Usage windows follow UTC. Every full day here has the same duration. */
export const midnightOf = (time: number) => time - (time % day);
export const midnightAfter = (time: number) => midnightOf(time) + day;

export function sourceOf({ scope, producer, since, until }: UsagePeriod) {
  if (!scope || !nonnegative(since) || !nonnegative(until) || since >= until) return null;
  if (scope === "local")
    return { installation: "", project: "", organization: "", ownership: 0, preview: "", producer };
  return {
    installation: scope.installation,
    project: scope.projectId,
    organization: scope.organizationId,
    ownership: scope.ownership,
    preview: scope.previewId ?? "",
    producer,
  };
}
