import { NotNow, Refused } from "@repo/cloud-contract";

import { noteLive, wantedOf } from "./converge";
import { foundIn, limitTo, openPlatform } from "./platform";
import type { Project } from "./projects";
import { site } from "./site";

interface Difference {
  readonly what: string;
  readonly things?: string;
  readonly project?: string;
}

type Found = Extract<
  Awaited<ReturnType<ReturnType<typeof openPlatform>["reconcile"]>>,
  { readonly status: "done" }
>;

/** One line for each project without a record, because each leaves about ten things. */
function describeUnknown(unknown: Found["unknown"]) {
  // The clock knows a project only by its name, which its scripts have too.
  const owners = new Map(unknown.flatMap(({ name, owner }) => (owner ? [[name, owner]] : [])));
  const byProject = Map.groupBy(unknown, ({ name, owner }) => owner ?? owners.get(name) ?? "");
  return Array.from(byProject, ([project, things]): Difference => ({
    what: "No project has it",
    things: things.map(({ kind, name }) => `${kind} ${name}`).join(", "),
    ...(project && { project }),
  }));
}

/** What Cloudflare has without a record, what it misses, and what is older or newer than its record. */
export async function compareWithCloudflare(): Promise<readonly Difference[]> {
  const projects = [];
  for await (const project of site.data.projects.all({
    include: { wantedBuild: true, mainDomain: true },
  }))
    projects.push({ id: project.id, name: project.name, wanted: wantedOf(project) });
  try {
    await limitTo(20, "compare", "all projects");
    const { unknown, missing, behind } = foundIn(await openPlatform().reconcile(projects));
    return [
      ...describeUnknown(unknown),
      ...missing.map(({ kind, project }) => ({
        what: "Missing in Cloudflare",
        things: kind,
        project,
      })),
      ...behind.map((project) => ({ what: "Runs something else than its record says", project })),
    ];
  } catch (error) {
    if (error instanceof NotNow || error instanceof Refused) return [{ what: error.reason }];
    throw error;
  }
}

/**
 * Writes down what visitors get, for a record that is older than that after a restore. `null` if they
 * get nothing.
 */
export async function takeOver(project: Project) {
  const { live } = foundIn(await openPlatform().findLive(project));
  if (!live) return null;
  const { liveBuildId, liveRuntime } = await noteLive(project.id, live);
  await site.data.projects.update(
    project.id,
    { liveBuildId, liveRuntime, wantedBuildId: liveBuildId, wantedRuntime: liveRuntime },
    { if: { run: null } },
  );
  return live;
}
