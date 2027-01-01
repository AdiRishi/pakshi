import { day } from "@repo/definition/time";
import { refused } from "pakshi";

import { endDeed } from "../deeds/note";
import { clearStudios } from "../handlers/clear-studios";
import { pendingCaller, saveForCaller } from "../people/people";
import { neverChecked } from "../people/studios";
import { foundIn, openPlatform } from "../platform";
import type { Project } from "../projects/projects";
import { isOffline, type RunningProject, wantedOf } from "../projects/record";
import { site } from "../site";

/**
 * Ends a rewind that hasn't begun, because whoever asked for it was removed since. `false` if it has
 * begun in this moment.
 */
async function drop({ id, rewindId }: { readonly id: string; readonly rewindId: string }) {
  const problem =
    "The person who requested this rewind lost access before it began. The records stay as they are.";
  try {
    await site.system.batch((data) => {
      data.rewinds.update(rewindId, { doneAt: site.now(), problem }, { if: { wayBack: null } });
      data.projects.update(id, { rewindId: null }, { if: { rewindId } });
    });
  } catch (error) {
    if (!refused(error, "condition")) throw error;
    return false;
  }
  await endDeed(rewindId, "failed");
  return true;
}

/** Ends every rewind of these people that hasn't begun, such as one of a project that is offline. */
export async function dropRewindsOf(accounts: readonly string[]) {
  const open = site.system.data.projects.all({
    where: { rewindId: { not: null } },
    include: { rewind: true },
  });
  let isDone = true;
  for await (const { id, rewind } of open)
    if (rewind?.wayBack === null && accounts.includes(rewind.askedBy))
      isDone = (await drop({ id, rewindId: rewind.id })) && isDone;
  return isDone;
}

/**
 * Does the open rewind of a project. It gives why it has to wait, or nothing. One that hasn't begun
 * waits for a project that is offline.
 */
export async function takeBack(project: RunningProject, report: (step: string) => Promise<void>) {
  const { rewind } = project;
  if (!rewind || wantedOf(project).state === "deleted") return null;
  const { id, to, bookmark, wayBack, askedBy } = rewind;
  const caller = wayBack === null ? await pendingCaller(project, askedBy, rewind.decision) : null;
  if (wayBack === null) {
    if (isOffline(project)) return null;
    // The removal ends it too, and can have stopped halfway.
    if (!caller) {
      await drop({ id: project.id, rewindId: id });
      return null;
    }
  }
  const outcome = await openPlatform().rewind(project, {
    id,
    at: to,
    bookmark,
    report,
    async note(before) {
      if (caller)
        await saveForCaller(caller, (data) => {
          data.rewinds.update(
            id,
            { wayBack: before, startedAt: site.now() },
            { if: { doneAt: null } },
          );
        });
    },
  });
  if (outcome.status === "later") return outcome;
  await site.system.batch((data) => {
    data.rewinds.update(id, {
      doneAt: site.now(),
      problem: outcome.status === "done" ? outcome.problem : outcome.reason,
    });
    data.projects.update(
      project.id,
      {
        rewindId: null,
        // The earlier records can have somebody on the staff who was removed since.
        staffCheckedAt: neverChecked,
      },
      { if: { rewindId: id } },
    );
  });
  await endDeed(id, outcome.status === "done" && outcome.problem === null ? "done" : "failed");
  await clearStudios.start({}, { id: crypto.randomUUID() });
  return null;
}

const month = 30 * day;

/**
 * What people read about the last one, as long as Cloudflare can still undo it. One that ended before
 * it began changed nothing, so the way back of the one before it still stands. `undo` is only ever its
 * own, because the command takes it for its success.
 */
export async function readLastRewind(projectId: string) {
  const { rewinds } = site.system.data;
  const newest = { orderBy: { askedAt: "desc" }, limit: 1 } as const;
  const [
    {
      items: [last],
    },
    {
      items: [begun],
    },
  ] = await Promise.all([
    rewinds.list({ where: { projectId }, ...newest }),
    rewinds.list({ where: { projectId, wayBack: { not: null } }, ...newest }),
  ]);
  if (!last) return null;
  const { id, to, startedAt, doneAt, problem } = last;
  const first = site.now().getTime() - month;
  const isKept = (time: Date) => time.getTime() > first;
  if (doneAt && !isKept(startedAt ?? doneAt)) return null;
  const undoOf = (one: Pick<typeof last, "to" | "startedAt" | "doneAt" | "problem">) =>
    one.doneAt && one.problem === null && one.startedAt && isKept(one.startedAt)
      ? { to: one.to, doneAt: one.doneAt, undo: one.startedAt }
      : null;
  return {
    id,
    to,
    doneAt,
    undo: undoOf(last)?.undo ?? null,
    problem,
    earlier: doneAt && last.wayBack === null && begun ? undoOf(begun) : null,
  };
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
