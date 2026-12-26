import { redirect } from "@tanstack/react-router";
import { action, field, go, query } from "pakshi";

import { orRefuse, refusals } from "../command/answers";
import { findStanding, openProjectFor } from "../people/people";
import { site } from "../site";
import { linkForOwner, readStatus } from "./projects";
import { cancelOffer, findOfferFor, takeOver, transferProject } from "./transfer";

const one = { name: field.text() };

/** Gives the project to another team at once, or asks its leads. */
export const transfer = action({
  signedIn: true,
  input: { ...one, team: field.text() },
  refusals,
  run: ({ input: { name, team }, account, refuse }) =>
    orRefuse(refuse, async () =>
      transferProject(await openProjectFor(account, name, "lead"), team),
    ),
});

export const takeBack = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => cancelOffer(await openProjectFor(account, input.name, "lead"))),
});

/** What a lead reads before their team takes a project over, or `offer: null` for everybody else. */
export const openOffer = query({
  signedIn: true,
  input: one,
  run: async ({ input: { name }, account }) => {
    const found = await findOfferFor(account.id, name);
    if (!found) {
      const project = await site.system.data.projects.get({ name });
      // Somebody of the team has just taken it.
      if (project && (await findStanding(account.id, project.teamId)))
        throw redirect({ to: "/projects/$name", params: { name } });
      return { email: account.email, offer: null };
    }
    const { offer } = found;
    const { live, address } = await readStatus(found.project);
    return {
      email: account.email,
      offer: {
        by: offer.by.actor.email,
        team: { id: offer.to.id, name: offer.to.name },
        isOnline: live !== null,
        host: new URL(address).host,
      },
    };
  },
});

export const take = action({
  signedIn: true,
  input: { ...one, team: field.text() },
  refusals,
  run: async ({ input: { name, team }, account, refuse }) => {
    await orRefuse(refuse, () => takeOver(account.id, name, team));
    return go(`/projects/${name}`);
  },
});

/** For the person themselves, who then chooses a password in Studio. */
export const becomeOwner = action({
  signedIn: true,
  input: one,
  refusals,
  run: async ({ input, account, refuse }) => {
    const { url } = await orRefuse(refuse, async () =>
      linkForOwner(await openProjectFor(account, input.name, "lead"), account.email),
    );
    return { url };
  },
});
