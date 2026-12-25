import { Refused } from "@repo/cloud-contract";
import type { ChangesOf } from "pakshi";

import { bringAbout } from "./handlers/bring-about";
import { limitTo } from "./platform";
import { openToChange, type Project } from "./projects";
import { site } from "./site";

/**
 * Starts a run that brings about what the record wants. The run before it stops by itself, because
 * the record doesn't name it any more.
 */
async function start(projectId: string, changes: ChangesOf<typeof site.data.projects> = {}) {
  const run = crypto.randomUUID();
  await site.data.projects.update(projectId, {
    ...changes,
    run,
    step: null,
    progressAt: site.now(),
  });
  try {
    await bringAbout.start({ projectId, run }, { id: run });
  } catch (error) {
    // It is written down, so the job for runs that died starts another one.
    console.error(`The run of project ${projectId} didn't start.`, error);
  }
}

/** For a project whose run has died. It wants the same as before. */
export const runAgain = (projectId: string) => start(projectId);

/** Writes down what is wanted for a project from now on. */
const want = (
  projectId: string,
  wish:
    | { readonly suspended: boolean }
    | { readonly wantedBuildId: string; readonly wantedRuntime: string },
) => start(projectId, { ...wish, trouble: null, refusedBuildId: null });

export const suspend = (projectId: string) => want(projectId, { suspended: true });
export const bringBack = (projectId: string) => want(projectId, { suspended: false });

/** Cloudflare counts five minutes, and an hour's deployments in those would stop everybody else. */
async function limitDeployments({ id }: Project) {
  await limitTo(3, "deploy", id, "minute");
  await limitTo(30, "deploy", id);
}

/** Puts a build online that `offerBuild` has taken. */
export async function deploy(project: Project, hash: string, accountId: string) {
  const { liveBuildId } = await openToChange(project);
  await limitDeployments(project);
  const build = await site.data.builds.get({ projectId: project.id, hash });
  if (!build)
    throw new Refused({
      reason: `${project.name} has no build ${hash}. \`npx pakshi deploy\` uploads one.`,
    });
  await site.data.builds.update(build.id, {
    problem: null,
    // Whoever deploys the live build again changes nothing about it.
    ...(build.id !== liveBuildId && { deployedBy: accountId, deployedAt: site.now() }),
  });
  // As in an owner's account, a deployment brings the newest Runtime along.
  await want(project.id, {
    wantedBuildId: build.id,
    wantedRuntime: site.secrets.RUNTIME_VERSION,
  });
}

/** Puts an earlier build online again: that of a release, or for `null` the one before the live one. */
export async function rollBack(project: Project, release: number | null) {
  const { liveBuild: live, liveRuntime } = await openToChange(project);
  await limitDeployments(project);
  if (!live || liveRuntime === null)
    throw new Refused({
      reason: `${project.name} isn't online yet, so there is nothing to go back to.`,
    });
  const { items } = await site.data.builds.list({
    where: {
      projectId: project.id,
      ...(release === null
        ? { release: { not: null }, deployedAt: { lt: live.deployedAt ?? site.now() } }
        : { release }),
    },
    orderBy: { deployedAt: "desc" },
    limit: 1,
  });
  const [target] = items;
  if (!target?.release)
    throw new Refused({
      reason:
        release === null
          ? `${project.name} has no release before the live one.`
          : `${project.name} has no release ${release}. \`npx pakshi status\` lists those that it has.`,
    });
  await want(project.id, { wantedBuildId: target.id, wantedRuntime: liveRuntime });
  return { build: target.hash, release: target.release };
}
