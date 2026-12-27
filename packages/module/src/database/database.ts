import type { DurableObjectStorage } from "@cloudflare/workers-types";
import { SqliteClient } from "@effect/sql-sqlite-do";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { PreventSchedulerYield } from "effect/Scheduler";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import { classifySqliteError, SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { Pending } from "../activity/alongside.ts";
import { rowsOf } from "./rows.ts";

/** A rule of the database stopped a write. Nothing of its batch was saved. */
export class RuleBroken extends Schema.TaggedError<RuleBroken, { readonly brand: unique symbol }>(
  "@repo/module/RuleBroken",
)("RuleBroken", {
  /** The name that `guard` was given, or the columns of a unique index as `table.column`. */
  rule: Schema.String,
  kind: Schema.Literals(["guard", "unique", "foreign"]),
}) {
  override get message() {
    return `The rule ${this.rule} stopped a write.`;
  }
}

type Rows<Statements extends readonly Statement<object>[]> = {
  readonly [K in keyof Statements]: Effect.Success<Statements[K]>;
};

/** The part of a Durable Object's storage that holds the site's database. */
export type SiteStorage = Pick<DurableObjectStorage, "sql" | "transactionSync">;

/** The site's database. Whatever uses it runs inside the site's object, beside the data. */
export class Database extends Context.Service<
  Database,
  {
    /** Builds statements, and runs the ones that you `yield*`. */
    readonly sql: SqlClient;
    /** Installed tables stay available after a site stops using the module. */
    readonly hasModule: (id: string) => boolean;
    /**
     * Saves everything that `work` writes, or nothing of it if it fails. It runs in one go, so
     * nobody else reads or writes in between, and a rule is a read and an `if`. Work that would
     * have to wait, for a bank or the bucket, dies instead: do that before. One inside another is
     * undone alone. Work that waited is interrupted after the transaction was undone, so what its
     * `ensuring` or `onInterrupt` writes, or a fiber that it forked, is saved outside of it.
     */
    readonly transaction: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Saves everything or nothing. It returns the rows of each statement. */
    readonly batch: <const Statements extends readonly Statement<object>[]>(
      statements: Statements,
    ) => Effect.Effect<Rows<Statements>, RuleBroken | SqlError>;
    /**
     * Undoes the batch it is in if `broken` finds a row. Put it after the writes that it checks,
     * and name the rule, so that you can catch `RuleBroken` and say what was wrong.
     */
    readonly guard: (rule: string, broken: Statement<object>) => Statement<object>;
  }
>()("@repo/kernel/Database") {
  static readonly layer = (storage: SiteStorage) =>
    Layer.effect(
      Database,
      Effect.gen(function* () {
        const client = yield* SqliteClient.SqliteClient;
        const save = (statements: readonly Statement<object>[]) =>
          Effect.try({
            try: () =>
              storage.transactionSync(() =>
                statements.map((statement) => {
                  const [text, values] = statement.compile();
                  return storage.sql.exec(text, ...values).toArray();
                }),
              ),
            catch: (cause) =>
              explain(
                new SqlError({
                  reason: classifySqliteError(cause, {
                    message: "Failed to execute batch",
                    operation: "execute",
                  }),
                }),
              ),
          });
        const database = Database.of({
          sql: client,
          hasModule: (id) =>
            storage.sql
              .exec("SELECT 1 FROM pakshi_migrations WHERE module = ? AND number = 1", id)
              .toArray().length > 0,
          transaction: (work) => inOneGo(storage, withTheLine(database, work)),
          batch: <const Statements extends readonly Statement<object>[]>(
            statements: Statements,
          ) => {
            const saved = Effect.flatMap(Pending, (pending) =>
              pending
                ? // Lines of the activity log come along at the end, and nobody asked for their rows.
                  Effect.map(pending.join(statements, save), (rows) =>
                    rows.slice(0, statements.length),
                  )
                : save(statements),
            );
            // SAFETY: Each statement gives the rows that its own type names.
            return saved as Effect.Effect<Rows<Statements>, RuleBroken | SqlError>;
          },
          guard: (rule, broken) =>
            client`INSERT INTO pakshi_guard (rule) SELECT ${rule} WHERE EXISTS (${broken})`,
        });
        return database;
      }),
    ).pipe(Layer.provide(SqliteClient.layer({ db: storage.sql })));
}

/** `Database.transaction`, for work that needs nothing else of it. */
export const transaction = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Database, (database) => database.transaction(work));

