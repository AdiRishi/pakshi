import { type Actor, Refused, type Right, type TeamRole } from "@repo/cloud-contract";
import { type BatchOf, type RecordOf, refused } from "pakshi";

import { endKeysOf } from "../command/keys";
import { noteIn } from "../deeds/note";
import { clearStudios } from "../handlers/clear-studios";
import { organization } from "../organization";
import { limitTo } from "../platform";
import { closePreviews, endOldPreviews } from "../projects/previews";
import { stopDeploymentsOf } from "../projects/wanted";
import { site } from "../site";
import { emailInvitation } from "./emails";
import { onlyWith } from "./people";

/** Whoever does something here. The callers have checked that they may. */
export interface By {
  readonly actor: Actor;
  readonly right: Right;
}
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
}

type Listed = RecordOf<typeof site.system.data.memberships> & {
  readonly account: {
    readonly id: string;
    readonly email: string | null;
    readonly name: string | null;
  } | null;
};
const describe = ({ id, role, account }: Listed): readonly Member[] =>
  account?.email
    ? [{ id, role, accountId: account.id, email: account.email, name: account.name }]
    : [];

export async function listMembers(teamId: string) {
  const members = await site.system.data.memberships.all({
    where: { teamId },
    include: { account: true },
    orderBy: { createdAt: "asc" },
  });
  return members.flatMap(describe);
}

const hasChanged = () =>
  new Refused({ reason: "Somebody else changed this a moment ago. Load the page again." });

/** Saves something as long as whoever asks still may. What the database refuses becomes what they read. */
async function save(by: By | null, write: (data: BatchOf<typeof site.system>) => void) {
  try {
    await site.system.batch((data) => {
      if (by) onlyWith(data, by.right);
      write(data);
    });
  } catch (error) {
    if (refused(error, "duplicate"))
      throw new Refused({ reason: "This person has a role there already. You can change it." });
    if (refused(error, "condition", "not_found")) throw hasChanged();
    throw error;
  }
}

/** Whether everybody at this address may sign in anyway, so that a lead can add them. */
const isOurs = (email: string) =>
  organization.domains.some((domain) => email.endsWith(`@${domain}`));

/** The removal of whoever had this address, if they were removed. */
async function findRemoval(email: string) {
  for await (const removal of site.system.data.removals.all())
    if (removal.addresses.some((one) => one.email === email)) return removal;
  return null;
}

/** The team's name, unless there is only one. Then nobody has heard of teams. */
async function nameOfTeam(id: string) {
  const { items } = await site.system.data.teams.list({ limit: 2 });
  const team = items.length > 1 ? await site.system.data.teams.get({ id }) : null;
  return team?.name ?? null;
}

interface Invitation {
  readonly email: string;
  readonly isAdministrator: boolean;
  readonly team: { readonly id: string; readonly role: TeamRole } | null;
}

/** Lets anybody in, also from outside, and also somebody who was removed. Only for an administrator. */
export async function invitePerson(by: By | null, { email, isAdministrator, team }: Invitation) {
  await limitTo(60, "invitation", "everybody");
  const removal = await findRemoval(email);
  if (removal) {
    await site.system.accounts.unblock(removal.person);
    await site.system.data.removals.delete(removal.id, { forever: true });
  }
  const { id: accountId } = await site.system.accounts.add({ email });
  await site.system.accounts.update(accountId, { hasArrived: true });
  const known = await site.system.data.administrators.get({ accountId });
  await save(by, (data) => {
    if (isAdministrator && !known) data.administrators.create({ accountId, since: site.now() });
    if (team) data.memberships.upsert({ accountId, teamId: team.id }, { role: team.role });
    if (by) {
      noteIn(data, by.actor, { what: "person.invited", about: email });
      if (isAdministrator) noteIn(data, by.actor, { what: "administrator.made", about: email });
    }
  });
  await emailInvitation({
    email,
    role: isAdministrator ? "administrator" : (team?.role ?? "developer"),
    team: team && !isAdministrator ? await nameOfTeam(team.id) : null,
    by: by?.actor.email ?? null,
  });
}

