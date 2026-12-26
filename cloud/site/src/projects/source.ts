import { type GitUse, commitMessageOf, Refused } from "@repo/cloud-contract";

import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { openToChange, type Project } from "./projects";

/** A deployment asks three times, and somebody who gets a source also does. */
const limitGit = ({ id }: Project) => limitTo(300, "source", id);

/** The newest commit of the project, for whoever saves another one after it. */
export async function openSource(project: Project) {
  await openToChange(project);
  await limitGit(project);
  const { newest } = foundIn(await openPlatform().openSource(project));
  return { newest };
}

/** What a release was built from, or for `null` the live one. */
export async function findSource({ id, name }: Project, release: number | null) {
  const project = await site.system.data.projects.get({ id }, { include: { liveBuild: true } });
  const live = project?.liveBuild;
  const build =
    release === null
      ? live
      : (await site.system.data.builds.list({ where: { projectId: id, release }, limit: 1 }))
          .items[0];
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

/** What a build was made from, if that is the newest commit. A record from a backup doesn't know it. */
export async function findCommit(project: Pick<Project, "id" | "name">, build: string) {
  try {
    const { newest } = foundIn(await openPlatform().openSource(project));
    return newest?.text.endsWith(`\n\n${commitMessageOf(build)}\n`) ? newest.commit : null;
  } catch (error) {
    // Everything else about the project is worth writing down without it.
    console.error(`The source of ${project.name} can't be looked at.`, error);
    return null;
  }
}

/** Passes on what `git` asks. */
export async function askGit(project: Project, use: GitUse, request: Request) {
  if (use === "save") await openToChange(project);
  await limitGit(project);
  return foundIn(await openPlatform().askGit(project, use, request)).answer;
}
