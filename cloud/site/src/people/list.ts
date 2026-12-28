import { inboxOf } from "@repo/definition/values";
import { notFound } from "@tanstack/react-router";

import { describeGrant, isOver } from "../command/logins";
import { listOpenPreviews } from "../projects/previews";
import { site } from "../site";
import { describeInvitation } from "./invitations";
import { type Removal, teamsOf } from "./removal";
import { listOpenStudios } from "./studios";

/** Everybody who may be here, and those of them who are in no team yet. */
export async function listPeople() {
  const [accounts, removals, administrators, memberships] = await Promise.all([
    Array.fromAsync(site.system.accounts.all()),
    site.system.data.removals.all(),
    site.system.data.administrators.all(),
    Array.fromAsync(site.system.data.memberships.all({ include: { team: true } })),
  ]);
  const looksAfterAll = new Set(administrators.map(({ accountId }) => accountId));
  const teamsOf = Map.groupBy(memberships, ({ accountId }) => accountId);
  // Their account can still be open for a moment.
  const removed = new Set(
    removals.flatMap(({ accounts }) => accounts.map(({ account }) => account)),
  );
  const people = accounts
    .filter(({ id }) => !removed.has(id))
    .map(({ id, email, name, invitedAt }) => ({
      id,
      email,
      name,
      isInvited: invitedAt !== null,
      isAdministrator: looksAfterAll.has(id),
      teams: (teamsOf.get(id) ?? []).flatMap(({ team, role }) =>
        team ? [{ id: team.id, name: team.name, role }] : [],
      ),
    }))
    .toSorted((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email));
  return {
    people,
    newcomers: people
      .filter(({ teams, isAdministrator }) => !teams.length && !isAdministrator)
      .map(({ email, name }) => ({ email, name })),
  };
}

export interface StillOpen {
  /** Nobody has closed their account yet. */
  readonly account: boolean;
  /** Something that they began can still go online. */
  readonly deployments: boolean;
  /** Projects with a preview from before the removal that still answers. */
  readonly previews: readonly string[];
  /** Projects whose Studio hasn't answered yet, or can't before it is online or whole again. */
  readonly studios: readonly { readonly name: string; readonly isAskedLater: boolean }[];
}

/** What a removal still has to do, or `null` once it is over. */
async function whatIsOpen(
  removal: Removal,
  studiosFor: Awaited<ReturnType<typeof listOpenStudios>>,
): Promise<StillOpen | null> {
  const { blockedAt, stoppedAt, at } = removal;
  const studios = studiosFor(blockedAt);
  if (blockedAt && stoppedAt && !studios.length) return null;
  const previews = stoppedAt ? [] : await listOpenPreviews(teamsOf(removal), at);
  return {
    account: !blockedAt,
    deployments: !stoppedAt && !previews.length,
    previews,
    studios,
  };
}

/** Those who were removed, each with what isn't done yet. */
export async function listRemoved() {
  const [studiosFor, removals, ownerless] = await Promise.all([
    listOpenStudios(),
    site.system.data.removals.all({ orderBy: { at: "desc" } }),
    site.system.data.projects.all({ where: { needsOwner: true }, orderBy: { name: "asc" } }),
  ]);
  return {
    people: await Promise.all(
      removals.map(async (removal) => ({
        id: removal.person,
        name: removal.name,
        email: removal.addresses[0]?.email ?? "",
        by: removal.by,
        at: removal.at,
        open: await whatIsOpen(removal, studiosFor),
      })),
    ),
    /** Projects whose Studio needs a new owner. */
    ownerless: ownerless.map(({ name }) => name),
  };
}

/** What stays known to somebody who is removed. */
const taken = ["secret.set", "data.exported", "studio.owner_link", "site.sign_in_link"] as const;

