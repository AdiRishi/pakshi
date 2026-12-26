import { Refused } from "@repo/cloud-contract";
import type { Seen } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { noteIn } from "../deeds/note";
import type { By } from "../people/save";
import { neverChecked } from "../people/studios";
import { foundIn, openPlatform } from "../platform";
import { previewIsOver } from "../projects/previews";
import type { Project } from "../projects/projects";
import { noteLive } from "../projects/record";
import { findCommit } from "../projects/source";
import { site } from "../site";

// After a restore of this site from a backup, its records are older than Cloudflare. This brings
// them up to date. It changes nothing for visitors.

/** For a record that nothing may follow before somebody has looked at it. */
export const olderThanCloudflare =
  'Its record says something else than what Cloudflare has, as after a restore of this website. So nothing was changed. "Keep what visitors get" writes down what is there now.';

async function noteSource(project: Pick<Project, "id" | "name">, hash: string) {
  const build = await site.system.data.builds.get({ projectId: project.id, hash });
  if (!build || build.commit !== null) return;
  const commit = await findCommit(project, hash);
  if (commit !== null) await site.system.data.builds.update(build.id, { commit });
}

/** Writes down what a project is now. It is refused while something happens to the project. */
export async function writeDown(
  { id, name }: Pick<Project, "id" | "name">,
  { live, known, goesAt, preview }: Seen,
) {
  const project = await site.system.data.projects.get({ id });
  if (!project) return;
  const online = live && (await noteLive(id, live));
  if (live) await noteSource({ id, name }, live.build);
  // It has been offline since, and only whoever did that knows why.
  const wasTakenOffline = !live && goesAt === null && project.wantedBuildId !== null;
  try {
    await site.system.data.projects.update(
      id,
      {
        newestRelease: known,
        trouble: null,
        ...(preview !== project.previewAddress && previewIsOver()),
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
    );
  } catch (error) {
    if (refused(error, "condition"))
      throw new Refused({ reason: "Something happens to it now. Try again in a minute." });
    throw error;
  }
}

/** The same after a look at Cloudflare. It gives what it found. */
export async function lookAndWriteDown({ id, name }: Pick<Project, "id" | "name">) {
  const seen = foundIn(await openPlatform().findLive({ id, name }));
  await writeDown({ id, name }, seen);
  return seen;
}

/** Gives a project that Cloudflare has, and no record, to the team that it belongs to. */
export async function addFromCloudflare(
  { actor }: By,
  teamId: string,
  { id, name }: { readonly id: string; readonly name: string },
) {
  const seen = foundIn(await openPlatform().findLive({ id, name }));
  if (!seen.known) throw new Refused({ reason: `Cloudflare has no site ${name} with this ID.` });
  try {
    await site.system.data.projects.create({ teamId, name, staffCheckedAt: neverChecked }, { id });
  } catch (error) {
    if (refused(error, "duplicate"))
      throw new Refused({ reason: "There is a record with this name or this ID already." });
    throw error;
  }
  await writeDown({ id, name }, seen);
  const project = { id, name, teamId };
  await site.system.batch((data) => noteIn(data, actor, { what: "records.repaired", project }));
}