/** Puts somebody of the organization into a team. A lead can't let anybody in from outside. */
export async function addToTeam(by: By, team: Team, email: string, role: TeamRole) {
  await limitTo(30, "invitation", team.id);
  if (await findRemoval(email))
    throw new Refused({
      reason: `An administrator removed ${email} from ${organization.name}. Ask one of them.`,
    });
  const known = await site.system.accounts.get({ email });
  if (!known && !isOurs(email))
    throw new Refused({
      reason: `${email} isn't an address of ${organization.name}. Only an administrator can invite somebody from outside.`,
    });
  const { id: accountId } = known ?? (await site.system.accounts.add({ email }));
  await site.system.accounts.update(accountId, { hasArrived: true });
  await save(by, (data) => {
    data.memberships.create({ accountId, teamId: team.id, role });
    noteIn(data, by.actor, { what: "person.invited", about: email });
  });
  await emailInvitation({
    email,
    role,
    team: await nameOfTeam(team.id),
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
    noteIn(data, by.actor, { what: "person.role", about: `${account?.email ?? ""}: ${role}` });
  });
  if (role !== "lead") await endKeysOf(accountId);
}

/** Takes somebody out of one team. They stay in the organization, and in their other teams. */
export async function leaveTeam(by: By, team: Team, id: string) {
  const { accountId, account } = await findMember(team.id, id);
  await save(by, (data) => {
    data.memberships.delete(id, { forever: true });
    noteIn(data, by.actor, { what: "person.left_team", about: account?.email ?? "" });
  });
  await endKeysOf(accountId);
  await closePreviews([team.id]);
  await endOldPreviews();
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
  if (known) await endKeysOf(accountId);
}

/** Below what one batch takes. Whoever is in more teams loses the others right after it. */
const mostInBatch = 90;

/**
 * Ends everything that somebody can do here, and keeps them out. A workflow then takes them off the
 * staff of every project. If this stops halfway, the job goes on with it.
 */
export async function removePerson(by: By, accountId: string) {
  if (accountId === by.actor.accountId)
    throw new Refused({ reason: "You can't remove yourself. Ask another administrator." });
  const account = await site.system.accounts.get({ id: accountId });
  if (!account) throw hasChanged();
  const [administrator, { items: memberships }] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    site.system.data.memberships.list({ where: { accountId }, limit: mostInBatch }),
  ]);
  await save(by, (data) => {
    if (administrator) data.administrators.delete(administrator.id, { forever: true });
    for (const { id } of memberships) data.memberships.delete(id, { forever: true });
    data.removals.create({
      person: accountId,
      name: account.name,
      addresses: [{ email: account.email }],
      by: by.actor.email,
      at: site.now(),
    });
    noteIn(data, by.actor, { what: "person.removed", about: account.email });
  });
  await keepOut(accountId);
  await stopDeploymentsOf(accountId);
  // The code of a preview can be theirs, and it reads live data for whoever has its link.
  await closePreviews(administrator ? null : memberships.map(({ teamId }) => teamId));
  await clearStudios.start({}, { id: crypto.randomUUID() });
}

/** Blocks the account of somebody who was removed, and ends what they left. It is safe to repeat. */
export async function keepOut(accountId: string) {
  const { addresses } = await site.system.accounts.block(accountId);
  const removal = await site.system.data.removals.get({ person: accountId });
  if (removal)
    await site.system.data.removals.update(removal.id, {
      addresses: addresses.map((email) => ({ email })),
    });
  const theirs = { where: { accountId } };
  const forGood = { forever: true };
  for await (const { id } of site.system.data.memberships.all(theirs))
    await site.system.data.memberships.delete(id, forGood);
  for await (const { id } of site.system.data.logins.all(theirs))
    await site.system.data.logins.delete(id, forGood);
  for await (const { id } of site.system.data.loginRequests.all(theirs))
    await site.system.data.loginRequests.delete(id, forGood);
  await endKeysOf(accountId);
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
