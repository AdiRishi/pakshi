import {
  type Actor,
  type CurrentProject,
  type DeployKey,
  DeployKeyRefused,
  isAllowed,
  OrganizationOwnerNeeded,
  NoProject,
  type OrganizationRole,
  type Right,
  type Role,
} from "@repo/cloud-contract";
import type { BatchOf, RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { site } from "../site";
import { keepOut } from "./removal";
import { hasOrganizationRole } from "./roles";

type Batch = BatchOf<typeof site.system>;

interface Standing {
  readonly role: Exclude<Role, "deployer">;
  readonly right: Right;
  readonly actor: Actor;
}

/**
 * What somebody may do with what an organization has, or `null` for nothing. It asks for their account and their
 * roles each time, so whoever is removed can do nothing from that moment on.
 */
export async function findStanding(
  accountId: string,
  organizationId: string,
): Promise<Standing | null> {
  const [account, administrator, membership] = await Promise.all([
    site.system.accounts.get({ id: accountId }),
    site.system.data.administrators.get({ accountId }),
    site.system.data.memberships.get({ accountId, organizationId }),
  ]);
  if (!account) return null;
  const actor = { accountId, email: account.email, deployKey: null };
  if (administrator) {
    const { id, since } = administrator;
    return { actor, role: "administrator", right: { from: "administrators", id, since } };
  }
  if (!membership || !hasOrganizationRole(membership)) return null;
  const { id, role } = membership;
  return { actor, role, right: { from: "memberships", id, role } };
}

/**
 * Lets a batch be saved only while somebody still has the role with which they asked. Somebody can
 * remove them in the moment between. The batch is refused with `not_found` or `condition`.
 */
export function onlyWith(data: Batch, right: Right) {
  if (right.from === "administrators") data.administrators.update(right.id, { since: right.since });
  else data.memberships.update(right.id, { role: right.role }, { if: { role: right.role } });
}

/** The same for what no batch saves, right before it happens. */
export async function holds(right: Right) {
  if (right.from === "administrators")
    return (await site.system.data.administrators.get({ id: right.id })) !== null;
  return (await site.system.data.memberships.get({ id: right.id }))?.role === right.role;
}

/** A project, for whoever may do with it what they ask. */
export type Asked = typeof CurrentProject.Service;

export function onlyForCaller(data: Batch, { right, credential }: Asked) {
  onlyWith(data, right);
  if (!credential) return;
  if ("keyId" in credential) data.deployKeys.update(credential.keyId, { usedAt: site.now() });
  else data.logins.update(credential.login, { usedAt: site.now() });
}

export interface OpenedProject extends RecordOf<typeof site.system.data.projects> {
  readonly role: Role;
  readonly right: Right;
  readonly actor: Actor;
}

async function checkKey(
  { projectId, madeBy, name }: DeployKey,
  project: RecordOf<typeof site.system.data.projects>,
) {
  if (projectId !== project.id) return null;
  // Whoever made it may have kept a copy.
  const maker = await findStanding(madeBy, project.organizationId);
  if (!maker || !isAllowed(maker.role, "owner")) throw new DeployKeyRefused({ reason: "ended" });
  const { right, actor } = maker;
  return { role: "deployer", right, actor: { ...actor, deployKey: name } } as const;
}

/** The project with this name, if the account or the key may do with it what `needed` stands for. */
export async function openProjectFor(
  who: { readonly id: string } | DeployKey,
  name: string,
  needed: Role,
): Promise<OpenedProject> {
  const project = await site.system.data.projects.get({ name });
  const isKey = "keyId" in who;
  const standing =
    project &&
    (await (isKey ? checkKey(who, project) : findStanding(who.id, project.organizationId)));
  if (!project || !standing) throw new NoProject({ project: name });
  if (!isAllowed(standing.role, needed))
    throw isKey ? new DeployKeyRefused({ reason: "only deploys" }) : new OrganizationOwnerNeeded();
  return { ...project, ...standing };
}

/**
 * Gives what `work` made, such as a key or a link, only to somebody who still may have it. Making it
 * can take seconds, and they can have been removed meanwhile.
 */
export async function handOut<Made>(
  { name, organizationId, actor, right }: Asked,
  work: () => Promise<Made>,
) {
  const made = await work();
  const now = await findStanding(actor.accountId, organizationId);
  const isSame =
    now?.right.id === right.id &&
    (right.from === "administrators" ||
      (now.right.from === "memberships" && now.right.role === right.role));
  if (!isSame) throw new NoProject({ project: name });
  return made;
}

/** It sounds the same for an organization that doesn't exist. */
export class NoOrganization extends Error {
  override readonly message = "You aren't in this organization. Load the page again.";
}
/** For what only looks after the whole installation. */
export class AdministratorNeeded extends Error {
  override readonly message = "Only an administrator can do this.";
}

export async function openOrganizationFor(accountId: string, id: string, needed: OrganizationRole) {
  const [organization, standing] = await Promise.all([
    site.system.data.organizations.get({ id }),
    findStanding(accountId, id),
  ]);
  if (!organization || !standing) throw new NoOrganization();
  if (!isAllowed(standing.role, needed)) throw new OrganizationOwnerNeeded();
  return { ...organization, ...standing };
}

/** Whoever asks, if they are an administrator. */
export async function openAsAdministrator({ id }: { readonly id: string }) {
  const [account, administrator] = await Promise.all([
    site.system.accounts.get({ id }),
    site.system.data.administrators.get({ accountId: id }),
  ]);
  if (!account || !administrator) throw new AdministratorNeeded();
  const actor: Actor = { accountId: id, email: account.email, deployKey: null };
  const right: Right = {
    from: "administrators",
    id: administrator.id,
    since: administrator.since,
  };
  return { actor, right };
}

/** The organizations that somebody is in, or all of them for an administrator, each with their role. */
export async function listOrganizations(accountId: string) {
  const [administrator, memberships] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    site.system.data.memberships.all({ where: { accountId }, include: { organization: true } }),
  ]);
  if (administrator) {
    const all = await site.system.data.organizations.all({ orderBy: { name: "asc" } });
    const organizations = all.map(({ id, name }) => ({ id, name, role: "administrator" as const }));
    return { organizations, isAdministrator: true };
  }
  const organizations = memberships
    .filter(hasOrganizationRole)
    .flatMap(({ organization, role }) =>
      organization ? [{ id: organization.id, name: organization.name, role }] : [],
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return { organizations, isAdministrator: false };
}

export async function arrive({ id: accountId }: { readonly id: string }) {
  // The account that a page gets doesn't have the fields that are hidden from its owner.
  const account = await site.system.accounts.get({ id: accountId });
  if (!account) return false;
  if (!account.hasArrived) {
    if (await keepOut(account)) return false;
    await site.system.accounts.update(accountId, { hasArrived: true });
  }
  const admission = await site.system.data.admissions.get({ accountId });
  if (admission)
    await site.system.data.admissions
      .delete(admission.id, { forever: true })
      .catch(ignore("not_found"));
  return true;
}
