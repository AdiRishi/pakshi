import {
  AdminNeeded,
  type DeployKey,
  DeployKeyRefused,
  isAllowed,
  NoProject,
  type PersonRole,
  type Role,
} from "@repo/cloud-contract";
import { type BatchOf, refused } from "pakshi";

import { longestName, site } from "../site";

interface Project {
  readonly id: string;
  readonly organizationId: string;
}

/** Reads the memberships each time, so whoever is removed can do nothing from that moment on. */
export async function findRole(accountId: string, { id, organizationId }: Project) {
  const [everywhere, here] = await Promise.all([
    site.system.data.memberships.get({ accountId, organizationId }),
    site.system.data.projectMemberships.get({ accountId, projectId: id, organizationId }),
  ]);
  if (!everywhere && !here) return null;
  return everywhere?.role === "admin" || here?.role === "admin" ? "admin" : "developer";
}

async function checkKey({ projectId, madeBy }: DeployKey, project: Project) {
  if (projectId !== project.id) return null;
  // Whoever made it may have kept a copy.
  if ((await findRole(madeBy, project)) !== "admin")
    throw new DeployKeyRefused({ reason: "ended" });
  return "deployer";
}

/** The project with this name, if the account or the key may do with it what `needed` stands for. */
export async function openProjectFor(
  who: { readonly id: string } | DeployKey,
  name: string,
  needed: Role,
) {
  const project = await site.system.data.projects.get({ name });
  const isKey = "keyId" in who;
  const role = project && (await (isKey ? checkKey(who, project) : findRole(who.id, project)));
  if (!project || !role) throw new NoProject({ project: name });
  if (!isAllowed(role, needed))
    throw isKey ? new DeployKeyRefused({ reason: "only deploys" }) : new AdminNeeded();
  return { ...project, role };
}

/** It sounds the same for an organization that doesn't exist. */
export class NoOrganization extends Error {
  override readonly message = "You aren't in this organization. Load the page again.";
}

/** With the role of somebody in it, or `null` if they aren't. */
export async function findOrganizationOf(accountId: string, id: string) {
  const membership = await site.system.data.memberships.get(
    { accountId, organizationId: id },
    { include: { organization: true } },
  );
  return membership?.organization ? { ...membership.organization, role: membership.role } : null;
}

export async function openOrganizationFor(accountId: string, id: string, needed: PersonRole) {
  const organization = await findOrganizationOf(accountId, id);
  if (!organization) throw new NoOrganization();
  if (!isAllowed(organization.role, needed)) throw new AdminNeeded();
  return organization;
}

/** An organization starts with the name or the email address of whoever it was made for. */
export const renameOrganization = (id: string, name: string) =>
  site.system.data.organizations.update(id, { name });

export async function listOrganizations(accountId: string) {
  const memberships = await site.system.data.memberships.all({
    where: { accountId },
    orderBy: { createdAt: "asc" },
    include: { organization: true },
  });
  return memberships.flatMap(({ organization, role }) =>
    organization ? [{ ...organization, role }] : [],
  );
}

interface NewAdmin {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
}

/** Adds an organization with its first admin to a batch, and gives its ID. */
export function createOrganization(
  data: BatchOf<typeof site.system>,
  { id: accountId, email, name }: NewAdmin,
  settings: { readonly madeFor: string | null; readonly projectLimit?: number },
) {
  const organizationId = data.organizations.create({
    name: (name ?? email).slice(0, longestName),
    ...settings,
  });
  const keeperId = data.memberships.create({ accountId, organizationId, role: "admin" });
  data.organizations.update(organizationId, { keeperId });
  return organizationId;
}

/**
 * Whoever was invited to Pakshi Cloud itself gets an organization, with themselves as its admin. It
 * is safe to repeat, also after they have left it.
 */
export async function addOrganization(account: NewAdmin) {
  const madeFor = account.id;
  if (await site.system.data.organizations.get({ madeFor })) return;
  const invited = await site.system.accounts.get({ id: account.id });
  if (invited?.guest) return;
  try {
    await site.system.batch((data) => void createOrganization(data, account, { madeFor }));
  } catch (error) {
    // They have opened two pages at once.
    if (!refused(error, "duplicate")) throw error;
  }
}
