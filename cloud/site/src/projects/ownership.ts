import { hostedUsage } from "@repo/module/usage";
import type { BatchOf, RecordOf } from "pakshi";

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
