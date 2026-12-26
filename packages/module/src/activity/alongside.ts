import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

type Statements = readonly Statement<object>[];
type Save<Saved, E> = (statements: Statements) => Effect.Effect<Saved, E>;

const changesSomething = (statements: Statements) =>
  statements.some((statement) => !/^\s*(?:SELECT|WITH)\b/iu.test(statement.compile()[0]));

/**
 * Statements that have to be saved together with whatever some work writes first, so that there is
 * never one without the other. They come last in that batch.
 */
export const alongside = (own: Statements) => {
  let isTaken = false;
  let isSaved = false;
  const saveOwn = <Saved, E>(work: Effect.Effect<Saved, E>) =>
    Effect.suspend(() => {
      isTaken = true;
      return work;
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          isSaved = true;
        }),
      ),
      // The whole batch was undone, and the work may try another one.
      Effect.onError(() =>
        Effect.sync(() => {
          isTaken = false;
        }),
      ),
    );
  return {
    isSaved: () => isSaved,
    join: <Saved, E>(statements: Statements, save: Save<Saved, E>) =>
      Effect.suspend(() =>
        isTaken || !changesSomething(statements)
          ? save(statements)
          : saveOwn(save([...statements, ...own])),
      ),
    saveNow: Effect.suspend((): Effect.Effect<unknown, SqlError> =>
      isTaken ? Effect.void : saveOwn(Effect.forEach(own, (statement) => statement)),
    ),
  };
};

/** What `Database.batch` takes along. */
export const Pending = Context.Reference<ReturnType<typeof alongside> | null>(
  "@repo/module/Pending",
  { defaultValue: () => null },
);

/** Saves these in the first batch in which the work writes something. */
export const savedWith = (statements: Statements) =>
  Effect.provideServiceEffect(
    Pending,
    Effect.sync(() => alongside(statements)),
  );

/** For work that Pakshi can't undo, such as the site's own code. So the line is there before it. */
export const writeLineNow = Effect.flatMap(Pending, (pending) => pending?.saveNow ?? Effect.void);
