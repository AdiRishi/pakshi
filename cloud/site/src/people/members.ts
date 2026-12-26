import { Refused, type TeamRole } from "@repo/cloud-contract";
import { organization } from "@repo/cloud-contract/organization";
import type { RecordOf } from "pakshi";

import { endKeysOf } from "../command/keys";
import { noteIn } from "../deeds/note";
import { limitTo } from "../platform";
import { closePreviews } from "../projects/previews";
import { site } from "../site";
import { emailInvitation } from "./emails";
import { AdministratorNeeded, holds, NoTeam } from "./people";
import { block, endRemoval, findOwnRemoval, giveAway, isKeptOut, type Removal } from "./removal";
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

/** Whether everybody at this address may sign in anyway, so that a lead can add them. */
const isOurs = (email: string) =>
  organization.domains.some((domain) => email.endsWith(`@${domain}`));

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

/**
 * The account that an invitation is for. Whoever was removed gets theirs back, and can't sign in before
 * the invitation is saved. Somebody can have erased it since.
 */
async function openAccountFor(email: string, removal: Removal | null) {
  if (removal && (await block(removal.person))) return removal.person;
  const somebodyElse = { isSomebodyElse: true };
  return (await site.system.accounts.add({ email, hasArrived: true }, somebodyElse)).id;
}

/** Lets anybody in, also from outside, and also somebody who was removed. Only for an administrator. */
export async function invitePerson(by: By | null, { email, isAdministrator, team }: Invitation) {
  await limitTo(60, "invitation", "everybody");
  if (by && !(await holds(by.right))) throw new AdministratorNeeded();
  if (team && !(await site.system.data.teams.get({ id: team.id }))) throw new NoTeam();
  const removal = await findOwnRemoval(email);
  if (!removal) await giveAway(email);
  const accountId = await openAccountFor(email, removal);
  const [known, membership] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    team && site.system.data.memberships.get({ accountId, teamId: team.id }),
  ]);
  const before = membership?.role;
  await save(by, (data) => {
    if (isAdministrator && !known) data.administrators.create({ accountId, since: site.now() });
    if (team) data.memberships.upsert({ accountId, teamId: team.id }, { role: team.role });
    if (!by) return;
    if (before === undefined) noteIn(data, by.actor, { what: "person.invited", about: email });
    else if (before !== team?.role)
      noteIn(data, by.actor, { what: "person.role", about: `${email}: ${team?.role ?? ""}` });
    if (isAdministrator && !known)
      noteIn(data, by.actor, { what: "administrator.made", about: email });
  });
  if (removal) await endRemoval(removal);
  await site.system.accounts.update(accountId, { hasArrived: true });
  if (before === "lead" && team?.role !== "lead") await endKeysOf(accountId);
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
  const known = await site.system.accounts.get({ email });
  if (!known && (await isKeptOut(email)))
    throw new Refused({
      reason: `An administrator removed ${email} from ${organization.name}. Ask one of them.`,
    });
  if (!known && !isOurs(email))
    throw new Refused({
      reason: `${email} isn't an address of ${organization.name}. Only an administrator can invite somebody from outside.`,
    });
  const { id: accountId } = known ?? (await site.system.accounts.add({ email }));
  await site.system.accounts.update(accountId, { hasArrived: true });
  await save(
    by,
    (data) => {
      data.memberships.create({ accountId, teamId: team.id, role });
      noteIn(data, by.actor, { what: "person.invited", about: email });
    },
    () => new Refused({ reason: "This person has a role there already. You can change it." }),
  );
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
