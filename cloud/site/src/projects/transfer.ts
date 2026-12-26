import { Refused } from "@repo/cloud-contract";
import { type RecordOf, refused } from "pakshi";

import { endKeysLeftIn, listKeys } from "../command/keys";
import { readEmail } from "../people/email-address";
import { addAccount, listAdmins } from "../people/members";
import { createOrganization, findRole, listOrganizations } from "../people/people";
import { limitTo } from "../platform";
import { site } from "../site";
import { dropPreview, previewIsOver } from "./previews";
import { isFull, openToChange, type Project } from "./projects";

// How a project gets to the organization of somebody else. Only its record changes, so its site,
// data, secrets, domains and Studio stay as they are.

/** The record of a project that nobody can take over. */
export const noOffer = { offeredTo: null, offeredBy: null, offerEndsAt: null } as const;
const week = 7 * 24 * 60 * 60 * 1000;

/** Where somebody takes a project over. It says nothing secret, because it opens for one person. */
export const takeAddress = (name: string) => site.url(`/projects/${name}/take`);

/** Lets one person take the project over. It replaces an earlier offer, and changes nothing else. */
export async function offerProject(project: Project, to: string, accountId: string) {
  await openToChange(project);
  const email = readEmail(to);
  const by = await site.system.accounts.get({ id: accountId });
  if (!by || email === by.email)
    throw new Refused({
      reason: "This is your own address. Name the person who gets the project.",
    });
  await limitTo(10, "offer of a project", project.organizationId);
  const { id: offeredTo } = await addAccount(project.organizationId, email);
  const until = new Date(site.now().getTime() + week);
  await site.system.data.projects.update(project.id, {
    offeredTo,
    offeredBy: by.id,
    offerEndsAt: until,
  });
  const url = takeAddress(project.name);
  await site.system.email.send({
    to: email,
    subject: `${by.email} wants to hand ${project.name} over to you`,
    text: `${by.email} made the website ${project.name} on Pakshi Cloud and wants to hand it over to you. You then decide who works on it.\n\nThis page says what you get, and nothing changes before you confirm it there. Sign in with this email address, ${email}. You get a code by email, so you don't need a password:\n\n${url}\n\nThe offer ends in a week. If you didn't expect this email, you can ignore it.`,
  });
  for (const admin of await listAdmins(project))
    if (admin !== by.email && admin !== email)
      await site.system.email.send({
        to: admin,
        subject: `${by.email} offers ${project.name} to ${email}`,
        text: `${by.email} offers the project ${project.name} to ${email}, who can take it over within a week. You and everybody else who works on it can't open or deploy it any more then.\n\nIf that isn't right, take the offer back here:\n\n${site.url(`/projects/${project.name}/hand-over`)}`,
      });
  return { email, url, until };
}

export async function cancelOffer({ id }: Project) {
  await site.system.data.projects.update(id, noOffer);
}

type Offered = RecordOf<typeof site.system.data.projects>;

/**
 * The offer that somebody can accept now, or `null`. It ends with the admin role of whoever made it,
 * as their deploy keys do. Otherwise a project could still leave with a friend of theirs.
 */
export async function findOffer(project: Offered) {
  const { offeredTo, offeredBy, offerEndsAt, suspended, dataGoesAt } = project;
  if (offeredTo === null || offeredBy === null || offerEndsAt === null) return null;
  if (offerEndsAt <= site.now() || suspended || dataGoesAt) return null;
  const [to, by, role] = await Promise.all([
    site.system.accounts.get({ id: offeredTo }),
    site.system.accounts.get({ id: offeredBy }),
    findRole(offeredBy, project),
  ]);
  return to && by && role === "admin" ? { to, by, until: offerEndsAt } : null;
}

/** The project with this name and its offer, if that is for this account. */
export async function findOfferFor(accountId: string, name: string) {
  const project = await site.system.data.projects.get({ name });
  const offer = project && (await findOffer(project));
  return project && offer?.to.id === accountId ? { project, offer } : null;
}

