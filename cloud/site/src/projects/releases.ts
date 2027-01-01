import { type ChangesOf, refused } from "pakshi";

import { openPlatform } from "../platform";
import { site } from "../site";
import type { Project } from "./projects";

// What visitors have got, one after the other. People count these, and the platform has numbers of its
// own, which new secrets use up too.

export const commitOf = (build: { readonly source: string } | null) =>
  build && build.source !== "unavailable" ? build.source : null;

const newestFirst = { orderBy: { number: "desc" } } as const;

export async function findNewest(projectId: string, buildId?: string) {
  const { items } = await site.system.data.releases.list({
    where: { projectId, ...(buildId && { buildId }) },
    include: { build: true },
    ...newestFirst,
    limit: 1,
  });
  return items[0] ?? null;
}

/** So many stand in a line. The page says how many there are. */
const mostFiles = 20;

/** Compares a release with the one before it, and writes down what is different, or why nobody can say. */
async function compare(
  project: Pick<Project, "id" | "name">,
  releaseId: string,
  { before, after }: { readonly before: string | null; readonly after: string | null },
) {
  const note = (story: ChangesOf<typeof site.system.data.releases>) =>
    site.system.data.releases.update(releaseId, story);
  if (before === null || after === null) return note({ noStory: "no_source" });
  const outcome = await openPlatform().findChanges(project, { before, after });
  // Cloudflare didn't answer, so somebody who opens the page asks once more.
  if (outcome.status !== "done") return;
  const { files, why } = outcome;
  if (!files) return note({ noStory: why });
  return note({
    changed: files.length,
    files: files.slice(0, mostFiles).map(({ path, change }) => ({ path, change })),
  });
}

/**
 * Writes down that visitors get a build from now on, unless that is the last thing written there. So it
 * is safe to repeat.
 */
export async function noteRelease(
  projectId: string,
  build: {
    readonly id: string;
    readonly source: string;
    readonly deployedBy: string | null;
    readonly deployKey: string | null;
  },
) {
  const before = await findNewest(projectId);
  if (before?.buildId === build.id) return;
  const [project, { items: same }] = await Promise.all([
    site.system.data.projects.get({ id: projectId }),
    site.system.data.releases.list({
      where: { projectId, buildId: build.id },
      ...newestFirst,
      limit: 1,
    }),
  ]);
  if (!project) return;
  const deed =
    project.wantedBuildId === build.id && project.wantedDeed !== null
      ? await site.system.data.deeds.get({ id: project.wantedDeed })
      : null;
  // After a restore of this site, only the record of the build may know who it was.
  const deployer =
    !deed && build.deployedBy !== null
      ? await site.system.accounts.get({ id: build.deployedBy })
      : null;
  let id: string;
  try {
    ({ id } = await site.system.data.releases.create({
      projectId,
      number: (before?.number ?? 0) + 1,
      buildId: build.id,
      at: site.now(),
      by: deed?.by ?? deployer?.email ?? null,
      deployKey: deed ? deed.deployKey : build.deployKey,
      backTo: same[0]?.number ?? null,
    }));
  } catch (error) {
    // Another run has written the same down in this moment.
    if (refused(error, "duplicate")) return;
    throw error;
  }
  if (!before || same[0]) return;
  try {
    await compare(project, id, { before: commitOf(before.build), after: commitOf(build) });
  } catch (error) {
    // The release is online, and its line is there without them.
    console.error("The files of a release couldn't be compared.", error);
  }
}

/** So many comparisons that didn't come about are asked for at once. */
const comparedAtOnce = 3;

/** Whether nobody has compared a release with the one before it. */
export const isLeft = ({
  number,
  backTo,
  changed,
  noStory,
}: Pick<Shown, "number" | "backTo" | "changed" | "noStory">) =>
  number > 1 && backTo === null && changed === null && noStory === null;

/**
 * Compares those of these releases that nobody has compared yet, because Cloudflare didn't answer or the
 * process ended.
 */
export async function compareLeft(
  project: Pick<Project, "id" | "name">,
  releases: readonly Shown[],
) {
  const left = releases.filter(isLeft);
  await Promise.all(
    left.slice(0, comparedAtOnce).map(async ({ id, number, commit }) => {
      const before = await site.system.data.releases.get(
        { projectId: project.id, number: number - 1 },
        { include: { build: true } },
      );
      await compare(project, id, { before: commitOf(before?.build ?? null), after: commit });
    }),
  );
}

/** A rollback or a source-only release can reuse files from any earlier page of the history. */
const history = (projectId: string, before?: number) =>
  site.system.data.releases.all({
    where: { projectId, ...(before !== undefined && { number: { lt: before } }) },
    select: { number: true, buildId: true },
    include: { build: true },
    ...newestFirst,
  });

/** The live build and ten earlier builds, counted by their files. */
const keptBuilds = 11;

export async function listNeededBuilds(projectId: string) {
  const [project, previews] = await Promise.all([
    site.system.data.projects.get(
      { id: projectId },
      { include: { liveBuild: true, wantedBuild: true, refusedBuild: true } },
    ),
    site.system.data.previews.all({ where: { projectId }, include: { build: true } }),
  ]);
  const now = [project?.wantedBuild, project?.refusedBuild, ...previews.map(({ build }) => build)];
  const released = new Set<string>();
  if (project?.liveBuild) released.add(project.liveBuild.hash);
  for await (const { build } of history(projectId)) {
    if (build) released.add(build.hash);
    if (released.size === keptBuilds) break;
  }
  return [...new Set([...now.flatMap((build) => (build ? [build.hash] : [])), ...released])];
}

export async function previousRelease(
  projectId: string,
  before: number,
  liveHash: string | undefined,
  isKept: (hash: string) => boolean,
) {
  for await (const release of history(projectId, before)) {
    const { build } = release;
    if (build && build.hash !== liveHash && isKept(build.hash)) return release;
  }
  return null;
}

/** Says of a build whether the platform still has it. `null` if the platform can't say that now. */
export async function findKept(project: Pick<Project, "id" | "name">) {
  const outcome = await openPlatform().listBuilds(project);
  if (outcome.status !== "done") return null;
  const kept = new Set(outcome.builds);
  return (build: string) => kept.has(build);
}

type Shown = Awaited<ReturnType<typeof listReleases>>["items"][number];

/** The releases that visitors got, the newest first. */
export async function listReleases(projectId: string, cursor: string | null = null, limit = 50) {
  const [project, { items, nextCursor }] = await Promise.all([
    site.system.data.projects.get({ id: projectId }),
    site.system.data.releases.list({
      where: { projectId },
      include: { build: true },
      ...newestFirst,
      limit,
      ...(cursor !== null && { cursor }),
    }),
  ]);
  return {
    items: items.map((row) => describeRelease(row, project?.liveBuildId)),
    nextCursor,
  };
}

export const findRelease = (projectId: string, number: number) =>
  site.system.data.releases.get({ projectId, number }, { include: { build: true } });

function describeRelease(
  { build, ...release }: NonNullable<Awaited<ReturnType<typeof findRelease>>>,
  liveBuildId: string | null | undefined,
) {
  const commit = commitOf(build);
  return {
    ...release,
    build: build?.hash ?? "",
    commit,
    isLive: release.buildId === liveBuildId,
    hasSource: commit !== null,
  };
}
