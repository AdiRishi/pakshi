import { Refused, type TeamRole } from "@repo/cloud-contract";
import { installationSettings } from "@repo/cloud-contract/installation-settings";
import type { RecordOf } from "pakshi";

import { endKeysOf } from "../command/keys";
import { noteIn } from "../deeds/note";
import { limitTo } from "../platform";
import { closePreviews } from "../projects/previews";
import { site } from "../site";
import { emailInvitation } from "./emails";
import { invitation, isExpected } from "./invitations";
import { AdministratorNeeded, holds, NoTeam } from "./people";
import { block, endRemoval, findOwnRemoval, giveAway, isKeptOut, type Removal } from "./removal";
import { hasTeamRole } from "./roles";
import { type By, hasChanged, save } from "./save";

interface Team {
  readonly id: string;
  readonly name: string;
}

export interface Member {
  readonly id: string;
  readonly accountId: string;
  readonly email: string;
  readonly name: string | null;
  readonly role: TeamRole;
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
const describe = ({ id, role, account }: Listed & { role: TeamRole }): readonly Member[] =>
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

export async function listMembers(teamId: string) {
  const members = await site.system.data.memberships.all({
    where: { teamId },
    include: { account: true },
    orderBy: { createdAt: "asc" },
  });
  return members.filter(hasTeamRole).flatMap(describe);
}

/** Whether everybody at this address may sign in anyway, so that a lead can add them. */
const hasAllowedDomain = (email: string) =>
  installationSettings.domains.some((domain) => email.endsWith(`@${domain}`));

/** The team's name, unless there is only one. Then nobody has heard of teams. */
async function nameInEmail({ name }: Team) {
  return (await site.system.data.teams.count()) > 1 ? name : null;
}

interface Invitation {
  readonly email: string;
  readonly isAdministrator: boolean;
  readonly team: { readonly id: string; readonly role: TeamRole } | null;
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
export async function invitePerson(by: By | null, { email, isAdministrator, team }: Invitation) {
  await limitTo(60, "invitation", "everybody");
  if (by && !(await holds(by.right))) throw new AdministratorNeeded();
  const found = team && (await site.system.data.teams.get({ id: team.id }));
  if (team && !found) throw new NoTeam();
  const removal = await findOwnRemoval(email);
  if (!removal) await giveAway(email);
  const { id: accountId, isNew } = await openAccountFor(by, email, removal);
  const [known, membership] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    team && site.system.data.memberships.get({ accountId, teamId: team.id }),
  ]);
  const before = membership?.role;
  if (by && !isNew && !team && !isAdministrator)
    throw new Refused({
      reason: `${email} can sign in already. Add them to a team on their page.`,
    });
  await save(by, (data) => {
    if (isAdministrator && !known) data.administrators.upsert({ accountId }, { since: site.now() });
    if (team) data.memberships.upsert({ accountId, teamId: team.id }, { role: team.role });
    if (!by) return;
    const place = found && team ? { team: found, role: team.role } : {};
    if (team && before !== undefined && before !== team.role)
      noteIn(data, by.actor, { what: "person.role", about: email, ...place });
    else if (isNew) noteIn(data, by.actor, { what: "person.invited", about: email, ...place });
    else if (team && before === undefined)
      noteIn(data, by.actor, { what: "person.added", about: email, ...place });
    if (isAdministrator && !known)
      noteIn(data, by.actor, { what: "administrator.made", about: email });
  });
  if (removal) await endRemoval(removal);
  if (isNew) await site.system.accounts.update(accountId, invitation(by?.actor.email ?? null));
  if (before === "lead" && team?.role !== "lead") await endKeysOf(accountId);
  await emailInvitation({
    email,
    role: isAdministrator ? "administrator" : (team?.role ?? null),
    team: found && !isAdministrator ? await nameInEmail(found) : null,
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
    site.system.data.memberships.all({ where: { accountId }, include: { team: true } }),
  ]);
  const memberships = saved.filter(hasTeamRole);
  const [first] = memberships;
  const isLead = memberships.some(({ role }) => role === "lead");
  await save(by, (data) => {
    noteIn(data, by.actor, {
      what: "person.invited",
      about: email,
      ...(memberships.length === 1 && first?.team && { team: first.team, role: first.role }),
    });
  });
  await site.system.accounts.update(accountId, invitation(by.actor.email));
  await emailInvitation({
    email,
    role: administrator ? "administrator" : isLead ? "lead" : first ? "developer" : null,
    team:
      !administrator && memberships.length === 1 && first?.team
        ? await nameInEmail(first.team)
        : null,
    by: by.actor.email,
  });
}

/** Puts somebody into a team. Only an administrator can let anybody in from outside. */
export async function addToTeam(by: By, team: Team, email: string, role: TeamRole) {
  await limitTo(30, "invitation", team.id);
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
  await save(
    by,
    (data) => {
      data.memberships.create({ accountId, teamId: team.id, role });
      const what = isNew ? "person.invited" : "person.added";
      noteIn(data, by.actor, { what, about: email, team, role });
    },
    () => new Refused({ reason: "This person has a role there already. You can change it." }),
  );
  if (isNew) await site.system.accounts.update(accountId, invitation(by.actor.email));
  await emailInvitation({
    email,
    role,
    team: await nameInEmail(team),
    by: by.actor.email,
  });
}

async function findMember(teamId: string, id: string) {
  const member = await site.system.data.memberships.get({ id }, { include: { account: true } });
  if (member?.teamId !== teamId) throw hasChanged();
  return member;
}

export async function changeRole(by: By, team: Team, id: string, role: TeamRole) {
  const { accountId, account, role: before } = await findMember(team.id, id);
  if (role === before) return;
  await save(by, (data) => {
    data.memberships.update(id, { role }, { if: { role: before } });
    noteIn(data, by.actor, { what: "person.role", about: account?.email ?? "", team, role });
  });
  if (role !== "lead") await endKeysOf(accountId);
}

/** Takes somebody out of one team. They keep their console account and other teams. */
export async function leaveTeam(by: By, team: Team, id: string) {
  const { accountId, account } = await findMember(team.id, id);
  await save(by, (data) => {
    data.memberships.delete(id, { forever: true });
    noteIn(data, by.actor, { what: "person.left_team", about: account?.email ?? "", team });
  });
  await endKeysOf(accountId);
  await closePreviews([team.id]);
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

/** Everybody who can change something about a project of a team. */
export async function listLeads(teamId: string) {
  const members = await listMembers(teamId);
  const leads = members.flatMap(({ role, email }) => (role === "lead" ? [email] : []));
  return leads.length ? leads : listAdministrators();
}

async function listAdministrators() {
  const all = await site.system.data.administrators.all({ include: { account: true } });
  return all.flatMap(({ account }) => account?.email ?? []);
}

/** The addresses of everybody who leads a team or looks after the installation. */
export async function listAllLeads() {
  const leads = { where: { role: "lead" }, include: { account: true } } as const;
  const emails = new Set(await listAdministrators());
  for await (const { account } of site.system.data.memberships.all(leads))
    if (account?.email) emails.add(account.email);
  return [...emails];
}
