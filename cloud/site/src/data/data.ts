import { NotNow, Refused } from "@repo/cloud-contract";
import type { DatabaseStatement, DoorPurpose } from "@repo/cloud-projects";

import { foundIn, limitTo, openPlatform } from "../platform";
import { openToChange, type Project } from "../projects/projects";
import { type BuildTaken, start, takeBuild, wantBuild } from "../projects/wanted";

// What the `pakshi` command can't do itself with a project's data. See `data` in cloud/contract.

/** The record of a project whose data is whole now. */
async function openWithData(asked: Project) {
  const project = await openToChange(asked);
  if (project.rewindId !== null)
    throw new NotNow({
      reason: `Somebody takes the records of ${asked.name} back now. Try again in a minute.`,
    });
  return project;
}

/** Lets a command give orders to the project's Runtime for 15 minutes, for one purpose. */
export async function openDoor(asked: Project, purpose: DoorPurpose) {
  const { restoring } = await openWithData(asked);
  if (purpose === "restore" && restoring === null) throw isNotRestored();
  await limitTo(5, `open-${purpose}`, asked.id, "minute");
  await limitTo(60, `open-${purpose}`, asked.id);
  return foundIn(await openPlatform().openDoor(asked, purpose));
}

/** For each of the three calls of a backup. */
async function openToCopy(project: Project, what: string) {
  await openWithData(project);
  await limitTo(3, what, project.id, "minute");
  await limitTo(10, what, project.id);
  return openPlatform();
}

export async function planBackup(project: Project) {
  const platform = await openToCopy(project, "backup-plan");
  return foundIn(await platform.planBackup(project));
}

export async function listFiles(project: Project) {
  const platform = await openToCopy(project, "backup-files");
  return foundIn(await platform.listBackupFiles(project)).files;
}

export async function exportDatabase(project: Project) {
  const platform = await openToCopy(project, "backup");
  return foundIn(await platform.exportDatabase(project));
}

/** Makes a project ready for the data of a backup. The site goes online after `finishRestore`. */
export async function startRestore(
  asked: Project,
  { build, commit, backup }: BuildTaken & { readonly backup: string },
  accountId: string,
) {
  const project = await openToChange(asked);
  if (project.liveBuildId !== null)
    throw new Refused({
      reason: `${asked.name} is online already, and a restore never overwrites data. To take its records back to an earlier time, use \`npx pakshi rewind\`. For a backup, make a new project.`,
    });
  await limitTo(3, "restore", asked.id, "minute");
  await limitTo(20, "restore", asked.id);
  const { site, runtime, missing } = foundIn(await openPlatform().listSecrets(asked, build));
  // Now, because a refused deployment goes on by itself after the last secret, and then without data.
  const required = missing.filter(({ company }) => company === null);
  if (required.length)
    throw new Refused({
      reason: `The site needs ${required.map(({ name }) => name).join(", ")}. Nothing was changed. Set this with \`npx pakshi secret set <name>\` or on the project's page, and run the restore again.`,
    });
  const buildId = await takeBuild(project, { build, commit }, { accountId, deployKey: null });
  await wantBuild(project, buildId, { restoring: backup });
  return { site, runtime };
}

const isNotRestored = () =>
  new Refused({ reason: "Nobody restores this project now. Run the restore again." });

/** Runs what a command has read from a backup in the database of the project. */
export async function fillDatabase(asked: Project, statements: readonly DatabaseStatement[]) {
  const { restoring } = await openToChange(asked);
  if (restoring === null) throw isNotRestored();
  // A step has up to 2 MB, and a large backup has to leave some of the requests for others.
  await limitTo(40, "restore-step", asked.id, "minute", NotNow);
  return foundIn(await openPlatform().fillDatabase(asked, statements)).rows;
}

export async function finishRestore(asked: Project) {
  const { restoring } = await openToChange(asked);
  // The answer to the same call can have been lost.
  if (restoring !== null) await start(asked.id, { restoring: null });
}
