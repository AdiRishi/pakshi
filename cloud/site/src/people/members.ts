import { Refused, type OrganizationRole } from "@repo/cloud-contract";
import { installationSettings } from "@repo/cloud-contract/installation-settings";
import type { RecordOf } from "pakshi";

import { endKeysOf } from "../command/keys";
import { noteIn } from "../deeds/note";
import { limitTo } from "../platform";
import { closePreviews } from "../projects/previews";
import { site } from "../site";
import { emailInvitation } from "./emails";
import { invitation, isExpected } from "./invitations";
import { keepOwner, membershipChange } from "./ownership";
import { AdministratorNeeded, holds, NoOrganization } from "./people";
import { block, endRemoval, findOwnRemoval, giveAway, isKeptOut, type Removal } from "./removal";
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
  /** They haven't opened this website since somebody let them in. */
  readonly isInvited: boolean;
}

type Listed = RecordOf<typeof site.system.data.memberships> & {
  readonly account: {
    readonly id: string;
    readonly email: string | null;
    readonly name: string | null;
    readonly invitedAt: Date | null;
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
          isInvited: account.invitedAt !== null,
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

/** Whether everybody at this address may sign in anyway, so that an owner can add them. */
const hasAllowedDomain = (email: string) =>
  installationSettings.domains.some((domain) => email.endsWith(`@${domain}`));

/** Include the organization name when the installation has more than one. */
async function nameInEmail({ name }: Organization) {
  return (await site.system.data.organizations.count()) > 1 ? name : null;
}

interface Invitation {
  readonly email: string;
  readonly isAdministrator: boolean;
  readonly organization: { readonly id: string; readonly role: OrganizationRole } | null;
}

/**
 * The account that an invitation is for. Whoever was removed gets theirs back, and can't sign in before
 * the invitation is saved. Somebody can have erased it since.
 */
async function openAccountFor(by: By | null, email: string, removal: Removal | null) {
  if (removal && (await block(removal.person))) return { id: removal.person, isNew: true };
  const known = await site.system.accounts.get({ email });
  if (known) return { id: known.id, isNew: isExpected(known) };
  const person = { email, ...invitation(by?.actor.email ?? null) };
  return {
    id: (await site.system.accounts.add(person, { isSomebodyElse: true })).id,
    isNew: true,
  };
}

/** Lets anybody in, also from outside, and also somebody who was removed. Only for an administrator. */
export async function invitePerson(
  by: By | null,
  { email, isAdministrator, organization }: Invitation,
) {
  await limitTo(60, "invitation", "everybody");
  if (by && !(await holds(by.right))) throw new AdministratorNeeded();
  const found = organization && (await site.system.data.organizations.get({ id: organization.id }));
  if (organization && !found) throw new NoOrganization();
  const removal = await findOwnRemoval(email);
  if (!removal) await giveAway(email);
  const { id: accountId, isNew } = await openAccountFor(by, email, removal);
  const [known, membership] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    organization &&
      site.system.data.memberships.get({ accountId, organizationId: organization.id }),
  ]);
  const before = membership?.role;
  if (by && !isNew && !organization && !isAdministrator)
    throw new Refused({
      reason: `${email} can sign in already. Add them to an organization on their page.`,
    });
  const keep =
    membership && organization?.role !== membership.role ? await keepOwner(membership) : null;
  const change = organization ? await membershipChange(accountId, removal?.id) : null;
  await save(by, (data) => {
    if (isAdministrator && !known) data.administrators.upsert({ accountId }, { since: site.now() });
    if (organization) {
      keep?.(data);
      change?.(data);
      if (membership)
        data.memberships.update(
          membership.id,
          { role: organization.role },
          { if: { role: membership.role } },
        );
      else
        data.memberships.create({
          accountId,
          organizationId: organization.id,
          role: organization.role,
        });
    }
    if (!by) return;
    const place = found && organization ? { organization: found, role: organization.role } : {};
    if (organization && before !== undefined && before !== organization.role)
      noteIn(data, by.actor, { what: "person.role", about: email, ...place });
    else if (isNew) noteIn(data, by.actor, { what: "person.invited", about: email, ...place });
    else if (organization && before === undefined)
      noteIn(data, by.actor, { what: "person.added", about: email, ...place });
    if (isAdministrator && !known)
      noteIn(data, by.actor, { what: "administrator.made", about: email });
  });
  if (removal) await endRemoval(removal);
  if (isNew) await site.system.accounts.update(accountId, invitation(by?.actor.email ?? null));
  if (before === "owner" && organization?.role !== "owner") await endKeysOf(accountId);
  await emailInvitation({
    email,
    role: isAdministrator ? "administrator" : (organization?.role ?? null),
    organization: found && !isAdministrator ? await nameInEmail(found) : null,
    by: by?.actor.email ?? null,
  });
}

