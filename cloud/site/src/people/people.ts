import {
  type Actor,
  type CurrentProject,
  type DeployKey,
  DeployKeyRefused,
  OrganizationOwnerNeeded,
  NoProject,
  type OrganizationRole,
  type Person,
  type ProjectTask,
  type Right,
  type SiteGrant,
  type SitePermission,
} from "@repo/cloud-contract";
import type { BatchOf, RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { site } from "../site";
import { keepOut } from "./removal";
import { hasCurrentPermission, hasOrganizationRole } from "./roles";

type Batch = BatchOf<typeof site.system>;
export type Asked = typeof CurrentProject.Service;

export async function findStanding(accountId: string, organizationId: string) {
  const [account, membership] = await Promise.all([
    site.system.accounts.get({ id: accountId }),
    site.system.data.memberships.get({ accountId, organizationId }),
  ]);
  if (!account || !membership || !hasOrganizationRole(membership)) return null;
  const { id, role, ownerTerm } = membership;
  const actor: Actor = { accountId, email: account.email, deployKey: null };
  return { actor, role, right: { from: "memberships", id, role, ownerTerm } } as const;
}

export function onlyWith(data: Batch, right: Right) {
  if (right.from === "administrators") data.administrators.update(right.id, { since: right.since });
  else {
    const { role, ownerTerm } = right;
    data.memberships.update(right.id, { role }, { if: { role, ownerTerm } });
  }
}

export async function holds(right: Right) {
  if (right.from === "administrators")
    return (await site.system.data.administrators.get({ id: right.id })) !== null;
  const member = await site.system.data.memberships.get({ id: right.id });
  return member?.role === right.role && member.ownerTerm === right.ownerTerm;
}

export function onlyForCaller(data: Batch, project: Asked) {
  const { id, organizationId, ownership, right, credential, required } = project;
  data.projects.update(id, { organizationId }, { if: { organizationId, ownership } });
  if (!required.length) onlyWith(data, right);
  for (const grant of required)
    data.siteGrants.update(
      grant.id,
      { ownership },
      { if: { projectId: id, ownership, membershipId: right.id } },
    );
  onlyWhileConnected(data, credential);
}

export function onlyWhileConnected(data: Batch, credential: Asked["credential"]) {
  if (!credential) return;
  if ("keyId" in credential) data.deployKeys.update(credential.keyId, { usedAt: site.now() });
  else data.logins.update(credential.login, { usedAt: site.now() });
}

export function saveForCaller(project: Asked, write: (data: Batch) => void) {
  return site.system.batch(
    (data) => {
      write(data);
      onlyForCaller(data, project);
    },
    { ifAccountsActive: [{ id: project.actor.accountId }] },
  );
}

export function decisionOf({ required, credential }: Asked) {
  const [grant] = required;
  if (!grant) throw new Error("A deployment or rewind needs a site grant.");
  return {
    grantId: grant.id,
    loginId: credential && "login" in credential ? credential.login : null,
    keyId: credential && "keyId" in credential ? credential.keyId : null,
  };
}

type Project = RecordOf<typeof site.system.data.projects>;

/** A queued decision belongs to one grant even if the same member gets that permission again. */
export async function pendingCaller(
  project: Project,
  accountId: string,
  decision: NonNullable<Project["decision"]>,
) {
  const { grantId, loginId, keyId } = decision;
  const [grant, standing, connected] = await Promise.all([
    site.system.data.siteGrants.get({ id: grantId }),
    findStanding(accountId, project.organizationId),
    loginId
      ? site.system.data.logins.get({ id: loginId })
      : keyId
        ? site.system.data.deployKeys.get({ id: keyId })
        : true,
  ]);
  if (
    !connected ||
    !standing ||
    grant?.projectId !== project.id ||
    grant.ownership !== project.ownership ||
    grant.membershipId !== standing.right.id ||
    !hasCurrentPermission(grant)
  )
    return null;
  const credential = loginId ? { login: loginId, scoped: false } : keyId ? { keyId } : undefined;
  return {
    ...project,
    ...standing,
    required: [grant],
    permissions: [grant],
    ...(credential && { credential }),
  };
}

export async function openForMaintenance(account: { readonly id: string }, name: string) {
  const administrator = await openAsAdministrator(account);
  const project = await site.system.data.projects.get({ name });
  if (!project) throw new NoProject({ project: name });
  return { ...project, ...administrator, permissions: [], required: [] };
}

const previewTasks: readonly SitePermission[] = [
  "previews.create",
  "previews.read",
  "previews.end",
];
const productionTasks: readonly SitePermission[] = [
  ...previewTasks,
  "site.read",
  "releases.deploy",
];
const keyTasks: readonly SitePermission[] = [
  ...productionTasks,
  "releases.read",
  "releases.rollback",
];

export const loginPermission = (access: NonNullable<Person["grant"]>["access"]) =>
  access === "preview" ? "previews.create" : "releases.deploy";

export function delegated(project: Asked, access: "preview" | "production" | "key") {
  const allowed =
    access === "key" ? keyTasks : access === "production" ? productionTasks : previewTasks;
  return project.permissions
    .filter(({ permission }) => allowed.includes(permission))
    .map(({ id }) => ({ grantId: id }));
}

export const can = (project: Asked, task: SitePermission) =>
  project.permissions.some(({ permission }) => permission === task);

export function requireGrant(project: Asked, permission: SitePermission) {
  const grant = project.permissions.find((one) => one.permission === permission);
  if (!grant) throw new NoProject({ project: project.name });
  return grant;
}

export async function openProjectFor(
  who: { readonly id: string } | DeployKey | Person,
  name: string,
  needed: ProjectTask | "studio.setup" | "studio.recovery",
) {
  const key = "keyId" in who ? who : null;
  const login = "grant" in who ? who.grant : null;
  const accountId = "id" in who ? who.id : "account" in who ? who.account.id : who.madeBy;
  const project = await site.system.data.projects.get({ name });
  const missing = new NoProject({ project: name });
  const limit = key ?? login;
  if (!project || (limit && limit.projectId !== project.id)) throw missing;
  const standing = await findStanding(accountId, project.organizationId);
  if (!standing) throw key ? new DeployKeyRefused({ reason: "ended" }) : missing;
  const { right, actor } = standing;
  const grants = (
    await site.system.data.siteGrants.all({
      where: { projectId: project.id, ownership: project.ownership, membershipId: right.id },
    })
  ).filter(hasCurrentPermission);
  const permissions = grants.flatMap(({ id, permission }) =>
    !limit || limit.permissions.some((one) => one.grantId === id) ? [{ id, permission }] : [],
  );
  const required: SiteGrant[] = [];
  if (needed === "transfer" || needed === "studio.setup" || needed === "studio.recovery") {
    if (needed !== "transfer" && !("id" in who)) throw missing;
    if (limit || standing.role !== "owner") throw missing;
  } else {
    const allowed: readonly SitePermission[] =
      needed === "build" ? ["previews.create", "releases.deploy"] : [needed];
    const grant = permissions.find(({ permission }) => allowed.includes(permission));
    if (!grant) throw key ? new DeployKeyRefused({ reason: "only deploys" }) : missing;
    required.push(grant);
  }
  if (needed === "site.read") {
    for (const grant of permissions)
      if (
        [
          "activity.read",
          "releases.read",
          "previews.read",
          "domains.read",
          "secrets.read",
          "data.rewind",
        ].includes(grant.permission)
      )
        required.push(grant);
  }
  if (login) {
    const primary = permissions.find((grant) => grant.permission === loginPermission(login.access));
    if (!primary || project.dataGoesAt) throw missing;
    if (!required.includes(primary)) required.push(primary);
  }
  if (key) {
    const issuer = grants.find(({ id }) => id === key.grantId);
    if (!issuer) throw new DeployKeyRefused({ reason: "ended" });
    required.push(issuer);
  }
  const credential =
    "keyId" in who
      ? { keyId: who.keyId }
      : "login" in who
        ? { login: who.login, scoped: !!login }
        : undefined;
  return {
    ...project,
    right,
    role: standing.role,
    actor: { ...actor, deployKey: key?.name ?? null },
    permissions,
    required,
    ...(credential && { credential }),
  };
}

export async function checkCaller(asked: Asked) {
  const { id, name, ownership, organizationId, right, required, credential, actor } = asked;
  const [project, account, connected, valid] = await Promise.all([
    site.system.data.projects.get({ id }),
    site.system.accounts.get({ id: actor.accountId }),
    !credential
      ? true
      : "keyId" in credential
        ? site.system.data.deployKeys.get({ id: credential.keyId })
        : site.system.data.logins.get({ id: credential.login }),
    required.length
      ? site.system.data.siteGrants
          .count({ where: { id: { in: required.map((grant) => grant.id) } } })
          .then((count) => count === required.length)
      : holds(right),
  ]);
  if (
    project?.ownership !== ownership ||
    project.organizationId !== organizationId ||
    !account ||
    !connected ||
    !valid
  )
    throw new NoProject({ project: name });
}

export async function handOut<Made>(project: Asked, work: () => Promise<Made>) {
  const made = await work();
  await checkCaller(project);
  return made;
}

/** Filter by the current generation before the caller applies search, counts or pagination. */
export async function visibleSites(accountId: string) {
  const [account, memberships] = await Promise.all([
    site.system.accounts.get({ id: accountId }),
    site.system.data.memberships.all({ where: { accountId } }),
  ]);
  const visible = new Map<string, Set<SitePermission>>();
  if (!account) return visible;
  const organizations = new Map(
    memberships.filter(hasOrganizationRole).map(({ id, organizationId }) => [id, organizationId]),
  );
  const grants = site.system.data.siteGrants.all({
    where: { membershipId: { in: [...organizations.keys()] } },
    include: { project: true },
  });
  for await (const grant of grants) {
    if (!hasCurrentPermission(grant)) continue;
    const { project, membershipId, ownership, permission } = grant;
    if (
      !project ||
      project.organizationId !== organizations.get(membershipId) ||
      project.ownership !== ownership
    )
      continue;
    const permissions = visible.get(project.id) ?? new Set<SitePermission>();
    permissions.add(permission);
    visible.set(project.id, permissions);
  }
  return visible;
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
  const [organization, standing, administrator] = await Promise.all([
    site.system.data.organizations.get({ id }),
    findStanding(accountId, id),
    site.system.data.administrators.get({ accountId }),
  ]);
  if (organization && administrator)
    return {
      ...organization,
      ...(await openAsAdministrator({ id: accountId })),
      role: "administrator" as const,
    };
  if (!organization || !standing) throw new NoOrganization();
  if (needed === "owner" && standing.role !== "owner") throw new OrganizationOwnerNeeded();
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

export async function ownedOrganizations(accountId: string) {
  const memberships = await site.system.data.memberships.all({
    where: { accountId, role: "owner" },
    include: { organization: true },
  });
  return memberships
    .flatMap(({ organization }) =>
      organization ? [{ id: organization.id, name: organization.name }] : [],
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The organizations that somebody is in, or all of them for an administrator, each with their role. */
export async function listOrganizations(accountId: string) {
  const [administrator, memberships] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    site.system.data.memberships.all({ where: { accountId }, include: { organization: true } }),
  ]);
  const owned = new Set(
    memberships.flatMap(({ role, organizationId }) => (role === "owner" ? [organizationId] : [])),
  );
  if (administrator) {
    const all = await site.system.data.organizations.all({ orderBy: { name: "asc" } });
    const organizations = all.map(({ id, name }) => ({ id, name, role: "administrator" as const }));
    return { organizations, owned, isAdministrator: true };
  }
  const organizations = memberships
    .filter(hasOrganizationRole)
    .flatMap(({ organization, role }) =>
      organization ? [{ id: organization.id, name: organization.name, role }] : [],
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return { organizations, owned, isAdministrator: false };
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
