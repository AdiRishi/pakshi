import { openPlatform } from "../platform";
import type { Project } from "../projects/projects";
import { atRest } from "../projects/record";
import { site } from "../site";

/**
 * Asks a project's Studio whether somebody is an owner there. A link makes nobody one before somebody has
 * opened it, so only Studio knows.
 */
export async function lookForOwner({ id, name }: Pick<Project, "id" | "name">) {
  try {
    const outcome = await openPlatform().removePeople({ id, name }, { accounts: [], emails: [] });
    if (outcome.status === "done")
      await site.system.data.projects.update(id, { needsOwner: !outcome.hasOwner });
  } catch (error) {
    // Something else happens to it now. The job asks again.
    console.error(`Nobody can say whether ${name} has an owner.`, error);
  }
}

/** For the projects that had none when somebody looked last. */
export async function lookForOwners() {
  const projects = site.system.data.projects.all({ where: { ...atRest, needsOwner: true } });
  for await (const project of projects) await lookForOwner(project);
}
