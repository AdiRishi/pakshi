import { NotNow, Refused, type Restore } from "@repo/cloud-contract";
import type { DoorPurpose } from "@repo/cloud-projects";

import { noted } from "../deeds/note";
import { clearStudios } from "../handlers/clear-studios";
import { decisionOf, handOut, type Asked } from "../people/people";
import { neverChecked } from "../people/studios";
import { foundIn, limitTo, openPlatform } from "../platform";
import { openToChange, type Project } from "../projects/projects";
import { sourceProblem } from "../projects/source";
import { restore, start } from "../projects/wanted";
import { site } from "../site";
import { failWith } from "./refusals";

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
export async function openDoor(asked: Asked, purpose: DoorPurpose) {
  const { restoring } = await openWithData(asked);
  // This key runs any SQL in the project's database, so nobody gets it for a site with data.
  if (purpose === "restore" && restoring === null)
    throw new Refused({ reason: "Nobody restores this project now. Run the restore again." });
  await limitTo(5, `open-${purpose}`, asked.id, "minute");
  await limitTo(60, `open-${purpose}`, asked.id);
  // Whoever is removed in this moment gets no key, because the removal looks for theirs only once.
  const holders = [
    asked.actor.accountId,
    asked.right.id,
    decisionOf(asked).grantId,
    String(asked.ownership),
  ];
  const open = () =>
    handOut(asked, async () => foundIn(await openPlatform().openDoor(asked, purpose, holders)));
  if (purpose === "backup") return noted(asked, { what: "data.exported" }, open);
  return purpose === "import" ? noted(asked, { what: "data.imported" }, open) : open();
}

export async function planBackup(project: Project) {
  await openWithData(project);
  await limitTo(3, "backup", project.id, "minute");
  await limitTo(10, "backup", project.id);
  return foundIn(await openPlatform().planBackup(project));
}

/** Cloudflare's own copy of the project's database, which it starts ten times a minute for everybody. */
export async function exportDatabase(project: Asked, bookmark: string) {
  await openWithData(project);
  // A command asks every 15 seconds until Cloudflare has the moment.
  await limitTo(5, "backup-database", project.id, "minute", NotNow);
  await limitTo(60, "backup-database", project.id);
  return noted(project, { what: "data.exported" }, () =>
    handOut(
      project,
      async () => foundIn(await openPlatform().exportDatabase(project, bookmark)).body,
    ),
  );
}

/** Makes a project ready for the data of a backup. The site goes online after `finishRestore`. */
export async function startRestore(asked: Asked, { build, commit, backup }: Restore) {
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
  await restore(asked, { build, commit }, backup);
  return { site, runtime };
}

export async function finishRestore(asked: Asked, { backup, build, commit }: Restore) {
  const { restoring, wantedBuildId } = await openToChange(asked);
  // The answer to the same call can have been lost.
  if (restoring === null) return;
  const target = await site.system.data.builds.get({
    projectId: asked.id,
    hash: build,
    source: commit ?? "unavailable",
  });
  if (restoring !== backup || target?.id !== wantedBuildId)
    throw new Refused({
      reason:
        "A different restore is in progress. Check the project and run the correct restore again.",
    });
  const reason = await sourceProblem(asked, target);
  if (reason) throw new Refused({ reason });
  // The backup can have somebody on the staff who was removed since.
  await start(
    asked,
    {
      restoring: null,
      restoredBackup: restoring,
      staffCheckedAt: neverChecked,
      wantedBy: asked.actor.accountId,
      decision: decisionOf(asked),
    },
    { if: { restoring, wantedBuildId } },
  ).catch(
    failWith(
      "The project changed. Check its status and retry the restore.",
      "condition",
      "not_found",
    ),
  );
  await clearStudios.start({}, { id: crypto.randomUUID() });
}
