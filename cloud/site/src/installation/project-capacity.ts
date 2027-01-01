import { hasChanged } from "../people/save";
import {
  active,
  capacity,
  installation,
  projectCapacity,
  readPolicy,
  type Settings,
} from "../projects/admission";
import { site } from "../site";

export type Edit = { target: string; after: Settings };

export async function inventory(edit?: Edit, now = site.now().getTime()) {
  const policy = await readPolicy();
  const { projects, previews, projectLimits } = site.system.data;
  const [rows, claims, settings] = await Promise.all([
    projects.all({ orderBy: { name: "asc" }, include: { organization: true } }),
    previews.all(),
    projectLimits.all(),
  ]);
  const byTarget = new Map(settings.map((row) => [row.target, row.settings]));
  const before = edit ? active(byTarget.get(edit.target) ?? null, now) : null;
  if (edit) {
    if (edit.target !== installation && !rows.some((row) => row.id === edit.target))
      throw hasChanged();
    if (edit.after !== active(edit.after, now)) throw hasChanged();
    byTarget.set(edit.target, edit.after);
  }
  const defaults = byTarget.get(installation) ?? null;
  const perSite = Map.groupBy(claims, (row) => row.projectId);
  const perOwner = Map.groupBy(rows, (row) => row.organizationId);
  const incoming = Map.groupBy(rows, (row) => row.transferToId);
  const sites = rows.map((project) => {
    const { id, name, organizationId, ownership } = project;
    return {
      id,
      name,
      ownership,
      organizationId,
      organization: project.organization?.name ?? "",
      owned: capacity(
        (perOwner.get(organizationId)?.length ?? 0) + (incoming.get(organizationId)?.length ?? 0),
        defaults?.organization ?? null,
      ),
      ...projectCapacity(
        project,
        perSite.get(id)?.length ?? 0,
        defaults,
        byTarget.get(id) ?? null,
        now,
      ),
    };
  });
  const report = {
    checked: now,
    revision: policy?.revision ?? 0,
    defaults,
    sites,
    installation: capacity(sites.length, defaults?.sites ?? null),
    previews: capacity(claims.length, defaults?.previews ?? null),
  };
  return { report, policy, before };
}