/**
 * Lets the requests go first that wait for the site's object. The database is inside the object and
 * never makes anybody wait, so a loop over it holds every visitor until it ends. Long work, such as
 * the nightly tidying, does this between two steps. Inside a transaction it can't.
 */
export const letOthersIn = Effect.promise(() => scheduler.wait(0));

/** Whether a transaction is open, so that nothing can wait. */
export const InTransaction = Context.Reference<boolean>("@repo/module/InTransaction", {
  defaultValue: () => false,
});

const readTotal = rowsOf(Schema.Struct({ total: Schema.Int }));

/**
 * The outermost transaction saves the line of the activity log too, as its last step, if it changed
 * something. One inside another can be undone alone, and must not take the line with it.
 */
const withTheLine = <A, E, R>(database: Database["Service"], work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const line = yield* Pending;
    const inside = Effect.provideService(work, InTransaction, true);
    if (!line || (yield* InTransaction)) return yield* inside;
    const changes = Effect.map(
      Effect.orDie(readTotal(database.sql`SELECT total_changes() AS total`)),
      ([row]) => row?.total,
    );
    const before = yield* changes;
    const done = yield* Effect.provideService(inside, Pending, null);
    if ((yield* changes) !== before)
      yield* Effect.orDie(Effect.provideService(line.saveNow, Database, database));
    return done;
  });

const undo = Symbol("undo");

/**
 * Effect pauses long work now and then, and each scheduler has a queue of its own for what goes on
 * later. A transaction can't wait for the one that a service brought along, so nothing pauses in it.
 */
function inOneGo<A, E, R>(storage: SiteStorage, work: Effect.Effect<A, E, R>) {
  const whole = Effect.provideService(work, PreventSchedulerYield, true);
  return Effect.flatMap(Effect.context<R>(), (context) =>
    Effect.suspend((): Effect.Effect<A, E> => {
      let exit: Exit.Exit<A, E> | undefined;
      try {
        storage.transactionSync(() => {
          exit = Effect.runSyncExitWith(context)(whole);
          if (Exit.isFailure(exit)) throw undo;
        });
      } catch (error) {
        if (error !== undo) return Effect.die(error);
      }
      if (exit === undefined)
        return Effect.die(new Error("A transaction ended without an answer."));
      if (Exit.isFailure(exit)) stopWaiting(exit.cause);
      return exit;
    }),
  );
}

/** What waited inside a transaction would go on later, and save what was undone. */
function stopWaiting(cause: Cause.Cause<unknown>) {
  for (const reason of cause.reasons)
    if (Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))
      reason.defect.fiber.interruptUnsafe();
}

const unique = /UNIQUE constraint failed: (.+?)(?:: SQLITE_CONSTRAINT|$)/u;
const guarded = /^(.+): SQLITE_CONSTRAINT \(extended: SQLITE_CONSTRAINT_TRIGGER\)$/su;

/** SQLite reports every failure as text. This reads the ones that a caller can expect. */
function explain(error: SqlError): RuleBroken | SqlError {
  const { cause } = error.reason;
  const text = cause instanceof Error ? cause.message : String(cause);
  const columns = unique.exec(text)?.[1];
  if (columns) return new RuleBroken({ kind: "unique", rule: columns });
  if (text.includes("FOREIGN KEY constraint failed"))
    return new RuleBroken({ kind: "foreign", rule: "reference" });
  const rule = guarded.exec(text)?.[1];
  return rule ? new RuleBroken({ kind: "guard", rule }) : error;
}
