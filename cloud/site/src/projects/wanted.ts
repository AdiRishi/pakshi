import { NotNow, Refused } from "@repo/cloud-contract";
import { type BatchOf, type ChangesOf, refused } from "pakshi";

import { findBookmark } from "../data/rewinds";
import { bringAbout } from "../handlers/bring-about";
import { runtimeFor } from "../operator/runtimes";
import { lookAndWriteDown } from "../operator/write-down";
import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { previewIsOver, previewWith } from "./previews";
import { findBuild, isFull, openToChange, type Project } from "./projects";
import { atRest, isOffline } from "./record";
import { noOffer } from "./transfer";

/**
 * Starts a run that brings about what the record wants from now on. The run before it stops by
 * itself, because the record doesn't name it any more.
 */
export async function start(
  projectId: string,
  changes: ChangesOf<typeof site.system.data.projects> = {},
  {
    alsoSave,
    ...condition
  }: {
    readonly if?:
      | { readonly dataGoesAt: { readonly gt: Date } }
      | { readonly rewindId: null }
      | typeof atRest;
    /** Saved in one step with the project. */
    readonly alsoSave?: (data: BatchOf<typeof site.system>) => void;
  } = {},
) {
  const run = crypto.randomUUID();
  await site.system.batch((data) => {
    alsoSave?.(data);
    data.projects.update(
      projectId,
      { ...changes, run, step: null, progressAt: site.now() },
      condition,
    );
  });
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
    | ({ readonly suspended: true } & ReturnType<typeof previewIsOver>)
    | { readonly suspended: false }
    | ({
        readonly wantedBuildId: string;
        readonly wantedRuntime: string;
        /** The ID of the backup whose data comes first. Without one, a restore isn't wanted any more. */
        readonly restoring: string | null;
        /** Another build can take a version that the one before couldn't. */
        readonly skippedRuntime: null;
        readonly skippedRuntimeWhy: null;
      } & Partial<ReturnType<typeof previewIsOver>>),
) => start(projectId, { ...wish, trouble: null, refusedBuildId: null });

const wantRelease = (
  projectId: string,
  release: {
    readonly wantedBuildId: string;
    readonly wantedRuntime: string;
    readonly restoring?: string;
  } & Partial<ReturnType<typeof previewIsOver>>,
) =>
  want(projectId, { restoring: null, ...release, skippedRuntime: null, skippedRuntimeWhy: null });

export async function suspend(project: Project) {
  // Somebody has to be able to do this at any time, also with a record from a backup.
  try {
    await lookAndWriteDown(project);
  } catch (error) {
    if (!(error instanceof NotNow) && !(error instanceof Refused)) throw error;
  }
  await want(project.id, { suspended: true, ...previewIsOver() });
}
export const bringBack = (projectId: string) => want(projectId, { suspended: false });

/**
 * Makes Cloudflare as the record of a project says, also if the record is the older one. Data that
 * should be gone by now stays for another week.
 */
export async function followRecord({ id, name }: Pick<Project, "id" | "name">) {
  const { known } = foundIn(await openPlatform().findLive({ id, name }));
  const project = await site.system.data.projects.get({ id });
  const isOver = project?.dataGoesAt && project.dataGoesAt <= site.now();
  await start(id, {
    newestRelease: known,
    trouble: null,
    ...(project && isOffline(project) && previewIsOver()),
    ...(isOver && { dataGoesAt: new Date(site.now().getTime() + week) }),
  });
}

const week = 7 * 24 * 60 * 60 * 1000;

/** Takes the project offline now, and says when its data goes. */
export async function deleteProject({ id }: Project, accountId: string) {
  const project = await site.system.data.projects.get({ id });
  if (project?.dataGoesAt) return project.dataGoesAt;
  await limitTo(10, "deletion", id);
  const dataGoesAt = new Date(site.now().getTime() + week);
  await start(id, {
    dataGoesAt,
    deletedBy: accountId,
    trouble: null,
    ...noOffer,
    ...previewIsOver(),
  });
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
      if ((await site.system.data.projects.get({ id }))?.dataGoesAt === null) return;
      throw new Refused({ reason: `The data of ${name} is gone, so it can't come back.` });
    }
    if (refused(error, "full")) throw isFull();
    throw error;
  }
}

