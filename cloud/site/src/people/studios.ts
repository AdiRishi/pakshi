import type { RecordOf } from "pakshi";

import { openPlatform } from "../platform";
import { isOffline } from "../projects/record";
import { site } from "../site";
import { finishRemovals } from "./removal";

/** So that a project's staff are compared again, as after its records went back to an earlier time. */
export const neverChecked = new Date(0);

/** Each asks one Runtime, and three requests of Cloudflare's 1,200 if that doesn't answer. */
const atOnce = 8;

interface Removed {
  readonly accounts: readonly string[];
  readonly emails: readonly string[];
  /** When the last of their accounts was closed. */
  readonly until: Date;
}

/** Those that have a Studio. One that was never deployed has no Runtime that could answer. */
const withStudio = {
  or: [{ newestRelease: { gt: 0 } }, { restoring: { not: null } }],
};

/**
 * The projects whose Studio may still know one of these people, or may know them again soon. The records
 * that a rewind or a restore brings can have them, so each such project is asked again after it.
 */
export async function listOpenStudios() {
  const projects = await Array.fromAsync(
    site.system.data.projects.all({ where: withStudio, orderBy: { name: "asc" } }),
  );
  return (blockedAt: Date | null) =>
    projects.flatMap((project) => {
      const { name, staffCheckedAt, rewindId, restoring } = project;
      const isChanging = rewindId !== null || restoring !== null;
      if (blockedAt && staffCheckedAt >= blockedAt && !isChanging) return [];
      return [{ name, isAskedLater: isChanging || isOffline(project) }];
    });
}

async function check(
  project: RecordOf<typeof site.system.data.projects>,
  { until, ...people }: Removed,
) {
  const { id, name, staffCheckedAt, needsOwner } = project;
  try {
    const outcome = await openPlatform().removePeople({ id, name }, people);
    if (outcome.status !== "done") return false;
    await site.system.data.projects.update(
      id,
      {
        staffCheckedAt: until,
        needsOwner: !outcome.hasOwner && (needsOwner || outcome.removed.length > 0),
        invitedByRemoved: outcome.invited,
      },
      // Somebody can have taken its records back meanwhile.
      { if: { staffCheckedAt: { gte: staffCheckedAt, lte: staffCheckedAt } } },
    );
    return true;
  } catch (error) {
    console.error(`The staff of ${name} couldn't be compared.`, error);
    return false;
  }
}

/**
 * Takes everybody who was removed off the staff of each project that hasn't been asked since. It asks
 * all of them, because a Studio has accounts of which this site doesn't know. Whose account isn't closed
 * yet comes later, because only then all of their addresses are known. `true` once nothing is left.
 */
export async function clearStaff() {
  await finishRemovals();
  const removals = await site.system.data.removals.all();
  const closed = removals.flatMap(({ blockedAt, ...removal }) =>
    blockedAt ? [{ ...removal, blockedAt }] : [],
  );
  let isDone = removals.every(({ blockedAt, stoppedAt }) => blockedAt && stoppedAt);
  const until = closed.map(({ blockedAt }) => blockedAt).toSorted((a, b) => +b - +a)[0];
  if (!until) return isDone;
  const removed = {
    accounts: closed.flatMap(({ accounts }) => accounts.map(({ account }) => account)),
    emails: closed.flatMap(({ addresses }) => addresses.map(({ email }) => email)),
    until,
  };
  const projects = await Array.fromAsync(
    site.system.data.projects.all({ where: { ...withStudio, staffCheckedAt: { lt: until } } }),
  );
  const next = async (): Promise<void> => {
    for (let project = projects.pop(); project; project = projects.pop())
      if (!(await check(project, removed))) isDone = false;
  };
  await Promise.all(Array.from({ length: atOnce }, next));
  return isDone;
}
