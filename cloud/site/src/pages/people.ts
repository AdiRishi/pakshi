import { organization } from "@repo/cloud-contract/organization";
import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { listPeople, listRemoved, openPerson } from "../people/list";
import {
  addToTeam,
  changeRole,
  invitePerson,
  leaveTeam,
  listMembers,
  setAdministrator,
} from "../people/members";
import { openAsAdministrator, openTeamFor } from "../people/people";
import { removeAddress, removePerson } from "../people/removal";
import { addTeam, deleteTeam, renameTeam } from "../people/teams";
import { longestName, site } from "../site";

const role = field.select({ options: ["developer", "lead"], default: "developer" });
const address = field.text({ format: "email" });

export const openTeam = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    const team = await orNotFound(openTeamFor(account.id, input.id, "developer"));
    const isLead = team.role !== "developer";
    const [members, { newcomers }, sites] = await Promise.all([
      listMembers(team.id),
      isLead ? listPeople() : { newcomers: [] },
      site.system.data.projects.count({ where: { teamId: team.id } }),
    ]);
    return {
      id: team.id,
      name: team.name,
      isLead,
      isAdministrator: team.role === "administrator",
      members,
      /** People of the organization who are in no team yet. */
      newcomers,
      sites,
    };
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
      domains: organization.domains,
      hasGoogle: organization.signInWith.some((way) => way !== "email"),
      people,
      removed,
      teams: teams.map(({ id, name }) => ({ id, name })),
    };
  },
});

/** All teams, each with how many people and sites it has. */
export const openTeams = query({
  signedIn: true,
  run: async ({ account }) => {
    await orNotFound(openAsAdministrator(account));
    const teams = await site.system.data.teams.all({ orderBy: { name: "asc" } });
    return Promise.all(
      teams.map(async ({ id, name }) => {
        const [people, sites] = await Promise.all([
          site.system.data.memberships.count({ where: { teamId: id } }),
          site.system.data.projects.count({ where: { teamId: id } }),
        ]);
        return { id, name, people, sites };
      }),
    );
  },
});

/** One person, with what removing them ends and what it can't. */
export const openOne = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    await orNotFound(openAsAdministrator(account));
    return { isMe: input.id === account.id, ...(await openPerson(input.id)) };
  },
});

export const inviteAnybody = action({
  signedIn: true,
  input: {
    email: address,
    team: field.text({ optional: true }),
    role: field.select({ options: ["developer", "lead", "administrator"] }),
  },
  refusals,
  run: ({ input: { email, team, role }, account, refuse }) =>
    orRefuse(refuse, async () =>
      invitePerson(await openAsAdministrator(account), {
        email: email.toLowerCase(),
        isAdministrator: role === "administrator",
        team:
          team === null ? null : { id: team, role: role === "developer" ? "developer" : "lead" },
      }),
    ),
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
    return go("/people/teams");
  },
});
