import type { SecretReader } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { refusedOnPage } from "../command/on-page";
import { noted } from "../deeds/note";
import type { Asked } from "../people/people";
import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { openToChange, type Project } from "./projects";
import { start, wantBuild } from "./wanted";

async function limitChanges({ id }: Project) {
  await limitTo(10, "secret", id, "minute");
  await limitTo(60, "secret", id);
}

/** The names, and those that the last deployment still needs. */
export async function listSecrets({ id, name }: Project) {
  await limitTo(20, "secret list", id, "minute");
  await limitTo(120, "secret list", id);
  const project = await site.system.data.projects.get(
    { id },
    {
      include: { wantedBuild: true, refusedBuild: true },
    },
  );
  const build = project?.refusedBuild ?? project?.wantedBuild;
  return foundIn(await openPlatform().listSecrets({ id, name }, build?.hash));
}

/** What keeps a build from going online. */
async function requiredFor(project: Project, build: string) {
  const { missing } = foundIn(await openPlatform().listSecrets(project, build));
  return missing.flatMap(({ name, company }) => (company === null ? [name] : []));
}

/** The Runtime tells the payment companies about a change of their keys when it starts again. */
async function startRuntimeAgain(projectId: string, isLive: boolean) {
  if (isLive) await start(projectId);
}

/** Lets a deployment go on that waited, unless it was stopped while the secrets were on their way. */
async function goOn(project: Awaited<ReturnType<typeof openToChange>>, refusedBuildId: string) {
  try {
    await wantBuild(project, refusedBuildId, {}, { refusedBuildId });
  } catch (error) {
    if (!refused(error, "condition")) throw error;
  }
}

/**
 * Several at once, because the project is busy for some seconds after each change. A deployment that
 * was refused goes on once it has the last one that it needs. Gives those that it still needs.
 */
export async function saveSecrets(
  project: Asked,
  secrets: readonly {
    readonly name: string;
    readonly value: string;
    readonly reader: SecretReader;
  }[],
) {
  const opened = await openToChange(project);
  const { liveBuildId, refusedBuild } = opened;
  await limitChanges(project);
  const required = refusedBuild ? await requiredFor(project, refusedBuild.hash) : [];
  const saved = new Set<string>();
  let isForRuntime = false;
  try {
    for (const secret of secrets) {
      await noted(project, { what: "secret.set", about: secret.name }, async () =>
        foundIn(await openPlatform().setSecret(project, secret)),
      );
      saved.add(secret.name);
      isForRuntime ||= secret.reader === "runtime";
    }
  } catch (error) {
    if (isForRuntime) await startRuntimeAgain(project.id, liveBuildId !== null);
    throw error;
  }
  const missing = required.filter((name) => !saved.has(name));
  if (refusedBuild && required.length && !missing.length) await goOn(opened, refusedBuild.id);
  else if (isForRuntime) await startRuntimeAgain(project.id, liveBuildId !== null);
  return { missing };
}

export async function deleteSecret(project: Asked, name: string) {
  const { liveBuildId } = await openToChange(project);
  await limitChanges(project);
  const readers = await noted(project, { what: "secret.deleted", about: name }, async () => {
    const { readers } = foundIn(await openPlatform().deleteSecret(project, name));
    if (readers.length) return readers;
    const onPage = `${project.name} has no secret called ${name}.`;
    throw refusedOnPage({
      reason: `${onPage} See them with \`npx pakshi secret list\`.`,
      onPage,
    });
  });
  if (readers.includes("runtime")) await startRuntimeAgain(project.id, liveBuildId !== null);
}

/** Another key for what the project's site signs itself. It has no value that anybody could see. */
export async function renewKey(project: Asked) {
  await openToChange(project);
  await limitChanges(project);
  await noted(project, { what: "key.renewed" }, async () =>
    foundIn(await openPlatform().renewKey(project)),
  );
}
