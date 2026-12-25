import { type PersonRole, Refused } from "@repo/cloud-contract";
import { refused } from "pakshi";

import { limitTo } from "./platform";
import type { Project } from "./projects";
import { site } from "./site";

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
  limit: 100,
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
    readonly email: string;
    readonly name: string | null;
  } | null;
}): readonly Member[] =>
  account ? [{ id, role, accountId: account.id, email: account.email, name: account.name }] : [];

export async function listMembers(organizationId: string) {
  const { items } = await site.data.memberships.list({ ...everybody, where: { organizationId } });
  return items.flatMap(describe);
}

/** Those who are only in this project. */
export async function listProjectMembers(projectId: string) {
  const { items } = await site.data.projectMemberships.list({ ...everybody, where: { projectId } });
  return items.flatMap(describe);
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
      throw new Refused({ reason: "There are 100 people in it, and there is no room for more." });
    if (refused(error, "out_of_range"))
      throw new Refused({
        reason: "An organization needs an admin. Make somebody else an admin first.",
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
async function addAccount(organizationId: string, email: string) {
  await limitTo(30, "invitation", organizationId);
  return site.accounts.add({ email, guest: true });
}

const tell = (
  { email, role }: Invited,
  { by, to, page }: { readonly by: string; readonly to: string; readonly page: `/${string}` },
) =>
  site.email.send({
    to: email,
    subject: `${by} invited you to ${to} on Pakshi Cloud`,
    text: `${by} invited you to ${to} on Pakshi Cloud. ${abilities[role]}\n\nSign in here with this email address, ${email}. You then get a code by email, so you don't need a password:\n\n${site.url(page)}\n\nIf you didn't expect this email, you can ignore it.`,
  });

export async function inviteToOrganization({ id, name }: Named, by: string, invited: Invited) {
  const { id: accountId } = await addAccount(id, invited.email);
  const { role } = invited;
  await saving(
    site.batch((data) => {
      if (role === "admin") data.organizations.update(id, { admins: { add: 1 } });
      data.memberships.create({ accountId, organizationId: id, role });
    }),
  );
  await tell(invited, { by, to: `the organization ${name}`, page: `/organizations/${id}` });
}

export async function inviteToProject(
  { id, name, organizationId }: Project,
  by: string,
  invited: Invited,
) {
  const { id: accountId } = await addAccount(organizationId, invited.email);
  await saving(
    site.data.projectMemberships.create({
      accountId,
      projectId: id,
      organizationId,
      role: invited.role,
    }),
  );
  await tell(invited, { by, to: `the project ${name}`, page: `/projects/${name}` });
}

async function findMember(organizationId: string, id: string) {
  const member = await site.data.memberships.get(id);
  if (member?.organizationId !== organizationId) throw hasChanged();
  return member;
}

export async function changeRole(organizationId: string, id: string, role: PersonRole) {
  const { role: before } = await findMember(organizationId, id);
  if (role === before) return;
  await saving(
    site.batch((data) => {
      data.organizations.update(organizationId, { admins: { add: role === "admin" ? 1 : -1 } });
      data.memberships.update(id, { role }, { if: { role: before } });
    }),
  );
}

/** They lose every project of the organization, also those to which they were invited alone. */
export async function removeMember(organizationId: string, id: string) {
  const { accountId, role } = await findMember(organizationId, id);
  // The organization goes last, so that whoever was stopped halfway can be removed again.
  const theirs = site.data.projectMemberships.all({ where: { accountId, organizationId } });
  for await (const alone of theirs) await saving(site.data.projectMemberships.delete(alone.id));
  await saving(
    site.batch((data) => {
      if (role === "admin") data.organizations.update(organizationId, { admins: { add: -1 } });
      data.memberships.delete(id, { if: { role } });
    }),
  );
}

async function checkProjectMember(projectId: string, id: string) {
  const member = await site.data.projectMemberships.get(id);
  if (member?.projectId !== projectId) throw hasChanged();
}

export async function changeProjectRole(projectId: string, id: string, role: PersonRole) {
  await checkProjectMember(projectId, id);
  await saving(site.data.projectMemberships.update(id, { role }));
}

export async function removeProjectMember(projectId: string, id: string) {
  await checkProjectMember(projectId, id);
  await saving(site.data.projectMemberships.delete(id));
}
