import { NoHistory, rewindDatabase } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readObject, writeObject } from "./account/bucket.ts";
import { folderOf } from "./builds/store.ts";
import { holding } from "./lease.ts";
import { openLive } from "./live-runtime.ts";
import { isRefusal, Later } from "./outcome.ts";
import type { Project } from "./platform.ts";

/**
 * Finds what Cloudflare still knows of a project's database at a time, before anybody wants it back.
 * Cloudflare keeps the history of the site's object for 30 days, and notes the time of a state only
 * every few minutes. So the state that it finds can be some minutes older than `at`, and nothing
 * says by how much (measured on 26 Dec 2026: one known moment in 150 seconds of writes).
 */
export const findMoment = Effect.fn("findMoment")(function* (project: Project, at: Date) {
  const { runtime } = yield* openLive(project);
  const bookmark = yield* runtime.momentAt(at);
  if (bookmark === null) return yield* new NoHistory({ at });
  return { bookmark, at };
});

/**
 * How far a rewind is. It is kept in the bucket, because the Cloud site can be restored from a backup
 * in which the rewind is still open, and may never do it a second time then.
 */
const Written = Schema.fromJsonString(
  Schema.Struct({
    /** What the site's object calls the state from before, and when that was. */
    wayBack: Schema.Struct({ bookmark: Schema.String, at: Schema.Int }),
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
 * same `id` changes nothing any more. Right before anything is touched, `note` hears what the site's
 * object calls the state from before.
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
      yield* note(before.wayBack.bookmark);
      return { problem: before.problem };
    }
    const { runtime, open } = yield* openLive(project);
    const { bookmark: today, at: now } = yield* runtime.momentNow;
    const wayBack = before?.wayBack ?? { bookmark: today, at: now };
    if (!before) yield* progress.write({ wayBack, problem: null, isOver: false });
    yield* note(wayBack.bookmark);
    if (before) yield* runtime.goTo(wayBack.bookmark, null);

    const end = Effect.fnUntraced(function* (problem: string | null) {
      yield* progress.write({ wayBack, problem, isOver: true });
      return { problem };
    });
    if (before && before.problem !== null) return yield* end(before.problem);
    const problem = yield* rewindDatabase(open, { at, bookmark, wayBack }).pipe(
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
