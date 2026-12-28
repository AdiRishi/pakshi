import { placeNames } from "@repo/definition/hosting";
import { action, field, query } from "pakshi";

import { orRefuse, refusals } from "../command/answers";
import { listPeople } from "../people/list";
import { listAllLeads } from "../people/members";
import { listTeams, openTeamFor } from "../people/people";
import { sitesDomain } from "../platform";
import { guessPlace } from "../projects/guess-place";
import { listSites } from "../projects/list";
import { addProject } from "../projects/projects";
import { siteStates } from "../projects/states";
import { listOffers } from "../projects/transfer";

export const readSites = query({
  signedIn: true,
  input: {
    isWaiting: field.boolean(),
    search: field.text({ optional: true }),
    team: field.text({ optional: true }),
    state: field.select({ options: siteStates, optional: true }),
    cursor: field.text({ optional: true }),
  },
  run: async ({ input, account }) => listSites(await listTeams(account.id), input),
});

const mostFound = 8;

/** What the search of the frame finds. People have a page of their own only for an administrator. */
export const findAnything = query({
  signedIn: true,
  input: { search: field.text() },
  run: async ({ input: { search }, account }) => {
    const teams = await listTeams(account.id);
    const looksAfterAll = teams.some(({ role }) => role === "administrator");
    const all = { isWaiting: false, team: null, state: null, cursor: null };
    const [{ items }, { people }] = await Promise.all([
      listSites(teams, { ...all, search }),
      looksAfterAll ? listPeople() : { people: [] },
    ]);
    const typed = search.trim().toLowerCase();
    return {
      sites: items.slice(0, mostFound).map(({ name, team }) => ({ name, team })),
      people: people
        .filter(({ name, email }) => `${name ?? ""} ${email}`.toLowerCase().includes(typed))
        .slice(0, mostFound)
        .map(({ id, name, email }) => ({ id, name, email })),
    };
  },
});

/** What stands beside the list. */
export const openSites = query({
  signedIn: true,
  run: async ({ account }) => {
    const teams = await listTeams(account.id);
    return {
      /** Who can add somebody who is in no team yet. */
      leads: teams.length ? [] : await listAllLeads(),
      /** Sites that other teams want to give to one that this person leads. */
      offers: await listOffers(teams),
    };
  },
});

export const openNewSite = query({
  signedIn: true,
  run: () => ({
    sitesDomain: sitesDomain(),
    /** `null` if nobody knows. Then they choose one themselves. */
    place: guessPlace(),
  }),
});

export const createSite = action({
  signedIn: true,
  input: {
    name: field.text({ maxLength: 100 }),
    team: field.text(),
    visitors: field.select({ options: placeNames }),
  },
  refusals,
  run: async ({ input, account, refuse }) => {
    const name = input.name.toLowerCase();
    await orRefuse(refuse, async () =>
      addProject(await openTeamFor(account.id, input.team, "lead"), name, input.visitors),
    );
    return { name };
  },
});
