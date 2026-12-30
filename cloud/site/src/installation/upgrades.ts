import { Refused } from "@repo/cloud-contract";
import { type RecordOf, refused } from "pakshi";

import { ignore } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { listOwners } from "../people/members";
import type { By } from "../people/save";
import type { Project } from "../projects/projects";
import { atRest } from "../projects/record";
import { start } from "../projects/wanted";
import { site } from "../site";
import { followUp, listReleased, refuseVersion, rolloutOf } from "./runtimes";

/** So many projects get a new version at the same time. Each needs about 30 requests of Cloudflare's 1,200. */
const atOnce = 4;
/** One look finds so many, because some of them can't get the version. */
const lookAt = 50;

type Runtime = RecordOf<typeof site.system.data.runtimes>;

/** Gives a version to one project. `false` if something else happens to the project now. */
async function upgrade(
  project: RecordOf<typeof site.system.data.projects>,
  version: string,
  trial?: { readonly actor: By["actor"]; readonly rolloutId: string },
) {
  const condition = { ...atRest, trialFor: project.trialFor };
  try {
    await start(
      project.id,
      {
        wantedRuntime: version,
        triedRuntime: trial ? version : null,
        trialFor: trial?.rolloutId ?? null,
        refusedRuntime: null,
        refusedRuntimeWhy: null,
        skippedRuntime: null,
        skippedRuntimeWhy: null,
        trouble: null,
      },
      {
        if: condition,
        alsoSave(data) {
          if (trial) noteIn(data, trial.actor, { what: "pakshi.tried", project, about: version });
        },
      },
    );
    return true;
  } catch (error) {
    if (refused(error, "condition")) return false;
    throw error;
  }
}

async function findRuntime(id: string) {
  const runtime = await site.system.data.runtimes.get({ id });
  if (!runtime) throw new Refused({ reason: "This version isn't here any more." });
  return runtime;
}

/** Gives a version to one project, which keeps the version before if this one doesn't work. */
export async function tryRuntime({ actor }: By, id: string, name: string) {
  const runtime = await findRuntime(id);
  const current = await currentRelease();
  if (!current) throw new Refused({ reason: "Publish a version of the Runtime first." });
  const project = await site.system.data.projects.get({ name }, { include: { liveBuild: true } });
  if (!project) throw new Refused({ reason: `There is no site called "${name}".` });
  if (project.liveRuntime === runtime.name)
    throw new Refused({ reason: `${name} has this version already.` });
  const reason = refuseVersion(project.liveBuild?.format, runtime);
  if (reason !== null) throw new Refused({ reason: `${name} can't get it. ${reason}` });
  if (!(await upgrade(project, runtime.name, { actor, rolloutId: rolloutOf(current) })))
    throw new Refused({
      reason: `${name} isn't online, or something else happens to it now. Choose another one, or try again in a minute.`,
    });
}

/** The same for all projects, also with an earlier version, to go back to it. */
export async function giveRuntime({ actor }: By, id: string) {
  const { name } = await findRuntime(id);
  await site.system.batch((data) => {
    const releaseDeedId = noteIn(data, actor, { what: "pakshi.given", about: name });
    data.runtimes.update(id, {
      releasedAt: site.now(),
      releaseDeedId,
      stopped: false,
      resetPending: true,
    });
  });
  // The release is already public. The scheduled rollout resumes a reset that raced another update.
  await currentRelease().catch(ignore("condition"));
}

/** Finish an interrupted reset before counting failures or starting new trials. */
async function currentRelease() {
  const [newest] = await listReleased();
  if (!newest?.resetPending) return newest;
  const { id, name, storedAt, releaseDeedId } = newest;
  // A project that failed with this version keeps what it has until somebody deploys it again.
  for await (const project of site.system.data.projects.all({
    where: { refusedRuntime: { not: null } },
  }))
    await site.system.data.projects.update(
      project.id,
      {
        refusedRuntime: null,
        refusedRuntimeWhy: null,
        ...(project.refusedRuntime === name && {
          skippedRuntime: name,
          skippedRuntimeWhy: project.refusedRuntimeWhy,
        }),
      },
      { if: { version: project.version } },
    );
  for await (const other of site.system.data.runtimes.all()) {
    const isOlder = other.storedAt < storedAt;
    if (
      other.problem === null &&
      other.refusedBy === null &&
      other.projectsWaiting === null &&
      other.isOlder === isOlder
    )
      continue;
    await site.system.data.runtimes.update(
      other.id,
      { problem: null, refusedBy: null, projectsWaiting: null, isOlder },
      { if: { version: other.version } },
    );
  }
  return site.system.data.runtimes.update(id, { resetPending: false }, { if: { releaseDeedId } });
}

/** Its owners hear of it once, and not again with each version. */
async function skip(
  project: Project,
  { name: version, oldestFormat }: Runtime,
  { reason, format }: { readonly reason: string; readonly format: number | null | undefined },
) {
  await site.system.data.projects.update(project.id, {
    skippedRuntime: version,
    skippedRuntimeWhy: reason,
  });
  if (format == null || format >= oldestFormat) return;
  const { id, name } = project;
  for (const to of await listOwners(project.organizationId))
    await site.system.email.send({
      to,
      subject: `${name} needs a newer version of Pakshi`,
      text: `Pakshi Cloud has a new version of Pakshi, and ${name} can't get it. The live release was built with a version of \`pakshi\` that is too old for it. Visitors notice nothing, and the site keeps the version that it has.\n\nIn the folder of the website, update the packages \`pakshi\` and \`@pakshi/cli\`, and deploy:\n\nnpx pakshi deploy`,
      once: `old-format:${id}:${format}:${to}`,
    });
}

/** Counts how far the version is that all projects get, and the last ones that some of them try. */
async function followVersions() {
  const newest = await currentRelease();
  const { items: trials } = await site.system.data.runtimes.list({
    where: { releasedAt: null },
    orderBy: { storedAt: "desc" },
    limit: 5,
  });
  for (const runtime of trials) await followUp(runtime);
  return newest && followUp(newest);
}

/** Lets some more projects have the version that is for all. */
export async function rollOut() {
  const newest = await followVersions();
  if (!newest || newest.stopped) return;
  const { name: version } = newest;
  let free =
    atOnce -
    (await site.system.data.projects.count({
      where: { wantedRuntime: version, liveRuntime: { not: version }, run: { not: null } },
    }));
  if (free <= 0) return;
  const { items } = await site.system.data.projects.list({
    where: {
      ...atRest,
      wantedRuntime: { not: version },
      trialFor: { not: rolloutOf(newest) },
      refusedRuntime: { not: version },
      skippedRuntime: { not: version },
    },
    include: { liveBuild: true },
    limit: lookAt,
  });
  for (const project of items) {
    const format = project.liveBuild?.format;
    const reason = refuseVersion(format, newest);
    if (reason !== null) await skip(project, newest, { reason, format });
    else if (free > 0 && (await upgrade(project, version))) free -= 1;
  }
}
