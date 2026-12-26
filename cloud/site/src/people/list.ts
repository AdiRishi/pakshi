import { notFound } from "@tanstack/react-router";

import { site } from "../site";
import { notCheckedSince } from "./studios";

/** Everybody who can sign in, and those of them who are in no team yet. */
export async function listPeople() {
  const [accounts, administrators, memberships] = await Promise.all([
    Array.fromAsync(site.system.accounts.all()),
    site.system.data.administrators.all(),
    Array.fromAsync(site.system.data.memberships.all({ include: { team: true } })),
  ]);
  const looksAfterAll = new Set(administrators.map(({ accountId }) => accountId));
  const teamsOf = Map.groupBy(memberships, ({ accountId }) => accountId);
  const people = accounts
    .map(({ id, email, name }) => ({
      id,
      email,
      name,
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

const openIn = (until: Date) =>
  site.system.data.projects.all({ where: notCheckedSince(until), orderBy: { name: "asc" } });

/** Those who were removed, each with the projects whose Studio hasn't answered yet. */
export async function listRemoved() {
  const [removals, ownerless] = await Promise.all([
    site.system.data.removals.all({ orderBy: { at: "desc" } }),
    site.system.data.projects.all({ where: { needsOwner: true }, orderBy: { name: "asc" } }),
  ]);
  return {
    people: await Promise.all(
      removals.map(async ({ person, name, addresses, by, at }) => ({
        id: person,
        name,
        email: addresses[0]?.email ?? "",
        by,
        at,
        open: (await openIn(at)).map(({ name }) => name),
      })),
    ),
    /** Projects whose Studio needs a new owner. */
    ownerless: ownerless.map(({ name }) => name),
  };
}

/** What stays known to somebody who is removed. */
const taken = ["secret.set", "data.exported", "studio.owner_link"] as const;

/**
 * One person with everything that a removal ends, and what it can't end: a copy of a backup, a secret
 * that they knew, and an owner of a Studio whom they made with another address.
 */
export async function openPerson(id: string) {
  const [account, removal] = await Promise.all([
    site.system.accounts.get({ id }),
    site.system.data.removals.get({ person: id }),
  ]);
  if (!account && !removal) throw notFound();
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
    deeds.map(({ id, what, projectName: project, about }) => [
      JSON.stringify([what, project, about]),
      { id, what, project, about },
    ]),
  );
  return {
    id,
    email: account?.email ?? removal?.addresses[0]?.email ?? "",
    name: account?.name ?? removal?.name ?? null,
    isAdministrator: administrator !== null,
    teams: memberships.flatMap(({ team, role }) => (team ? [{ name: team.name, role }] : [])),
    computers: logins.map(({ computer }) => computer),
    keys: keys.map(({ name, project }) => ({ name, project: project?.name ?? "" })),
    known: [...known.values()],
    removed: removal && {
      by: removal.by,
      at: removal.at,
      open: (await openIn(removal.at)).map(({ name }) => name),
    },
  };
}
