import { currentBookmark, findBookmark, rewindDatabase, travelTo } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { holding } from "./lease.ts";
import { openLive } from "./live-runtime.ts";
import type { Project } from "./platform.ts";

/** Finds what D1 still knows of a project's database at a time, before anybody wants it back. */
export const findMoment = Effect.fn("findMoment")(function* (project: Project, at: Date) {
  const { database } = yield* openLive(project);
  return { bookmark: yield* findBookmark(database, at) };
});

/**
 * Takes the records of a project back. Right before anything is touched, `note` hears the state from
 * before, which has to be kept: if this stops halfway, the next try goes there first as `wayBack`,
 * and starts again.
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
    yield* note(wayBack ?? (yield* currentBookmark(database)));
    if (wayBack !== null) yield* travelTo(database, wayBack);
    yield* rewindDatabase(database, {
      at,
      bookmark,
      // With a new key each time.
      openRuntime: Effect.map(openLive(project), ({ runtime }) => runtime),
    });
    return {};
  });
  return yield* holding(project, work);
});
