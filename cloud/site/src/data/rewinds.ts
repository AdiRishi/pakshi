import { endDeed } from "../deeds/note";
import { clearStudios } from "../handlers/clear-studios";
import { neverChecked } from "../people/studios";
import { foundIn, openPlatform } from "../platform";
import { previewIsOver } from "../projects/previews";
import type { Project } from "../projects/projects";
import { isOffline, type RunningProject, wantedOf } from "../projects/record";
import { site } from "../site";

/**
 * Does the open rewind of a project. It gives why it has to wait, or nothing. One that hasn't begun
 * waits for a project that is offline.
 */
export async function takeBack(project: RunningProject, report: (step: string) => Promise<void>) {
  const { rewind } = project;
  if (!rewind || wantedOf(project).state === "deleted") return null;
  const { id, to, bookmark, wayBack } = rewind;
  if (wayBack === null && isOffline(project)) return null;
  const outcome = await openPlatform().rewind(project, {
    id,
    at: to,
    bookmark,
    report,
    async note(before) {
      if (wayBack === null)
        await site.system.data.rewinds.update(id, { wayBack: before, startedAt: site.now() });
    },
  });
  if (outcome.status === "later") return outcome;
  await site.system.batch((data) => {
    data.rewinds.update(id, {
      doneAt: site.now(),
      problem: outcome.status === "done" ? outcome.problem : outcome.reason,
    });
    // The definition of a preview may not fit the earlier records.
    const isTakenBack = outcome.status === "done" && outcome.problem === null;
    data.projects.update(
      project.id,
      {
        rewindId: null,
        // The earlier records can have somebody on the staff who was removed since.
        staffCheckedAt: neverChecked,
        ...(isTakenBack && project.previewUntil && previewIsOver()),
      },
      { if: { rewindId: id } },
    );
  });
  await endDeed(id, outcome.status === "done" && outcome.problem === null ? "done" : "failed");
  await clearStudios.start({}, { id: crypto.randomUUID() });
  return null;
}

const month = 30 * 24 * 60 * 60 * 1000;

/** What people read about the last one, as long as Cloudflare can still undo it. */
export async function readLastRewind(projectId: string) {
  const {
    items: [last],
  } = await site.system.data.rewinds.list({
    where: { projectId, askedAt: { gt: new Date(site.now().getTime() - month) } },
    orderBy: { askedAt: "desc" },
    limit: 1,
  });
  if (!last) return null;
  const { id, to, startedAt, doneAt, problem } = last;
  return { id, to, doneAt, undo: doneAt && problem === null ? startedAt : null, problem };
}

const exactly = (time: Date) => ({ gte: time, lte: time });

/**
 * What Cloudflare calls the records of an earlier time. For the moment before a rewind that is
 * written down, so somebody who undoes it gets exactly those.
 */
export async function findBookmark(project: Project, to: Date) {
  const {
    items: [undone],
  } = await site.system.data.rewinds.list({
    where: { projectId: project.id, startedAt: exactly(to) },
    limit: 1,
  });
  if (undone?.wayBack) return undone.wayBack;
  return foundIn(await openPlatform().findMoment(project, to)).bookmark;
}
