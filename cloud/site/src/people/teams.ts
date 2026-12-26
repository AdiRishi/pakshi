import { Refused } from "@repo/cloud-contract";
import { refused } from "pakshi";

import { noteIn } from "../deeds/note";
import { site } from "../site";
import type { By } from "./members";
import { onlyWith } from "./people";

const isTaken = (name: string) =>
  new Refused({ reason: `There is a team called "${name}" already.` });

export async function addTeam({ actor, right }: By, name: string) {
  try {
    return await site.system.batch((data) => {
      onlyWith(data, right);
      noteIn(data, actor, { what: "team.made", about: name });
      return data.teams.create({ name });
    });
  } catch (error) {
    throw refused(error, "duplicate") ? isTaken(name) : error;
  }
}

export async function renameTeam({ actor, right }: By, id: string, name: string) {
  try {
    await site.system.batch((data) => {
      onlyWith(data, right);
      data.teams.update(id, { name });
      noteIn(data, actor, { what: "team.renamed", about: name });
    });
  } catch (error) {
    throw refused(error, "duplicate") ? isTaken(name) : error;
  }
}

/** Its people stay in the organization. The database refuses it for a team that still has a project. */
export async function deleteTeam({ actor, right }: By, id: string) {
  const team = await site.system.data.teams.get({ id });
  if (!team) return;
  if ((await site.system.data.teams.count()) === 1)
    throw new Refused({ reason: "There has to be a team. You can give this one another name." });
  try {
    await site.system.batch((data) => {
      onlyWith(data, right);
      data.teams.delete(id, { forever: true });
      noteIn(data, actor, { what: "team.deleted", about: team.name });
    });
  } catch (error) {
    if (!refused(error, "in_use")) throw error;
    throw new Refused({
      reason: `${team.name} still has websites. Move them to another team first. One that somebody deleted is there until its data goes, a week later.`,
    });
  }
}
