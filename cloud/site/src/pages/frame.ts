import { projectAccess } from "@repo/cloud-contract";
import { organization } from "@repo/cloud-contract/organization";
import { getRequest } from "@tanstack/react-start/server";
import { action, field, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { accountConnection, projectConnection } from "../command/connection";
import {
  allowComputer,
  describeGrant,
  disconnect,
  listComputers,
  LOGIN_DAYS,
} from "../command/logins";
import { begin } from "../people/beginning";
import { arrive, listTeams, openProjectFor, openTeamFor } from "../people/people";
import { countWaiting } from "../projects/list";
import { listOffers } from "../projects/transfer";
import { site } from "../site";

type Language = "en" | "fr";

/** The language that somebody has chosen here, or else that of their browser. */
const languageOf = (chosen: string | null): Language => {
  if (chosen === "en" || chosen === "fr") return chosen;
  const [first = ""] = (getRequest().headers.get("Accept-Language") ?? "").split(",");
  return first.trim().toLowerCase().startsWith("fr") ? "fr" : "en";
};

export const openDoor = query(async () => {
  // A new installation needs its first administrator before its clock runs for the first time.
  await begin();
  const account = await site.accounts.current();
  const signedIn = account !== null && (await arrive(account));
  return {
    organization: organization.name,
    signedIn,
    language: languageOf(account?.language ?? null),
  };
});

/** What stands around every page. */
export const openFrame = query({
  signedIn: true,
  run: async ({ account }) => {
    const teams = await listTeams(account.id);
    const [administrator, known, waiting, offers] = await Promise.all([
      site.system.data.administrators.get({ accountId: account.id }),
      site.system.data.teams.count(),
      countWaiting(teams),
      listOffers(teams),
    ]);
    return {
      organization: organization.name,
      address: new URL(site.url("/")).origin,
      id: account.id,
      email: account.email,
      name: account.name,
      language: languageOf(account.language),
      isAdministrator: administrator !== null,
      /** With one team, nobody has to hear of teams. */
      hasTeams: known > 1,
      teams: teams.map(({ id, name, role }) => ({ id, name, isLead: role !== "developer" })),
      waiting,
      /** Sites that a team of theirs can accept or decline. */
      offers: offers.length,
    };
  },
});

export const chooseLanguage = action({
  signedIn: true,
  input: { language: field.select({ options: ["en", "fr"] }) },
  run: async ({ input: { language }, account }) => {
    await site.system.accounts.update(account.id, { language });
  },
});

/** Gives the code that the computer asks for. */
export const connect = action({
  signedIn: true,
  input: { request: field.text(), computer: field.text() },
  refusals,
  run: ({ input, refuse }) => {
    const { data: asked } = accountConnection.safeParse(input);
    if (!asked) return refuse("refused", "This link isn’t complete. Copy the whole link again.");
    return orRefuse(refuse, () => allowComputer(asked));
  },
});

export const openProjectConnection = query({
  signedIn: true,
  input: { project: field.text() },
  run: async ({ account, input }) => {
    const { name, id, teamId, ownership } = await orNotFound(
      openProjectFor(account, input.project, "developer"),
    );
    const team = await orNotFound(openTeamFor(account.id, teamId, "developer"));
    return { project: name, projectId: id, teamId, ownership, team: team.name };
  },
});

export const connectProject = action({
  signedIn: true,
  input: {
    request: field.text(),
    computer: field.text(),
    project: field.text(),
    projectId: field.text(),
    teamId: field.text(),
    ownership: field.number(),
    access: field.select({ options: projectAccess, default: "preview" }),
  },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const { data: asked } = projectConnection.safeParse(input);
      if (!asked) return refuse("refused", "This link isn’t complete. Copy the whole link again.");
      const { request, computer, project } = asked;
      const { projectId, teamId, ownership, access } = input;
      const found = await openProjectFor(account, project, "developer");
      if (
        found.id !== projectId ||
        found.teamId !== teamId ||
        found.ownership !== ownership ||
        found.dataGoesAt
      )
        return refuse("refused", "This site has changed. Open the link again.");
      return allowComputer({
        request,
        computer,
        grant: { project, projectId, teamId, ownership, access, rightId: found.right.id },
      });
    }),
});

export const openComputers = query({
  signedIn: true,
  run: async () => ({
    computers: (await listComputers()).map(({ id, computer, usedAt, grant }) => ({
      grant: describeGrant(grant),
      id,
      computer,
      usedAt,
    })),
    loginDays: LOGIN_DAYS,
  }),
});

export const disconnectComputer = action({
  signedIn: true,
  input: { id: field.text() },
  run: ({ input }) => disconnect(input.id),
});
