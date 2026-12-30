import { refuseUpgrade } from "@repo/cloud-projects/rules";
import type { RecordOf } from "pakshi";

import { openPlatform } from "../platform";
import { site } from "../site";

type Runtime = RecordOf<typeof site.system.data.runtimes>;
type Project = RecordOf<typeof site.system.data.projects>;

/** Adds the versions of Pakshi's Runtime that were published since the last look. */
export async function findNewRuntimes() {
  const published = await openPlatform().listRuntimes();
  const known = new Set<string>();
  for await (const { name } of site.system.data.runtimes.all()) known.add(name);
  const [last] = published.toSorted((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  for (const { version, publishedAt } of published) {
    if (known.has(version)) continue;
    // No project has the first one yet, so there is none to try it on.
    const isForAll = !known.size && version === last?.version;
    const { oldest, newest } = await openPlatform().findFormats(version);
    await site.system.data.runtimes.upsert(
      { name: version },
      {
        storedAt: publishedAt,
        oldestFormat: oldest,
        newestFormat: newest,
        isOlder: !known.size && !isForAll,
        ...(isForAll && { releasedAt: site.now() }),
      },
    );
  }
}

const newestReleaseFirst = {
  where: { releasedAt: { not: null } },
  orderBy: { releasedAt: "desc" },
} as const;

/** The versions that were given to all projects, the last one first. */
export async function listReleased() {
  return await site.system.data.runtimes.all(newestReleaseFirst);
}

/** The first Runtime becomes the default automatically, without an administrator's deed. */
export const rolloutOf = ({ id, releaseDeedId }: Runtime) => releaseDeedId ?? id;

function activeTrial(project: Pick<Project, "triedRuntime" | "trialFor">, current: Runtime) {
  return project.trialFor === rolloutOf(current) ? project.triedRuntime : null;
}

function outcome(project: Project, target: string, trialProblem: string | null) {
  const row = { name: project.name, current: project.liveRuntime, trouble: project.trouble };
  if (row.current === target) return { ...row, status: "updated", reason: null } as const;
  if (project.refusedRuntime === target)
    return { ...row, status: "reverted", reason: project.refusedRuntimeWhy } as const;
  if (project.skippedRuntime === target)
    return { ...row, status: "skipped", reason: project.skippedRuntimeWhy } as const;
  // A refused deployment can end a trial run while the site stays assigned to that trial.
  if (trialProblem !== null && project.run === null && project.wantedRuntime === row.current)
    return { ...row, status: "skipped", reason: trialProblem } as const;
  return { ...row, status: "waiting", reason: project.step } as const;
}

/** The recent versions and any earlier ones that still have a rollout or trial. */
export async function readRollouts() {
  const { projects, runtimes } = site.system.data;
  const [{ items: recent }, released, live] = await Promise.all([
    runtimes.list({ orderBy: { storedAt: "desc" }, limit: 20 }),
    runtimes.list({ ...newestReleaseFirst, limit: 1 }),
    projects.all({
      where: { liveBuildId: { not: null }, takenOffline: false, dataGoesAt: null },
      include: { refusedBuild: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const [current] = released.items;
  const sites = new Map<string, ReturnType<typeof outcome>[]>();
  for (const project of live) {
    const trial = current && activeTrial(project, current);
    const target = trial ?? current?.name;
    // A failed trial can leave a site on the default version.
    for (const name of new Set([target, project.refusedRuntime, project.skippedRuntime])) {
      if (name == null) continue;
      const rows = sites.get(name) ?? [];
      const trialProblem =
        name === trial
          ? (project.refusedBuild?.problem ?? "The site kept its current Runtime.")
          : null;
      rows.push(outcome(project, name, trialProblem));
      sites.set(name, rows);
    }
  }
  const versions = new Map(recent.map((version) => [version.name, version]));
  if (current) versions.set(current.name, current);
  const more = [...sites.keys()].filter((name) => !versions.has(name));
  if (more.length)
    for await (const version of runtimes.all({ where: { name: { in: more } } }))
      versions.set(version.name, version);
  return {
    online: live.map(({ name }) => name),
    versions: Array.from(versions.values(), (version) => ({
      id: version.id,
      name: version.name,
      storedAt: version.storedAt,
      isForAll: version.id === current?.id,
      wasForAll: version.releasedAt !== null && version.id !== current?.id,
      sites: sites.get(version.name) ?? [],
      isOlder: version.isOlder,
      isStopped: version.stopped,
      problem: version.problem,
      withIt: version.projectsWithIt,
      waiting: version.projectsWaiting,
      skipped: version.projectsSkipped,
      refusedBy: version.refusedBy,
    })),
  };
}

/** Why a project can't get a version with the release that is live, or `null`. */
export const refuseVersion = (
  format: number | null | undefined,
  { oldestFormat: oldest, newestFormat: newest }: Runtime,
) => (format == null ? null : refuseUpgrade(format, { oldest, newest }));

/**
 * The version that a deployment gives to a project: the newest one that all get. A project keeps what
 * it has if it tries another one, or if the newest doesn't work for it or for several others.
 */
export async function runtimeFor(
  project: Pick<
    Project,
    "liveRuntime" | "triedRuntime" | "trialFor" | "refusedRuntime" | "skippedRuntime"
  > & { readonly liveBuild: { readonly format: number | null } | null },
) {
  let released = await listReleased();
  if (!released.length) {
    await findNewRuntimes();
    released = await listReleased();
  }
  const [newest] = released;
  if (!newest) throw new Error("Publish a version of the Runtime first.");
  const trial = activeTrial(project, newest);
  if (trial !== null) return trial;
  const { liveBuild, liveRuntime, refusedRuntime, skippedRuntime } = project;
  const fits = (runtime: Runtime) =>
    !runtime.stopped &&
    runtime.name !== refusedRuntime &&
    runtime.name !== skippedRuntime &&
    refuseVersion(liveBuild?.format, runtime) === null;
  if (fits(newest)) return newest.name;
  // A project that was offline for long can need a version in between.
  if (refuseVersion(liveBuild?.format, newest) !== null)
    return released.find(fits)?.name ?? liveRuntime ?? newest.name;
  return liveRuntime ?? (released.find(({ stopped }) => !stopped) ?? newest).name;
}

/** So many failures stop a version, and later as many of a hundred projects. */
const mostFailures = 3;
const mostInHundred = 2;
/** For a line in Studio. */
const shownNames = 10;

const nameSome = (names: readonly string[], count: number) =>
  names.length
    ? names.join(", ") + (count > names.length ? ` and ${count - names.length} more` : "")
    : null;

/**
 * Counts how many projects have a version, and stops it if it fails too often. A project that can't
 * take it isn't a failure. Gives the version as it is then.
 */
export async function followUp({ id, name, releasedAt, ...runtime }: Runtime) {
  const { projects } = site.system.data;
  const isForAll = releasedAt !== null;
  const [projectsWithIt, waiting, failures, skipped, { items }] = await Promise.all([
    projects.count({ where: { liveRuntime: name } }),
    projects.count({
      where: {
        liveRuntime: { not: name },
        liveBuildId: { not: null },
        takenOffline: false,
        dataGoesAt: null,
        refusedRuntime: { not: name },
        skippedRuntime: { not: name },
      },
    }),
    projects.count({ where: { refusedRuntime: name } }),
    projects.count({ where: { skippedRuntime: name } }),
    projects.list({
      where: { refusedRuntime: name },
      orderBy: { updatedAt: "desc" },
      limit: shownNames,
    }),
  ]);
  const [last] = items;
  const now = {
    projectsWithIt,
    projectsWaiting: isForAll ? waiting : null,
    projectsSkipped: skipped,
    refusedBy: nameSome(
      items.map((project) => project.name),
      failures,
    ),
    problem: last ? `${last.name} kept the version before. ${last.refusedRuntimeWhy}` : null,
    stopped:
      runtime.stopped ||
      (isForAll &&
        failures >= mostFailures &&
        failures * 100 >= (projectsWithIt + failures) * mostInHundred),
  };
  return site.system.data.runtimes.update(id, now);
}
