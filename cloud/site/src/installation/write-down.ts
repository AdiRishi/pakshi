import { Refused } from "@repo/cloud-contract";
import type { Seen } from "@repo/cloud-projects";

import { failWith } from "../data/refusals";
import { noteIn } from "../deeds/note";
import type { By } from "../people/save";
import { neverChecked } from "../people/studios";
import { foundIn, openPlatform } from "../platform";
import { beginOwnership, findOwnership } from "../projects/ownership";
import type { Project } from "../projects/projects";
import { noteLive } from "../projects/record";
import { site } from "../site";

// After a restore of this site from a backup, its records are older than Cloudflare. This brings
// them up to date. It changes nothing for visitors.

/** Writes down what a project is now. It is refused while something happens to the project. */
export async function writeDown(
  { id }: Pick<Project, "id" | "name">,
  { live, known, goesAt }: Seen,
) {
  const project = await site.system.data.projects.get({ id });
  if (!project) return;
  const online = live && (await noteLive(id, live));
  // It has been offline since, and only whoever did that knows why.
  const wasTakenOffline = !live && goesAt === null && project.wantedBuildId !== null;
  await site.system.data.projects
    .update(
      id,
      {
        newestRelease: known,
        trouble: null,
        dataGoesAt: goesAt === null ? null : new Date(goesAt),
        ...(goesAt === null && { deletedBy: null }),
        ...(wasTakenOffline && { takenOffline: true }),
        ...(online && {
          ...online,
          wantedBuildId: online.liveBuildId,
          wantedRuntime: online.liveRuntime,
          takenOffline: false,
          restoring: null,
        }),
      },
      { if: { run: null } },
    )
    .catch(failWith("Something happens to it now. Try again in a minute.", "condition"));
}

/** The same after a look at Cloudflare. It gives what it found. */
export async function lookAndWriteDown({ id, name }: Pick<Project, "id" | "name">) {
  const seen = foundIn(await openPlatform().findLive({ id, name }));
  await writeDown({ id, name }, seen);
  return seen;
}

/** Gives a project that Cloudflare has, and no record, to the organization that it belongs to. */
export async function addFromCloudflare(
  { actor }: By,
  organizationId: string,
  { id, name }: { readonly id: string; readonly name: string },
) {
  const seen = foundIn(await openPlatform().findLive({ id, name }));
  if (!seen.known) throw new Refused({ reason: `Cloudflare has no site ${name} with this ID.` });
  const previous = await findOwnership(id, { at: site.now() });
  if (previous && previous.organizationId !== organizationId)
    throw new Refused({ reason: `Restore ${name} to its recorded organization before moving it.` });
  const owner = { organizationId, ownership: previous?.ownership ?? 0 };
  await site.system
    .batch((data) => {
      data.projects.create({ ...owner, name, staffCheckedAt: neverChecked }, { id });
      if (!previous) beginOwnership(data, { id, ...owner }, site.now());
      noteIn(data, actor, { what: "records.repaired", project: { id, name, organizationId } });
    })
    .catch(failWith("There is a record with this name or this ID already.", "duplicate"));
  await writeDown({ id, name }, seen);
}
