import { type PersonRole, Refused } from "@repo/cloud-contract";
import { type BatchOf, refused } from "pakshi";

import { endKeysOf } from "../command/keys";
import { limitTo } from "../platform";
import { dropPreview, dropPreviewsOf } from "../projects/previews";
import type { Project } from "../projects/projects";
import { mostPeople, site } from "../site";

// Who works on what. The callers have checked that whoever asks may do it.

interface Named {
  readonly id: string;
  readonly name: string;
}
interface Invited {
  readonly email: string;
  readonly role: PersonRole;
}

export interface Member {
  readonly id: string;
  readonly accountId: string;
  readonly email: string;
  readonly name: string | null;
  readonly role: PersonRole;
}

const everybody = {
  include: { account: true },
  orderBy: { createdAt: "asc" },
} as const;
const describe = ({
  id,
  role,
  account,
}: {
  readonly id: string;
  readonly role: PersonRole;
  readonly account: {
    readonly id: string;
    readonly email: string | null;
    readonly name: string | null;
  } | null;
}): readonly Member[] =>
  account?.email
    ? [{ id, role, accountId: account.id, email: account.email, name: account.name }]
    : [];

export async function listMembers(organizationId: string) {
  const members = await site.system.data.memberships.all({
    ...everybody,
    where: { organizationId },
  });
  return members.flatMap(describe);
}

/** Those who are only in this project. */
export async function listProjectMembers({
  id: projectId,
  organizationId,
}: Pick<Project, "id" | "organizationId">) {
  const where = { projectId, organizationId };
  const members = await site.system.data.projectMemberships.all({ ...everybody, where });
  return members.flatMap(describe);
}

const hasChanged = () =>
  new Refused({ reason: "Somebody else changed this a moment ago. Load the page again." });

/** Saves something. What the database refuses becomes what the person who asked reads. */
async function saving<Saved>(work: Promise<Saved>) {
  try {
    return await work;
  } catch (error) {
    if (refused(error, "duplicate"))
      throw new Refused({
        reason: "This person is in it already. You can change their role above.",
      });
    if (refused(error, "full"))
      throw new Refused({
        reason: `There are ${mostPeople} people in it, and there is no room for more.`,
      });
    if (refused(error, "condition", "not_found")) throw hasChanged();
    throw error;
  }
}

const abilities = {
  admin:
    "As an admin, you can also invite others, change secrets and domains, and delete projects.",
  developer: "You can deploy, go back to an earlier release, and see what is online.",
} satisfies Record<PersonRole, string>;

/** The account of whoever was invited, made now unless they have one. */
export async function addAccount(organizationId: string, email: string) {
  await limitTo(30, "invitation", organizationId);
  return site.system.accounts.add({ email, guest: true });
}

const tell = (
  { email, role }: Invited,
  { by, to, page }: { readonly by: string; readonly to: string; readonly page: `/${string}` },
) =>
  site.system.email.send({
    to: email,
    subject: `${by} invited you to ${to} on Pakshi Cloud`,
    text: `${by} invited you to ${to} on Pakshi Cloud. ${abilities[role]}\n\nSign in here with this email address, ${email}. You then get a code by email, so you don't need a password:\n\n${site.url(page)}\n\nIf you didn't expect this email, you can ignore it.`,
  });

export async function inviteToOrganization({ id, name }: Named, by: string, invited: Invited) {
  const { id: accountId } = await addAccount(id, invited.email);
  const { role } = invited;
  await saving(site.system.data.memberships.create({ accountId, organizationId: id, role }));
  await tell(invited, { by, to: `the organization ${name}`, page: `/organizations/${id}` });
}

export async function inviteToProject(
  { id, name, organizationId }: Project,
  by: string,
  invited: Invited,
) {
  const { id: accountId } = await addAccount(organizationId, invited.email);
  await saving(
    site.system.data.projectMemberships.create({
      accountId,
      projectId: id,
      organizationId,
      role: invited.role,
    }),
  );
  await tell(invited, { by, to: `the project ${name}`, page: `/projects/${name}` });
}

async function findMember(organizationId: string, id: string) {
  const member = await site.system.data.memberships.get(
    { id },
    { include: { organization: true } },
  );
  if (member?.organizationId !== organizationId || !member.organization) throw hasChanged();
  return { ...member, organization: member.organization };
}

