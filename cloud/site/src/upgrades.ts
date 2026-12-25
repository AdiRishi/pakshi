import { NotNow } from "@repo/cloud-contract";
import { type RecordOf, refused } from "pakshi";

import type { Project } from "./projects";
import { takeOver } from "./reconcile";
import { countFailures, listReleased } from "./runtimes";
import { site } from "./site";
import { atRest, start } from "./wanted";

/** So many projects get a new version at the same time. Each needs about 30 requests of Cloudflare's 1,200. */
const atOnce = 4;

/** Gives a version to one project. `false` if something else happens to the project now. */
async function upgrade(
  project: Project,
  version: string,
  { isTrial }: { readonly isTrial: boolean },
) {
  try {
    // With an older record, it would also bring an older build back.
    await takeOver(project);
    await start(
      project.id,
      {
        wantedRuntime: version,
        triedRuntime: isTrial ? version : null,
        refusedRuntime: null,
        refusedRuntimeWhy: null,
        trouble: null,
      },
      { if: atRest },
    );
    return true;
  } catch (error) {
    if (refused(error, "condition") || error instanceof NotNow) return false;
    throw error;
  }
}

export async function tryRuntime(version: string, projectId: string) {
  const project = await site.data.projects.get(projectId);
  if (!project) return "This project isn't there any more.";
  if (project.liveRuntime === version) return `${project.name} has this version already.`;
  return (await upgrade(project, version, { isTrial: true }))
    ? `${project.name} gets it now. Look at the project in a minute: it says which version it has, or why it kept the one before.`
    : `${project.name} isn't online, or something else happens to it now. Choose another one, or try again in a minute.`;
}

/** Gives a version to all projects from now on, some of them each minute. */
export async function releaseRuntime({
  id,
  name,
}: Pick<RecordOf<typeof site.data.runtimes>, "id" | "name">) {
  await site.data.runtimes.update(id, {
    releasedAt: site.now(),
    stopped: false,
    problem: null,
    failuresBefore: await countFailures(name),
  });
  for await (const project of site.data.projects.all({ where: { triedRuntime: { not: null } } }))
    await site.data.projects.update(project.id, { triedRuntime: null });
  // What went wrong with the ones before is over.
  for await (const other of site.data.runtimes.all({ where: { problem: { not: null } } }))
    await site.data.runtimes.update(other.id, { problem: null });
}

/** Lets some more projects have the version that is for all. */
export async function rollOut() {
  const [newest] = await listReleased();
  if (!newest || newest.stopped) return;
  const { name: version } = newest;
  const working = await site.data.projects.count({
    where: { wantedRuntime: version, liveRuntime: { not: version }, run: { not: null } },
  });
  if (working >= atOnce) return;
  const { items } = await site.data.projects.list({
    where: {
      ...atRest,
      wantedRuntime: { not: version },
      triedRuntime: null,
      refusedRuntime: { not: version },
    },
    limit: atOnce - working,
  });
  for (const project of items) await upgrade(project, version, { isTrial: false });
}
