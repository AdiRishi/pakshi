import { currentBookmark, findBookmark, rewindDatabase, travelTo } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { holding } from "./lease.ts";
import { openLive } from "./live-runtime.ts";
import { isRefusal } from "./outcome.ts";
import type { Project } from "./platform.ts";

/** Finds what D1 still knows of a project's database at a time, before anybody wants it back. */
export const findMoment = Effect.fn("findMoment")(function* (project: Project, at: Date) {
  const { database } = yield* openLive(project);
  return { bookmark: yield* findBookmark(database, at) };
});

/**
 * Takes the records of a project back. Right before anything is touched, `note` hears the state from
 * before, which has to be kept: if this stops halfway, the next try goes there first as `wayBack`,
 * and starts again. A rewind that failed after that gives its `problem`. If today's records aren't
 * back then, somebody has to call `returnTo`.
 */
export const rewind = Effect.fn("rewind")(function* (
  project: Project,
  {
    at,
    bookmark,
    wayBack,
    note,
  }: {
    readonly at: Date;
    /** From `findMoment`. */
    readonly bookmark: string;
    readonly wayBack: string | null;
    readonly note: (wayBack: string) => Effect.Effect<void>;
  },
) {
  const work = Effect.gen(function* () {
    const { database } = yield* openLive(project);
    const before = wayBack ?? (yield* currentBookmark(database));
    yield* note(before);
    return yield* Effect.gen(function* () {
      if (wayBack !== null) yield* travelTo(database, wayBack);
      yield* rewindDatabase(database, {
        at,
        bookmark,
        wayBack: before,
        // With a new key each time.
        openRuntime: Effect.map(openLive(project), ({ runtime }) => runtime),
      });
      return { problem: null, isBack: false };
    }).pipe(
      Effect.tapError((error) => Effect.logError(`A rewind of ${project.name} failed`, error)),
      Effect.catch((error) =>
        Effect.succeed({
          problem: isRefusal(error)
            ? error.message
            : "Pakshi Cloud had a problem of its own, and we look at it.",
          // Another try that failed at its first step has left the records of the earlier time.
          isBack: error._tag !== "NotTakenBack" && wayBack === null,
        }),
      ),
    );
  });
  return yield* holding(project, work);
});

/** Brings the records back that a project had before a rewind. It is safe to repeat. */
export const returnTo = Effect.fn("returnTo")(function* (project: Project, wayBack: string) {
  const { database } = yield* openLive(project);
  yield* holding(project, travelTo(database, wayBack));
  return {};
});
