import type { Seen, Wanted } from "@repo/cloud-projects";
import { placeNames } from "@repo/definition/hosting";
import { currentOption, type ChangesOf, type RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { site } from "../site";
import { noteRelease } from "./releases";

// What the record of a project says, and what is written into it about Cloudflare.

export interface Run {
  readonly projectId: string;
  readonly run: string;
}

/** The project, as long as its record names this run. */
export async function openRun({ projectId, run }: Run) {
  const project = await site.system.data.projects.get(
    { id: projectId },
    {
      include: { wantedBuild: true, mainDomain: true, rewind: true },
    },
  );
  return project?.run === run ? project : null;
}
export type RunningProject = NonNullable<Awaited<ReturnType<typeof openRun>>>;

/** Saves something only while the record names this run. Otherwise another run knows better. */
export async function saveFor(
  { projectId, run }: Run,
  changes: ChangesOf<typeof site.system.data.projects>,
) {
  await site.system.data.projects
    .update(projectId, changes, { if: { run } })
    .catch(ignore("condition"));
}

export const isOffline = ({
  takenOffline,
  dataGoesAt,
}: Pick<RunningProject, "takenOffline" | "dataGoesAt">) => takenOffline || dataGoesAt !== null;

/** What a project's record wants, in the words of the platform. */
export function wantedOf(project: Omit<RunningProject, "rewind">): Wanted {
  const { dataGoesAt, wantedBuild, wantedRuntime, restoring, mainDomain } = project;
  const known = project.newestRelease;
  const goesAt = dataGoesAt?.getTime() ?? null;
  if (goesAt !== null && goesAt <= site.now().getTime()) return { state: "deleted", known, goesAt };
  if (isOffline(project) || !wantedBuild || wantedRuntime === null)
    return { state: "offline", known, goesAt };
  const visitors = currentOption(placeNames, project.visitors) ?? null;
  const wanted = { build: wantedBuild.hash, runtime: wantedRuntime, visitors, known };
  if (restoring !== null) return { state: "restoring", ...wanted, backup: restoring };
  return {
    state: "online",
    ...wanted,
    domain: mainDomain?.hostname ?? null,
    ...(project.restoredBackup !== null && { restoredBackup: project.restoredBackup }),
  };
}

/** A project that is online, and to which nothing happens now. */
export const atRest = {
  run: null,
  takenOffline: false,
  dataGoesAt: null,
  restoring: null,
  liveBuildId: { not: null },
} as const;

type Live = Pick<RecordOf<typeof site.system.data.projects>, "liveBuildId" | "liveRuntime">;

/** Writes down a release that visitors get. The record of its build knows the format, unless it is new. */
export async function noteLive(
  projectId: string,
  online: Pick<NonNullable<Seen["live"]>, "build" | "runtime" | "release"> & {
    readonly format?: number;
  },
  wanted?: RunningProject["wantedBuild"],
): Promise<Live> {
  const { build: hash, runtime, release, format } = online;
  const key = { projectId, release };
  const known = await site.system.data.deployments.get(key, { include: { build: true } });
  const build =
    wanted ??
    (known?.build?.hash === hash
      ? known.build
      : await site.system.data.builds.upsert(
          { projectId, hash, source: "unavailable" },
          format === undefined ? {} : { format },
        ));
  // A different source can reuse the live files without a new provider release.
  if (known?.buildId !== build.id)
    await site.system.data.deployments.upsert(key, { buildId: build.id });
  await noteRelease(projectId, build);
  return { liveBuildId: build.id, liveRuntime: runtime };
}
