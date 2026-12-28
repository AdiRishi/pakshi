import { Refused } from "@repo/cloud-contract";

import { failWith } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { site } from "../site";
import { onlyWith } from "./people";
import { type By, save } from "./save";

const isTaken = (name: string) =>
  new Refused({ reason: `There is a team called "${name}" already.` });

export async function addTeam({ actor, right }: By, name: string) {
  const id = crypto.randomUUID();
  await site.system
    .batch((data) => {
      onlyWith(data, right);
      noteIn(data, actor, { what: "team.made", team: { id, name } });
      data.teams.create({ name }, { id });
    })
    .catch(failWith(() => isTaken(name), "duplicate"));
  return id;
}

export async function renameTeam({ actor, right }: By, id: string, name: string) {
  await site.system
    .batch((data) => {
      onlyWith(data, right);
      data.teams.update(id, { name });
      noteIn(data, actor, { what: "team.renamed", team: { id, name } });
    })
    .catch(failWith(() => isTaken(name), "duplicate"));
}

/** Its people stay in the organization. The database refuses it for a team that still has a project. */
export async function deleteTeam(by: By, id: string) {
  const team = await site.system.data.teams.get({ id });
  if (!team) return;
  const { items } = await site.system.data.teams.list({ where: { id: { not: id } }, limit: 1 });
  const [other] = items;
  if (!other)
    throw new Refused({ reason: "There has to be a team. You can give this one another name." });
  await save(by, (data) => {
    // An empty update checks existence at commit without overwriting a concurrent rename.
    data.teams.update(other.id, {});
    data.teams.delete(id, { forever: true });
    noteIn(data, by.actor, { what: "team.deleted", team });
  }).catch(
    failWith(
      `${team.name} still has websites. Move them to another team first. One that somebody deleted is there until its data goes, a week later.`,
      "in_use",
    ),
  );
}
