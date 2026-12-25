import type { Wanted } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { openPlatform } from "./platform";
import { site } from "./site";

interface Run {
  readonly projectId: string;
  readonly run: string;
}

/** The project, as long as its record names this run. */
async function openRun({ projectId, run }: Run) {
  const project = await site.data.projects.get(projectId, { include: { wantedBuild: true } });
  return project?.run === run ? project : null;
}

async function readWanted(run: Run): Promise<Wanted | null> {
  const project = await openRun(run);
  if (!project) return null;
  const { suspended, wantedBuild, runtime } = project;
  if (suspended || !wantedBuild || runtime === null) return { state: "offline" };
  return { state: "online", build: wantedBuild.hash, runtime, domain: null };
}

/** Saves something only while the record names this run. Otherwise another run knows better. */
async function save(
  { projectId, run }: Run,
  changes: Parameters<typeof site.data.projects.update>[1],
) {
  try {
    await site.data.projects.update(projectId, changes, { if: { run } });
  } catch (error) {
    if (!refused(error, "condition")) throw error;
  }
}

/** One that has to wait means nothing. After so many, something is wrong that doesn't pass. */
const patience = 10;

const noRun = { run: null, step: null, trouble: null } as const;

/**
 * Brings a project to what its record wants. `false` if there is more to do in a minute, which is
 * the next `round`.
 */
export async function converge(run: Run, round: number) {
  const project = await openRun(run);
  if (!project) return true;
  const { wantedBuild } = project;
  try {
    const outcome = await openPlatform().converge(project, {
      wanted: () => readWanted(run),
      report: (step) => save(run, { step, progressAt: site.now() }),
    });
    if (outcome.status === "later") {
      await save(run, {
        step: outcome.reason,
        progressAt: site.now(),
        ...(round >= patience && { trouble: outcome.reason }),
      });
      return false;
    }
    if (outcome.status === "refused") {
      if (!wantedBuild) throw new Error(outcome.reason);
      await site.data.builds.update(wantedBuild.id, { problem: outcome.reason });
      // Visitors still get what was live, so that is what is wanted again.
      await save(run, {
        ...noRun,
        refusedBuildId: wantedBuild.id,
        wantedBuildId: project.liveBuildId ?? wantedBuild.id,
      });
      return true;
    }
    const { release } = outcome;
    if (release === null || !wantedBuild) {
      await save(run, noRun);
      return true;
    }
    if (release !== wantedBuild.release)
      await site.data.builds.update(wantedBuild.id, { release, liveAt: site.now() });
    await save(run, { ...noRun, liveBuildId: wantedBuild.id });
    return true;
  } catch (error) {
    console.error(`The platform failed at project ${project.name}.`, error);
    await save(run, {
      step: "Pakshi Cloud has a problem of its own. It tries again every minute",
      progressAt: site.now(),
      trouble: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
