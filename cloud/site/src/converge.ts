import type { Wanted } from "@repo/cloud-projects";
import { type ChangesOf, type RecordOf, refused } from "pakshi";

import { forget } from "./deletion";
import { openPlatform } from "./platform";
import { site } from "./site";

interface Run {
  readonly projectId: string;
  readonly run: string;
}

/** The project, as long as its record names this run. */
async function openRun({ projectId, run }: Run) {
  const project = await site.data.projects.get(projectId, {
    include: { wantedBuild: true, mainDomain: true },
  });
  return project?.run === run ? project : null;
}
type OpenProject = NonNullable<Awaited<ReturnType<typeof openRun>>>;

const isOffline = ({ suspended, dataGoesAt }: OpenProject) => suspended || dataGoesAt !== null;

function wantedOf(project: OpenProject): Wanted {
  const { dataGoesAt, wantedBuild, wantedRuntime, mainDomain } = project;
  if (dataGoesAt && dataGoesAt <= site.now()) return { state: "deleted" };
  if (isOffline(project) || !wantedBuild || wantedRuntime === null) return { state: "offline" };
  return {
    state: "online",
    build: wantedBuild.hash,
    runtime: wantedRuntime,
    domain: mainDomain?.hostname ?? null,
  };
}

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

/** How often a site that goes offline is tried again within seconds. */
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
async function noteLive(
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
  // Only the first refusal is about what somebody asked for.
  if (project.refusedBuildId === null)
    await site.data.builds.update(wantedBuild.id, { problem: reason });
  const changes = {
    ...live,
    wantedBuildId: live.liveBuildId,
    wantedRuntime: live.liveRuntime,
    refusedBuildId: project.refusedBuildId ?? wantedBuild.id,
  };
  const wasLive = live.liveBuildId === wantedBuild.id && live.liveRuntime === wantedRuntime;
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
  try {
    const outcome = await openPlatform().converge(project, {
      wanted: async () => {
        const now = await openRun(run);
        return now && wantedOf(now);
      },
      report: (step) => save(run, { step, progressAt: site.now() }),
    });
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
    // The run before this one stops at its next step, and visitors shouldn't get the site any more.
    return round <= shortWaits && isOffline(project) ? "soon" : "later";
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
