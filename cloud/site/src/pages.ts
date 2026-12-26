import { isAllowed } from "@repo/cloud-contract";
import { placeNames } from "@repo/definition/hosting";
import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "./command/answers";
import { connection } from "./command/connection";
import { allowComputer, disconnect, listComputers, LOGIN_DAYS } from "./command/logins";
import { rewindCommand } from "./data/notices";
import { organization } from "./organization";
import { begin } from "./people/beginning";
import { listAllLeads } from "./people/members";
import { arrive, listTeams, openProjectFor, openTeamFor } from "./people/people";
import { sitesDomain } from "./platform";
import { guessPlace } from "./projects/guess-place";
import { endPreview } from "./projects/previews";
import { listProjects, addProject, readStatus } from "./projects/projects";
import { findOffer, takeAddress } from "./projects/transfer";
import { deploy } from "./projects/wanted";
import { site } from "./site";
import { say } from "./words";

/** For a list, where one word has to do. */
function stateOf({
  run,
  suspended,
  dataGoesAt,
  liveBuildId,
}: Awaited<ReturnType<typeof listProjects>>[number]):
  | "deleted"
  | "suspended"
  | "working"
  | "online"
  | "new" {
  if (dataGoesAt) return "deleted";
  if (suspended) return "suspended";
  if (run !== null) return "working";
  return liveBuildId === null ? "new" : "online";
}

export const findVisitor = query(async () => {
  // A new installation needs its first administrator before its clock runs for the first time.
  await begin();
  const account = await site.accounts.current();
  if (!account) return { signedIn: false, isAdministrator: false };
  if (!(await arrive(account))) return { signedIn: false, isAdministrator: false };
  const isAdministrator =
    (await site.system.data.administrators.get({ accountId: account.id })) !== null;
  return { signedIn: true, isAdministrator };
});

export const openProjects = query({
  signedIn: true,
  run: async ({ account }) => {
    await arrive(account);
    const [teams, projects, known] = await Promise.all([
      listTeams(account.id),
      listProjects(account.id),
      site.system.data.teams.count(),
    ]);
    return {
      organization: organization.name,
      /** With one team, nobody has to hear of teams. */
      hasTeams: known > 1,
      teams: teams.map(({ id, name, role }) => ({
        id,
        name,
        isLead: role !== "developer",
        projects: projects
          .filter(({ teamId }) => teamId === id)
          .map((project) => ({ name: project.name, state: stateOf(project) })),
      })),
      /** Who can add somebody who is in no team. */
      leads: teams.length ? [] : await listAllLeads(),
      sitesDomain: sitesDomain(),
      /** `null` if nobody knows. Then they choose one themselves. */
      place: guessPlace(),
    };
  },
});

export const createProject = action({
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
    return go(`/projects/${name}`);
  },
});

const one = { name: field.text() };

export const openProject = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    const isLead = isAllowed(project.role, "lead");
    const [status, offer, teams, team] = await Promise.all([
      readStatus(project),
      isLead ? findOffer(project) : null,
      site.system.data.teams.all({ orderBy: { name: "asc" } }),
      site.system.data.teams.get({ id: project.teamId }),
    ]);
    return {
      ...status,
      isLead,
      team: team && { id: team.id, name: team.name },
      /** Those to which it can move. */
      otherTeams: teams.flatMap(({ id, name }) => (id === project.teamId ? [] : [name])),
      needsOwner: project.needsOwner,
      rewind: status.rewind?.undo &&
        status.rewind.doneAt && {
          to: say(status.rewind.to),
          done: say(status.rewind.doneAt),
          undo: rewindCommand(status.rewind.undo),
        },
      /** The team that can take the project over now. */
      offer: offer && { to: offer.to.name, url: takeAddress(project.name) },
      dataGoesAt: status.dataGoesAt && say(status.dataGoesAt),
      deletedBy:
        project.deletedBy === null
          ? null
          : ((await site.system.accounts.get({ id: project.deletedBy }))?.email ?? null),
      preview: status.preview && { ...status.preview, until: say(status.preview.until) },
      live: status.live && { ...status.live, since: say(status.live.since) },
      earlier: status.earlier.map((one) => ({ ...one, since: say(one.since) })),
    };
  },
});

export const stopPreview = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      endPreview(await openProjectFor(account, input.name, "developer")),
    ),
});

/** Deploys the build that the page showed, whatever the preview has by now. */
export const publishPreview = action({
  signedIn: true,
  input: { ...one, build: field.text() },
  refusals,
  run: ({ input: { name, build }, account, refuse }) =>
    orRefuse(refuse, async () => {
      const project = await openProjectFor(account, name, "developer");
      await deploy(project, { build });
    }),
});

export const openConnection = query({
  signedIn: true,
  run: ({ account }) => ({ email: account.email }),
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

export const openAccount = query({
  signedIn: true,
  run: async ({ account }) => {
    const [computers, administrator] = await Promise.all([
      listComputers(),
      site.system.data.administrators.get({ accountId: account.id }),
    ]);
    return {
      /** Another one has to end that before they can delete their account. */
      isAdministrator: administrator !== null,
      computers: computers.map(({ id, computer, usedAt }) => ({ id, computer, used: say(usedAt) })),
      loginDays: LOGIN_DAYS,
    };
  },
});

export const disconnectComputer = action({
  signedIn: true,
  input: { id: field.text() },
  run: ({ input }) => disconnect(input.id),
});
