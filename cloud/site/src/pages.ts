import { placeNames } from "@repo/definition/hosting";
import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "./command/answers";
import { connection } from "./command/connection";
import { allowComputer, disconnect, listComputers, LOGIN_DAYS } from "./command/logins";
import { rewindCommand } from "./data/notices";
import { listKept } from "./people/members";
import {
  addOrganization,
  listOrganizations,
  openOrganizationFor,
  openProjectFor,
} from "./people/people";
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

export const findVisitor = query(async () => ({
  signedIn: (await site.accounts.current()) !== null,
}));

export const openProjects = query({
  signedIn: true,
  run: async ({ account }) => {
    await addOrganization(account);
    const [organizations, projects] = await Promise.all([
      listOrganizations(account.id),
      listProjects(account.id),
    ]);
    const describe = (project: (typeof projects)[number]) => ({
      name: project.name,
      state: stateOf(project),
    });
    const own = new Set(organizations.map(({ id }) => id));
    return {
      organizations: await Promise.all(
        organizations.map(async ({ id, name, role }) => ({
          id,
          name,
          isAdmin: role === "admin",
          isFull: !(await site.data.projects.left({ organizationId: id })),
          projects: projects.filter(({ organizationId }) => organizationId === id).map(describe),
        })),
      ),
      /** Those to which this person was invited alone. */
      alone: projects.filter(({ organizationId }) => !own.has(organizationId)).map(describe),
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
    organization: field.text(),
    visitors: field.select({ options: placeNames }),
  },
  refusals,
  run: async ({ input, account, refuse }) => {
    const name = input.name.toLowerCase();
    await orRefuse(refuse, async () => {
      const own = await openOrganizationFor(account.id, input.organization, "admin");
      await addProject(own.id, name, input.visitors);
    });
    return go(`/projects/${name}`);
  },
});

const one = { name: field.text() };

export const openProject = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    const isAdmin = project.role === "admin";
    const [status, offer] = await Promise.all([
      readStatus(project),
      isAdmin ? findOffer(project) : null,
    ]);
    return {
      ...status,
      isAdmin,
      rewind: status.rewind?.undo &&
        status.rewind.doneAt && {
          to: say(status.rewind.to),
          done: say(status.rewind.doneAt),
          undo: rewindCommand(status.rewind.undo),
        },
      /** Who can take the project over now. */
      offer: offer && {
        to: offer.to.email,
        until: say(offer.until),
        url: takeAddress(project.name),
      },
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
      await deploy(project, { build }, { accountId: account.id, deployKey: null });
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
    const [computers, kept] = await Promise.all([listComputers(), listKept(account.id)]);
    return {
      kept,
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
