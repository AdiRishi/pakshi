import { Refused } from "@repo/cloud-contract";
import type { Seen } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { foundIn, openPlatform } from "../platform";
import { isFull, type Project } from "../projects/projects";
import { noteLive } from "../projects/record";
import { site } from "../site";

// After a restore of this site from a backup, its records are older than Cloudflare. This brings
// them up to date. It changes nothing for visitors.

/** For a record that nothing may follow before somebody has looked at it. */
export const olderThanCloudflare =
  'Its record says something else than what Cloudflare has, as after a restore of Pakshi Cloud. So nothing was changed. "Write down what visitors get" keeps the site as it is now.';

/** Writes down what a project is now. It is refused while something happens to the project. */
export async function writeDown({ id }: Pick<Project, "id">, { live, known, goesAt }: Seen) {
  const project = await site.data.projects.get(id);
  if (!project) return;
  const online = live && (await noteLive(id, live));
  // It has been offline since, and only whoever suspended it knows why.
  const isSuspended = !live && goesAt === null && project.wantedBuildId !== null;
  try {
    await site.data.projects.update(
      id,
      {
        newestRelease: known,
        trouble: null,
        dataGoesAt: goesAt === null ? null : new Date(goesAt),
        ...(goesAt === null && { deletedBy: null }),
        ...(isSuspended && { suspended: true }),
        ...(online && {
          ...online,
          wantedBuildId: online.liveBuildId,
          wantedRuntime: online.liveRuntime,
          suspended: false,
          restoring: null,
        }),
      },
      { if: { run: null } },
    );
  } catch (error) {
    if (refused(error, "full")) throw isFull();
    if (refused(error, "condition"))
      throw new Refused({ reason: "Something happens to it now. Try again in a minute." });
    throw error;
  }
}

/** The same after a look at Cloudflare. It gives what it found. */
export async function takeOver({ id, name }: Pick<Project, "id" | "name">) {
  const seen = foundIn(await openPlatform().findLive({ id, name }));
  await writeDown({ id }, seen);
  return seen;
}

/** Gives a project that Cloudflare has, and no record, to the organization that it belongs to. */
export async function addFromCloudflare(
  organizationId: string,
  { id, name }: { readonly id: string; readonly name: string },
) {
  const seen = foundIn(await openPlatform().findLive({ id, name }));
  if (!seen.known) throw new Refused({ reason: `Cloudflare has no site ${name} with this ID.` });
  try {
    await site.data.projects.create({ organizationId, name }, { id });
  } catch (error) {
    if (refused(error, "duplicate"))
      throw new Refused({ reason: "There is a record with this name or this ID already." });
    if (refused(error, "full")) throw isFull();
    throw error;
  }
  await writeDown({ id }, seen);
}
