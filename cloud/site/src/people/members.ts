import { Refused, type OrganizationRole } from "@repo/cloud-contract";
import type { RecordOf } from "pakshi";

import { noteIn } from "../deeds/note";
import { foundIn, openPlatform } from "../platform";
import { closePreviews } from "../projects/previews";
import { site } from "../site";
import { keepOwner, membershipChange } from "./ownership";
import { hasOrganizationRole } from "./roles";
import { type By, hasChanged, save } from "./save";

interface Organization {
  readonly id: string;
  readonly name: string;
}

export interface Member {
  readonly id: string;
  readonly accountId: string;
  readonly email: string;
  readonly name: string | null;
  readonly role: OrganizationRole;
}

type Listed = RecordOf<typeof site.system.data.memberships> & {
  readonly account: {
    readonly id: string;
    readonly email: string | null;
    readonly name: string | null;
  } | null;
};
const describe = ({ id, role, account }: Listed & { role: OrganizationRole }): readonly Member[] =>
  account?.email
    ? [
        {
          id,
          role,
          accountId: account.id,
          email: account.email,
          name: account.name,
        },
      ]
    : [];

export async function listMembers(organizationId: string) {
  const members = await site.system.data.memberships.all({
    where: { organizationId },
    include: { account: true },
    orderBy: { createdAt: "asc" },
  });
  return members.filter(hasOrganizationRole).flatMap(describe);
}

async function findMember(organizationId: string, id: string) {
  const member = await site.system.data.memberships.get({ id }, { include: { account: true } });
  if (member?.organizationId !== organizationId) throw hasChanged();
  return member;
}

export async function changeRole(
  by: By,
  organization: Organization,
  id: string,
  role: OrganizationRole,
) {
  const member = await findMember(organization.id, id);
  const { accountId, account, role: before } = member;
  if (role === before) return;
  const keep = await keepOwner(member);
  const change = role === "owner" ? await membershipChange(accountId) : null;
  await save(by, (data) => {
    keep?.(data);
    change?.(data);
    data.memberships.update(id, { role, ownerTerm: { add: 1 } }, { if: { role: before } });
    noteIn(data, by.actor, {
      what: "person.role",
      about: account?.email ?? "",
      organization,
      role,
    });
  });
}

/** Takes somebody out of one organization. They keep their console account and other organizations. */
export async function leaveOrganization(by: By, organization: Organization, id: string) {
  const member = await findMember(organization.id, id);
  const { account, role } = member;
  const keep = await keepOwner(member);
  await save(by, (data) => {
    keep?.(data);
    data.memberships.delete(id, { forever: true, if: { role } });
    noteIn(data, by.actor, {
      what: "person.left_organization",
      about: account?.email ?? "",
      organization,
    });
  });
  await closePreviews([organization.id]);
  const projects = site.system.data.projects.all({ where: { organizationId: organization.id } });
  for await (const project of projects) foundIn(await openPlatform().closeDoors(project, id));
}

/** Makes somebody an administrator, or ends that. Nobody ends it for themselves, so one always stays. */
export async function setAdministrator(by: By, accountId: string, isOne: boolean) {
  const [account, known] = await Promise.all([
    site.system.accounts.get({ id: accountId }),
    site.system.data.administrators.get({ accountId }),
  ]);
  if (!account) throw hasChanged();
  if (isOne === (known !== null)) return;
  if (accountId === by.actor.accountId)
    throw new Refused({
      reason: "You can't take this from yourself. Ask another administrator, so that one stays.",
    });
  await save(by, (data) => {
    if (known) data.administrators.delete(known.id, { forever: true });
    else {
      const since = site.now();
      data.administrators.create({ accountId, since });
      // An organization can have invited somebody who has never signed in. Then the console still waits.
      if (!account.hasArrived)
        data.admissions.upsert({ accountId }, { at: since, by: by.actor.email });
    }
    const what = known ? "administrator.ended" : "administrator.made";
    noteIn(data, by.actor, { what, about: account.email });
  });
}

/** Everybody who can change something about a project of an organization. */
export async function listOwners(organizationId: string) {
  const members = await listMembers(organizationId);
  const owners = members.flatMap(({ role, email }) => (role === "owner" ? [email] : []));
  return owners.length ? owners : listAdministrators();
}

export async function listAdministrators() {
  const all = await site.system.data.administrators.all({ include: { account: true } });
  return all.flatMap(({ account }) => account?.email ?? []);
}

/**
 * Somebody who was invited and has never signed in can't stand in for another administrator yet.
 * `reader` is signed in, also if their first page is still writing that down.
 */
export async function countAdministrators(reader: string) {
  const all = await site.system.data.administrators.all();
  const others = all.flatMap(({ accountId }) => (accountId === reader ? [] : [accountId]));
  const invited = await site.system.data.admissions.count({
    where: { accountId: { in: others } },
  });
  return { active: all.length - invited, invited };
}

/** The addresses of everybody who owns an organization or looks after the installation. */
export async function listAllOwners() {
  const owners = { where: { role: "owner" }, include: { account: true } } as const;
  const emails = new Set(await listAdministrators());
  for await (const { account } of site.system.data.memberships.all(owners))
    if (account?.email) emails.add(account.email);
  return [...emails];
}
