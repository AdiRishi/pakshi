import { Refused } from "@repo/cloud-contract";
import { inboxOf } from "@repo/definition/values";
import { type RecordOf, refused } from "pakshi";

import { endKeysOf } from "../command/keys";
import { ignore } from "../data/refusals";
import { dropRewindsOf } from "../data/rewinds";
import { noteIn } from "../deeds/note";
import { clearStudios } from "../handlers/clear-studios";
import { closePreviews, listOpenPreviews } from "../projects/previews";
import { stopDeploymentsOf } from "../projects/wanted";
import { changesPerBatch, site } from "../site";
import { keepOwner, membershipChange } from "./ownership";
import { type By, hasChanged, save } from "./save";
import { listOpenStudios } from "./studios";

// A removal is a record that says what is still to do. `finishRemoval` goes through it: right after
// somebody pressed the button, in the workflow, and in a job until nothing is left.

export type Removal = RecordOf<typeof site.system.data.removals>;

/** The removals of whoever has or had an address of this mailbox. */
async function findRemovals(email: string) {
  const inbox = inboxOf(email);
  const removals = await site.system.data.removals.all();
  return removals.filter(({ addresses }) => addresses.some((one) => inboxOf(one.email) === inbox));
}

/** Whether a new account with this address would be the way back of somebody who was removed. */
export const isKeptOut = async (email: string) => (await findRemovals(email)).length > 0;

/** Whether what somebody began must not go on, because they were removed since. */
export async function isRemoved(accountId: string) {
  const removals = await site.system.data.removals.all();
  return removals.some(({ accounts }) => accounts.some(({ account }) => account === accountId));
}

// Reserve five writes for both administrators, the revision, the removal and its deed.
const membershipWrites = changesPerBatch - 5;

/**
 * Ends everything that somebody can do here and in every Studio, and keeps them out. It is about one
 * account, and others in the same mailbox go on. Somebody can press the button again at any time, and
 * then everything is looked at once more.
 */
export async function removePerson(by: By, person: string) {
  const known = await site.system.data.removals.get({ person });
  if (known) {
    await save(by, (data) => data.removals.update(known.id, { blockedAt: null, stoppedAt: null }));
    return startRemoval(known.id);
  }
  const account = await site.system.accounts.get({ id: person });
  if (!account) throw hasChanged();
  return remove(by, account, { accounts: [], organizations: [] });
}

/** The same for an address, also of somebody who has deleted their own account here. */
export async function removeAddress(by: By, email: string) {
  const removal = (await findRemovals(email)).find(({ addresses }) =>
    addresses.some((one) => one.email === email),
  );
  if (removal) return removePerson(by, removal.person);
  const known = await site.system.accounts.get({ email });
  if (known) return removePerson(by, known.id);
  const before = await findDeleted(email);
  // With an account, they can't come back as somebody new either.
  const account = await site.system.accounts.add({ email }, { isSomebodyElse: true });
  return remove(by, account, before);
}

/** The accounts that somebody has deleted, as far as they did something here, and their organizations. */
async function findDeleted(email: string) {
  const { items } = await site.system.data.deeds.list({
    where: { by: email },
    orderBy: { createdAt: "desc" },
    limit: 100,
  });
  const accounts: string[] = [];
  for (const id of new Set(items.flatMap(({ person }) => person ?? [])))
    // Whoever has another address by now is somebody else than the one who is removed.
    if (!(await site.system.accounts.get({ id }))) accounts.push(id);
  const theirs = items.filter(({ person }) => person !== null && accounts.includes(person));
  return {
    accounts,
    organizations: [...new Set(theirs.flatMap(({ organization }) => organization ?? []))],
  };
}

async function remove(
  by: By,
  {
    id: accountId,
    email,
    name,
  }: { readonly id: string; readonly email: string; readonly name: string | null },
  before: { readonly accounts: readonly string[]; readonly organizations: readonly string[] },
) {
  if (accountId === by.actor.accountId)
    throw new Refused({ reason: "You can't remove yourself. Ask another administrator." });
  const change = await membershipChange(accountId);
  const [administrator, memberships] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    Array.fromAsync(site.system.data.memberships.all({ where: { accountId } })),
  ]);
  const owners = memberships.filter(({ role }) => role === "owner");
  if (owners.length * 2 > membershipWrites)
    throw new Refused({
      reason:
        "This person owns too many organizations to remove at once. Hand over some of their organizations first.",
    });
  const members = memberships.filter(({ role }) => role === "member");
  const keep = await Promise.all(owners.map(keepOwner));
  const id = crypto.randomUUID();
  await save(by, (data) => {
    change(data, id);
    if (administrator) data.administrators.delete(administrator.id, { forever: true });
    for (const check of keep) check?.(data);
    for (const { id, role } of [
      ...owners,
      ...members.slice(0, membershipWrites - 2 * owners.length),
    ])
      data.memberships.delete(id, { forever: true, if: { role } });
    data.removals.create(
      {
        person: accountId,
        name,
        addresses: [{ email }],
        accounts: [accountId, ...before.accounts].map((account) => ({ account })),
        organizations: [
          ...memberships.map(({ organizationId }) => organizationId),
          ...before.organizations,
        ].map((organization) => ({
          organization,
        })),
        isEverywhere: administrator !== null,
        by: by.actor.email,
        at: site.now(),
      },
      { id },
    );
    noteIn(data, by.actor, { what: "person.removed", about: email });
  });
  await startRemoval(id);
}

