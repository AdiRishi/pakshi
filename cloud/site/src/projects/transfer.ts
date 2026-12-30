import { Refused } from "@repo/cloud-contract";
import type { RecordOf } from "pakshi";

import { listKeys } from "../command/keys";
import { noteIn } from "../deeds/note";
import { clearSiteGrants } from "../people/grants";
import { listOwners } from "../people/members";
import { type Asked, findStanding, onlyWhileConnected, onlyWith } from "../people/people";
import { type By, hasChanged, save } from "../people/save";
import { foundIn, openPlatform, limitTo } from "../platform";
import { site } from "../site";
import { retiringPreviews } from "./previews";
import { openToChange } from "./projects";
import { emailDeclined, emailMoved, emailOffer } from "./transfer-emails";

// A transfer changes the project record. The site keeps its data, secrets, domains and Studio.

/** The record of a project that no other organization can take over. */
export const noOffer = {
  offeredToId: null,
  offerId: null,
  offeredBy: null,
  offeredTerm: null,
} as const;

/** Where an owner of the other organization takes a project over. */
const takeAddress = (name: string) => site.url(`/sites/${name}/take`);

/**
 * Gives the project to another organization, if this person owns that one as well. Otherwise an owner there has
 * to accept it, and until then nothing changes.
 */
export async function transferProject(project: Asked, name: string) {
  const { version } = await openToChange(project);
  const { actor, organizationId, right } = project;
  if (right.from !== "memberships" || right.role !== "owner") throw hasChanged();
  const organization = await site.system.data.organizations.get({ name: name.trim() });
  if (!organization) throw new Refused({ reason: `There is no organization called "${name}".` });
  if (organization.id === organizationId)
    throw new Refused({ reason: `${project.name} is in ${name} already.` });
  await limitTo(10, "transfer", project.id);
  const url = takeAddress(project.name);
  const there = await findStanding(actor.accountId, organization.id);
  if (there && there.role === "owner") {
    await moveProject({ ...project, version }, organization, project, there);
    return { organization: organization.name, hasMoved: true, url };
  }
  await save(project, (data) => {
    const offerId = noteIn(data, actor, {
      what: "site.offered",
      project,
      about: organization.name,
    });
    data.projects.update(
      project.id,
      { offeredToId: organization.id, offerId, offeredBy: right.id, offeredTerm: right.ownerTerm },
      { if: { organizationId, takenOffline: false, dataGoesAt: null } },
    );
  });
  for (const to of await listOwners(organization.id))
    await emailOffer({
      to,
      by: actor.email,
      project: project.name,
      organization: organization.name,
      url,
    });
  return { organization: organization.name, hasMoved: false, url };
}

export async function cancelOffer(project: Asked, offerId: string | null) {
  if (offerId === null) return;
  await save(project, (data) => {
    data.projects.update(project.id, noOffer, {
      if: { organizationId: project.organizationId, offerId },
    });
    noteIn(data, project.actor, { what: "site.offer_ended", project });
  });
}

type Offered = RecordOf<typeof site.system.data.projects>;

/**
 * An offer is valid only during the membership and owner term that made it.
 */
export async function findOffer(project: Offered) {
  const { offeredToId, offerId, takenOffline, dataGoesAt } = project;
  if (offeredToId === null || offerId === null || takenOffline || dataGoesAt) return null;
  const [from, to, deed] = await Promise.all([
    site.system.data.organizations.get({ id: project.organizationId }),
    site.system.data.organizations.get({ id: offeredToId }),
    site.system.data.deeds.get({ id: offerId }),
  ]);
  if (!from || !to || !deed?.person || deed.organization !== from.id) return null;
  const by = await findStanding(deed.person, from.id);
  if (
    !by ||
    by.role !== "owner" ||
    by.right.id !== project.offeredBy ||
    by.right.ownerTerm !== project.offeredTerm
  )
    return null;
  return { id: offerId, from, to, by, at: deed.createdAt };
}

/** What other organizations want to give to those that somebody owns. */
export async function listOffers(accountId: string, organizationId?: string) {
  const owners = await site.system.data.memberships.all({
    where: { accountId, role: "owner", ...(organizationId && { organizationId }) },
  });
  const led = owners.map((owner) => owner.organizationId);
  const offered = await site.system.data.projects.all({ where: { offeredToId: { in: led } } });
  const offers = await Promise.all(
    offered.map(async (project) => {
      const offer = await findOffer(project);
      if (!offer) return null;
      const { from, to, by } = offer;
      return { name: project.name, from: from.name, organization: to.name, by: by.actor.email };
    }),
  );
  return offers.flatMap((offer) => offer ?? []);
}

/** The project with this name and its offer, for somebody who owns the organization that it is offered to. */
export async function findOfferFor(accountId: string, name: string) {
  const project = await site.system.data.projects.get({ name });
  const offer = project && (await findOffer(project));
  if (!offer) return null;
  const standing = await findStanding(accountId, offer.to.id);
  return standing && standing.role === "owner" ? { project, offer, standing } : null;
}

/** The site stays where it is, and whoever offered it hears of that. */
export async function declineOffer(accountId: string, name: string, offerId: string) {
  const found = await findOfferFor(accountId, name);
  if (found?.offer.id !== offerId) throw hasChanged();
  const { project, offer, standing } = found;
  const { actor } = standing;
  await save(standing, (data) => {
    data.projects.update(project.id, noOffer, {
      if: { organizationId: project.organizationId, offerId },
    });
    noteIn(data, actor, { what: "site.offer_declined", project, about: offer.to.name });
  });
  await emailDeclined({
    to: offer.by.actor.email,
    by: actor.email,
    project: name,
    organization: offer.to.name,
  });
}

export async function takeOver(accountId: string, name: string, offerId: string) {
  const found = await findOfferFor(accountId, name);
  if (found?.offer.id !== offerId) throw hasChanged();
  const { project, offer, standing } = found;
  await moveProject(project, offer.to, offer.by, standing);
  return offer.to.id;
}

/**
 * Moving the project ends the previous organization's grants, deploy keys and previews.
 */
async function moveProject(
  project: Pick<Offered, "id" | "name" | "organizationId" | "version" | "offerId" | "ownership">,
  organization: { readonly id: string; readonly name: string },
  sender: By | Asked,
  recipient: By,
) {
  const { id, name, organizationId: from, version } = project;
  const { actor } = recipient;
  const [keys, owners, previews] = await Promise.all([
    listKeys(id),
    listOwners(from),
    retiringPreviews(project, version),
  ]);
  await save(
    recipient,
    (data) => {
      onlyWith(data, sender.right);
      if ("credential" in sender) onlyWhileConnected(data, sender.credential);
      previews.save(data, { organizationId: organization.id, ownership: { add: 1 }, ...noOffer });
      for (const key of keys) data.deployKeys.delete(key.id, { forever: true });
      noteIn(data, actor, { what: "site.moved", project, about: organization.name });
    },
    { ifAccountsActive: [{ id: sender.actor.accountId }, { id: recipient.actor.accountId }] },
  );
  foundIn(await openPlatform().closeDoors(project, String(project.ownership)));
  await previews.clear();
  await clearSiteGrants(project);
  for (const to of new Set([...owners, ...(await listOwners(organization.id))]))
    if (to !== actor.email)
      await emailMoved({ to, by: actor.email, project: name, organization: organization.name });
}
