import type { RecordOf } from "pakshi";

import { openPlatform } from "./platform";
import type { Project } from "./projects";
import { site } from "./site";

/**
 * Does the open rewind of a project. It gives why it has to wait, or nothing. Each try interrupts the
 * site, so whatever stops one after it began ends the rewind, and the records are as before.
 */
export async function takeBack(
  project: Project,
  { id, to, bookmark, wayBack }: RecordOf<typeof site.data.rewinds>,
  report: (step: string) => Promise<void>,
) {
  let hasBegun = false;
  const work = async () => {
    try {
      return await openPlatform().rewind(project, {
        at: to,
        bookmark,
        wayBack,
        report,
        async note(before) {
          hasBegun = true;
          if (wayBack === null)
            await site.data.rewinds.update(id, { wayBack: before, startedAt: site.now() });
        },
      });
    } catch (error) {
      if (!hasBegun) throw error;
      console.error(`The platform failed at a rewind of project ${project.name}.`, error);
      const reason = "Pakshi Cloud had a problem of its own, and we look at it.";
      return { status: "refused", reason } as const;
    }
  };
  const outcome = await work();
  if (outcome.status === "later" && !hasBegun) return outcome;
  await site.batch((data) => {
    data.rewinds.update(id, {
      doneAt: site.now(),
      problem: outcome.status === "done" ? null : outcome.reason,
    });
    data.projects.update(project.id, { rewindId: null });
  });
  return null;
}

const month = 30 * 24 * 60 * 60 * 1000;

/** What people read about the last one, as long as D1 can still undo it. */
export async function readLastRewind(projectId: string) {
  const {
    items: [last],
  } = await site.data.rewinds.list({
    where: { projectId, askedAt: { gt: new Date(site.now().getTime() - month) } },
    orderBy: { askedAt: "desc" },
    limit: 1,
  });
  if (!last) return null;
  const { to, startedAt, doneAt, problem } = last;
  return { to, undo: doneAt && problem === null ? startedAt : null, problem };
}
