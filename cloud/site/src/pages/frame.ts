import { organization } from "@repo/cloud-contract/organization";
import { getRequest } from "@tanstack/react-start/server";
import { action, field, query } from "pakshi";

import { orRefuse, refusals } from "../command/answers";
import { connection } from "../command/connection";
import { allowComputer, disconnect, listComputers, LOGIN_DAYS } from "../command/logins";
import { begin } from "../people/beginning";
import { arrive, listTeams } from "../people/people";
import { countWaiting } from "../projects/list";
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
    const [administrator, known, waiting] = await Promise.all([
      site.system.data.administrators.get({ accountId: account.id }),
      site.system.data.teams.count(),
      countWaiting(teams),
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
    const { data: asked } = connection.safeParse(input);
    if (!asked) return refuse("refused", "This link isn’t complete. Copy the whole link again.");
    return orRefuse(refuse, () => allowComputer(asked));
  },
});

export const openComputers = query({
  signedIn: true,
  run: async () => ({
    computers: (await listComputers()).map(({ id, computer, usedAt }) => ({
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