/** The organizations into which somebody can take a project. If there is none, they get one. */
export async function listNewHomes(accountId: string, project: Project) {
  const all = await listOrganizations(accountId);
  return all.filter(({ id, role }) => role === "admin" && id !== project.organizationId);
}

/** So that nobody whom an earlier organization has invited to the project alone comes back with it. */
async function forgetMembers(projectId: string, organizationId: string) {
  const all = site.system.data.projectMemberships.all({ where: { projectId, organizationId } });
  for await (const { id } of all)
    await site.system.data.projectMemberships.delete(id, { forever: true });
}

/**
 * What an earlier organization leaves in a project that has moved. None of it gives anybody a way in,
 * so it can come after the move.
 */
async function clearAfter(from: string, project: Project) {
  await forgetMembers(project.id, from);
  // One can have been made while the project moved.
  await endKeysLeftIn(project);
  await dropPreview(project.id);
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
  const hadOne = await site.system.data.organizations.get({ madeFor: account.id });
  const [keys, admins] = await Promise.all([listKeys(id), listAdmins(project)]);
  if (organizationId !== null) await forgetMembers(id, organizationId);
  try {
    await site.system.batch((data) => {
      const to =
        organizationId ??
        createOrganization(data, account, {
          madeFor: hadOne ? null : account.id,
          projectLimit: 1,
        });
      data.projects.update(
        id,
        { organizationId: to, ...noOffer, ...previewIsOver() },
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
  const moved = await site.system.data.projects.get({ id });
  if (moved) await clearAfter(from, moved);
  await tellAll(name, { to: account.email, by: offer.by.email, admins, keepsGiver });
}

/**
 * Moves a project for the operator. After a restore of this site, one that changed hands since the
 * backup is back in the organization that gave it away.
 */
export async function moveProject({ id, organizationId: from }: Project, to: string) {
  const keys = await listKeys(id);
  try {
    await site.system.batch((data) => {
      data.projects.update(
        id,
        { organizationId: to, ...noOffer, ...previewIsOver() },
        { if: { organizationId: from } },
      );
      for (const key of keys) data.deployKeys.delete(key.id, { forever: true });
    });
  } catch (error) {
    if (refused(error, "full")) throw isFull();
    if (refused(error, "condition", "not_found")) throw hasChanged();
    throw error;
  }
  const moved = await site.system.data.projects.get({ id });
  if (moved) await clearAfter(from, moved);
}

/** Tells everybody who had a say in the project, and the new admin what only they can do. */
async function tellAll(
  name: string,
  {
    to,
    by,
    admins,
    keepsGiver,
  }: {
    readonly to: string;
    readonly by: string;
    /** Those of the earlier organization. */
    readonly admins: readonly string[];
    readonly keepsGiver: boolean;
  },
) {
  await site.system.email.send({
    to,
    subject: `${name} is yours, and this is left to do`,
    text: `You are the admin of ${name} on Pakshi Cloud now. A few things are left that only you can do, such as an account in Studio and new keys for payments. This page has the list, and you can come back to it:\n\n${site.url(`/projects/${name}/taken`)}\n\n${by} gave it to you and can answer your questions about it.`,
  });
  for (const admin of new Set([by, ...admins])) {
    if (admin === to) continue;
    const isKept = keepsGiver && admin === by;
    await site.system.email.send({
      to: admin,
      subject: `${to} has taken over ${name}`,
      text: `${to} is the admin of ${name} on Pakshi Cloud now.${admin === by ? "" : ` ${by} offered it to them.`} The site goes on as it was.\n\n${
        isKept
          ? "You are a developer of it: you can still deploy it, go back to an earlier release and get its source."
          : "You can't open or deploy it any more."
      } Its deploy keys have ended.\n\nThe project doesn't count for your organization any more, so there is room for another one.`,
    });
  }
}
