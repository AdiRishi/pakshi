import { OrganizationOwnerNeeded } from "@repo/cloud-contract";
import { placeNames } from "@repo/definition/hosting";
import { action, field, query } from "pakshi";

import { orRefuse, refusals } from "../command/answers";
import { receivedInvitations } from "../people/invitations";
import { listPeople } from "../people/list";
import { findStanding, listOrganizations, ownedOrganizations } from "../people/people";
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
    organization: field.text({ optional: true }),
    state: field.select({ options: siteStates, optional: true }),
    cursor: field.text({ optional: true }),
  },
  run: async ({ input, account }) =>
    listSites(account.id, (await listOrganizations(account.id)).organizations, input),
});

const mostFound = 8;

/** What the search of the frame finds. People have a page of their own only for an administrator. */
export const findAnything = query({
  signedIn: true,
  input: { search: field.text() },
  run: async ({ input: { search }, account }) => {
    const { organizations, isAdministrator } = await listOrganizations(account.id);
    const all = { isWaiting: false, organization: null, state: null, cursor: null };
    const [{ items }, { people }] = await Promise.all([
      listSites(account.id, organizations, { ...all, search }),
      isAdministrator ? listPeople() : { people: [] },
    ]);
    const typed = search.trim().toLowerCase();
    return {
      sites: items.slice(0, mostFound).map(({ name, organization }) => ({ name, organization })),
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
    const [offers, invitations] = await Promise.all([
      listOffers(account.id),
      receivedInvitations(account),
    ]);
    return { offers, invitations };
  },
});

export const openNewSite = query({
  signedIn: true,
  run: async ({ account }) => {
    return {
      organizations: await ownedOrganizations(account.id),
      sitesDomain: sitesDomain(),
      /** `null` if nobody knows. Then they choose one themselves. */
      place: guessPlace(),
    };
  },
});

export const createSite = action({
  signedIn: true,
  input: {
    name: field.text({ maxLength: 100 }),
    organization: field.text(),
    visitors: field.select({ options: placeNames }),
  },
  refusals,
  run: async ({ input, account, refuse }) => {
    const name = input.name.toLowerCase();
    await orRefuse(refuse, async () => {
      const standing = await findStanding(account.id, input.organization);
      if (standing?.role !== "owner") throw new OrganizationOwnerNeeded();
      await addProject({ ...standing, id: input.organization }, name, input.visitors);
    });
    return { name };
  },
});
