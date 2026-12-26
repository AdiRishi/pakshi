import type { ChangedFile } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { openPlatform } from "../platform";
import { site } from "../site";

// What visitors have got, one after the other. People count these, and the platform has numbers of its
// own, which previews and new secrets use up too.

const newestFirst = { orderBy: { number: "desc" } } as const;

async function findNewest(projectId: string) {
  const { items } = await site.system.data.releases.list({
    where: { projectId },
    include: { build: true },
    ...newestFirst,
    limit: 1,
  });
  return items[0] ?? null;
}

/** So many stand in a line. The page says how many there are. */
const mostFiles = 20;

/** Which files are different, as far as the sources of both were saved. */
async function findFiles(
  projectId: string,
  before: string | null | undefined,
  after: string | null,
): Promise<readonly ChangedFile[] | null> {
  if (!before || after === null) return null;
  const project = await site.system.data.projects.get({ id: projectId });
  if (!project) return null;
  const outcome = await openPlatform().findChanges(project, { before, after });
  return outcome.status === "done" ? outcome.files : null;
}

/**
 * Writes down that visitors get a build from now on, unless that is the last thing written there. So it
 * is safe to repeat.
 */
export async function noteRelease(
  projectId: string,
  build: {
    readonly id: string;
    readonly commit: string | null;
    readonly deployedBy: string | null;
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
      deployKey: deed?.deployKey ?? null,
      backTo: same[0]?.number ?? null,
    }));
  } catch (error) {
    // Another run has written the same down in this moment.
    if (refused(error, "duplicate")) return;
    throw error;
  }
  try {
    const files = await findFiles(projectId, before?.build?.commit, build.commit);
    if (files)
      await site.system.data.releases.update(id, {
        changed: files.length,
        files: files.slice(0, mostFiles).map(({ path, change }) => ({ path, change })),
      });
  } catch (error) {
    // The release is online, and its line is there without them.
    console.error("The files of a release couldn't be compared.", error);
  }
}

/** As many builds as the platform keeps, besides the live one. */
const keptBuilds = 10;

/** The releases that visitors got, the newest first, and which of them somebody can go back to. */
export async function listReleases(projectId: string, cursor: string | null = null, limit = 50) {
  const [project, { items: kept }, { items, nextCursor }] = await Promise.all([
    site.system.data.projects.get({ id: projectId }),
    site.system.data.builds.list({
      where: { projectId, release: { not: null } },
      orderBy: { deployedAt: "desc" },
      limit: keptBuilds + 1,
    }),
    site.system.data.releases.list({
      where: { projectId },
      include: { build: true },
      ...newestFirst,
      limit,
      ...(cursor !== null && { cursor }),
    }),
  ]);
  const isKept = new Set(kept.map(({ id }) => id));
  return {
    items: items.map(({ build, buildId, ...release }) => ({
      ...release,
      buildId,
      build: build?.hash ?? "",
      isLive: buildId === project?.liveBuildId,
      canComeBack: buildId !== project?.liveBuildId && isKept.has(buildId),
      hasSource: build?.commit != null,
    })),
    nextCursor,
  };
}
