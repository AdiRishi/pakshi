import { Refused } from "@repo/cloud-contract";
import { type RecordOf, refused } from "pakshi";

import { noted } from "../deeds/note";
import { refuseVersion } from "../installation/runtimes";
import { onlyWith, type Asked } from "../people/people";
import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { type BuildTaken, findBuild, openToChange, type Project } from "./projects";

/** So long a preview stays, and the data of a deleted project. */
export const week = 7 * 24 * 60 * 60 * 1000;

const none = { previewAddress: null, previewBuildId: null } as const;
/**
 * The record of a project whose preview is over. The time stays there until the job has looked
 * whether something is left in Cloudflare.
 */
export const previewIsOver = () => ({ ...none, previewUntil: site.now() });

/**
 * What changes about the preview of a project that gets this version of the Runtime. It reads through
 * the project's Runtime, so it ends if the new one can't work with its build.
 */
export async function previewWith(
  { previewBuildId, liveRuntime }: PreviewedProject,
  version: string,
) {
  if (previewBuildId === null || version === liveRuntime) return {};
  const [build, runtime] = await Promise.all([
    site.system.data.builds.get({ id: previewBuildId }),
    site.system.data.runtimes.get({ name: version }),
  ]);
  return build && runtime && refuseVersion(build.format, runtime) !== null ? previewIsOver() : {};
}
type PreviewedProject = Pick<
  RecordOf<typeof site.system.data.projects>,
  "previewBuildId" | "liveRuntime"
>;

/** Writes into the record, or gives `false` if somebody has changed it so that this isn't right. */
async function writeIf(...change: Parameters<typeof site.system.data.projects.update>) {
  try {
    await site.system.data.projects.update(...change);
    return true;
  } catch (error) {
    if (!refused(error, "condition")) throw error;
    return false;
  }
}

const isEnded = () =>
  new Refused({ reason: "While this preview was made, somebody ended it. Try again." });

/** Shows a build that `offerBuild` has taken, in place of the preview that the project has. */
export const putPreview = async (project: Asked, taken: BuildTaken) =>
  noted(project, { what: "preview.made" }, () => makePreview(project, taken));

async function makePreview(project: Asked, { build: hash, commit }: BuildTaken) {
  await openToChange(project);
  await limitTo(6, "preview", project.id);
  const { id: previewBuildId, commit: known } = await findBuild(project, hash);
  // It keeps its first one, as for a deployment.
  if (commit !== undefined && known === null)
    await site.system.data.builds.update(previewBuildId, { commit });
  const until = new Date(site.now().getTime() + week);
  const { address, problem } = foundIn(
    await openPlatform().putPreview(project, hash, {
      // The time comes first, so that the job ends the preview also if this stops halfway.
      async claim() {
        const isOnline = { takenOffline: false, dataGoesAt: null };
        try {
          await site.system.batch((data) => {
            onlyWith(data, project.right);
            data.projects.update(project.id, { previewUntil: until }, { if: isOnline });
          });
        } catch (error) {
          throw refused(error, "condition", "not_found") ? isEnded() : error;
        }
      },
      async note(previewAddress) {
        const isWanted = { previewUntil: { gt: site.now() } };
        const preview = { previewAddress, previewBuildId };
        if (!(await writeIf(project.id, preview, { if: isWanted }))) throw isEnded();
      },
    }),
  );
  // It can take a minute until the preview answers.
  if ((await site.system.data.projects.get({ id: project.id }))?.previewAddress !== address)
    throw isEnded();
  return { address, until, problem };
}

/** The saved values that visitors' version has, and this build of a preview doesn't use. */
export async function leftBehindByPreview(project: Project, hash: string) {
  await limitTo(20, "plan of a preview", project.id, "minute");
  const { leftBehind } = foundIn(await openPlatform().findLeftBehind(project, hash));
  if (!leftBehind) return { values: [], remarks: [], keptUntil: site.now(), isKnown: false };
  return {
    isKnown: true,
    values: leftBehind.values.map(({ place, entries }) => ({ place, entries })),
    remarks: leftBehind.remarks,
    keptUntil: new Date(leftBehind.keptUntil),
  };
}

/** Nobody finds the preview any more. Also for a project that has none. */
export async function endPreview(project: Project) {
  foundIn(
    await openPlatform().endPreview(project, async () => {
      await site.system.data.projects.update(project.id, previewIsOver());
      return true;
    }),
  );
}

/** Takes away what may be left of a preview that is over. What doesn't work now, the job does later. */
async function clear({ id, name }: Pick<Project, "id" | "name">) {
  try {
    const { status } = await openPlatform().endPreview({ id, name }, async () => {
      // Somebody can have made another one a moment ago.
      const until = (await site.system.data.projects.get({ id }))?.previewUntil;
      return !!until && until <= site.now();
    });
    if (status === "done")
      await writeIf(
        id,
        { ...none, previewUntil: null },
        { if: { previewUntil: { lte: site.now() } } },
      );
  } catch (error) {
    console.error(`The preview of ${name} is over, and couldn't be ended.`, error);
  }
}

/** For the previews whose week is over, and for what may be left of others. */
export async function endOldPreviews() {
  const over = { previewUntil: { lte: site.now() } };
  for await (const project of site.system.data.projects.all({ where: over })) await clear(project);
}

// For projects that somebody can't deploy any more. The code of a preview can be theirs, and it reads
// the live data for whoever has the link.

export async function dropPreview(projectId: string) {
  const project = await site.system.data.projects.get({ id: projectId });
  if (!project?.previewUntil) return;
  await site.system.data.projects.update(project.id, previewIsOver());
  await clear(project);
}

/** Those that somebody of these teams made until then, or for `null` somebody of any team. */
const madeUntil = (time: Date, teams: readonly string[] | null) => ({
  previewUntil: { lte: new Date(time.getTime() + week) },
  ...(teams && { teamId: { in: teams } }),
});

/** Ends the previews of these teams, or for `null` all of them. What doesn't work now, the job does later. */
export async function closePreviews(teams: readonly string[] | null, madeBefore = site.now()) {
  const theirs = site.system.data.projects.all({ where: madeUntil(madeBefore, teams) });
  for await (const { id } of theirs) await site.system.data.projects.update(id, previewIsOver());
  await endOldPreviews();
}

/** The projects where one of those still answers. */
export async function listOpenPreviews(teams: readonly string[] | null, madeBefore: Date) {
  const left = await site.system.data.projects.all({
    where: madeUntil(madeBefore, teams),
    orderBy: { name: "asc" },
  });
  return left.map(({ name }) => name);
}
