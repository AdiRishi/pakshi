import { takeBack } from "../data/rewinds";
import { endDeed } from "../deeds/note";
import { lookForOwner } from "../people/owners";
import { pendingCaller } from "../people/people";
import { neverChecked } from "../people/studios";
import { openPlatform } from "../platform";
import { site } from "../site";
import { forget } from "./deletion";
import { tryRegisterOwner } from "./ownership";
import {
  isOffline,
  noteLive,
  openRun,
  type Run,
  type RunningProject,
  saveFor,
  wantedOf,
} from "./record";
import { checkSource } from "./source";
import { recordDiffers } from "./trouble";
import { stopDeployment } from "./wanted";

/** The operator gives it another Runtime. Visitors have the same build already, and nobody deployed. */
const isUpgrade = ({ wantedBuild, wantedRuntime, liveBuildId, liveRuntime }: RunningProject) =>
  wantedBuild !== null && wantedBuild.id === liveBuildId && wantedRuntime !== liveRuntime;

/** One that has to wait means nothing. After so many, five to ten minutes, something is wrong that doesn't pass. */
const patience = 5;

/** How often something is tried again within seconds, as long as somebody waits for it. */
const shortWaits = 3;

/** For a site that was live and can't come back. Nothing is, until somebody deploys again. */
const gone = {
  wantedBuildId: null,
  wantedRuntime: null,
  liveBuildId: null,
  liveRuntime: null,
} as const;

const noTrial = { triedRuntime: null, trialFor: null } as const;
const noRun = { run: null, step: null, trouble: null } as const;

/** A release that visitors get has to be in the record first. See `known` in cloud/projects. */
const noteRelease =
  ({ id: projectId, wantedBuildId }: RunningProject) =>
  async (release: number) => {
    await site.system.batch((data) => {
      data.projects.update(projectId, { newestRelease: release });
      if (wantedBuildId)
        data.deployments.upsert({ projectId, release }, { buildId: wantedBuildId });
    });
  };

/**
 * The project, as long as its record names this run. A deployment stops here if whoever began it was
 * removed since. The removal stops it too, and can have ended halfway.
 */
async function openAllowed(run: Run) {
  const project = await openRun(run);
  if (!project) return null;
  const { wantedBy, wantedBuildId, liveBuildId, restoring, decision } = project;
  const isAllowed =
    wantedBy === null ||
    wantedBuildId === liveBuildId ||
    restoring !== null ||
    !decision ||
    (await pendingCaller(project, wantedBy, decision));
  if (isAllowed) return project;
  await stopDeployment(project);
  return null;
}

/** Asks the platform for what is wanted. An interrupted call can resume even during an upgrade. */
async function bringAbout(
  run: Run,
  project: RunningProject,
  round: number,
  report: (step: string) => Promise<void>,
) {
  const { wantedBuild, liveBuildId, wantedDeed } = project;
  // A queued deployment can resume after the console has changed or the repository has gone.
  if (wantedBuild && wantedBuild.id !== liveBuildId && !isOffline(project) && !project.restoring) {
    const deed = wantedDeed && (await site.system.data.deeds.get({ id: wantedDeed }));
    if (!deed || deed.what !== "site.went_back") {
      const source = await checkSource(project, wantedBuild);
      if (source.status !== "done") return source;
    }
  }
  if (wantedBuild && !isOffline(project)) await tryRegisterOwner(project, "register");
  const ask = () =>
    openPlatform().converge(project, {
      wanted: async () => {
        const now = await openAllowed(run);
        return now && wantedOf(now);
      },
      noteRelease: noteRelease(project),
      report,
    });
  if (!isUpgrade(project) || isOffline(project) || round < patience) return ask();
  try {
    const outcome = await ask();
    // It only waits as long as something else is in the way, such as Cloudflare's own limit.
    if (outcome.status !== "later" || !outcome.isTried) return outcome;
    return { status: "refused", reason: outcome.reason, isTried: true } as const;
  } catch (error) {
    console.error(`An upgrade of project ${project.name} failed.`, error);
    return {
      status: "refused",
      reason: error instanceof Error ? error.message : String(error),
      isTried: true,
    } as const;
  }
}

/** Nobody wanted now what an old record says. Whoever has just deployed has to hear of it. */
async function stopForOldRecord(
  run: Run,
  { wantedBuild, liveBuildId, ...project }: RunningProject,
) {
  const hasDeployed = wantedBuild !== null && wantedBuild.id !== liveBuildId && !isOffline(project);
  if (hasDeployed) {
    await site.system.data.builds.update(wantedBuild.id, {
      problem:
        "Pakshi Cloud was brought back from a backup and doesn't know the last releases of this project yet. Your site and its data are as they were. We look at it, and then you can deploy again.",
    });
    await endDeed(project.wantedDeed, "failed");
  }
  await saveFor(run, {
    ...noRun,
    trouble: recordDiffers,
    ...(hasDeployed && { refusedBuildId: wantedBuild.id }),
  });
}