/** The admin who keeps the organization once this member doesn't. */
async function findKeeper({ id, organization }: Awaited<ReturnType<typeof findMember>>) {
  if (organization.keeperId !== null && organization.keeperId !== id) return organization.keeperId;
  const { items } = await site.system.data.memberships.list({
    where: { organizationId: organization.id, role: "admin" },
    orderBy: { createdAt: "asc" },
    limit: 2,
  });
  const next = items.find((admin) => admin.id !== id);
  if (!next)
    throw new Refused({
      reason: "An organization needs an admin. Make somebody else an admin first.",
    });
  return next.id;
}

/** Changes a member who isn't an admin afterwards. It is refused if the keeper goes meanwhile. */
async function withoutAdmin(
  { accountId, organization }: Awaited<ReturnType<typeof findMember>>,
  keeperId: string,
  change: (data: BatchOf<typeof site.system>) => void,
) {
  await saving(
    site.system.batch((data) => {
      data.organizations.update(
        organization.id,
        { keeperId },
        { if: { keeperId: organization.keeperId } },
      );
      data.memberships.update(keeperId, { role: "admin" }, { if: { role: "admin" } });
      change(data);
    }),
  );
  await endKeysOf(accountId);
  await dropPreviewsOf(organization.id);
}

export async function changeRole(organizationId: string, id: string, role: PersonRole) {
  const member = await findMember(organizationId, id);
  if (role === "admin") await saving(site.system.data.memberships.update(id, { role }));
  else
    await withoutAdmin(member, await findKeeper(member), (data) =>
      data.memberships.update(id, { role }),
    );
}

/** They lose every project of the organization, also those to which they were invited alone. */
export async function removeMember(organizationId: string, id: string) {
  const member = await findMember(organizationId, id);
  const keeperId = await findKeeper(member);
  // The organization goes last, so that whoever was stopped halfway can be removed again.
  const theirs = site.system.data.projectMemberships.all({
    where: { accountId: member.accountId, organizationId },
  });
  for await (const alone of theirs)
    await saving(site.system.data.projectMemberships.delete(alone.id));
  await withoutAdmin(member, keeperId, (data) => data.memberships.delete(id));
}

/** Everybody who can change something about a project. */
export async function listAdmins(project: Pick<Project, "id" | "organizationId">) {
  const all = await Promise.all([listMembers(project.organizationId), listProjectMembers(project)]);
  return [...new Set(all.flat().flatMap(({ role, email }) => (role === "admin" ? [email] : [])))];
}

/** The addresses of everybody who is an admin anywhere. */
export async function listAllAdmins() {
  const admins = { where: { role: "admin" }, include: { account: true } } as const;
  const emails = new Set<string>();
  for await (const { account } of site.system.data.memberships.all(admins))
    if (account?.email) emails.add(account.email);
  for await (const { account } of site.system.data.projectMemberships.all(admins))
    if (account?.email) emails.add(account.email);
  return [...emails];
}

/**
 * The organizations that keep somebody from deleting their account, and what to do about each. One
 * without a project and without anybody else isn't among them, because it goes with the account.
 */
export async function listKept(accountId: string) {
  const memberships = await site.system.data.memberships.all({
    where: { accountId },
    include: { organization: true },
  });
  const kept = await Promise.all(
    memberships.map(async ({ id, organization }) => {
      if (organization?.keeperId !== id) return [];
      const organizationId = organization.id;
      const [members, projects] = await Promise.all([
        listMembers(organizationId),
        site.system.data.projects.count({ where: { organizationId } }),
      ]);
      if (members.length === 1 && !projects) return [];
      const others = members.filter((member) => member.id !== id);
      const first = !others.length
        ? ("delete projects" as const)
        : others.some(({ role }) => role === "admin")
          ? ("leave" as const)
          : ("name an admin" as const);
      return [{ id: organizationId, name: organization.name, first }];
    }),
  );
  return kept.flat();
}

async function findProjectMember(projectId: string, id: string) {
  const member = await site.system.data.projectMemberships.get({ id });
  if (member?.projectId !== projectId) throw hasChanged();
  return member;
}

export async function changeProjectRole(projectId: string, id: string, role: PersonRole) {
  const { accountId } = await findProjectMember(projectId, id);
  await saving(site.system.data.projectMemberships.update(id, { role }));
  if (role === "admin") return;
  await endKeysOf(accountId);
  await dropPreview(projectId);
}

export async function removeProjectMember(projectId: string, id: string) {
  const { accountId } = await findProjectMember(projectId, id);
  await saving(site.system.data.projectMemberships.delete(id));
  await endKeysOf(accountId);
  await dropPreview(projectId);
}