/** Sends the email once more to somebody who hasn't come yet, with what they may do by now. */
export async function inviteAgain(by: By, accountId: string) {
  const account = await site.system.accounts.get({ id: accountId });
  if (!account?.invitedAt)
    throw new Refused({ reason: "They have signed in already. Load the page again." });
  const { email } = account;
  await limitTo(5, "invitation", accountId);
  const [administrator, saved] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    site.system.data.memberships.all({ where: { accountId }, include: { organization: true } }),
  ]);
  const memberships = saved.filter(hasOrganizationRole);
  const [first] = memberships;
  const canManage = memberships.some(({ role }) => role === "owner");
  await save(by, (data) => {
    noteIn(data, by.actor, {
      what: "person.invited",
      about: email,
      ...(memberships.length === 1 &&
        first?.organization && { organization: first.organization, role: first.role }),
    });
  });
  await site.system.accounts.update(accountId, invitation(by.actor.email));
  await emailInvitation({
    email,
    role: administrator ? "administrator" : canManage ? "owner" : first ? "member" : null,
    organization:
      !administrator && memberships.length === 1 && first?.organization
        ? await nameInEmail(first.organization)
        : null,
    by: by.actor.email,
  });
}

/** Puts somebody into an organization. Only an administrator can let anybody in from outside. */
export async function addToOrganization(
  by: By,
  organization: Organization,
  email: string,
  role: OrganizationRole,
) {
  await limitTo(30, "invitation", organization.id);
  const known = await site.system.accounts.get({ email });
  if (!known && (await isKeptOut(email)))
    throw new Refused({
      reason: `An administrator removed ${email} from ${installationSettings.name}. Ask one of them.`,
    });
  if (!known && !hasAllowedDomain(email) && by.right.from !== "administrators")
    throw new Refused({
      reason: `${email} is outside the sign-in domains for ${installationSettings.name}. Only an administrator can invite somebody from outside.`,
    });
  const isNew = !known || isExpected(known);
  const { id: accountId } = known ?? (await site.system.accounts.add({ email }));
  const change = await membershipChange(accountId);
  await save(
    by,
    (data) => {
      change(data);
      data.memberships.create({ accountId, organizationId: organization.id, role });
      const what = isNew ? "person.invited" : "person.added";
      noteIn(data, by.actor, { what, about: email, organization, role });
    },
    () => new Refused({ reason: "This person has a role there already. You can change it." }),
  );
  if (isNew) await site.system.accounts.update(accountId, invitation(by.actor.email));
  await emailInvitation({
    email,
    role,
    organization: await nameInEmail(organization),
    by: by.actor.email,
  });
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
    data.memberships.update(id, { role }, { if: { role: before } });
    noteIn(data, by.actor, {
      what: "person.role",
      about: account?.email ?? "",
      organization,
      role,
    });
  });
  if (role !== "owner") await endKeysOf(accountId);
}

/** Takes somebody out of one organization. They keep their console account and other organizations. */
export async function leaveOrganization(by: By, organization: Organization, id: string) {
  const member = await findMember(organization.id, id);
  const { accountId, account, role } = member;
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
  await endKeysOf(accountId);
  await closePreviews([organization.id]);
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
    else data.administrators.create({ accountId, since: site.now() });
    const what = known ? "administrator.ended" : "administrator.made";
    noteIn(data, by.actor, { what, about: account.email });
  });
  if (!known) return;
  await endKeysOf(accountId);
  await closePreviews(null);
}

/** Everybody who can change something about a project of an organization. */
export async function listOwners(organizationId: string) {
  const members = await listMembers(organizationId);
  const owners = members.flatMap(({ role, email }) => (role === "owner" ? [email] : []));
  return owners.length ? owners : listAdministrators();
}

async function listAdministrators() {
  const all = await site.system.data.administrators.all({ include: { account: true } });
  return all.flatMap(({ account }) => account?.email ?? []);
}

/** The addresses of everybody who owns an organization or looks after the installation. */
export async function listAllOwners() {
  const owners = { where: { role: "owner" }, include: { account: true } } as const;
  const emails = new Set(await listAdministrators());
  for await (const { account } of site.system.data.memberships.all(owners))
    if (account?.email) emails.add(account.email);
  return [...emails];
}
