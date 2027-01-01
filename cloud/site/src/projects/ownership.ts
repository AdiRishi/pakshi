import { hostedUsage } from "@repo/module/usage";
import type { BatchOf, RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { hasChanged } from "../people/save";
import { openPlatform } from "../platform";
import { site } from "../site";

type Assignment = Pick<
  RecordOf<typeof site.system.data.projects>,
  "id" | "organizationId" | "ownership"
>;

const assignmentId = (projectId: string, ownership: number) => `${projectId}:${ownership}`;

export function beginOwnership(
  data: BatchOf<typeof site.system>,
  { id: projectId, organizationId, ownership }: Assignment,
  since: Date,
) {
  data.projectOwnerships.create(
    { projectId, organizationId, ownership, since },
    { id: assignmentId(projectId, ownership) },
  );
}

export function endOwnership(
  data: BatchOf<typeof site.system>,
  { id, organizationId, ownership }: Assignment,
  until: Date,
) {
  data.projectOwnerships.update(
    assignmentId(id, ownership),
    { until },
    { if: { organizationId, until: null, since: { lte: until } } },
  );
}

/** A stamped revision survives a move. At the instant of a move the new owner takes over. */
export async function findOwnership(
  projectId: string,
  when: { readonly ownership: number } | { readonly at: Date },
) {
  const { projectOwnerships } = site.system.data;
  if ("ownership" in when) return projectOwnerships.get({ projectId, ownership: when.ownership });
  const { at } = when;
  const { items } = await projectOwnerships.list({
    where: { projectId, since: { lte: at }, or: [{ until: null }, { until: { gt: at } }] },
    limit: 2,
  });
  return items.length === 1 ? (items[0] ?? null) : null;
}

export async function projectUsage(stamp: Parameters<typeof hostedUsage>[0]) {
  const assignment = await findOwnership(stamp.projectId, { ownership: stamp.ownership });
  return hostedUsage(stamp, assignment);
}

export async function usageOwner({ id: projectId, organizationId, ownership }: Assignment) {
  const row = await findOwnership(projectId, { ownership });
  if (!row || row.until !== null || row.organizationId !== organizationId) throw hasChanged();
  return { projectId, organizationId, ownership, since: row.since };
}

export async function registerOwner(project: Assignment, kind: "register" | "check" = "register") {
  try {
    await openPlatform().updateUsageOwner(await usageOwner(project), { kind });
  } catch (error) {
    console.error(
      "Could not confirm search ownership. The installation comparison will retry.",
      error,
    );
  }
}

/** A delayed transfer still has to match the project version that the host paused. */
export async function finishUsageMove(projectId: string, version: string) {
  try {
    let project = await site.system.data.projects.get({ id: projectId });
    if (project?.version === version) {
      await site.system.data.projects
        .update(projectId, { ownership: project.ownership }, { if: { version } })
        .catch(ignore("condition"));
      project = await site.system.data.projects.get({ id: projectId });
    }
    if (project && project.version !== version)
      await openPlatform().updateUsageOwner(await usageOwner(project), { kind: "finish", version });
  } catch (error) {
    console.error("Could not resume remote search. Transfer cleanup will retry.", error);
  }
}
