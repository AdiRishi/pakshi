import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { listDeeds } from "../deeds/list";
import { organization } from "../organization";
import { longestName, site } from "../site";
import { listPeople, listRemoved, openPerson } from "./list";
import {
  addToTeam,
  changeRole,
  invitePerson,
  leaveTeam,
  listMembers,
  setAdministrator,
} from "./members";
import { openAsAdministrator, openTeamFor } from "./people";
import { removeAddress, removePerson } from "./removal";
import { deleteTeam, addTeam, renameTeam } from "./teams";

const role = field.select({ options: ["developer", "lead"], default: "developer" });
const address = field.text({ format: "email" });

export const openTeam = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    const team = await orNotFound(openTeamFor(account.id, input.id, "developer"));
    const isLead = team.role !== "developer";
    const [members, { newcomers }] = await Promise.all([
      listMembers(team.id),
      isLead ? listPeople() : { newcomers: [] },
    ]);
    return {
      me: account.id,
      name: team.name,
      isLead,
      isAdministrator: team.role === "administrator",
      members,
      newcomers,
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
    if (own) return go("/projects");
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
      me: account.id,
      organization: organization.name,
      domains: organization.domains,
      people,
      removed,
      teams: teams.map(({ id, name }) => ({ id, name })),
    };
  },
});

/** One person, with what removing them ends and what it can't. */
export const openOne = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    await orNotFound(openAsAdministrator(account));
    return {
      isMe: input.id === account.id,
      organization: organization.name,
      ...(await openPerson(input.id)),
    };
  },
});

export const inviteAnybody = action({
  signedIn: true,
  input: {
    email: address,
    team: field.text({ optional: true }),
    role,
    isAdministrator: field.boolean(),
  },
  refusals,
  run: ({ input: { email, team, role, isAdministrator }, account, refuse }) =>
    orRefuse(refuse, async () =>
      invitePerson(await openAsAdministrator(account), {
        email: email.toLowerCase(),
        isAdministrator,
        team: team === null ? null : { id: team, role },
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
    return go("/people");
  },
});

export const openDeeds = query({
  signedIn: true,
  input: { cursor: field.text({ optional: true }) },
  run: async ({ input, account }) => {
    await orNotFound(openAsAdministrator(account));
    return listDeeds({}, input.cursor);
  },
});
