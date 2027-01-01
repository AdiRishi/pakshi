import type { UsageChange, UsageOwner } from "@repo/cloud-projects";

type Pause = Extract<UsageChange, { kind: "pause" }> & { readonly at: number };

export type Assignment = {
  readonly owner: UsageOwner;
} & (
  | { readonly state: "active" | "retired" | "disputed" }
  | { readonly state: "paused"; readonly move: Pause }
);

export function sameOwnership(a: UsageOwner, b: Pick<UsageOwner, "organizationId" | "ownership">) {
  return a.organizationId === b.organizationId && a.ownership === b.ownership;
}

function same(a: UsageOwner, b: UsageOwner) {
  return sameOwnership(a, b) && a.since.getTime() === b.since.getTime();
}

/** Whom work at this time is charged to, or `null` if nothing may start. A move can end just after it. */
export function ownerAt(assignment: Assignment | undefined, at: number) {
  return assignment?.state === "active" && assignment.owner.since.getTime() <= at
    ? assignment.owner
    : null;
}

export function activeOwner(current: Assignment | undefined, owner: UsageOwner) {
  return current?.state === "active" && same(current.owner, owner);
}

/** A reservation for Studio alone never establishes who owns the project. */
export function changeOwner(
  current: Assignment | undefined,
  owner: UsageOwner,
  change: UsageChange,
  now: number,
): Assignment | null {
  // The platform has deleted this immutable project ID, even if the console lost a transfer.
  if (change.kind === "retire") return { state: "retired", owner: current?.owner ?? owner };
  if (current?.state === "retired") return null;
  const matches = !current || same(current.owner, owner);
  if (current?.state === "paused") {
    const { move } = current;
    if (
      change.kind === "pause" &&
      change.version === move.version &&
      matches &&
      change.organizationId === move.organizationId &&
      change.ownership === move.ownership
    )
      return current;
    if (change.kind !== "finish" || change.version !== move.version) return null;
    if (
      !matches &&
      (owner.organizationId !== move.organizationId || owner.ownership !== move.ownership)
    )
      return null;
    return { state: "active", owner };
  }
  if (change.kind === "check" && current && !matches)
    return { state: "disputed", owner: current.owner };
  if (!matches || (current?.state === "disputed" && change.kind !== "check")) return null;
  switch (change.kind) {
    case "check":
    case "register":
      return { state: "active", owner };
    case "finish":
      return current?.state === "active" ? current : null;
    case "pause":
      if (change.ownership <= owner.ownership || change.organizationId === owner.organizationId)
        return null;
      return { state: "paused", owner, move: { ...change, at: now } };
  }
}
