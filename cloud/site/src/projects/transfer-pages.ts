import { NotNow, Refused } from "@repo/cloud-contract";
import { redirect } from "@tanstack/react-router";
import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { addOrganization, findRole, openProjectFor } from "../people/people";
import { site } from "../site";
import { say } from "../words";
import { linkForOwner, type Project, readStatus } from "./projects";
import { listSecrets } from "./secrets";
import { cancelOffer, findOfferFor, listNewHomes, offerProject, takeOver } from "./transfer";

const one = { name: field.text() };

export const offer = action({
  signedIn: true,
  input: { ...one, email: field.text({ format: "email" }) },
  refusals,
  run: ({ input: { name, email }, account, refuse }) =>
    orRefuse(refuse, async () => {
      await offerProject(await openProjectFor(account, name, "admin"), email, account.id);
    }),
});

export const takeBack = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => cancelOffer(await openProjectFor(account, input.name, "admin"))),
});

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
export const openOffer = query({
  signedIn: true,
  input: one,
  run: async ({ input: { name }, account }) => {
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
  },
});

export const take = action({
  signedIn: true,
  input: {
    ...one,
    until: field.datetime(),
    organizationId: field.text({ optional: true }),
    keepsGiver: field.boolean(),
  },
  refusals,
  run: async ({ input: { name, ...choices }, account, refuse }) => {
    await orRefuse(refuse, () => takeOver(account, name, choices));
    return go(`/projects/${name}/taken`);
  },
});

export const openTaken = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "admin"));
    const [secrets, domain] = await Promise.all([
      readSecrets(project),
      project.mainDomainId === null
        ? null
        : site.system.data.domains.get({ id: project.mainDomainId }),
    ]);
    return { secrets, domain: domain?.hostname ?? null };
  },
});

/** Opens Studio for the person themselves, who then chooses a password there. */
export const becomeOwner = action({
  signedIn: true,
  input: one,
  refusals,
  run: async ({ input, account, refuse }) => {
    const { url } = await orRefuse(refuse, async () =>
      linkForOwner(await openProjectFor(account, input.name, "admin"), account.email),
    );
    return go(url);
  },
});