type Done = Extract<Awaited<ReturnType<typeof bringAbout>>, { readonly status: "done" }>;

/** Writes down that Cloudflare has what was wanted. */
async function finish(run: Run, project: RunningProject, outcome: Done) {
  if (outcome.state === "deleted") return forget(project.id, outcome.webhooks);
  if (outcome.state === "outdated") return stopForOldRecord(run, project);
  const wanted = wantedOf(project);
  if (outcome.state !== "online" || wanted.state !== "online") return saveFor(run, noRun);
  const { release, payments } = outcome;
  const missingKeys = payments.flatMap(({ title, keys }) =>
    keys.map((name) => ({ company: title, name })),
  );
  // An upgrade of the Runtime can bring the last build again while the next one waits for a secret.
  const isTheirs = project.refusedBuildId === null;
  await saveFor(run, {
    ...(await noteLive(project.id, { ...wanted, release }, project.wantedBuild)),
    ...noRun,
    missingKeys,
    restoredBackup: null,
    cantPay: missingKeys.length > 0,
    ...(isTheirs && { wantedDeed: null, decision: null, wantedBy: null }),
  });
  if (isTheirs) await endDeed(project.wantedDeed, "done");
  if (project.liveBuildId === null) await lookForOwner(project);
}

interface Refusal {
  readonly reason: string;
  /** The new version ran, and failed. */
  readonly isTried?: true;
}

/**
 * After a refusal, what visitors get is wanted again, or what they got before a suspension. That may
 * not be online, or the switch to it stopped halfway, so the next round brings it about.
 */
async function goBack(run: Run, project: RunningProject, { reason, isTried }: Refusal) {
  const { wantedBuild, wantedRuntime, liveBuildId, liveRuntime } = project;
  if (isOffline(project) || !wantedBuild) throw new Error(reason);
  const found = await openPlatform().findLive(project);
  if (found.status === "later") return found;
  const online = found.status === "done" ? found.live : null;
  const live = online ? await noteLive(project.id, online) : { liveBuildId, liveRuntime };
  const wasLive = live.liveBuildId === wantedBuild.id && live.liveRuntime === wantedRuntime;
  const isOfRuntime = isUpgrade(project) && !wasLive;
  // Only the first refusal is about what somebody asked for.
  if (!isOfRuntime && project.refusedBuildId === null) {
    await site.system.data.builds.update(wantedBuild.id, { problem: reason });
    await endDeed(project.wantedDeed, "failed");
  }
  const changes = {
    ...live,
    // The staff of a backup can have come already.
    ...(project.restoring !== null && { staffCheckedAt: neverChecked }),
    wantedBuildId: live.liveBuildId,
    wantedRuntime: live.liveRuntime,
    restoring: null,
    restoredBackup: null,
    ...(!isOfRuntime
      ? { refusedBuildId: project.refusedBuildId ?? wantedBuild.id }
      : isTried
        ? { ...noTrial, refusedRuntime: wantedRuntime, refusedRuntimeWhy: reason }
        : { ...noTrial, skippedRuntime: wantedRuntime, skippedRuntimeWhy: reason }),
  };
  if (live.liveBuildId === null || wasLive) {
    await saveFor(run, {
      ...changes,
      ...noRun,
      ...(wasLive && !online && { ...gone, trouble: reason }),
    });
    return { status: "done" } as const;
  }
  await saveFor(run, { ...changes, step: "Going back to what was live", progressAt: site.now() });
  return { status: "more" } as const;
}

/**
 * Brings a project to what its record wants. It is `done`, there is `more` to do now, or the next
 * `round` has to come `soon` or `later`.
 */
export async function converge(
  run: Run,
  round: number,
): Promise<"done" | "more" | "soon" | "later"> {
  const project = await openAllowed(run);
  if (!project) return "done";
  const report = (step: string) => saveFor(run, { step, progressAt: site.now() });
  try {
    const outcome =
      (await takeBack(project, report)) ?? (await bringAbout(run, project, round, report));
    if (outcome.status === "done") {
      await finish(run, project, outcome);
      return "done";
    }
    const next = outcome.status === "refused" ? await goBack(run, project, outcome) : outcome;
    if (next.status !== "later") return next.status;
    await saveFor(run, {
      step: next.reason,
      progressAt: site.now(),
      ...(round >= patience && { trouble: next.reason }),
    });
    // Mostly the run before this one is in the way, and it stops at its next step.
    return round <= shortWaits && !isUpgrade(project) ? "soon" : "later";
  } catch (error) {
    console.error(`The platform failed at project ${project.name}.`, error);
    await saveFor(run, {
      step: "Pakshi Cloud has a problem of its own. It tries again every few minutes",
      progressAt: site.now(),
      trouble: error instanceof Error ? error.message : String(error),
    });
    return "later";
  }
}
