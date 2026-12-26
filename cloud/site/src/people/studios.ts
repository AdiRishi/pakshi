import type { RecordOf } from "pakshi";

import { openPlatform } from "../platform";
import { site } from "../site";
import { keepOut } from "./members";

/** So that a project's staff are compared again, as after its records went back to an earlier time. */
export const neverChecked = new Date(0);

/** Each asks one Runtime, and three requests of Cloudflare's 1,200 if that doesn't answer. */
const atOnce = 8;

interface Removed {
  readonly accounts: readonly string[];
  readonly emails: readonly string[];
  /** When the last of them was removed. */
  readonly until: Date;
}

/** Projects whose Studio may still know somebody who was removed until then. */
export const notCheckedSince = (until: Date) =>
  // One that is empty or half of a backup has nobody yet. `neverChecked` comes with the rest of it.
  ({
    staffCheckedAt: { lt: until },
    newestRelease: { gt: 0 },
    restoring: null,
    rewindId: null,
  }) as const;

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
 * all of them, because a Studio has accounts of which this site doesn't know. `true` once none is left.
 */
export async function clearStaff() {
  const removals = await site.system.data.removals.all({ orderBy: { at: "asc" } });
  const last = removals.at(-1);
  if (!last) return true;
  // The removal can have stopped before it blocked them.
  for (const { person } of removals)
    if (await site.system.accounts.get({ id: person })) await keepOut(person);
  const removed = {
    accounts: removals.map(({ person }) => person),
    emails: removals.flatMap(({ addresses }) => addresses.map(({ email }) => email)),
    until: last.at,
  };
  const projects = await Array.fromAsync(
    site.system.data.projects.all({ where: notCheckedSince(last.at) }),
  );
  let isDone = true;
  const next = async (): Promise<void> => {
    for (let project = projects.pop(); project; project = projects.pop())
      if (!(await check(project, removed))) isDone = false;
  };
  await Promise.all(Array.from({ length: atOnce }, next));
  return isDone;
}
