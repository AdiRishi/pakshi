import { NoProject, NotNow, Refused } from "@repo/cloud-contract";
import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { connection } from "./connection";
import { allowComputer, disconnect, listComputers } from "./logins";
import { listOrganizations, openProjectFor } from "./people";
import { addressesOf } from "./platform";
import { listProjects, addProject, readStatus } from "./projects";
import { site } from "./site";

const moment = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const say = (date: Date) => `${moment.format(date)} UTC`;

/** For a list, where one word has to do. */
function stateOf({
  run,
  suspended,
  liveBuildId,
}: Awaited<ReturnType<typeof listProjects>>[number]): "suspended" | "working" | "online" | "new" {
  if (suspended) return "suspended";
  if (run !== null) return "working";
  return liveBuildId === null ? "new" : "online";
}

export const openDoor = createServerFn().handler(async () => ({
  signedIn: (await site.accounts.current()) !== null,
}));

export const openProjects = createServerFn().handler(async () => {
  const { id } = await site.accounts.require();
  const [organizations, projects] = await Promise.all([listOrganizations(id), listProjects(id)]);
  const own = organizations.find(({ role }) => role === "admin");
  return {
    projects: projects.map((project) => ({
      name: project.name,
      host: new URL(addressesOf(project.name).address).host,
      state: stateOf(project),
    })),
    /** What comes after the name in the address of a new project. */
    ending: new URL(addressesOf("name").address).host.slice("name".length),
    canMake: own !== undefined && own.projectLimit > projects.length,
  };
});

/** Returns why there is no new project, or goes to its page. */
export const createProject = createServerFn({ method: "POST" })
  .validator((form: FormData) =>
    z.object({ name: z.string().trim().toLowerCase().max(100) }).parse(Object.fromEntries(form)),
  )
  .handler(async ({ data }) => {
    const { id } = await site.accounts.require();
    const own = (await listOrganizations(id)).find(({ role }) => role === "admin");
    if (!own) return "Only an admin of an organization can make a project.";
    try {
      await addProject(own.id, data.name);
    } catch (error) {
      if (error instanceof Refused || error instanceof NotNow) return error.reason;
      throw error;
    }
    throw redirect({ to: "/projects/$name", params: data });
  });

export const openProject = createServerFn()
  .validator(z.object({ name: z.string() }))
  .handler(async ({ data }) => {
    const { id } = await site.accounts.require();
    try {
      const status = await readStatus(await openProjectFor(id, data.name, "developer"));
      return {
        ...status,
        live: status.live && { ...status.live, since: say(status.live.since) },
        earlier: status.earlier.map((one) => ({ ...one, since: say(one.since) })),
      };
    } catch (error) {
      if (error instanceof NoProject) throw notFound();
      throw error;
    }
  });

export const openConnection = createServerFn().handler(async () => {
  const { email } = await site.accounts.require();
  return { email };
});

export const connect = createServerFn({ method: "POST" })
  .validator(connection)
  .handler(async ({ data }) => {
    try {
      return { code: await allowComputer(data) };
    } catch (error) {
      if (error instanceof Refused) return { problem: error.reason };
      throw error;
    }
  });

export const openAccount = createServerFn().handler(async () => {
  await site.accounts.require();
  return (await listComputers()).map(({ id, computer, usedAt }) => ({
    id,
    computer,
    used: say(usedAt),
  }));
});

export const disconnectComputer = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string() }))
  .handler(({ data }) => disconnect(data.id));
