import { Refused } from "@repo/cloud-contract";
import { type ChangesOf, refused } from "pakshi";

import { bringAbout } from "./handlers/bring-about";
import { foundIn, limitTo, openPlatform } from "./platform";
import { isFull, openToChange, type Project } from "./projects";
import { runtimeFor } from "./runtimes";
import { site } from "./site";

/** A project that is online, and to which nothing happens now. */
export const atRest = {
  run: null,
  suspended: false,
  dataGoesAt: null,
  restoring: null,
  liveBuildId: { not: null },
} as const;

/**
 * Starts a run that brings about what the record wants from now on. The run before it stops by
 * itself, because the record doesn't name it any more.
 */
export async function start(
  projectId: string,
  changes: ChangesOf<typeof site.data.projects> = {},
  options: {
    readonly if?: { readonly dataGoesAt: { readonly gt: Date } } | typeof atRest;
  } = {},
) {
  const run = crypto.randomUUID();
  await site.data.projects.update(
    projectId,
    { ...changes, run, step: null, progressAt: site.now() },
    options,
  );
  try {
    await bringAbout.start({ projectId, run }, { id: run });
  } catch (error) {
    // It is written down, so the job for runs that died starts another one.
    console.error(`The run of project ${projectId} didn't start.`, error);
  }
}

/** Writes down what is wanted for a project from now on. */
const want = (
  projectId: string,
  wish:
    | { readonly suspended: boolean }
    | {
        readonly wantedBuildId: string;
        readonly wantedRuntime: string;
        /** The ID of the backup whose data comes first. */
        readonly restoring?: string;
      },
) => start(projectId, { ...wish, trouble: null, refusedBuildId: null });

export const suspend = (projectId: string) => want(projectId, { suspended: true });
export const bringBack = (projectId: string) => want(projectId, { suspended: false });

const week = 7 * 24 * 60 * 60 * 1000;

/** Takes the project offline now, and says when its data goes. */
export async function deleteProject({ id }: Project, accountId: string) {
  const project = await site.data.projects.get(id);
  if (project?.dataGoesAt) return project.dataGoesAt;
  await limitTo(10, "deletion", id);
  const dataGoesAt = new Date(site.now().getTime() + week);
  await start(id, { dataGoesAt, deletedBy: accountId, trouble: null });
  return dataGoesAt;
}

export async function cancelDeletion({ id, name }: Project) {
  await limitTo(10, "deletion", id);
  try {
    await start(
      id,
      { dataGoesAt: null, deletedBy: null, trouble: null },
      { if: { dataGoesAt: { gt: site.now() } } },
    );
  } catch (error) {
    if (refused(error, "condition")) {
      // Somebody else has just brought it back.
      if ((await site.data.projects.get(id))?.dataGoesAt === null) return;
      throw new Refused({ reason: `The data of ${name} is gone, so it can't come back.` });
    }
    if (refused(error, "full")) throw isFull();
    throw error;
  }
}

/** For the projects whose week is over. */
export async function deleteForGood() {
  const over = { dataGoesAt: { lte: site.now() }, run: null };
  for await (const { id } of site.data.projects.all({ where: over })) await start(id);
}

/** Cloudflare counts five minutes, and an hour's deployments in those would stop everybody else. */
async function limitDeployments({ id }: Project) {
  await limitTo(3, "deploy", id, "minute");
  await limitTo(30, "deploy", id);
}

/** Who deploys: a person, or a key that this person has made. */
interface Deployer {
  readonly accountId: string;
  readonly deployKey: string | null;
}

type OpenProject = Awaited<ReturnType<typeof openToChange>>;

/** As in an owner's account, a deployment brings the newest Runtime along. */
export const wantBuild = async (
  project: OpenProject,
  buildId: string,
  { restoring }: { readonly restoring?: string } = {},
) =>
  want(project.id, {
    wantedBuildId: buildId,
    wantedRuntime: await runtimeFor(project),
    ...(restoring !== undefined && { restoring }),
  });

