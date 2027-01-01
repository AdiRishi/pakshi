import { Refused } from "@repo/cloud-contract";
import type { Seen } from "@repo/cloud-projects";
import type { RecordOf } from "pakshi";

import { failWith } from "../data/refusals";
import { noteIn } from "../deeds/note";
import type { By } from "../people/save";
import { neverChecked } from "../people/studios";
import { foundIn, openPlatform } from "../platform";
import { inventoryChanged } from "../projects/admission";
import { beginOwnership, tryRegisterOwner } from "../projects/ownership";
import type { Project } from "../projects/projects";
import { noteLive } from "../projects/record";
import { site } from "../site";

// After a restore of this site from a backup, its records are older than Cloudflare. This brings
// them up to date. It changes nothing for visitors.

type Before = Pick<RecordOf<typeof site.system.data.projects>, "id" | "version" | "wantedBuildId">;

const isChanging = () =>
  new Refused({ reason: "Something happens to it now. Try again in a minute." });

/**
 * Writes down what a project is now. `before` is its record from before the look at Cloudflare. It is
 * refused if something happens to the project, or has happened since.
 */
export async function writeDown(
  { id, version, wantedBuildId }: Before,
  { live, known, goesAt }: Seen,
) {
  const isUnchanged = { version, run: null };
  const project = await site.system.data.projects.get({ id });
  // `noteLive` adds to the history of releases, and an old look would put an old release on top.
  if (project?.version !== version || project.run !== null) throw isChanging();
  const online = live && (await noteLive(id, live));
  // It has been offline since, and only whoever did that knows why.
  const wasTakenOffline = !live && goesAt === null && wantedBuildId !== null;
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
      { if: isUnchanged },
    )
    .catch(failWith(isChanging, "condition", "not_found"));
}

/** The same after a look at Cloudflare. It gives what it found. */
export async function lookAndWriteDown({ id, name }: Pick<Project, "id" | "name">) {
  const before = await site.system.data.projects.get({ id });
  const seen = foundIn(await openPlatform().findLive({ id, name }));
  if (before) await writeDown(before, seen);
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
  const owner = { organizationId, ownership: 0 };
  await site.system
    .batch((data) => {
      inventoryChanged(data);
      data.projects.create({ ...owner, name, staffCheckedAt: neverChecked }, { id });
      beginOwnership(data, { id, ...owner }, site.now());
      noteIn(data, actor, { what: "records.repaired", project: { id, name, organizationId } });
    })
    .catch(failWith("There is a record with this name or this ID already.", "duplicate"));
  await tryRegisterOwner({ id, name, ...owner }, "check");
  const made = await site.system.data.projects.get({ id });
  if (made) await writeDown(made, seen);
}