async function startRemoval(id: string) {
  await tryFinishRemoval(id);
  await clearStudios.start({}, { id: crypto.randomUUID() });
}

async function tryFinishRemoval(id: string) {
  try {
    await finishRemoval(id);
  } catch (error) {
    console.error("A removal couldn't finish. The next cleanup will retry it.", error);
  }
}

/** Those whose previews end, or `null` for all. */
export const organizationsOf = ({ organizations, isEverywhere }: Removal) =>
  isEverywhere ? null : (organizations ?? []).map(({ organization }) => organization);

/** Does all that a removal still has to do on this site. It is safe to repeat. */
async function finishRemoval(id: string) {
  const removal = await site.system.data.removals.get({ id });
  if (!removal) return;
  const { accounts } = removal.blockedAt ? removal : await closeAccounts(removal);
  if (removal.stoppedAt) return;
  const organizations = organizationsOf(removal);
  const theirs = accounts.map(({ account }) => account);
  const isStopped = (await stopDeploymentsOf(theirs)) && (await dropRewindsOf(theirs));
  await closePreviews(organizations, removal.at);
  if (isStopped && !(await listOpenPreviews(organizations, removal.at)).length)
    await site.system.data.removals.update(id, { stoppedAt: site.now() });
}

/** The same for all of them. One that fails doesn't hold up the others. */
export async function finishRemovals() {
  const open = { or: [{ blockedAt: null }, { stoppedAt: null }] };
  for (const { id } of await site.system.data.removals.all({ where: open }))
    await tryFinishRemoval(id);
}

/** Blocks an account, or gives `null` if somebody has erased it. */
export async function block(person: string) {
  try {
    return await site.system.accounts.block(person);
  } catch (error) {
    if (refused(error, "not_found")) return null;
    throw error;
  }
}

/** Blocks them, and ends what their accounts leave behind. */
async function closeAccounts(removal: Removal) {
  const blocked = await block(removal.person);
  for (const { account } of removal.accounts) await endAll(account);
  const known = removal.addresses.map(({ email }) => email);
  const addresses = [...new Set([...(blocked?.addresses ?? []), ...known])];
  try {
    return await site.system.data.removals.update(removal.id, {
      addresses: addresses.map((email) => ({ email })),
      blockedAt: site.now(),
    });
  } catch (error) {
    // An administrator has let them in again in this moment.
    if (blocked && refused(error, "not_found")) await site.system.accounts.unblock(removal.person);
    throw error;
  }
}

async function endAll(accountId: string) {
  const theirs = { where: { accountId } };
  const forGood = { forever: true };
  const { administrators, memberships, invitations, admissions, logins, loginRequests } =
    site.system.data;
  for (const one of await administrators.all(theirs)) await administrators.delete(one.id, forGood);
  for await (const { id } of memberships.all(theirs))
    await memberships.delete(id, { forever: true, if: { role: "member" } });
  for await (const { id } of invitations.all(theirs)) await invitations.delete(id, forGood);
  for (const { id } of await admissions.all(theirs)) await admissions.delete(id, forGood);
  for await (const { id } of logins.all(theirs)) await logins.delete(id, forGood);
  for await (const { id } of loginRequests.all(theirs)) await loginRequests.delete(id, forGood);
  await endKeysOf(accountId);
}

/**
 * The removal that ends if somebody with this address is invited: that of whoever has it now. Somebody
 * else can have got an address that a removed person had before.
 */
export async function findOwnRemoval(email: string) {
  const removals = await findRemovals(email);
  return removals.find(({ addresses }) => addresses[0]?.email === email) ?? null;
}

/** Lets somebody in again. The record goes last, so that somebody can press the button again until then. */
export async function endRemoval({ id, person }: Removal) {
  await site.system.accounts.unblock(person).catch(ignore("not_found"));
  await site.system.data.removals.delete(id, { forever: true });
}

/**
 * From now on, an address that a removed person had before is somebody else's, and no removal takes it
 * off a staff any more. So that waits until each Studio has let the old account go.
 */
export async function giveAway(email: string) {
  const theirs = (await findRemovals(email)).filter(({ addresses }) =>
    addresses.some((one) => one.email === email),
  );
  if (!theirs.length) return false;
  const studiosFor = await listOpenStudios();
  const open = theirs.flatMap(({ blockedAt }) => studiosFor(blockedAt));
  if (open.length)
    throw new Refused({
      reason: `${email} belonged to somebody who was removed, and can still be on the staff of ${[...new Set(open.map(({ name }) => name))].join(", ")}. Their page says when nothing is open any more. Invite this address again then.`,
    });
  for (const { id, addresses } of theirs)
    await site.system.data.removals.update(id, {
      addresses: addresses.filter((one) => one.email !== email),
    });
  return true;
}

/**
 * Removes somebody who comes back as a new person, because their account was erased since. `false` for
 * everybody else, also for somebody who was in the same mailbox before.
 */
export async function keepOut({ id, email }: { readonly id: string; readonly email: string }) {
  for (const removal of await findRemovals(email)) {
    if (await block(removal.person)) continue;
    await site.system.data.removals.update(removal.id, {
      person: id,
      accounts: [...removal.accounts, { account: id }],
      blockedAt: null,
    });
    await tryFinishRemoval(removal.id);
    return true;
  }
  return false;
}
