import type { Wanted } from "@repo/cloud-projects";
import { type ChangesOf, type RecordOf, refused } from "pakshi";

import { forget } from "./deletion";
import { openPlatform } from "./platform";
import { takeBack } from "./rewinds";
import { noteFailure } from "./runtimes";
import { site } from "./site";

interface Run {
  readonly projectId: string;
  readonly run: string;
}

/** The project, as long as its record names this run. */
async function openRun({ projectId, run }: Run) {
  const project = await site.data.projects.get(projectId, {
    include: { wantedBuild: true, mainDomain: true, rewind: true },
  });
  return project?.run === run ? project : null;
}
type OpenProject = NonNullable<Awaited<ReturnType<typeof openRun>>>;

const isOffline = ({ suspended, dataGoesAt }: Pick<OpenProject, "suspended" | "dataGoesAt">) =>
  suspended || dataGoesAt !== null;

/** What a project's record wants, in the words of the platform. */
export function wantedOf(project: Omit<OpenProject, "rewind">): Wanted {
  const { dataGoesAt, wantedBuild, wantedRuntime, restoring, mainDomain } = project;
  if (dataGoesAt && dataGoesAt <= site.now()) return { state: "deleted" };
  if (isOffline(project) || !wantedBuild || wantedRuntime === null) return { state: "offline" };
  const wanted = { build: wantedBuild.hash, runtime: wantedRuntime };
  if (restoring !== null) return { state: "restoring", ...wanted, backup: restoring };
  return { state: "online", ...wanted, domain: mainDomain?.hostname ?? null };
}

/** The operator gives it another Runtime. Visitors have the same build already, and nobody deployed. */
const isUpgrade = ({ wantedBuild, wantedRuntime, liveBuildId, liveRuntime }: OpenProject) =>
  wantedBuild !== null && wantedBuild.id === liveBuildId && wantedRuntime !== liveRuntime;

/** A rewind waits while the project is offline, unless it stopped in the middle of the database. */
const hasToRewind = (project: OpenProject) =>
  project.rewind !== null &&
  wantedOf(project).state !== "deleted" &&
  (project.rewind.wayBack !== null || !isOffline(project));

/** Saves something only while the record names this run. Otherwise another run knows better. */
async function save({ projectId, run }: Run, changes: ChangesOf<typeof site.data.projects>) {
  try {
    await site.data.projects.update(projectId, changes, { if: { run } });
  } catch (error) {
    if (!refused(error, "condition")) throw error;
  }
}

/** One that has to wait means nothing. After so many, some ten minutes, something is wrong that doesn't pass. */
const patience = 5;

/** How often a site that goes offline, or a rewind, is tried again within seconds. */
const shortWaits = 3;

/** For a site that was live and can't come back. Nothing is, until somebody deploys again. */
const gone = {
  wantedBuildId: null,
  wantedRuntime: null,
  liveBuildId: null,
  liveRuntime: null,
} as const;

const noRun = { run: null, step: null, trouble: null } as const;

type Live = Pick<RecordOf<typeof site.data.projects>, "liveBuildId" | "liveRuntime">;

/** Writes down what Cloudflare has online for a project. */
export async function noteLive(
  projectId: string,
  online: { readonly build: string; readonly runtime: string; readonly release: number },
): Promise<Live> {
  const key = { projectId, hash: online.build };
  let build = await site.data.builds.get(key);
  if (build?.release !== online.release)
    build = await site.data.builds.upsert(key, { release: online.release, liveAt: site.now() });
  return { liveBuildId: build.id, liveRuntime: online.runtime };
}

/**
 * After a refusal, what visitors get is wanted again, or what they got before a suspension. That may
 * not be online, or the switch to it stopped halfway, so the next round brings it about.
 */
