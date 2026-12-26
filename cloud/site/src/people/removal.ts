import { Refused } from "@repo/cloud-contract";
import { inboxOf } from "@repo/definition/values";
import { type RecordOf, refused } from "pakshi";

import { endKeysOf } from "../command/keys";
import { noteIn } from "../deeds/note";
import { clearStudios } from "../handlers/clear-studios";
import { closePreviews, listOpenPreviews } from "../projects/previews";
import { stopDeploymentsOf } from "../projects/wanted";
import { site } from "../site";
import { type By, hasChanged, save } from "./save";

// A removal is a record that says what is still to do. `finishRemoval` goes through it: right after
// somebody pressed the button, in the workflow, and in a job until nothing is left.

export type Removal = RecordOf<typeof site.system.data.removals>;

/** The removal of whoever reads this mailbox, if they were removed. */
export async function findRemoval(email: string) {
  const inbox = inboxOf(email);
  for await (const removal of site.system.data.removals.all())
    if (removal.addresses.some((one) => inboxOf(one.email) === inbox)) return removal;
  return null;
}

/** Below what one batch takes. Whoever is in more teams loses the others right after it. */
const mostInBatch = 90;

/**
 * Ends everything that somebody can do here and in every Studio, and keeps them out. Somebody can press
 * the button again at any time, and then everything is looked at once more.
 */
export async function removePerson(by: By, person: string) {
  const known = await site.system.data.removals.get({ person });
  if (known) {
    await save(by, (data) => data.removals.update(known.id, { blockedAt: null, stoppedAt: null }));
    return goOn(known.id);
  }
  const account = await site.system.accounts.get({ id: person });
  if (!account) throw hasChanged();
  return remove(by, account, { isLeft: false });
}

/** The same for an address, also of somebody who has deleted their own account here. */
export async function removeAddress(by: By, email: string) {
  const removal = await findRemoval(email);
  if (removal) return removePerson(by, removal.person);
  const known = await site.system.accounts.get({ email });
  refuseOneself(by, email);
  // With an account, they can't come back as somebody new either.
  return remove(by, known ?? (await site.system.accounts.add({ email })), { isLeft: !known });
}

/** Whoever reads the same mailbox would lose their own account with it. */
function refuseOneself({ actor }: By, email: string) {
  if (inboxOf(email) === inboxOf(actor.email))
    throw new Refused({ reason: "You can't remove yourself. Ask another administrator." });
}

async function remove(
  by: By,
  {
    id: accountId,
    email,
    name,
  }: { readonly id: string; readonly email: string; readonly name: string | null },
  { isLeft }: { readonly isLeft: boolean },
) {
  refuseOneself(by, email);
  const [administrator, { items: memberships }, deeds] = await Promise.all([
    site.system.data.administrators.get({ accountId }),
    site.system.data.memberships.list({ where: { accountId }, limit: mostInBatch }),
    // Whoever deleted their account had another ID until then.
    isLeft
      ? site.system.data.deeds.list({
          where: { by: email },
          orderBy: { createdAt: "desc" },
          limit: 100,
        })
      : { items: [] },
  ]);
  const earlier = deeds.items.flatMap(({ person }) => person ?? []);
  const id = crypto.randomUUID();
  await save(by, (data) => {
    if (administrator) data.administrators.delete(administrator.id, { forever: true });
    for (const { id } of memberships) data.memberships.delete(id, { forever: true });
    data.removals.create(
      {
        person: accountId,
        name,
        addresses: [{ email }],
        accounts: [...new Set([accountId, ...earlier])].map((account) => ({ account })),
        teams: administrator || isLeft ? null : memberships.map(({ teamId }) => ({ team: teamId })),
        by: by.actor.email,
        at: site.now(),
      },
      { id },
    );
    noteIn(data, by.actor, { what: "person.removed", about: email });
  });
  await goOn(id);
}