/** Who is still on the staff of a site, and may be the same person with another address. */
async function listStaying({ addresses }: Removal) {
  const theirs = new Set(addresses.map(({ email }) => email));
  const projects = await Array.fromAsync(
    site.system.data.projects.all({ orderBy: { name: "asc" } }),
  );
  return projects.flatMap(({ name: project, staying }) =>
    (staying ?? []).flatMap(({ email, of, why }) =>
      theirs.has(of) ? [{ email, why, project }] : [],
    ),
  );
}

/** Others with an address of the same mailbox. A removal is about one account, so these go on. */
async function listSameMailbox(id: string, addresses: readonly string[]) {
  const inboxes = new Set(addresses.map(inboxOf));
  const { people } = await listPeople();
  return people.flatMap((one) =>
    one.id !== id && inboxes.has(inboxOf(one.email))
      ? [{ id: one.id, name: one.name ?? one.email }]
      : [],
  );
}

/** The sites that each of these teams has, by name. */
async function sitesOf(teams: readonly string[]) {
  const projects = await site.system.data.projects.all({
    where: { teamId: { in: [...teams] }, dataGoesAt: null },
    orderBy: { name: "asc" },
  });
  return Map.groupBy(projects, ({ teamId }) => teamId);
}

/**
 * One person with what they may do and where, which a removal ends, and what it can't end: a copy of a backup, a secret
 * that they knew, a customer as whom they signed in, and whoever is on the staff of a site through them.
 */
export async function openPerson(id: string) {
  const [account, removal] = await Promise.all([
    site.system.accounts.get({ id }),
    site.system.data.removals.get({ person: id }),
  ]);
  if (!account && !removal) throw notFound();
  const addresses = [
    ...(account ? [account.email] : []),
    ...(removal?.addresses.map(({ email }) => email) ?? []),
  ];
  const [administrator, memberships, logins, keys, deeds] = await Promise.all([
    site.system.data.administrators.get({ accountId: id }),
    site.system.data.memberships.all({ where: { accountId: id }, include: { team: true } }),
    site.system.data.logins.all({ where: { accountId: id }, orderBy: { usedAt: "desc" } }),
    site.system.data.deployKeys.all({ where: { madeBy: id }, include: { project: true } }),
    Array.fromAsync(
      site.system.data.deeds.all({
        where: { person: id, what: { in: taken } },
        orderBy: { createdAt: "desc" },
      }),
    ),
  ]);
  const known = new Map(
    deeds.map(({ id, what, projectName: project, about, state }) => [
      JSON.stringify([what, project, about]),
      { id, what, project, about, state, teamName: null, role: null },
    ]),
  );
  const [sites, allSites] = await Promise.all([
    sitesOf(memberships.map(({ teamId }) => teamId)),
    site.system.data.projects.count({ where: { dataGoesAt: null } }),
  ]);
  return {
    id,
    email: account?.email ?? removal?.addresses[0]?.email ?? "",
    name: account?.name ?? removal?.name ?? null,
    isAdministrator: administrator !== null,
    invited: account && describeInvitation(account),
    /** Every site of the installation, which an administrator can work on. */
    allSites,
    teams: memberships
      .flatMap(({ id, team, role }) =>
        team
          ? [
              {
                membership: id,
                id: team.id,
                name: team.name,
                role,
                sites: (sites.get(team.id) ?? []).map(({ name }) => name),
              },
            ]
          : [],
      )
      .toSorted((a, b) => a.name.localeCompare(b.name)),
    computers: logins
      .filter(({ usedAt }) => !isOver(usedAt))
      .map(({ id, computer, usedAt, grant }) => ({
        id,
        computer,
        usedAt,
        grant: describeGrant(grant),
      })),
    keys: keys.map(({ id, name, usedAt, project }) => ({
      id,
      name,
      usedAt,
      project: project?.name ?? "",
    })),
    known: [...known.values()],
    staying: removal ? await listStaying(removal) : [],
    sameMailbox: await listSameMailbox(id, addresses),
    removed: removal && {
      by: removal.by,
      at: removal.at,
      open: await whatIsOpen(removal, await listOpenStudios()),
    },
  };
}
