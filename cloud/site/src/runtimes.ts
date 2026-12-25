import type { RecordOf } from "pakshi";

import { openPlatform } from "./platform";
import { site } from "./site";

/** Adds the versions of Pakshi's Runtime that were published since the last look. */
export async function findNewRuntimes() {
  const published = await openPlatform().listRuntimes();
  const known = new Set<string>();
  for await (const { name } of site.data.runtimes.all()) known.add(name);
  const [last] = published.toSorted((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  for (const { version, publishedAt } of published) {
    if (known.has(version)) continue;
    // No project has the first one yet, so there is none to try it on.
    const isForAll = !known.size && version === last?.version;
    await site.data.runtimes.upsert(
      { name: version },
      { storedAt: publishedAt, ...(isForAll && { releasedAt: site.now() }) },
    );
  }
}

/** The versions that were given to all projects, the last one first. */
export async function listReleased() {
  const { items } = await site.data.runtimes.list({
    where: { releasedAt: { not: null } },
    orderBy: { releasedAt: "desc" },
    limit: 100,
  });
  return items;
}

/**
 * The version that a deployment gives to a project: the newest one that all get. A project keeps what
 * it has if it tries another one, or if the newest doesn't work for it or for several others.
 */
export async function runtimeFor({
  liveRuntime,
  triedRuntime,
  refusedRuntime,
}: Pick<RecordOf<typeof site.data.projects>, "liveRuntime" | "triedRuntime" | "refusedRuntime">) {
  if (triedRuntime !== null) return triedRuntime;
  let released = await listReleased();
  if (!released.length) {
    await findNewRuntimes();
    released = await listReleased();
  }
  const [newest] = released;
  if (!newest) throw new Error("Publish a version of the Runtime first.");
  if (!newest.stopped && newest.name !== refusedRuntime) return newest.name;
  return liveRuntime ?? (released.find(({ stopped }) => !stopped) ?? newest).name;
}

/** After so many failures, something is wrong with the version and not with the projects. */
const mostFailures = 3;

export const countFailures = (version: string) =>
  site.data.projects.count({ where: { refusedRuntime: version } });

/** A project keeps the version before. The operator reads why, and sees it on Studio's first page. */
export async function noteFailure(version: string, project: string, reason: string) {
  const runtime = await site.data.runtimes.get({ name: version });
  if (!runtime) return;
  // The project itself is written down after this.
  const failures = (await countFailures(version)) + 1 - runtime.failuresBefore;
  await site.data.runtimes.update(runtime.id, {
    problem: `${project} kept the version before. ${reason}`,
    ...(runtime.releasedAt && failures >= mostFailures && { stopped: true }),
  });
}
