import { currentBookmark, findState, rewindDatabase, travelTo } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readObject, writeObject } from "./account/bucket.ts";
import { folderOf } from "./builds/store.ts";
import { holding } from "./lease.ts";
import { openLive } from "./live-runtime.ts";
import { isRefusal, Later } from "./outcome.ts";
import type { Project } from "./platform.ts";

/**
 * Finds what D1 still knows of a project's database at a time, before anybody wants it back. `at` is
 * the moment that it is from, up to some minutes earlier.
 */
export const findMoment = Effect.fn("findMoment")(function* (project: Project, at: Date) {
  const { database } = yield* openLive(project);
  return yield* findState(database, at);
});

/**
 * How far a rewind is. It is kept in the bucket, because the Cloud site can be restored from a backup
 * in which the rewind is still open, and may never do it a second time then.
 */
const Written = Schema.fromJsonString(
  Schema.Struct({
    /** What D1 calls the state from before. */
    wayBack: Schema.String,
    /** Why it failed. Today's records have to come back then. */
    problem: Schema.NullOr(Schema.String),
    isOver: Schema.Boolean,
  }),
);

/** Where the progress of one rewind is. */
const openProgress = (project: Project, id: string) => {
  const key = `${folderOf(project)}rewinds/${id}.json`;
  return {
    read: Effect.gen(function* () {
      const found = yield* readObject(key);
      if (!found) return null;
      const text = new TextDecoder().decode(found.bytes);
      return yield* Effect.orDie(Schema.decodeEffect(Written)(text));
    }),
    write: Effect.fnUntraced(function* (progress: typeof Written.Type) {
      const text = yield* Effect.orDie(Schema.encodeEffect(Written)(progress));
      yield* writeObject(key, new TextEncoder().encode(text));
    }),
  };
};

/**
 * Takes the records of a project back. It gives why that failed, or `null`, and in both cases the
 * site has records that fit it. It can stop anywhere, and the same call goes on. Once it is over, the
 * same `id` changes nothing any more. Right before anything is touched, `note` hears what D1 calls
 * the state from before.
 */
export const rewind = Effect.fn("rewind")(function* (
  project: Project,
  {
    id,
    at,
    bookmark,
    note,
  }: {
    readonly id: string;
    readonly at: Date;
    /** From `findMoment`. */
    readonly bookmark: string;
    readonly note: (wayBack: string) => Effect.Effect<void>;
  },
) {
  const progress = openProgress(project, id);
  const work = Effect.gen(function* () {
    const before = yield* progress.read;
    if (before?.isOver) {
      yield* note(before.wayBack);
      return { problem: before.problem };
    }
    const { database } = yield* openLive(project);
    const wayBack = before?.wayBack ?? (yield* currentBookmark(database));
    if (!before) yield* progress.write({ wayBack, problem: null, isOver: false });
    yield* note(wayBack);
    if (before) yield* travelTo(database, wayBack);

    const end = Effect.fnUntraced(function* (problem: string | null) {
      yield* progress.write({ wayBack, problem, isOver: true });
      return { problem };
    });
    if (before && before.problem !== null) return yield* end(before.problem);
    const problem = yield* rewindDatabase(database, {
      at,
      bookmark,
      wayBack,
      // With a new key each time.
      openRuntime: Effect.map(openLive(project), ({ runtime }) => runtime),
    }).pipe(
      Effect.as(null),
      Effect.catch(
        Effect.fnUntraced(function* (error) {
          yield* Effect.logError(`A rewind of ${project.name} failed`, error);
          const problem = isRefusal(error)
            ? error.message
            : "Pakshi Cloud had a problem of its own, and we look at it.";
          if (error._tag !== "NotTakenBack") return problem;
          yield* progress.write({ wayBack, problem, isOver: false });
          return yield* new Later({ reason: "Today's records aren't back yet." });
        }),
      ),
    );
    return yield* end(problem);
  });
  return yield* holding(project, work);
});
