import { NotNow, Refused } from "@repo/cloud-contract";
import type { DatabaseStatement } from "@repo/cloud-projects";

import { foundIn, limitTo, openPlatform } from "./platform";
import { openToChange, type Project } from "./projects";
import { start, takeBuild, wantBuild } from "./wanted";

// What the `pakshi` command can't do itself with a project's data. See `data` in cloud/contract.

type Purpose = Parameters<ReturnType<typeof openPlatform>["openDoor"]>[1];

/** Lets a command give orders to the project's Runtime for 15 minutes, for one purpose. */
export async function openRuntime(project: Project, purpose: Purpose) {
  await openToChange(project);
  await limitTo(5, `open-${purpose}`, project.id, "minute");
  await limitTo(60, `open-${purpose}`, project.id);
  const { url, headers } = foundIn(await openPlatform().openDoor(project, purpose));
  return { url, headers };
}

/** For each of the three calls of a backup. */
async function openToCopy(project: Project, what: string) {
  await openToChange(project);
  await limitTo(3, what, project.id, "minute");
  await limitTo(10, what, project.id);
  return openPlatform();
}

export async function planBackup(project: Project) {
  const platform = await openToCopy(project, "backup-plan");
  const { release, bytes, secrets } = foundIn(await platform.planBackup(project));
  return { release, bytes, secrets };
}

export async function listFiles(project: Project) {
  const platform = await openToCopy(project, "backup-files");
  return foundIn(await platform.listBackupFiles(project)).files;
}

export async function exportDatabase(project: Project) {
  const platform = await openToCopy(project, "backup");
  const { takenAt, address } = foundIn(await platform.exportDatabase(project));
  return { takenAt, address };
}

/** Makes a project ready for the data of a backup. The site goes online after `finishRestore`. */
export async function startRestore(
  asked: Project,
  { build, backup }: { readonly build: string; readonly backup: string },
  accountId: string,
) {
  const project = await openToChange(asked);
  if (project.liveBuildId !== null)
    throw new Refused({
      reason: `${asked.name} is online already, and a restore never overwrites data. To take its records back to an earlier time, use \`npx pakshi rewind\`. For a backup, make a new project.`,
    });
  await limitTo(3, "restore", asked.id, "minute");
  await limitTo(20, "restore", asked.id);
  const secrets = foundIn(await openPlatform().listSecrets(asked, build));
  // Now, because a refused deployment goes on by itself after the last secret, and then without data.
  const required = secrets.missing.filter(({ company }) => company === null);
  if (required.length)
    throw new Refused({
      reason: `The site needs ${required.map(({ name }) => name).join(", ")}. Nothing was changed. Set this with \`npx pakshi secret set <name>\` or on the project's page, and run the restore again.`,
    });
  const buildId = await takeBuild(project, build, { accountId, deployKey: null });
  await wantBuild(project, buildId, { restoring: backup });
  return { site: secrets.site, runtime: secrets.runtime };
}

/** A step has up to 2 MB and costs two requests, so a large backup has to leave some for others. */
async function limitSteps({ id }: Project) {
  try {
    await limitTo(40, "restore-step", id, "minute");
  } catch (error) {
    throw error instanceof Refused ? new NotNow({ reason: error.reason }) : error;
  }
}

/** Runs what a command has read from a backup in the database of the project. */
export async function fillDatabase(asked: Project, statements: readonly DatabaseStatement[]) {
  const { restoring } = await openToChange(asked);
  if (restoring === null)
    throw new Refused({ reason: "Nobody restores this project now. Run the restore again." });
  await limitSteps(asked);
  return foundIn(await openPlatform().fillDatabase(asked, statements)).rows;
}

export async function finishRestore(asked: Project) {
  const { restoring } = await openToChange(asked);
  // The answer to the same call can have been lost.
  if (restoring !== null) await start(asked.id, { restoring: null });
}
