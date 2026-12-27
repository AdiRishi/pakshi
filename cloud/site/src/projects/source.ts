import { type GitUse, Refused } from "@repo/cloud-contract";

import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { openToChange, type Project } from "./projects";
import { commitOf, findNewest } from "./releases";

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
  const project = await site.system.data.projects.get({ id });
  const current = project?.liveBuildId ? await findNewest(id, project.liveBuildId) : null;
  const found =
    release === null
      ? current
      : await site.system.data.releases.get(
          { projectId: id, number: release },
          { include: { build: true } },
        );
  if (!found)
    throw new Refused({
      reason:
        release === null
          ? `${name} isn't online yet, so its source isn't here.`
          : `${name} has no release ${release}. The site's page shows which it has: ${site.url(`/sites/${name}/releases`)}`,
    });
  const commit = commitOf(found.build);
  if (commit === null)
    throw new Refused({
      reason: `The source of release ${found.number} of ${name} wasn't saved. Ask whoever deployed it for the original files.`,
    });
  return { release: found.number, isLive: found.id === current?.id, commit };
}

/** Passes on what `git` asks. */
export async function askGit(project: Project, use: GitUse, request: Request) {
  if (use === "save") await openToChange(project);
  await limitGit(project);
  return foundIn(await openPlatform().askGit(project, use, request)).answer;
}