/** For the projects whose week is over. */
export async function deleteForGood() {
  const over = { dataGoesAt: { lte: site.now() }, run: null };
  for await (const { id } of site.system.data.projects.all({ where: over })) await start(id);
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
  restore: { readonly restoring?: string } = {},
) => {
  const wantedRuntime = await runtimeFor(project);
  return wantRelease(project.id, {
    wantedBuildId: buildId,
    wantedRuntime,
    ...(await previewWith(project, wantedRuntime)),
    ...restore,
  });
};

export interface BuildTaken {
  readonly build: string;
  /** What it was built from, if that was saved. */
  readonly commit?: string | undefined;
}

/** The record of a build that `offerBuild` has taken, now with who deploys it. */
export async function takeBuild(
  project: OpenProject,
  { build: hash, commit }: BuildTaken,
  { accountId, deployKey }: Deployer,
) {
  const build = await findBuild(project, hash);
  await site.system.data.builds.update(build.id, {
    problem: null,
    // It keeps its first one. Otherwise a deploy key could rename the source of the live release.
    ...(commit !== undefined && build.commit === null && { commit }),
    // Whoever deploys the live build again changes nothing about it.
    ...(build.id !== project.liveBuildId && {
      deployedBy: accountId,
      deployKey,
      deployedAt: site.now(),
    }),
  });
  return build.id;
}

/**
 * Puts a build online that `offerBuild` has taken. The project's own database refuses that while some
 * of a backup is missing.
 */
export async function deploy(asked: Project, taken: BuildTaken, deployer: Deployer) {
  const project = await openToChange(asked);
  await limitDeployments(asked);
  await wantBuild(project, await takeBuild(project, taken, deployer));
}

/** Puts an earlier build online again: that of a release, or for `null` the one before the live one. */
export async function rollBack(project: Project, release: number | null) {
  const { liveBuild: live, liveRuntime } = await openToChange(project);
  if (!live?.release || liveRuntime === null)
    throw new Refused({
      reason: `${project.name} isn't online yet, so there is nothing to go back to.`,
    });
  await limitDeployments(project);
  const { items } = await site.system.data.builds.list({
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
  await wantRelease(project.id, { wantedBuildId: target.id, wantedRuntime: liveRuntime });
  return {
    build: target.hash,
    release: target.release,
    from: live.release,
    hasSource: target.commit !== null,
  };
}

/**
 * Takes the records of a project back to an earlier time, or to those from before a rewind. The
 * command gives the ID, so that the same call can come twice.
 */
export async function rewind(
  asked: Project,
  { id, to }: { readonly id: string; readonly to: Date },
  accountId: string,
) {
  const project = await openToChange(asked);
  if ((await site.system.data.rewinds.get({ id }))?.projectId === asked.id) return;
  if (project.liveBuildId === null)
    throw new Refused({ reason: `${asked.name} isn't online yet, so it has no earlier records.` });
  if (project.rewindId !== null) throw isTakenBack(asked);
  if (to >= site.now()) throw new Refused({ reason: "This time isn't in the past." });
  await limitTo(2, "rewind", asked.id, "minute");
  await limitTo(10, "rewind", asked.id);
  const values = {
    projectId: asked.id,
    to,
    bookmark: await findBookmark(asked, to),
    askedBy: accountId,
    askedAt: site.now(),
  };
  try {
    await start(
      asked.id,
      { rewindId: id, trouble: null },
      { if: { rewindId: null }, alsoSave: (data) => data.rewinds.create(values, { id }) },
    );
  } catch (error) {
    // The same call has come a second time in this moment.
    if (refused(error, "duplicate")) return;
    throw refused(error, "condition") ? isTakenBack(asked) : error;
  }
}

const isTakenBack = ({ name }: Project) =>
  new Refused({ reason: `Somebody else takes the records of ${name} back now.` });