/** What takes seconds is done when the page answers. The workflow does the rest, and all that failed. */
async function goOn(id: string) {
  try {
    await finishRemoval(id);
  } catch (error) {
    console.error("A removal goes on in a moment.", error);
  }
  await clearStudios.start({}, { id: crypto.randomUUID() });
}

/** Does all that a removal still has to do on this site. It is safe to repeat. */
async function finishRemoval(id: string) {
  const removal = await site.system.data.removals.get({ id });
  if (!removal) return;
  const { accounts } = removal.blockedAt ? removal : await closeAccounts(removal);
  if (removal.stoppedAt) return;
  const teams = removal.teams?.map(({ team }) => team) ?? null;
  const isStopped = await stopDeploymentsOf(accounts.map(({ account }) => account));
  // The code of a preview can be theirs, and it reads live data for whoever has its link.
  await closePreviews(teams, removal.at);
  if (isStopped && !(await listOpenPreviews(teams, removal.at)).length)
    await site.system.data.removals.update(id, { stoppedAt: site.now() });
}

/** The same for all of them. One that fails doesn't hold up the others. */
export async function finishRemovals() {
  const open = { or: [{ blockedAt: null }, { stoppedAt: null }] };
  for (const { id } of await site.system.data.removals.all({ where: open }))
    try {
      await finishRemoval(id);
    } catch (error) {
      console.error("A removal couldn't go on.", error);
    }
}

/** Blocks somebody with every account of their mailbox, or gives `null` if somebody has erased theirs. */
export async function blockAll(person: string) {
  try {
    return await site.system.accounts.block(person);
  } catch (error) {
    if (refused(error, "not_found")) return null;
    throw error;
  }
}

/** Blocks them, and ends what their accounts leave behind. */
async function closeAccounts(removal: Removal) {
  const blocked = await blockAll(removal.person);
  const accounts = unite(
    removal.accounts.map(({ account }) => account),
    blocked?.accounts,
  );
  const addresses = unite(
    removal.addresses.map(({ email }) => email),
    blocked?.addresses,
  );
  for (const accountId of accounts) await endAll(accountId);
  const closed = {
    accounts: accounts.map((account) => ({ account })),
    addresses: addresses.map((email) => ({ email })),
    blockedAt: site.now(),
  };
  try {
    return await site.system.data.removals.update(removal.id, closed);
  } catch (error) {
    // An administrator has let them in again in this moment.
    if (blocked && refused(error, "not_found")) await site.system.accounts.unblock(removal.person);
    throw error;
  }
}

const unite = (known: readonly string[], more: readonly string[] = []) => [
  ...new Set([...known, ...more]),
];

async function endAll(accountId: string) {
  const theirs = { where: { accountId } };
  const forGood = { forever: true };
  const { administrators, memberships, logins, loginRequests } = site.system.data;
  for (const one of await administrators.all(theirs)) await administrators.delete(one.id, forGood);
  for await (const { id } of memberships.all(theirs)) await memberships.delete(id, forGood);
  for await (const { id } of logins.all(theirs)) await logins.delete(id, forGood);
  for await (const { id } of loginRequests.all(theirs)) await loginRequests.delete(id, forGood);
  await endKeysOf(accountId);
}

/** Lets somebody in again. The record goes last, so that somebody can press the button again until then. */
export async function endRemoval({ id, person }: Removal) {
  try {
    await site.system.accounts.unblock(person);
  } catch (error) {
    // Somebody has erased the account since.
    if (!refused(error, "not_found")) throw error;
  }
  await site.system.data.removals.delete(id, { forever: true });
}

/**
 * Removes somebody who comes back as a new person, because their account was erased since. `false` for
 * everybody else.
 */
export async function keepOut({ id, email }: { readonly id: string; readonly email: string }) {
  const removal = await findRemoval(email);
  if (!removal) return false;
  await site.system.data.removals.update(removal.id, {
    person: id,
    accounts: [...removal.accounts, { account: id }],
    blockedAt: null,
  });
  await goOn(removal.id);
  return true;
}
