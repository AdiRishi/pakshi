import { Refused } from "@repo/cloud-contract";
import { minute } from "@repo/definition/time";
import { refused, type BatchOf, type RecordOf } from "pakshi";

import { listKeys } from "../command/keys";
import { ignore } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { clearSiteGrants } from "../people/grants";
import { listOwners } from "../people/members";
import { type Asked, findStanding, onlyWhileConnected, onlyWith } from "../people/people";
import { authorize, type By, hasChanged, save } from "../people/save";
import { foundIn, openPlatform, limitTo } from "../platform";
import { site } from "../site";
import { admitSite, checkDestination, inventoryChanged } from "./admission";
import { beginOwnership, endOwnership, finishUsageMove, usageOwner } from "./ownership";
import { retiringPreviews } from "./previews";
import { openToChange } from "./projects";
import { emailDeclined, emailMoved, emailOffer } from "./transfer-emails";

// A transfer changes the project record. The site keeps its data, secrets, domains and Studio.

const noSlot = { transferToId: null, transferId: null, transferUntil: null };

/** The record of a project that no other organization can take over. */
export const noOffer = {
  ...noSlot,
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
  const current = await openToChange(project);
  if (current.ownership !== project.ownership) throw hasChanged();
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
    await moveProject(current, organization, project, there);
    return { organization: organization.name, hasMoved: true, url };
  }
  await save(project, (data) => {
    inventoryChanged(data);
    const offerId = noteIn(data, actor, {
      what: "site.offered",
      project,
      about: organization.name,
    });
    data.projects.update(
      project.id,
      {
        ...noSlot,
        offeredToId: organization.id,
        offerId,
        offeredBy: right.id,
        offeredTerm: right.ownerTerm,
      },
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
    inventoryChanged(data);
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
    inventoryChanged(data);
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
  project: Offered,
  organization: { readonly id: string; readonly name: string },
  sender: By | Asked,
  recipient: By,
) {
  const { id, name, organizationId: from, ownership, version, offerId } = project;
  const { actor } = recipient;
  const saveMove = (write: (data: BatchOf<typeof site.system>) => void) =>
    save(
      recipient,
      (data) => {
        onlyWith(data, sender.right);
        if ("credential" in sender) onlyWhileConnected(data, sender.credential);
        write(data);
      },
      { ifAccountsActive: [{ id: sender.actor.accountId }, { id: actor.accountId }] },
    );

  await checkDestination(organization.id);
  const transferId = crypto.randomUUID();
  const nextOwnership = project.nextOwnership ?? (project.studioOwnership ?? ownership) + 1;
  const unchanged = {
    version,
    transferId: null,
    organizationId: from,
    ownership,
    offerId,
    takenOffline: false,
    dataGoesAt: null,
    rewindId: null,
    restoring: null,
  };
  const reserve = authorize(() =>
    admitSite(organization.id, true, (guard) =>
      saveMove((data) => {
        guard(data);
        if (project.studioClaim)
          data.studioClaims.update(
            project.studioClaim,
            {
              state: "cancelled",
              outcome: "transfer",
              endedAt: site.now(),
              needsNotice: false,
              pending: null,
            },
            { if: { state: { not: "finishing" } } },
          );
        data.projects.update(
          id,
          {
            nextOwnership,
            studioClaim: null,
            transferToId: organization.id,
            transferId,
            transferUntil: new Date(site.now().getTime() + 10 * minute),
          },
          { if: unchanged },
        );
      }),
    ),
  );
  const commit = async () => {
    const outcome = await openPlatform().advanceOwnership({ id, name }, nextOwnership, reserve);
    if (outcome.status === "later")
      throw new Refused({
        reason: "Studio could not confirm the transfer. Try again in a minute.",
      });
    const { synchronized } = foundIn(outcome);
    if (!synchronized && project.newestRelease > 0)
      throw new Refused({
        reason: "Studio did not confirm the ownership change. Check the site before moving it.",
      });

    const reserved = await site.system.data.projects.get({ id });
    if (
      reserved?.transferId !== transferId ||
      reserved.nextOwnership !== nextOwnership ||
      reserved.ownership !== ownership ||
      reserved.offerId !== offerId ||
      reserved.takenOffline ||
      reserved.dataGoesAt ||
      reserved.rewindId ||
      reserved.restoring
    )
      throw hasChanged();

    const [keys, owners, previews] = await Promise.all([
      listKeys(id),
      listOwners(from),
      retiringPreviews(project, reserved.version),
    ]);
    const owner = { organizationId: organization.id, ownership: nextOwnership };
    const after = await openPlatform().updateUsageOwner(await usageOwner(reserved), {
      kind: "pause",
      version: reserved.version,
      ...owner,
    });
    if (after === null) throw hasChanged();
    try {
      await saveMove((data) => {
        inventoryChanged(data);
        const at = new Date(Math.max(site.now().getTime(), after));
        previews.save(data, {
          ...owner,
          nextOwnership: null,
          studioOwnership: null,
          ...noOffer,
        });
        endOwnership(data, project, at);
        beginOwnership(data, { id, ...owner }, at);
        for (const key of keys) data.deployKeys.delete(key.id, { forever: true });
        data.transferCleanups.create({ projectId: id, ownership }, { id: transferId });
        noteIn(data, actor, {
          what: "site.moved",
          project,
          destination: organization.id,
          about: organization.name,
        });
      });
    } finally {
      await finishUsageMove(id, reserved.version);
    }
    return { owners, previews };
  };
  const { owners, previews } = await commit().catch(async (error) => {
    await releaseSlot(id, transferId);
    throw error;
  });
  await finishTransfer(transferId, project, ownership);
  await previews.clear();
  for (const to of new Set([...owners, ...(await listOwners(organization.id))]))
    if (to !== actor.email)
      await emailMoved({ to, by: actor.email, project: name, organization: organization.name });
}

async function releaseSlot(id: string, transferId: string) {
  try {
    await site.system.batch((data) => {
      data.projects.update(id, noSlot, { if: { transferId } });
      inventoryChanged(data);
    });
  } catch (error) {
    if (!refused(error, "condition", "not_found")) throw error;
  }
}

async function finishTransfer(
  cleanup: string,
  { id, name }: Pick<Offered, "id" | "name">,
  ownership: number,
) {
  try {
    foundIn(await openPlatform().closeDoors({ id, name }, String(ownership)));
    await clearSiteGrants({ id, ownership });
    await site.system.data.transferCleanups
      .delete(cleanup, { forever: true })
      .catch(ignore("not_found"));
  } catch (error) {
    console.error(`Could not finish withdrawing access to ${name}. Cleanup will retry.`, error);
  }
}

export async function finishTransfers() {
  const expired = site.system.data.projects.all({ where: { transferUntil: { lte: site.now() } } });
  for await (const { id, transferId } of expired) if (transferId) await releaseSlot(id, transferId);
  const pending = site.system.data.transferCleanups.all({ include: { project: true } });
  for await (const { id, project, ownership } of pending)
    if (project) await finishTransfer(id, project, ownership);
  for (const { projectId, version } of await openPlatform().pausedTransfers())
    await finishUsageMove(projectId, version);
}
