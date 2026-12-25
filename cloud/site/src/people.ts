import { AdminNeeded, isAllowed, NoProject, type Role } from "@repo/cloud-contract";

import { site } from "./site";

/** Reads the membership each time, so whoever is removed can do nothing from that moment on. */
async function findRole(accountId: string, organizationId: string) {
  const membership = await site.data.memberships.get({ accountId, organizationId });
  return membership?.role ?? null;
}

/** The project with this name, if the person may do with it what `needed` stands for. */
export async function openProjectFor(accountId: string, name: string, needed: Role) {
  const project = await site.data.projects.get({ name });
  const role = project && (await findRole(accountId, project.organizationId));
  if (!project || !role) throw new NoProject({ project: name });
  if (!isAllowed(role, needed)) throw new AdminNeeded();
  return project;
}

export async function listOrganizations(accountId: string) {
  const { items } = await site.data.memberships.list({
    where: { accountId },
    orderBy: { createdAt: "asc" },
    include: { organization: true },
    limit: 100,
  });
  return items.flatMap(({ organization, role }) =>
    organization ? [{ ...organization, role }] : [],
  );
}

/** Everybody who was invited gets one, with themselves as its admin. It is safe to repeat. */
export async function addOrganization({
  id: accountId,
  email,
  name,
}: {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
}) {
  if (await site.data.memberships.count({ where: { accountId } })) return;
  await site.batch((data) => {
    const organizationId = data.organizations.create({ name: name ?? email });
    data.memberships.create({ accountId, organizationId, role: "admin" });
  });
}
