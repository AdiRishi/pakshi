import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Database } from "./database.ts";

/** The first entry is migration 1. Never change one that has been released. Add another. */
export type Migrations = readonly (readonly [string, ...string[]])[];

export interface MigrationsOf {
  readonly module: string;
  readonly migrations: Migrations;
}

export class MigrationFailed extends Schema.TaggedError<
  MigrationFailed,
  { readonly brand: unique symbol }
>("@repo/runtime/MigrationFailed")("MigrationFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const Installed = Schema.Struct({
  module: Schema.String,
  number: Schema.Int,
  checksum: Schema.String,
});

const checksum = (statements: readonly string[]) =>
  Effect.promise(async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(statements));
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
  });

/**
 * Brings Pakshi's own tables up to date. It checks the history of every module before it changes
 * anything, and two that run at once can't apply the same migration twice.
 */
export const migrate = Effect.fn("migrate")(function* (modules: readonly MigrationsOf[]) {
  const { sql, batch } = yield* Database;
  yield* sql`CREATE TABLE IF NOT EXISTS pakshi_migrations (
    module TEXT NOT NULL, number INTEGER NOT NULL, checksum TEXT NOT NULL,
    PRIMARY KEY (module, number)) STRICT`;
  const readInstalled = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Installed,
    execute: () => sql`SELECT module, number, checksum FROM pakshi_migrations`,
  });
  const installed = new Map(
    (yield* readInstalled()).map((row) => [`${row.module} ${row.number}`, row.checksum]),
  );
  const pending = [];
  for (const { module, migrations } of modules) {
    if (installed.has(`${module} ${migrations.length + 1}`))
      return yield* new MigrationFailed({
        message: `The database was used by a newer version of Pakshi (${module} ${migrations.length + 1}). Install that version or a later one.`,
      });
    for (const [index, statements] of migrations.entries()) {
      const number = index + 1;
      const digest = yield* checksum(statements);
      const known = installed.get(`${module} ${number}`);
      if (known === undefined) pending.push({ module, number, statements, digest });
      else if (known !== digest)
        return yield* new MigrationFailed({
          message: `Migration ${number} of ${module} was changed after it ran. Add a new one instead.`,
        });
    }
  }
  for (const { module, number, statements, digest } of pending) {
    yield* batch([
      // First, so that the primary key stops a second one before it repeats the work.
      sql`INSERT INTO pakshi_migrations VALUES (${module}, ${number}, ${digest})`,
      ...statements.map((statement) => sql.unsafe<object>(statement)),
    ]).pipe(
      Effect.catchTag("RuleBroken", (broken) =>
        broken.rule.startsWith("pakshi_migrations.") ? Effect.void : Effect.fail(broken),
      ),
      Effect.mapError(
        (cause) =>
          new MigrationFailed({ message: `Migration ${number} of ${module} failed.`, cause }),
      ),
    );
  }
});
