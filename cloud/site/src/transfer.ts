import { Refused } from "@repo/cloud-contract";
import { type RecordOf, refused } from "pakshi";

import { readEmail } from "./email-address";
import { createOrganization, findRole, listOrganizations } from "./people";
import { limitTo } from "./platform";
import { isFull, openToChange, type Project } from "./projects";
import { site } from "./site";

// How a project gets to the organization of somebody else. Only its record changes, so its site,
// data, secrets, domains and Studio stay as they are.

const noOffer = { offeredTo: null, offeredBy: null, offerEndsAt: null } as const;
const week = 7 * 24 * 60 * 60 * 1000;

/** Where somebody takes a project over. It says nothing secret, because it opens for one person. */
export const takeAddress = (name: string) => site.url(`/projects/${name}/take`);

/** Lets one person take the project over. It replaces an earlier offer, and changes nothing else. */
export async function offerProject(project: Project, to: string, accountId: string) {
  await openToChange(project);
  const email = readEmail(to);
  const by = await site.accounts.get(accountId);
  if (!by || email === by.email)
    throw new Refused({
      reason: "This is your own address. Name the person who gets the project.",
    });
  await limitTo(10, "offer of a project", project.organizationId);
  const { id: offeredTo } = await site.accounts.add({ email, guest: true });
  const until = new Date(site.now().getTime() + week);
  await site.data.projects.update(project.id, { offeredTo, offeredBy: by.id, offerEndsAt: until });
  const url = takeAddress(project.name);
  await site.email.send({
    to: email,
    subject: `${by.email} wants to hand ${project.name} over to you`,
    text: `${by.email} made the website ${project.name} on Pakshi Cloud and wants to hand it over to you. You then decide who works on it.\n\nThis page says what you get, and nothing changes before you confirm it there. Sign in with this email address, ${email}. You get a code by email, so you don't need a password:\n\n${url}\n\nThe offer ends in a week. If you didn't expect this email, you can ignore it.`,
  });
  return { email, url, until };
}

export async function cancelOffer({ id }: Project) {
  await site.data.projects.update(id, noOffer);
}

type Offered = RecordOf<typeof site.data.projects>;

/**
 * The offer that somebody can accept now, or `null`. It ends with the admin role of whoever made it,
 * as their deploy keys do. Otherwise a project could still leave with a friend of theirs.
 */
export async function findOffer(project: Offered) {
  const { offeredTo, offeredBy, offerEndsAt, suspended, dataGoesAt } = project;
  if (offeredTo === null || offeredBy === null || offerEndsAt === null) return null;
  if (offerEndsAt <= site.now() || suspended || dataGoesAt) return null;
  const [to, by, role] = await Promise.all([
    site.accounts.get(offeredTo),
    site.accounts.get(offeredBy),
    findRole(offeredBy, project),
  ]);
  return to && by && role === "admin" ? { to, by, until: offerEndsAt } : null;
}

/** The project with this name and its offer, if that is for this account. */
export async function findOfferFor(accountId: string, name: string) {
  const project = await site.data.projects.get({ name });
  const offer = project && (await findOffer(project));
  return project && offer?.to.id === accountId ? { project, offer } : null;
}

/** The organizations into which somebody can take a project. If there is none, they get one. */
export async function listNewHomes(accountId: string, project: Project) {
  const all = await listOrganizations(accountId);
  return all.filter(({ id, role }) => role === "admin" && id !== project.organizationId);
}

/** Nobody whom an earlier organization has invited to the project alone may come back with it. */
async function forgetMembers(projectId: string, organizationId: string) {
  const all = site.data.projectMemberships.all({ where: { projectId, organizationId } });
  for await (const { id } of all) await site.data.projectMemberships.delete(id, { forever: true });
}

const hasChanged = () =>
  new Refused({ reason: "The offer has changed a moment ago. Load the page again." });

/** Moves the project to an organization of the person to whom it was offered. */
export async function takeOver(
  account: { readonly id: string; readonly email: string; readonly name: string | null },
  name: string,
  {
    until,
    organizationId,
    keepsGiver,
  }: {
    /** When the offer ends that this person has read. A newer one can be from somebody else. */
    readonly until: Date;
    /** `null` for somebody who is in none as an admin. */
    readonly organizationId: string | null;
    /** Whoever offered it stays as a developer of this project. */
    readonly keepsGiver: boolean;
  },
) {
  const found = await findOfferFor(account.id, name);
  if (found?.offer.until.getTime() !== until.getTime()) throw hasChanged();
  const { project, offer } = found;
  const { id, organizationId: from } = project;
  const homes = await listNewHomes(account.id, project);
  if (organizationId === null ? homes.length : !homes.some((home) => home.id === organizationId))
    throw hasChanged();
  const hadOne = await site.data.organizations.get({ madeFor: account.id });
  const { items: keys } = await site.data.deployKeys.list({
    where: { projectId: id },
    limit: 100,
  });
  if (organizationId !== null) await forgetMembers(id, organizationId);
  try {
    await site.batch((data) => {
      const to =
        organizationId ??
        createOrganization(data, account, {
          madeFor: hadOne ? null : account.id,
          projectLimit: 1,
        });
      data.projects.update(
        id,
        { organizationId: to, ...noOffer },
        {
          if: {
            organizationId: from,
            offeredTo: account.id,
            offerEndsAt: { gte: until, lte: until },
            suspended: false,
            dataGoesAt: null,
          },
        },
      );
      for (const key of keys) data.deployKeys.delete(key.id, { forever: true });
      if (keepsGiver)
        data.projectMemberships.create({
          accountId: offer.by.id,
          projectId: id,
          organizationId: to,
          role: "developer",
        });
    });
  } catch (error) {
    if (refused(error, "full")) throw isFull();
    if (refused(error, "condition", "not_found", "duplicate")) throw hasChanged();
    throw error;
  }
  await forgetMembers(id, from);
  await site.email.send({
    to: offer.by.email,
    subject: `${account.email} has taken over ${name}`,
    text: `${account.email} is the admin of ${name} on Pakshi Cloud now. The site goes on as it was.\n\n${
      keepsGiver
        ? "You are a developer of it: you can still deploy it, go back to an earlier release and get its source."
        : "You and everybody else who worked on it can't open or deploy it any more."
    } Its deploy keys have ended.\n\nThe project doesn't count for your organization any more, so you have room for another one.`,
  });
}