async function goBack(run: Run, project: OpenProject, reason: string) {
  const { wantedBuild, wantedRuntime, liveBuildId, liveRuntime } = project;
  if (isOffline(project) || !wantedBuild) throw new Error(reason);
  const found = await openPlatform().findLive(project);
  if (found.status === "later") return found;
  const online = found.status === "done" ? found.live : null;
  const live = online ? await noteLive(project.id, online) : { liveBuildId, liveRuntime };
  const wasLive = live.liveBuildId === wantedBuild.id && live.liveRuntime === wantedRuntime;
  const isOfRuntime = isUpgrade(project) && !wasLive;
  if (isOfRuntime && wantedRuntime !== null) await noteFailure(wantedRuntime, project.name, reason);
  // Only the first refusal is about what somebody asked for.
  else if (project.refusedBuildId === null)
    await site.data.builds.update(wantedBuild.id, { problem: reason });
  const changes = {
    ...live,
    wantedBuildId: live.liveBuildId,
    wantedRuntime: live.liveRuntime,
    restoring: null,
    ...(isOfRuntime
      ? { triedRuntime: null, refusedRuntime: wantedRuntime, refusedRuntimeWhy: reason }
      : { refusedBuildId: project.refusedBuildId ?? wantedBuild.id }),
  };
  if (live.liveBuildId === null || wasLive) {
    await save(run, {
      ...changes,
      ...noRun,
      ...(wasLive && !online && { ...gone, trouble: reason }),
    });
    return { status: "done" } as const;
  }
  await save(run, { ...changes, step: "Going back to what was live", progressAt: site.now() });
  return { status: "more" } as const;
}

/** Asks the platform for what is wanted. For an upgrade, any failure is a refusal: the site has to go on. */
async function bringAbout(
  run: Run,
  project: OpenProject,
  round: number,
  report: (step: string) => Promise<void>,
) {
  const ask = () =>
    openPlatform().converge(project, {
      wanted: async () => {
        const now = await openRun(run);
        return now && wantedOf(now);
      },
      report,
    });
  if (!isUpgrade(project) || isOffline(project)) return ask();
  try {
    const outcome = await ask();
    if (outcome.status !== "later" || round < patience) return outcome;
    return { status: "refused", reason: outcome.reason } as const;
  } catch (error) {
    console.error(`An upgrade of project ${project.name} failed.`, error);
    return {
      status: "refused",
      reason: error instanceof Error ? error.message : String(error),
    } as const;
  }
}

const stillOnline =
  'Its data should go now, and visitors still get its site. This happens after a restore of Pakshi Cloud from a backup, if an admin has brought the project back since. Press "Keep its data". Whoever wants it gone deletes it again.';

/** A project has been offline for a week when its data goes. If it isn't, its record is too old. */
async function checkDeletion(project: OpenProject) {
  if (wantedOf(project).state !== "deleted") return null;
  const found = await openPlatform().findLive(project);
  if (found.status === "done" && found.live) return "still online";
  return found.status === "later" ? found : null;
}

/**
 * Brings a project to what its record wants. It is `done`, there is `more` to do now, or the next
 * `round` has to come `soon` or `later`.
 */
export async function converge(
  run: Run,
  round: number,
): Promise<"done" | "more" | "soon" | "later"> {
  const project = await openRun(run);
  if (!project) return "done";
  const report = (step: string) => save(run, { step, progressAt: site.now() });
  try {
    const deletion = await checkDeletion(project);
    if (deletion === "still online") {
      await save(run, { ...noRun, trouble: stillOnline });
      return "done";
    }
    const waits =
      project.rewind && hasToRewind(project)
        ? await takeBack(project, project.rewind, report)
        : deletion;
    const outcome = waits ?? (await bringAbout(run, project, round, report));
    if (outcome.status === "done") {
      if (outcome.state === "deleted") {
        await forget(project.id, outcome.webhooks);
        return "done";
      }
      const wanted = wantedOf(project);
      if (wanted.state === "online" && outcome.state === "online") {
        const { release, payments } = outcome;
        const missingKeys = payments.flatMap(({ title, keys }) =>
          keys.map((name) => ({ company: title, name })),
        );
        await save(run, {
          ...(await noteLive(project.id, { ...wanted, release })),
          ...noRun,
          missingKeys,
        });
      } else await save(run, noRun);
      return "done";
    }
    const next =
      outcome.status === "refused" ? await goBack(run, project, outcome.reason) : outcome;
    if (next.status !== "later") return next.status;
    await save(run, {
      step: next.reason,
      progressAt: site.now(),
      ...(round >= patience && { trouble: next.reason }),
    });
    // The run before this one stops at its next step. Visitors shouldn't get the site any more, or
    // somebody waits for the records.
    return round <= shortWaits && (isOffline(project) || project.rewind) ? "soon" : "later";
  } catch (error) {
    console.error(`The platform failed at project ${project.name}.`, error);
    await save(run, {
      step: "Pakshi Cloud has a problem of its own. It tries again every few minutes",
      progressAt: site.now(),
      trouble: error instanceof Error ? error.message : String(error),
    });
    return "later";
  }
}
