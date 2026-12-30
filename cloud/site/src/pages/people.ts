import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { listPeople, listRemoved, openPerson } from "../people/list";
import {
  addToTeam,
  changeRole,
  inviteAgain,
  invitePerson,
  leaveTeam,
  listMembers,
  setAdministrator,
} from "../people/members";
import { listTeams, openAsAdministrator, openTeamFor } from "../people/people";
import { removeAddress, removePerson } from "../people/removal";
import { invitationRoles, teamRoles } from "../people/roles";
import { addTeam, deleteTeam, renameTeam } from "../people/teams";
import { listSites } from "../projects/list";
import { listOffers } from "../projects/transfer";
import { longestName, site } from "../site";

const role = field.select({ options: teamRoles, default: "developer" });
const address = field.text({ format: "email" });
const mostSites = 8;

export const openTeam = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    const team = await orNotFound(openTeamFor(account.id, input.id, "developer"));
    const isLead = team.role !== "developer";
    const all = { isWaiting: false, search: null, team: null, state: null, cursor: null };
    const [members, { newcomers }, { items, total }, offers] = await Promise.all([
      listMembers(team.id),
      isLead ? listPeople() : { newcomers: [] },
      listSites([team], all),
      listOffers([team]),
    ]);
    return {
      id: team.id,
      name: team.name,
      isLead,
      isAdministrator: team.role === "administrator",
      members,
      /** Console accounts without a team. */
      newcomers,
      /** Those that changed last, and how many there are. */
      sites: items
        .slice(0, mostSites)
        .map(({ name, state, attempt }) => ({ name, state, attempt })),
      allSites: total,
      /** Sites of other teams that this one can take over. */
      offers,
    };
  },
});

/** The teams that somebody is in, or all of them for an administrator, with who and what is in each. */
export const openTeams = query({
  signedIn: true,
  run: async ({ account }) => {
    const { teams } = await listTeams(account.id);
    return Promise.all(
      teams.map(async ({ id, name, role }) => {
        const [members, sites] = await Promise.all([
          listMembers(id),
          site.system.data.projects.count({ where: { teamId: id } }),
        ]);
        return {
          id,
          name,
          role,
          people: members.length,
          sites,
          /** Without whoever reads it, because their role says that they lead it. */
          otherLeads: members.flatMap((member) =>
            member.role === "lead" && (role !== "lead" || member.accountId !== account.id)
              ? [member.name ?? member.email]
              : [],
          ),
        };
      }),
    );
  },
});

export const addMember = action({
  signedIn: true,
  input: { team: field.text(), email: address, role },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const team = await openTeamFor(account.id, input.team, "lead");
      await addToTeam(team, team, input.email.toLowerCase(), input.role);
    }),
});

const member = { team: field.text(), id: field.text() };

export const setRole = action({
  signedIn: true,
  input: { ...member, role },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const team = await openTeamFor(account.id, input.team, "lead");
      await changeRole(team, team, input.id, input.role);
    }),
});

/** Leads take others out, and everybody can leave. */
export const takeOut = action({
  signedIn: true,
  input: member,
  refusals,
  run: async ({ input, account, refuse }) => {
    const own = await site.data.memberships.get({ id: input.id });
    await orRefuse(refuse, async () => {
      const team = await openTeamFor(account.id, input.team, own ? "developer" : "lead");
      await leaveTeam(team, team, input.id);
    });
    if (own) return go("/sites");
  },
});

// The rest is for administrators.

export const openPeople = query({
  signedIn: true,
  run: async ({ account }) => {
    await orNotFound(openAsAdministrator(account));
    const [{ people }, removed, teams] = await Promise.all([
      listPeople(),
      listRemoved(),
      site.system.data.teams.all({ orderBy: { name: "asc" } }),
    ]);
    return {
      domains: installationSettings.domains,
      hasGoogle: installationSettings.signInWith.some((way) => way !== "email"),
      people,
      removed,
      teams: teams.map(({ id, name }) => ({ id, name })),
    };
  },
});

/** One person, with what they may do and where. */
export const openOne = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    await orNotFound(openAsAdministrator(account));
    const [person, teams] = await Promise.all([
      openPerson(input.id),
      site.system.data.teams.all({ orderBy: { name: "asc" } }),
    ]);
    return {
      isMe: input.id === account.id,
      ...person,
      /** Where they can still be added. */
      otherTeams: teams
        .filter(({ id }) => !person.teams.some((team) => team.id === id))
        .map(({ id, name }) => ({ id, name })),
    };
  },
});

export const inviteAnybody = action({
  signedIn: true,
  input: {
    email: address,
    team: field.text({ optional: true }),
    /** `none` lets them sign in, and somebody adds them to a team later. */
    role: field.select({ options: invitationRoles }),
  },
  refusals,
  run: ({ input: { email, team, role }, account, refuse }) => {
    const isInTeam = role === "developer" || role === "lead";
    if (isInTeam && team === null) return refuse("refused", "Choose the team that they work in.");
    return orRefuse(refuse, async () =>
      invitePerson(await openAsAdministrator(account), {
        email: email.toLowerCase(),
        isAdministrator: role === "administrator",
        team: isInTeam && team !== null ? { id: team, role } : null,
      }),
    );
  },
});

/** The same email once more, for somebody who hasn't signed in since the first one. */
export const remind = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => inviteAgain(await openAsAdministrator(account), input.id)),
});

export const chooseAdministrator = action({
  signedIn: true,
  input: { id: field.text(), isOne: field.boolean() },
  refusals,
  run: ({ input: { id, isOne }, account, refuse }) =>
    orRefuse(refuse, async () => setAdministrator(await openAsAdministrator(account), id, isOne)),
});

/** Ends all that somebody can do here and in every Studio, and keeps them out. */
export const removeFromAll = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => removePerson(await openAsAdministrator(account), input.id)),
});

/** The same for an address, also of somebody who has deleted their own account. */
export const removeByAddress = action({
  signedIn: true,
  input: { email: address },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      removeAddress(await openAsAdministrator(account), input.email.toLowerCase()),
    ),
});

const name = field.text({ maxLength: longestName });

export const newTeam = action({
  signedIn: true,
  input: { name },
  refusals,
  run: async ({ input, account, refuse }) => {
    const id = await orRefuse(refuse, async () =>
      addTeam(await openAsAdministrator(account), input.name),
    );
    return go(`/teams/${id}`);
  },
});

export const rename = action({
  signedIn: true,
  input: { id: field.text(), name },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      renameTeam(await openAsAdministrator(account), input.id, input.name),
    ),
});

export const endTeam = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: async ({ input, account, refuse }) => {
    await orRefuse(refuse, async () => deleteTeam(await openAsAdministrator(account), input.id));
    return go("/teams");
  },
});
