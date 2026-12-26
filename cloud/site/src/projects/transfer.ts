import { isAllowed, Refused } from "@repo/cloud-contract";
import { type RecordOf, refused } from "pakshi";

import { endKeysLeftIn, listKeys } from "../command/keys";
import { asLongAsAllowed, noteIn } from "../deeds/note";
import { listLeads } from "../people/members";
import { type Asked, findStanding, type listTeams, onlyWith } from "../people/people";
import { limitTo } from "../platform";
import { site } from "../site";
import { dropPreview, previewIsOver } from "./previews";
import { openToChange } from "./projects";
import { emailMoved, emailOffer } from "./transfer-emails";

// How a project gets to another team. Only its record changes, so its site, data, secrets, domains and
// Studio stay as they are.

/** The record of a project that no other team can take over. */
export const noOffer = { offeredToId: null, offeredBy: null } as const;

/** Where a lead of the other team takes a project over. */
const takeAddress = (name: string) => site.url(`/sites/${name}/take`);

/**
 * Gives the project to another team, if this person leads that one as well. Otherwise a lead there has
 * to accept it, and until then nothing changes.
 */
export async function transferProject(project: Asked, name: string) {
  const { version } = await openToChange(project);
  const { actor, teamId } = project;
  const team = await site.system.data.teams.get({ name: name.trim() });
  if (!team) throw new Refused({ reason: `There is no team called "${name}".` });
  if (team.id === teamId) throw new Refused({ reason: `${project.name} is in ${name} already.` });
  await limitTo(10, "transfer", project.id);
  const url = takeAddress(project.name);
  const there = await findStanding(actor.accountId, team.id);
  if (there && isAllowed(there.role, "lead")) {
    await moveProject({ ...project, version }, team, project);
    return { team: team.name, hasMoved: true, url };
  }
  await saveIf(async () =>
    site.system.batch((data) => {
      onlyWith(data, project.right);
      data.projects.update(
        project.id,
        { offeredToId: team.id, offeredBy: actor.accountId },
        { if: { teamId, takenOffline: false, dataGoesAt: null } },
      );
      noteIn(data, actor, { what: "site.offered", project, about: team.name });
    }),
  );
  for (const to of await listLeads(team.id))
    await emailOffer({ to, by: actor.email, project: project.name, team: team.name, url });
  return { team: team.name, hasMoved: false, url };
}

export async function cancelOffer(project: Asked) {
  const { offeredToId } = (await site.system.data.projects.get({ id: project.id })) ?? {};
  if (!offeredToId) return;
  await asLongAsAllowed(project, () =>
    site.system.batch((data) => {
      onlyWith(data, project.right);
      data.projects.update(project.id, noOffer);
      noteIn(data, project.actor, { what: "site.offer_ended", project });
    }),
  );
}

type Offered = RecordOf<typeof site.system.data.projects>;

/**
 * The offer that the other team can accept now, or `null`. It ends with the role of whoever made it, as
 * their deploy keys do. Otherwise a project could still leave with a friend of theirs.
 */
export async function findOffer(project: Offered) {
  const { offeredToId, offeredBy, takenOffline, dataGoesAt } = project;
  if (offeredToId === null || offeredBy === null || takenOffline || dataGoesAt) return null;
  const [to, by] = await Promise.all([
    site.system.data.teams.get({ id: offeredToId }),
    findStanding(offeredBy, project.teamId),
  ]);
  return to && by && isAllowed(by.role, "lead") ? { to, by } : null;
}

/** What other teams want to give to those that somebody leads. */
export async function listOffers(teams: Awaited<ReturnType<typeof listTeams>>) {
  const led = teams.filter(({ role }) => role !== "developer").map(({ id }) => id);
  const offered = await site.system.data.projects.all({ where: { offeredToId: { in: led } } });
  const offers = await Promise.all(
    offered.map(async (project) => {
      const offer = await findOffer(project);
      return offer && { name: project.name, team: offer.to.name, by: offer.by.actor.email };
    }),
  );
  return offers.flatMap((offer) => offer ?? []);
}

/** The project with this name and its offer, for somebody who leads the team that it is offered to. */
export async function findOfferFor(accountId: string, name: string) {
  const project = await site.system.data.projects.get({ name });
  const offer = project && (await findOffer(project));
  if (!offer) return null;
  const standing = await findStanding(accountId, offer.to.id);
  return standing && isAllowed(standing.role, "lead") ? { project, offer, standing } : null;
}

const hasChanged = () =>
  new Refused({ reason: "Somebody else changed this a moment ago. Load the page again." });

async function saveIf<Saved>(work: () => Promise<Saved>) {
  try {
    return await work();
  } catch (error) {
    if (refused(error, "condition", "not_found", "duplicate")) throw hasChanged();
    throw error;
  }
}

/** Moves the project to the team that it was offered to. `to` is the one that this person has read about. */
export async function takeOver(accountId: string, name: string, to: string) {
  const found = await findOfferFor(accountId, name);
  if (found?.offer.to.id !== to) throw hasChanged();
  const { project, offer, standing } = found;
  await moveProject(project, offer.to, standing);
}

/**
 * Moves a project, and leaves nobody of the earlier team a way in: its deploy keys and its preview end.
 */
async function moveProject(
  project: Pick<Offered, "id" | "name" | "teamId" | "version">,
  team: { readonly id: string; readonly name: string },
  { actor, right }: Pick<Asked, "actor" | "right">,
) {
  const { id, name, teamId: from } = project;
  const [keys, leads] = await Promise.all([listKeys(id), listLeads(from)]);
  await saveIf(async () =>
    site.system.batch((data) => {
      onlyWith(data, right);
      data.projects.update(
        id,
        { teamId: team.id, ...noOffer, ...previewIsOver() },
        { if: { teamId: from, version: project.version } },
      );
      for (const key of keys) data.deployKeys.delete(key.id, { forever: true });
      noteIn(data, actor, { what: "site.moved", project, about: team.name });
    }),
  );
  // One can have been made while the project moved.
  await endKeysLeftIn({ id, teamId: team.id });
  await dropPreview(id);
  for (const to of new Set([...leads, ...(await listLeads(team.id))]))
    if (to !== actor.email)
      await emailMoved({ to, by: actor.email, project: name, team: team.name });
}
