import { Refused } from "@repo/cloud-contract";
import type { GitUse } from "@repo/cloud-projects";

import { foundIn, limitTo, openPlatform } from "./platform";
import { openToChange, type Project } from "./projects";
import { site } from "./site";

/** A deployment asks three times, and somebody who gets a source also does. */
const limitGit = ({ id }: Project) => limitTo(300, "source", id);

/** The newest commit of the project, for whoever saves another one after it. */
export async function openSource(project: Project) {
  await openToChange(project);
  await limitGit(project);
  const { commit } = foundIn(await openPlatform().openSource(project));
  return { commit };
}

/** What a release was built from, or for `null` the live one. */
export async function findSource({ id, name }: Project, release: number | null) {
  const project = await site.data.projects.get(id, { include: { liveBuild: true } });
  const live = project?.liveBuild;
  const build =
    release === null
      ? live
      : (await site.data.builds.list({ where: { projectId: id, release }, limit: 1 })).items[0];
  if (!build?.release)
    throw new Refused({
      reason:
        release === null
          ? `${name} isn't online yet, so its source isn't here.`
          : `${name} has no release ${release}. The project's page shows which it has: ${site.url(`/projects/${name}`)}`,
    });
  if (build.commit === null)
    throw new Refused({
      reason: `The source of release ${build.release} of ${name} wasn't saved. Whoever deployed it still has it, and the next deployment saves it.`,
    });
  return { release: build.release, isLive: build.id === live?.id, commit: build.commit };
}

/** Passes on what `git` asks. */
export async function askGit(project: Project, use: GitUse, request: Request) {
  if (use === "save") await openToChange(project);
  await limitGit(project);
  return foundIn(await openPlatform().askGit(project, use, request)).answer;
}
