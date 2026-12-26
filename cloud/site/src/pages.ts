import { placeNames } from "@repo/definition/hosting";
import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { answerOf, openForVisitor, orNotFound, problemOf } from "./command/answers";
import { connection } from "./command/connection";
import { allowComputer, disconnect, listComputers, LOGIN_DAYS } from "./command/logins";
import { rewindCommand } from "./data/notices";
import { listKept } from "./people/members";
import { addOrganization, listOrganizations, openOrganizationFor } from "./people/people";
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

export const findVisitor = createServerFn().handler(async () => ({
  signedIn: (await site.accounts.current()) !== null,
}));

export const openProjects = createServerFn().handler(async () => {
  const account = await site.accounts.require();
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
});

/** Returns why there is no new project, or goes to its page. */
export const createProject = createServerFn({ method: "POST" })
  .validator((form: FormData) =>
    z
      .object({
        name: z.string().trim().toLowerCase().max(100),
        organization: z.string(),
        visitors: z.enum(placeNames),
      })
      .parse(Object.fromEntries(form)),
  )
  .handler(async ({ data: { name, organization, visitors } }) => {
    const { id } = await site.accounts.require();
    const problem = await problemOf(async () => {
      const own = await openOrganizationFor(id, organization, "admin");
      await addProject(own.id, name, visitors);
    });
    if (problem !== undefined) return problem;
    throw redirect({ to: "/projects/$name", params: { name } });
  });

export const openProject = createServerFn()
  .validator(z.object({ name: z.string() }))
  .handler(async ({ data }) => {
    const { project } = await orNotFound(openForVisitor(data.name));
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
  });

const preview = z.object({ name: z.string() });

export const stopPreview = createServerFn({ method: "POST" })
  .validator(preview)
  .handler(({ data }) =>
    problemOf(async () => endPreview((await openForVisitor(data.name)).project)),
  );

/** Deploys the build that the page showed, whatever the preview has by now. */
export const publishPreview = createServerFn({ method: "POST" })
  .validator(preview.extend({ build: z.string() }))
  .handler(({ data: { name, build } }) =>
    problemOf(async () => {
      const { account, project } = await openForVisitor(name);
      await deploy(project, { build }, { accountId: account.id, deployKey: null });
    }),
  );

export const openConnection = createServerFn().handler(async () => {
  const { email } = await site.accounts.require();
  return { email };
});

export const connect = createServerFn({ method: "POST" })
  .validator(connection)
  .handler(({ data }) => answerOf(async () => ({ code: await allowComputer(data) })));

export const openAccount = createServerFn().handler(async () => {
  const { id } = await site.accounts.require();
  const [computers, kept] = await Promise.all([listComputers(), listKept(id)]);
  return {
    kept,
    computers: computers.map(({ id, computer, usedAt }) => ({ id, computer, used: say(usedAt) })),
    loginDays: LOGIN_DAYS,
  };
});

export const disconnectComputer = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string() }))
  .handler(({ data }) => disconnect(data.id));
