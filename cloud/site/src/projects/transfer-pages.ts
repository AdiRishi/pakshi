import { NotNow, Refused } from "@repo/cloud-contract";
import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { answerOf, openForVisitor, orNotFound, problemOf } from "../command/answers";
import { addOrganization, findRole } from "../people/people";
import { site } from "../site";
import { say } from "../words";
import { linkForOwner, type Project, readStatus } from "./projects";
import { listSecrets } from "./secrets";
import { cancelOffer, findOfferFor, listNewHomes, offerProject, takeOver } from "./transfer";

const project = z.object({ name: z.string() });

export const offer = createServerFn({ method: "POST" })
  .validator(project.extend({ email: z.string() }))
  .handler(({ data: { name, email } }) =>
    problemOf(async () => {
      const { account, project } = await openForVisitor(name, "admin");
      return offerProject(project, email, account.id);
    }),
  );

export const takeBack = createServerFn({ method: "POST" })
  .validator(project)
  .handler(({ data }) =>
    problemOf(async () => cancelOffer((await openForVisitor(data.name, "admin")).project)),
  );

/** The names of the secrets that stay, and where payments go. `null` if Cloudflare can't say now. */
async function readSecrets(project: Project) {
  try {
    const { site, runtime, companies } = await listSecrets(project);
    return { names: [...site, ...runtime], companies };
  } catch (error) {
    if (error instanceof Refused || error instanceof NotNow) return null;
    throw error;
  }
}

/** What somebody reads before they take a project over, or `offer: null` for everybody else. */
export const openOffer = createServerFn()
  .validator(project)
  .handler(async ({ data: { name } }) => {
    const account = await site.accounts.require();
    const found = await findOfferFor(account.id, name);
    if (!found) {
      const project = await site.system.data.projects.get({ name });
      // Whoever has just taken it may open the link again.
      if (project && (await findRole(account.id, project)))
        throw redirect({ to: "/projects/$name", params: { name } });
      return { email: account.email, offer: null };
    }
    const { project, offer } = found;
    await addOrganization(account);
    const [homes, { live, address }, secrets] = await Promise.all([
      listNewHomes(account.id, project),
      readStatus(project),
      readSecrets(project),
    ]);
    return {
      email: account.email,
      offer: {
        by: offer.by.email,
        until: offer.until,
        ends: say(offer.until),
        isOnline: live !== null,
        host: new URL(address).host,
        hasDomain: project.mainDomainId !== null,
        secrets,
        homes: homes.map(({ id, name }) => ({ id, name })),
      },
    };
  });

/** Returns why it didn't work, or goes to what is left to do. */
export const take = createServerFn({ method: "POST" })
  .validator(
    project.extend({
      until: z.date(),
      organizationId: z.string().nullable(),
      keepsGiver: z.boolean(),
    }),
  )
  .handler(async ({ data: { name, ...choices } }) => {
    const account = await site.accounts.require();
    const problem = await problemOf(() => takeOver(account, name, choices));
    if (problem !== undefined) return problem;
    throw redirect({ to: "/projects/$name/taken", params: { name } });
  });

export const openTaken = createServerFn()
  .validator(project)
  .handler(async ({ data }) => {
    const { project } = await orNotFound(openForVisitor(data.name, "admin"));
    const [secrets, domain] = await Promise.all([
      readSecrets(project),
      project.mainDomainId === null
        ? null
        : site.system.data.domains.get({ id: project.mainDomainId }),
    ]);
    return { secrets, domain: domain?.hostname ?? null };
  });

/** For the person themselves, who then chooses a password in Studio. */
export const becomeOwner = createServerFn({ method: "POST" })
  .validator(project)
  .handler(({ data }) =>
    answerOf(async () => {
      const { account, project } = await openForVisitor(data.name, "admin");
      return { url: (await linkForOwner(project, account.email)).url };
    }),
  );
