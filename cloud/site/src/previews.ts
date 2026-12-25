import { Refused } from "@repo/cloud-contract";
import { refused } from "pakshi";

import { foundIn, limitTo, openPlatform } from "./platform";
import { findBuild, openToChange, type Project } from "./projects";
import { site } from "./site";
import { say } from "./words";

const week = 7 * 24 * 60 * 60 * 1000;

/**
 * The record of a project whose preview is over. One that is made at this moment can still arrive, so
 * the time stays there until the job has looked for it.
 */
export const previewIsOver = () => ({
  previewAddress: null,
  previewBuildId: null,
  previewUntil: site.now(),
});

/** Shows a build that `offerBuild` has taken, in place of the preview that the project has. */
export async function putPreview(project: Project, hash: string) {
  await openToChange(project);
  await limitTo(6, "preview", project.id);
  const { id: previewBuildId } = await findBuild(project, hash);
  const until = new Date(site.now().getTime() + week);
  // Before the preview itself, so that the job ends it also if this stops halfway.
  await site.data.projects.update(project.id, { previewUntil: until });
  const { address, problem } = foundIn(await openPlatform().putPreview(project, hash));
  try {
    await site.data.projects.update(
      project.id,
      { previewAddress: address, previewBuildId },
      { if: { previewUntil: { gte: until, lte: until } } },
    );
  } catch (error) {
    if (!refused(error, "condition")) throw error;
    throw new Refused({
      reason: "While this preview was made, somebody ended it or made another one. Try again.",
    });
  }
  if (problem !== null)
    throw new Refused({
      reason: `The preview is at ${address} until ${say(until)}, but it doesn't work. ${problem}`,
    });
  return { address, until };
}

/** Nobody finds the preview any more. Also for a project that has none. */
export async function endPreview(project: Project) {
  foundIn(await openPlatform().endPreview(project));
  await site.data.projects.update(project.id, previewIsOver());
}

/** For previews whose week is over, and for what may be left of those that somebody ended. */
export async function endOldPreviews() {
  const old = site.data.projects.all({ where: { previewUntil: { lte: site.now() } } });
  for await (const project of old) {
    const { status } = await openPlatform().endPreview(project);
    // Something else works on the project, so the next hour is soon enough.
    if (status !== "done") continue;
    try {
      await site.data.projects.update(
        project.id,
        { ...previewIsOver(), previewUntil: null },
        { if: { previewUntil: { lte: site.now() } } },
      );
    } catch (error) {
      // Somebody has just made another one.
      if (!refused(error, "condition")) throw error;
    }
  }
}
