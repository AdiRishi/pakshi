import { Refused } from "@repo/cloud-contract";
import { type ChangesOf, refused } from "pakshi";

import { bringAbout } from "./handlers/bring-about";
import { limitTo } from "./platform";
import { previewIsOver } from "./previews";
import { findBuild, isFull, openToChange, type Project } from "./projects";
import { site } from "./site";
import { noOffer } from "./transfer";

/**
 * Starts a run that brings about what the record wants from now on. The run before it stops by
 * itself, because the record doesn't name it any more.
 */
export async function start(
  projectId: string,
  changes: ChangesOf<typeof site.data.projects> = {},
  options: { readonly if?: { readonly dataGoesAt: { readonly gt: Date } } } = {},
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
    | ({ readonly suspended: true } & ReturnType<typeof previewIsOver>)
    | { readonly suspended: false }
    | { readonly wantedBuildId: string; readonly wantedRuntime: string },
) => start(projectId, { ...wish, trouble: null, refusedBuildId: null });

export const suspend = (projectId: string) =>
  want(projectId, { suspended: true, ...previewIsOver() });
export const bringBack = (projectId: string) => want(projectId, { suspended: false });

const week = 7 * 24 * 60 * 60 * 1000;

/** Takes the project offline now, and says when its data goes. */
export async function deleteProject({ id }: Project, accountId: string) {
  const project = await site.data.projects.get(id);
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

/** As in an owner's account, a deployment brings the newest Runtime along. */
export const wantBuild = (projectId: string, buildId: string) =>
  want(projectId, { wantedBuildId: buildId, wantedRuntime: site.secrets.RUNTIME_VERSION });

/** Puts a build online that `offerBuild` has taken. */
export async function deploy(
  project: Project,
  { build: hash, commit }: { readonly build: string; readonly commit?: string },
  { accountId, deployKey }: Deployer,
) {
  const { liveBuildId } = await openToChange(project);
  await limitDeployments(project);
  const build = await findBuild(project, hash);
  await site.data.builds.update(build.id, {
    problem: null,
    // It keeps its first one. Otherwise a deploy key could rename the source of the live release.
    ...(commit !== undefined && build.commit === null && { commit }),
    // Whoever deploys the live build again changes nothing about it.
    ...(build.id !== liveBuildId && { deployedBy: accountId, deployKey, deployedAt: site.now() }),
  });
  await wantBuild(project.id, build.id);
}

/** Puts an earlier build online again: that of a release, or for `null` the one before the live one. */
export async function rollBack(project: Project, release: number | null) {
  const { liveBuild: live, liveRuntime } = await openToChange(project);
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
  return {
    build: target.hash,
    release: target.release,
    from: live.release,
    hasSource: target.commit !== null,
  };
}
