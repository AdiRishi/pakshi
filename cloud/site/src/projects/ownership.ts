import { hostedUsage } from "@repo/module/usage";
import type { BatchOf, RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { initializeMail } from "../installation/limits";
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

export async function findUsageOwners(projects: readonly Assignment[]) {
  const ids = projects.map(({ id, ownership }) => assignmentId(id, ownership));
  const rows = await site.system.data.projectOwnerships.all({
    where: { id: { in: ids }, until: null },
  });
  const current = new Map(rows.map((row) => [row.projectId, row]));
  return projects.flatMap(({ id: projectId, organizationId, ownership }) => {
    const row = current.get(projectId);
    return row?.organizationId === organizationId && row.ownership === ownership
      ? [{ projectId, organizationId, ownership, since: row.since }]
      : [];
  });
}

export async function usageOwner(project: Assignment) {
  const [owner] = await findUsageOwners([project]);
  if (!owner) throw hasChanged();
  return owner;
}

export async function registerOwner(
  project: Assignment & { name: string },
  kind: "register" | "check",
) {
  const [owner] = await findUsageOwners([project]);
  if (owner) {
    await openPlatform().updateUsageOwner(owner, { kind, name: project.name });
    return;
  }
  // A transfer can close the assignment while the inventory is being read.
  const current = await site.system.data.projects.get({ id: project.id });
  if (current?.ownership === project.ownership && current.organizationId === project.organizationId)
    await openPlatform().suspendUnassigned(project.id);
}

export async function tryRegisterOwner(
  project: Assignment & { name: string },
  kind: "register" | "check",
) {
  try {
    await registerOwner(project, kind);
    await initializeMail();
  } catch (error) {
    console.error(
      "Could not confirm usage ownership. The installation comparison will retry.",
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
    console.error("Could not resume metered work. Transfer cleanup will retry.", error);
  }
}