/** While some of a project's data is missing, no other build and no other data can come. */
async function openWithData(asked: Project) {
  const project = await openToChange(asked);
  if (project.restoring !== null)
    throw new Refused({
      reason: `A restore of ${asked.name} hasn't finished, so not all of its data is there. Run \`npx pakshi restore\` again with the same folder.`,
    });
  return project;
}

/** The record of a build that `offerBuild` has taken, now with who deploys it. */
export async function takeBuild(
  project: OpenProject,
  hash: string,
  { accountId, deployKey }: Deployer,
) {
  const build = await site.data.builds.get({ projectId: project.id, hash });
  if (!build)
    throw new Refused({
      reason: `${project.name} has no build ${hash}. \`npx pakshi deploy\` uploads one.`,
    });
  await site.data.builds.update(build.id, {
    problem: null,
    // Whoever deploys the live build again changes nothing about it.
    ...(build.id !== project.liveBuildId && {
      deployedBy: accountId,
      deployKey,
      deployedAt: site.now(),
    }),
  });
  return build.id;
}

/** Puts a build online that `offerBuild` has taken. */
export async function deploy(asked: Project, hash: string, deployer: Deployer) {
  const project = await openWithData(asked);
  await limitDeployments(asked);
  await wantBuild(project, await takeBuild(project, hash, deployer));
}

/** Puts an earlier build online again: that of a release, or for `null` the one before the live one. */
export async function rollBack(project: Project, release: number | null) {
  const { liveBuild: live, liveRuntime } = await openWithData(project);
  if (!live?.release || liveRuntime === null)
    throw new Refused({
      reason: `${project.name} isn't online yet, so there is nothing to go back to.`,
    });
  await limitDeployments(project);
  const { items } = await site.data.builds.list({
    where: { projectId: project.id, release: { not: null } },
    orderBy: { deployedAt: "desc" },
    limit: 100,
  });
  const target =
    release === null
      ? items[items.findIndex(({ id }) => id === live.id) + 1]
      : items.find((build) => build.release === release);
  if (!target?.release) {
    const others = items.flatMap((build) => (build.id === live.id ? [] : (build.release ?? [])));
    throw new Refused({
      reason: `${project.name} has no release ${release ?? "before the live one"}. ${
        others.length
          ? `\`npx pakshi rollback <release>\` can bring back ${others.join(", ")}.`
          : `Release ${live.release} is the only one.`
      }`,
    });
  }
  await want(project.id, { wantedBuildId: target.id, wantedRuntime: liveRuntime });
  return { build: target.hash, release: target.release, from: live.release };
}

/** Takes the records of a project back to an earlier time, or to those from before a rewind. */
export async function rewind(asked: Project, to: Date, accountId: string) {
  const project = await openWithData(asked);
  if (project.liveBuildId === null)
    throw new Refused({ reason: `${asked.name} isn't online yet, so it has no earlier records.` });
  if (project.rewindId !== null) {
    const open = await site.data.rewinds.get(project.rewindId);
    // The answer to the same call can have been lost.
    if (open?.to.getTime() === to.getTime()) return;
    throw new Refused({ reason: `Somebody else takes the records of ${asked.name} back now.` });
  }
  if (to >= site.now()) throw new Refused({ reason: "This time isn't in the past." });
  await limitTo(2, "rewind", asked.id, "minute");
  await limitTo(10, "rewind", asked.id);
  // For the moment before a rewind, D1's own name is known, and also works at once.
  const {
    items: [undone],
  } = await site.data.rewinds.list({
    where: { projectId: asked.id, startedAt: { gte: to, lte: to } },
    limit: 1,
  });
  const bookmark = undone?.wayBack ?? foundIn(await openPlatform().findMoment(asked, to)).bookmark;
  const { id } = await site.data.rewinds.create({
    projectId: asked.id,
    to,
    bookmark,
    askedBy: accountId,
    askedAt: site.now(),
  });
  await start(asked.id, { rewindId: id, trouble: null });
}
